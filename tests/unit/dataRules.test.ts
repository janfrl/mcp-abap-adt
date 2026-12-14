import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createInlineProvider } from '../../src/auth/providers/inline.js';
import { explain } from '../../src/cli/explain.js';
import type { CliIo } from '../../src/cli/storeCredentials.js';
import { RulesSchema, type EffectiveRules, type ResolvedSystem, type Rules } from '../../src/config/schema.js';
import { parseFieldSelector, parseTableSelector } from '../../src/config/selectors.js';
import { ConnectionRegistry } from '../../src/connection/registry.js';
import { SapConnection } from '../../src/connection/SapConnection.js';
import { setLogSink } from '../../src/lib/log.js';
import { AdtCatalog, type Catalog, type DictionaryEntry, type FieldInfo } from '../../src/policy/catalog.js';
import { parseCdsSource, type CdsDefinition } from '../../src/policy/cdsSource.js';
import { checkRead, describeReads, hiddenFieldRefusal, nameFields } from '../../src/policy/dataGuard.js';
import { resolveRules, type ConfigRules } from '../../src/policy/rules.js';
import { createServer } from '../../src/server.js';
import { testSystem } from '../helpers/fakeConnection.js';

afterEach(() => {
  setLogSink(undefined);
});

/** A small dictionary: customers in KNA1, orders in VBAK, classic views and CDS entities on top. */
const DICTIONARY = {
  dd02l: [
    ['KNA1', 'TRANSP', 'A', ''],
    ['VBAK', 'TRANSP', 'A', ''],
    ['T005', 'TRANSP', 'C', ''],
    // A table with a replacement object: ABAP SQL reads the view in its place.
    ['ZOLDDOC', 'TRANSP', 'A', 'ZV_OLDDOC'],
    ['ZV_CUSTOMER', 'VIEW', 'A', ''],
    ['ZV_EXTERNAL', 'VIEW', 'A', ''],
    ['ZV_STRAY', 'VIEW', '', ''],
    ['ZICUSTOMER', 'VIEW', '', ''],
    ['ZIPLANT', 'VIEW', '', ''],
    ['BAPIRET2', 'INTTAB', '', ''],
  ],
  dd26s: [
    ['ZV_CUSTOMER', 'KNA1'],
    ['ZV_STRAY', 'T005'],
    ['ZICUSTOMER', 'KNA1'],
    ['ZIPLANT', 'T005'],
  ],
  // A data definition defines the entity and its SQL view, and need not have the name of either.
  ddldependency: [
    ['ZICUSTOMER', 'ZI_CUSTOMER'],
    ['ZI_CUSTOMER', 'ZI_CUSTOMER'],
    ['ZIPLANT', 'ZDDL_PLANT'],
    ['ZI_PLANT', 'ZDDL_PLANT'],
  ],
  ddddlsrc: [['ZI_ORDER_PLAIN', 'ZX_ORDER_EXT']],
  // ZV_STRAY has no entry, as a generated object can.
  tadir: [
    ['TABL', 'KNA1', 'VS'],
    ['TABL', 'VBAK', 'VA'],
    ['TABL', 'T005', 'SZAD'],
    ['VIEW', 'ZV_CUSTOMER', 'ZOTHER'],
    ['DDLS', 'ZI_CUSTOMER', 'ZAPP'],
    ['DDLS', 'ZI_ORDER', 'ZAPP'],
    ['DDLS', 'ZI_ORDER_PLAIN', 'ZAPP'],
    ['DDLS', 'ZC_ORDER', 'ZAPP'],
    ['DDLS', 'ZTF_ORDERS', 'ZAPP'],
    ['DDLS', 'ZI_COUNTRY', 'ZBASE'],
  ],
  tdevc: [
    ['VS', 'SD'],
    ['VA', 'SD'],
    ['SZAD', 'BC'],
  ],
  df14l: [
    ['SD', 'SD-MD-CM'],
    ['BC', 'BC-SRV-ADR'],
  ],
  dd03l: [
    ['KNA1', 'MANDT', 'MANDT', '0001'],
    ['KNA1', 'KUNNR', 'KUNNR', '0002'],
    ['KNA1', '.INCLUDE', '', '0003'],
    ['KNA1', 'NAME1', 'NAME1_GP', '0004'],
    ['KNA1', 'LAND1', 'LAND1_GP', '0005'],
    ['VBAK', 'MANDT', 'MANDT', '0001'],
    ['VBAK', 'VBELN', 'VBELN_VA', '0002'],
    ['VBAK', 'KUNNR', 'KUNAG', '0003'],
    ['T005', 'LAND1', 'LAND1', '0001'],
    ['ZOLDDOC', 'DOCNR', 'DOCNR', '0001'],
    ['ZOLDDOC', 'KUNNR', 'KUNNR', '0002'],
  ],
};

const SOURCES: Record<string, string> = {
  ZI_CUSTOMER: `@AbapCatalog.viewEnhancementCategory: [#NONE]
@EndUserText.label: 'Customer, from KNA1'
define view entity ZI_CUSTOMER as select from kna1
  association [0..1] to ZI_COUNTRY as _Country on $projection.Country = _Country.Country
{
  key kunnr as Customer,
      land1 as Country,
      _Country
}`,
  ZI_COUNTRY: `define view entity ZI_COUNTRY as select from t005 { key land1 as Country }`,
  ZI_ORDER: `define view entity ZI_ORDER as select from vbak
  association of many to one ZI_CUSTOMER as _Customer on $projection.Customer = _Customer.Customer
{
  key vbeln as SalesOrder,
      kunnr as Customer,
      _Customer.Country as CustomerCountry // a path: reads ZI_CUSTOMER
}`,
  ZI_ORDER_PLAIN: `define view entity ZI_ORDER_PLAIN as select from vbak
  association of many to one ZI_CUSTOMER as _Customer on $projection.Customer = _Customer.Customer
{
  key vbeln as SalesOrder,
      kunnr as Customer,
      _Customer
}`,
  ZX_ORDER_EXT: `extend view entity ZI_ORDER_PLAIN with { vbak.vbeln as Copy }`,
  ZC_ORDER: `define view entity ZC_ORDER as projection on ZI_ORDER_PLAIN
{
  key SalesOrder,
      _Customer.Customer as CustomerId
}`,
  ZDDL_PLANT: `define view ZI_PLANT as select from t005 { key land1 as Plant }`,
  ZV_OLDDOC: `define view entity ZV_OLDDOC as select from vbak as doc inner join zolddoc as old on old.docnr = doc.vbeln
{
  key doc.vbeln as docnr,
      doc.kunnr
}`,
  // An association through an alias, as a data source, and one named without the underscore.
  ZI_ORDER_ALIAS: `define view entity ZI_ORDER_ALIAS as select from ZI_ORDER_PLAIN as so
{
  key so.SalesOrder,
      so._Customer( p_x: 1 ).Country as CustomerCountry
}`,
  ZI_ORDER_SOURCE: `define view entity ZI_ORDER_SOURCE as select from ZI_ORDER_PLAIN._Customer as c { key c.Customer }`,
  ZI_ORDER_BARE: `define view entity ZI_ORDER_BARE as select from vbak as a
  association [0..1] to kna1 as Customer on Customer.kunnr = a.kunnr
{
  key a.vbeln,
      Customer.name1
}`,
  ZTF_ORDERS: `define table function ZTF_ORDERS returns { key client : abap.clnt; } implemented by method zcl_x=>read;`,
};

function rows(table: keyof typeof DICTIONARY, column: number, key: string) {
  return DICTIONARY[table].filter((row) => row[column] === key);
}

/** An in-memory catalog over the dictionary above. */
function fakeCatalog(sources = SOURCES): Catalog & { asked: string[] } {
  const asked: string[] = [];
  return {
    asked,
    entry: async (name) => {
      asked.push(`entry:${name}`);
      const [row] = rows('dd02l', 0, name);
      return row
        ? ({ tableClass: row[1], deliveryClass: row[2], replacement: row[3] } satisfies DictionaryEntry)
        : undefined;
    },
    viewBases: async (view) => rows('dd26s', 0, view).map((row) => row[1]),
    ddlName: async (name) => rows('ddldependency', 0, name)[0]?.[1],
    ddlObjects: async (ddl) => rows('ddldependency', 1, ddl).map((row) => row[0]),
    ddlSource: async (ddl) => sources[ddl],
    extensions: async (ddl) => rows('ddddlsrc', 0, ddl).map((row) => row[1]),
    packageOf: async (type, name) => DICTIONARY.tadir.find((row) => row[0] === type && row[1] === name)?.[2],
    componentOf: async (devclass) => {
      const id = rows('tdevc', 0, devclass)[0]?.[1];
      return id ? rows('df14l', 0, id)[0]?.[1] : undefined;
    },
    fields: async (table) =>
      rows('dd03l', 0, table)
        .filter((row) => !row[1].startsWith('.'))
        .map((row) => ({ name: row[1], dataElement: row[2] }) satisfies FieldInfo),
  };
}

function rulesFrom(rules: unknown, team?: unknown) {
  const system = { ...testSystem(), ...RulesSchema.parse(rules) } as ResolvedSystem;
  const policies = team
    ? [{ name: 'firm', blockUnlistedSystems: false, audit: false, systems: {}, rules: RulesSchema.parse(team) }]
    : [];
  return resolveRules('dev', system, {}, policies);
}

describe('parseCdsSource', () => {
  it('reads the data sources and the associations a path follows', () => {
    const parsed = parseCdsSource(SOURCES.ZI_ORDER) as CdsDefinition;

    expect(parsed.sources).toEqual(['VBAK']);
    expect(parsed.associations.get('_CUSTOMER')).toBe('ZI_CUSTOMER');
    expect(parsed.paths).toEqual([['_CUSTOMER']]);
  });

  it('does not take an association for read when it is only exposed or named in its ON condition', () => {
    const parsed = parseCdsSource(SOURCES.ZI_CUSTOMER) as CdsDefinition;

    expect(parsed.sources).toEqual(['KNA1']);
    expect(parsed.paths).toEqual([]);
  });

  it('follows joins, unions, projections and filtered paths, and ignores comments, literals and annotations', () => {
    const parsed = parseCdsSource(`
      @Consumption.valueHelpDefinition: [{ entity: { name: 'I_NOT_READ', element: 'x' } }]
      define view entity ZI_MIX as select from a
        inner join b on a.k = b.k  /* from c */
        association [0..*] to ZI_ITEM as _Item on $projection.k = _Item.k
      {
        key a.k, 'from d' as Text, // from e
        _Item[1: kind = 'X']._Unit.Name as UnitName
      }
      union all select from f { key k, '' as Text, '' as UnitName }`) as CdsDefinition;

    expect(parsed.sources).toEqual(['A', 'B', 'F']);
    // A and B are aliases as far as the definition goes; what is no association leads nowhere.
    expect(parsed.paths).toEqual([['A'], ['B'], ['_ITEM', '_UNIT']]);
    expect(
      (parseCdsSource('define view entity ZC as projection on ZI_ORDER { key SalesOrder }') as CdsDefinition).sources,
    ).toEqual(['ZI_ORDER']);
  });

  it('reads paths behind an alias, with parameters, as a data source and without the underscore', () => {
    const paths = Object.fromEntries(
      Object.entries(SOURCES).map(([name, source]) => [name, (parseCdsSource(source) as CdsDefinition).paths]),
    );

    expect(paths.ZI_ORDER_ALIAS).toEqual([['SO'], ['SO', '_CUSTOMER']]);
    expect(paths.ZI_ORDER_SOURCE).toEqual([['ZI_ORDER_PLAIN', '_CUSTOMER'], ['C']]);
    expect(paths.ZI_ORDER_BARE).toEqual([['A'], ['CUSTOMER']]);
    expect(paths.ZI_CUSTOMER).toEqual([]);
    expect((parseCdsSource(SOURCES.ZV_OLDDOC) as CdsDefinition).aliases).toEqual(['DOC', 'OLD']);
    expect((parseCdsSource(SOURCES.ZI_ORDER_SOURCE) as CdsDefinition).aliases).toEqual(['C']);
    expect((parseCdsSource(SOURCES.ZI_CUSTOMER) as CdsDefinition).aliases).toEqual(['KNA1']);
  });

  it('refuses definitions whose data comes from code', () => {
    expect(parseCdsSource(SOURCES.ZTF_ORDERS)).toEqual({ error: expect.stringContaining('table function') });
    expect(parseCdsSource('define custom entity ZCE { key k : abap.char(1); }')).toEqual({
      error: expect.stringContaining('custom entity'),
    });
  });
});

function check(rules: EffectiveRules, names: string[], catalog: Catalog = fakeCatalog()) {
  return checkRead(() => catalog, rules, { tables: names }, 'dev');
}

const FINE = { hidden: new Map() };

/** Stands in for a dictionary that must not be needed. */
function unasked(): Catalog {
  throw new Error('the dictionary was asked');
}

describe('selectors', () => {
  it('reads names, delivery classes, packages and components, whatever their case', () => {
    expect(parseTableSelector('kna1')).toEqual({ kind: 'name', pattern: 'KNA1' });
    expect(parseTableSelector('/abc/*')).toEqual({ kind: 'name', pattern: '/ABC/*' });
    expect(parseTableSelector('Class: a')).toEqual({ kind: 'class', pattern: 'A' });
    expect(parseTableSelector('package:zhr*')).toEqual({ kind: 'package', pattern: 'ZHR*' });
    expect(parseTableSelector('component:PA-*')).toEqual({ kind: 'component', pattern: 'PA-*' });
    expect(parseFieldSelector('*-iban')).toEqual({ kind: 'field', pattern: '*-IBAN' });
    expect(parseFieldSelector('element:ad_smtpadr')).toEqual({ kind: 'element', pattern: 'AD_SMTPADR' });
  });

  it('rejects what it cannot place, so a typo never turns into a rule that matches nothing', () => {
    expect(RulesSchema.safeParse({ tables: { deny: ['pakage:ZHR*'] } }).success).toBe(false);
    expect(RulesSchema.safeParse({ tables: { deny: ['class:X'] } }).success).toBe(false);
    expect(RulesSchema.safeParse({ tables: { except: ['package:'] } }).success).toBe(false);
    expect(RulesSchema.safeParse({ fields: { hide: ['NAME1'] } }).success).toBe(false);
    expect(RulesSchema.safeParse({ fields: { hide: ['package:ZHR'] } }).success).toBe(false);
    // An allow list for fields limits the table it names, so it has to name one.
    expect(RulesSchema.safeParse({ fields: { allow: ['*-MANDT'] } }).success).toBe(false);
    expect(RulesSchema.safeParse({ fields: { allow: ['Z*-MANDT'] } }).success).toBe(false);
    expect(RulesSchema.safeParse({ fields: { allow: ['element:MANDT'] } }).success).toBe(false);
    expect(RulesSchema.safeParse({ fields: { allow: ['KNA1-ADR*'] } }).success).toBe(true);
    expect(RulesSchema.safeParse({ maxRows: 0 }).success).toBe(false);
    expect(RulesSchema.parse({ tables: { deny: 'class:A, PA*' } }).tables?.deny).toEqual(['class:A', 'PA*']);
  });
});

describe('denied tables', () => {
  it('denies a table read directly, behind a classic view and behind a CDS entity, and names the way there', async () => {
    const rules = rulesFrom({ tables: { deny: ['KNA1'] } });

    expect(await check(rules, ['kna1'])).toMatchObject({
      refusal: 'KNA1 may not be read on system "dev": the configuration denies it.',
    });
    expect(await check(rules, ['ZV_CUSTOMER'])).toMatchObject({
      refusal:
        'ZV_CUSTOMER may not be read on system "dev": it reads KNA1 (ZV_CUSTOMER -> KNA1), which the configuration denies.',
    });
    expect(await check(rules, ['ZI_ORDER'])).toMatchObject({
      refusal: expect.stringContaining('(ZI_ORDER -> ZI_CUSTOMER -> KNA1)'),
    });
    expect(await check(rules, ['VBAK'])).toEqual(FINE);
    // Of the tables of a query, the first that fails is named.
    expect(await check(rules, ['VBAK', 'ZV_CUSTOMER', 'KNA1'])).toMatchObject({
      refusal: expect.stringMatching(/^ZV_CUSTOMER may not be read/u),
    });
  });

  it('does not hold an exposed association against a view, but does a path through a projection', async () => {
    const rules = rulesFrom({ tables: { deny: ['KNA1'] } });

    expect(await check(rules, ['ZI_ORDER_PLAIN'])).toEqual(FINE);
    expect(await check(rules, ['ZC_ORDER'])).toMatchObject({
      refusal: expect.stringContaining('ZC_ORDER -> ZI_CUSTOMER -> KNA1'),
    });
  });

  it('denies by delivery class, package and application component', async () => {
    const byClass = rulesFrom({ tables: { deny: 'class:a' } });
    expect(await check(byClass, ['ZI_COUNTRY'])).toEqual(FINE);
    expect(await check(byClass, ['ZI_CUSTOMER'])).toMatchObject({
      refusal: expect.stringContaining('and the configuration denies tables of delivery class A.'),
    });

    const byPackage = rulesFrom({ tables: { deny: ['package:ZAPP*'] } });
    expect(await check(byPackage, ['ZC_ORDER'])).toMatchObject({
      refusal: 'ZC_ORDER may not be read on system "dev": the configuration denies objects in package ZAPP.',
    });
    expect(await check(byPackage, ['ZI_COUNTRY'])).toEqual(FINE);

    const byComponent = rulesFrom({ tables: { deny: ['component:SD-MD*'] } });
    expect(await check(byComponent, ['KNA1'])).toMatchObject({
      refusal: expect.stringContaining('denies objects of application component SD-MD-CM'),
    });
    // A package without an application component matches none.
    expect(await check(byComponent, ['ZI_COUNTRY'])).toEqual(FINE);
  });

  it('refuses an object whose package cannot be told while a list goes by package', async () => {
    const rules = rulesFrom({ tables: { deny: ['package:ZHR*'] } });

    expect(await check(rules, ['ZV_STRAY'])).toMatchObject({
      refusal: expect.stringContaining('its package cannot be told'),
    });
  });

  it('denies a table behind a path through an alias, a path as data source and an association without the underscore', async () => {
    const rules = rulesFrom({ tables: { deny: ['KNA1'] } });

    expect(await check(rules, ['ZI_ORDER_ALIAS'])).toMatchObject({
      refusal: expect.stringContaining('ZI_ORDER_ALIAS -> ZI_CUSTOMER -> KNA1'),
    });
    expect(await check(rules, ['ZI_ORDER_SOURCE'])).toMatchObject({
      refusal: expect.stringContaining('ZI_ORDER_SOURCE -> ZI_CUSTOMER -> KNA1'),
    });
    expect(await check(rules, ['ZI_ORDER_BARE'])).toMatchObject({
      refusal: expect.stringContaining('ZI_ORDER_BARE -> KNA1'),
    });
  });

  it('takes an alias for the data source it names, also where it looks like an association', async () => {
    const catalog = fakeCatalog({
      ...SOURCES,
      ZI_ORDER_PLAIN: `define view entity ZI_ORDER_PLAIN as select from vbak as _Order
  inner join t005 as _Country on _Country.land1 = _Order.kunnr
{
  key _Order.vbeln as SalesOrder,
      _Country.land1 as Country
}`,
    });

    expect(await check(rulesFrom({ tables: { deny: ['KNA1'] } }), ['ZI_ORDER_PLAIN'], catalog)).toEqual(FINE);
  });

  it('reads a table with a replacement object through the view that replaces it', async () => {
    expect(await check(rulesFrom({ tables: { deny: ['VBAK'] } }), ['ZOLDDOC'])).toMatchObject({
      refusal:
        'ZOLDDOC may not be read on system "dev": it reads VBAK (ZOLDDOC -> ZV_OLDDOC -> VBAK), which the configuration denies.',
    });
    expect(await check(rulesFrom({ fields: { hide: ['VBAK-KUNNR'] } }), ['ZOLDDOC'])).toMatchObject({
      refusal: expect.stringContaining('whose field KUNNR is hidden by the configuration'),
    });
    // The view reads the table it replaces, whose hidden fields the call leaves out already.
    expect(await check(rulesFrom({ fields: { hide: ['ZOLDDOC-KUNNR'] } }), ['ZOLDDOC'])).toEqual({
      hidden: new Map([['ZOLDDOC', ['KUNNR']]]),
    });
    expect(await check(rulesFrom({ tables: { deny: ['VBAK'], except: ['ZOLDDOC'] } }), ['ZOLDDOC'])).toEqual(FINE);
  });

  it('takes a CDS entity, its data definition and its SQL view for one object, whichever is named', async () => {
    const denied = { refusal: expect.stringContaining('the configuration denies it') };

    expect(await check(rulesFrom({ tables: { deny: ['ZICUSTOMER'] } }), ['ZI_CUSTOMER'])).toMatchObject(denied);
    expect(await check(rulesFrom({ tables: { deny: ['ZI_PLANT'] } }), ['ZIPLANT'])).toMatchObject(denied);
    expect(await check(rulesFrom({ tables: { deny: ['ZIPLANT'] } }), ['ZI_PLANT'])).toMatchObject(denied);
    expect(await check(rulesFrom({ tables: { deny: ['ZDDL_PLANT'] } }), ['ZI_PLANT'])).toMatchObject(denied);
    expect(await check(rulesFrom({ tables: { deny: ['T005'], except: ['ZIPLANT'] } }), ['ZI_PLANT'])).toEqual(FINE);
  });

  it('takes the SQL view of a CDS entity for the entity it belongs to', async () => {
    expect(await check(rulesFrom({ tables: { deny: ['ZI_CUSTOMER'] } }), ['ZICUSTOMER'])).toMatchObject({
      refusal: expect.stringContaining('the configuration denies it'),
    });
    const excepted = rulesFrom({ tables: { deny: ['KNA1'], except: ['ZI_CUSTOMER'] } });
    expect(await check(excepted, ['ZICUSTOMER'])).toEqual(FINE);
  });

  it('reads an exception as it is, and everything else as before', async () => {
    const view = rulesFrom({ tables: { deny: ['KNA1'], except: ['ZI_CUSTOMER'] } });
    expect(await check(view, ['ZI_ORDER'])).toEqual(FINE);
    // Excepting the view does not open the table itself.
    expect(await check(view, ['KNA1'])).toHaveProperty('refusal');

    // A whole package of reviewed views, or single tables out of a denied class.
    const byPackage = rulesFrom({ tables: { deny: ['class:A'], except: ['package:ZAPP', 'T005'] } });
    expect(await check(byPackage, ['ZI_ORDER'])).toEqual(FINE);
    expect(await check(byPackage, ['ZV_CUSTOMER'])).toHaveProperty('refusal');
    const table = rulesFrom({ tables: { deny: ['class:A'], except: ['VBAK'] } });
    expect(await check(table, ['VBAK'])).toEqual(FINE);
    expect(await check(table, ['KNA1'])).toHaveProperty('refusal');
  });

  it('lets an exception lift only what its own source denies', async () => {
    const team = rulesFrom({ tables: { except: ['ZI_CUSTOMER'] } }, { tables: { deny: ['KNA1'] } });

    expect(await check(team, ['ZI_ORDER'])).toMatchObject({
      refusal: expect.stringContaining('which team file "firm" denies'),
    });
  });

  it('refuses what it cannot see into while a deny list is in force', async () => {
    const rules = rulesFrom({ tables: { deny: ['KNA1'] } });

    expect(await check(rules, ['ZTF_ORDERS'])).toMatchObject({
      refusal: expect.stringMatching(
        /it is a table function.*cannot be checked against the rules of the configuration/u,
      ),
    });
    expect(await check(rules, ['ZV_EXTERNAL'])).toMatchObject({
      refusal: expect.stringContaining('neither a table, a view nor a CDS entity'),
    });
    expect(await check(rules, ['BAPIRET2'])).toMatchObject({
      refusal: expect.stringContaining('dictionary class INTTAB'),
    });
    // An exception is trusted as a whole, including what cannot be seen into.
    const excepted = rulesFrom({ tables: { deny: ['KNA1'], except: ['ZTF_ORDERS'] } });
    expect(await check(excepted, ['ZTF_ORDERS'])).toEqual(FINE);
  });

  it('reads extensions of a CDS entity as part of it', async () => {
    const catalog = fakeCatalog({
      ...SOURCES,
      ZX_ORDER_EXT: `extend view entity ZI_ORDER_PLAIN with { _Customer.Country as Country }`,
    });
    const rules = rulesFrom({ tables: { deny: ['KNA1'] } });

    expect(await check(rules, ['ZI_ORDER_PLAIN'], catalog)).toMatchObject({
      refusal: expect.stringContaining('ZI_ORDER_PLAIN -> ZI_CUSTOMER -> KNA1'),
    });
  });

  it('turns a failed lookup into a refusal', async () => {
    const catalog = { ...fakeCatalog(), entry: async () => Promise.reject(new Error('no authorization for DD02L')) };
    const rules = rulesFrom({ tables: { deny: ['KNA1'] } });

    expect(await check(rules, ['VBAK'], catalog)).toMatchObject({
      refusal:
        'What VBAK reads cannot be checked against the rules for system "dev", so it is not read: no authorization for DD02L.',
    });
  });
});

describe('allowed tables', () => {
  it('settles a list of names without asking the system', async () => {
    const rules = rulesFrom({ tables: { allow: ['Z*', 'T005'] } });

    expect(await checkRead(unasked, rules, { tables: ['zi_order'] }, 'dev')).toEqual(FINE);
    expect(await checkRead(unasked, rules, { tables: ['KNA1'] }, 'dev')).toMatchObject({
      refusal: 'KNA1 may not be read on system "dev": the configuration only allows Z*, T005.',
    });
  });

  it('allows by package what a call names, whatever lies behind it', async () => {
    const rules = rulesFrom({ tables: { allow: ['package:ZAPP', 'T005'] } });

    expect(await check(rules, ['ZI_ORDER'])).toEqual(FINE);
    expect(await check(rules, ['T005'])).toEqual(FINE);
    expect(await check(rules, ['KNA1'])).toMatchObject({
      refusal: 'KNA1 may not be read on system "dev": the configuration only allows package:ZAPP, T005.',
    });
  });

  it('still denies behind what it allows', async () => {
    const rules = rulesFrom({ tables: { allow: ['Z*'], deny: ['KNA1'] } });

    expect(await check(rules, ['ZI_COUNTRY'])).toEqual(FINE);
    expect(await check(rules, ['ZI_CUSTOMER'])).toMatchObject({ refusal: expect.stringContaining('-> KNA1') });
  });
});

describe('field rules', () => {
  it('limits a table an allow list names to the fields listed, and leaves other tables alone', async () => {
    const rules = rulesFrom({ fields: { allow: ['KNA1-KUNNR', 'kna1-land*'] } });

    expect(await check(rules, ['KNA1', 'VBAK'])).toEqual({ hidden: new Map([['KNA1', ['MANDT', 'NAME1']]]) });
  });

  it('shows a field only when every allow list naming its table has it and no hide list does', async () => {
    const rules = rulesFrom(
      { fields: { allow: ['KNA1-KUNNR', 'KNA1-LAND1', 'KNA1-MANDT'], hide: ['*-MANDT'] } },
      { fields: { allow: ['KNA1-KUNNR', 'KNA1-NAME1', 'KNA1-MANDT'] } },
    );

    expect(await check(rules, ['KNA1'])).toEqual({ hidden: new Map([['KNA1', ['MANDT', 'NAME1', 'LAND1']]]) });
  });

  it('refuses a view over a table limited to some fields, unless the view is an exception', async () => {
    const rules = rulesFrom({ fields: { allow: ['KNA1-KUNNR'] } });
    expect(await check(rules, ['ZI_CUSTOMER'])).toMatchObject({
      refusal: expect.stringContaining('whose fields MANDT, NAME1, LAND1 are hidden by the configuration'),
    });
    expect(await check(rules, ['ZI_COUNTRY'])).toEqual(FINE);

    const excepted = rulesFrom({ fields: { allow: ['KNA1-KUNNR'] }, tables: { except: ['ZI_CUSTOMER'] } });
    expect(await check(excepted, ['ZI_CUSTOMER'])).toEqual(FINE);
  });

  it('names a few hidden fields and counts the rest', () => {
    const fields = Array.from({ length: 11 }, (_, index) => `F${index + 1}`);

    expect(nameFields(fields.slice(0, 8))).toBe('F1, F2, F3, F4, F5, F6, F7, F8');
    expect(nameFields(fields)).toBe('F1, F2, F3, F4, F5, F6, F7, F8 and 3 more');
  });

  it('reports the hidden fields of a table read directly, by name and by data element', async () => {
    const rules = rulesFrom({ fields: { hide: ['KNA1-NAME*', 'element:LAND1_GP'] } });

    expect(await check(rules, ['KNA1', 'VBAK'])).toEqual({ hidden: new Map([['KNA1', ['NAME1', 'LAND1']]]) });
  });

  it('refuses a view over a table with hidden fields, unless the view is an exception', async () => {
    const rules = rulesFrom({ fields: { hide: ['*-NAME1'] } });
    expect(await check(rules, ['ZI_CUSTOMER'])).toMatchObject({
      refusal: expect.stringContaining('whose field NAME1 is hidden by the configuration'),
    });

    const excepted = rulesFrom({ fields: { hide: ['*-NAME1'] }, tables: { except: ['ZI_CUSTOMER'] } });
    expect(await check(excepted, ['ZI_CUSTOMER'])).toEqual(FINE);
  });

  it('refuses a view or CDS entity a field rule names, since the rule would do nothing', async () => {
    expect(await check(rulesFrom({ fields: { allow: ['ZI_CUSTOMER-CUSTOMER'] } }), ['ZI_CUSTOMER'])).toMatchObject({
      refusal:
        'ZI_CUSTOMER may not be read on system "dev": for it the configuration has the field rule ZI_CUSTOMER-CUSTOMER, ' +
        'and field rules only work on tables, which it is not; name the fields of the tables it reads instead.',
    });
    expect(await check(rulesFrom({ fields: { hide: ['ZICUSTOMER-COUNTRY'] } }), ['ZI_ORDER'])).toMatchObject({
      refusal: expect.stringContaining(
        'it reads ZI_CUSTOMER (ZI_ORDER -> ZI_CUSTOMER), for which the configuration has the field rule ZICUSTOMER-COUNTRY',
      ),
    });
    // A pattern for the table is meant for tables, and leaves views alone.
    expect(await check(rulesFrom({ fields: { hide: ['Z*-COUNTRY'] } }), ['ZI_CUSTOMER'])).toEqual(FINE);
  });

  it('refuses the view even when the same query also reads the table directly', async () => {
    const rules = rulesFrom({ fields: { hide: ['KNA1-NAME1'] } });

    expect(await check(rules, ['KNA1', 'ZV_CUSTOMER'])).toMatchObject({
      refusal: expect.stringContaining('ZV_CUSTOMER -> KNA1'),
    });
  });

  it('refuses a query that selects every column or names a hidden field', () => {
    const hidden = new Map([['KNA1', ['NAME1']]]);

    expect(hiddenFieldRefusal('SELECT * FROM kna1', hidden, 'dev')).toMatch(/selects every column/);
    expect(hiddenFieldRefusal('SELECT k~* FROM kna1 AS k', hidden, 'dev')).toMatch(/selects every column/);
    expect(hiddenFieldRefusal('SELECT kunnr, upper( k~name1 ) AS n FROM kna1 AS k', hidden, 'dev')).toMatch(
      /uses NAME1/,
    );
    expect(hiddenFieldRefusal("SELECT kunnr FROM kna1 WHERE land1 = 'NAME1'", hidden, 'dev')).toBeUndefined();
    expect(hiddenFieldRefusal('SELECT COUNT(*) FROM kna1', hidden, 'dev')).toBeUndefined();
  });
});

describe('row limit', () => {
  it('keeps the smallest limit and says where it comes from', () => {
    const config: ConfigRules = { rules: { maxRows: 50 }, roles: { qa: { maxRows: 20 } } };
    const system = { ...testSystem(), role: 'qa', maxRows: 30 } as ResolvedSystem;

    expect(resolveRules('qas', system, config).maxRows).toEqual({ limit: 20, source: 'configuration' });
  });
});

describe('describeReads', () => {
  it('shows everything a read passes through, with what the rules can go by and what they say to it', async () => {
    const rules = rulesFrom({ tables: { deny: ['class:A'], except: ['ZI_CUSTOMER'] }, fields: { hide: ['*-NAME1'] } });

    expect(await describeReads(fakeCatalog(), rules, 'zi_order')).toEqual({
      name: 'ZI_ORDER',
      what: 'CDS entity, package ZAPP',
      marks: [],
      children: [
        {
          name: 'VBAK',
          what: 'table, class A, package VA, component SD-MD-CM',
          marks: ['deny class:A (the configuration)'],
          children: [],
        },
        {
          name: 'ZI_CUSTOMER',
          what: 'CDS entity, package ZAPP',
          marks: ['except ZI_CUSTOMER (the configuration)'],
          children: [
            {
              name: 'KNA1',
              what: 'table, class A, package VS, component SD-MD-CM',
              marks: ['deny class:A (the configuration)', 'hidden fields NAME1'],
              children: [],
            },
          ],
        },
      ],
    });
  });
});

/** Data preview XML with generic column names; the catalog reads rows by position. */
function dataPreview(data: string[][], columns = data[0]?.length ?? 1): string {
  const blocks = Array.from(
    { length: columns },
    (_, index) =>
      `<dataPreview:columns><dataPreview:metadata dataPreview:name="C${index}"/><dataPreview:dataSet>` +
      data.map((row) => `<dataPreview:data>${row[index]}</dataPreview:data>`).join('') +
      '</dataPreview:dataSet></dataPreview:columns>',
  ).join('');
  return `<dataPreview:tableData xmlns:dataPreview="http://www.sap.com/adt/dataPreview">${blocks}</dataPreview:tableData>`;
}

/** Answers the dictionary lookups from DICTIONARY and records every statement it is sent. */
function fakeSap() {
  const statements: string[] = [];
  const keyColumn: Record<string, number> = { tadir: 1 };
  const fetch = (async (input: unknown, init: { method?: string; body?: string } = {}) => {
    const url = new URL(typeof input === 'string' ? input : (input as { url: string }).url);
    const headers = { 'x-csrf-token': 'TOKEN' };
    const source = /\/ddl\/sources\/([^/]+)\/source\/main$/u.exec(url.pathname);
    if (source) {
      const text = SOURCES[decodeURIComponent(source[1]).toUpperCase()];
      return new Response(text ?? 'not found', { status: text ? 200 : 404, headers });
    }
    if (init.method !== 'POST') return new Response('', { status: 200, headers });
    const sql = init.body ?? '';
    statements.push(sql);
    const table = /FROM (\w+)/iu.exec(sql)?.[1].toLowerCase() as keyof typeof DICTIONARY | undefined;
    if (table && table in DICTIONARY) {
      const lists = [...sql.matchAll(/IN \(([^)]*)\)/gu)];
      const keys = new Set([...lists.at(-1)![1].matchAll(/'([^']*)'/gu)].map((match) => match[1]));
      const found = DICTIONARY[table].filter((row) => keys.has(row[keyColumn[table] ?? 0]));
      return new Response(dataPreview(found, DICTIONARY[table][0]?.length ?? 1), { status: 200, headers });
    }
    return new Response(dataPreview([['000', 'x']]), { status: 200, headers });
  }) as unknown as typeof globalThis.fetch;
  return { fetch, statements };
}

async function connect(rules: Rules, config: ConfigRules = {}) {
  const sap = fakeSap();
  const base = { ...testSystem(), ...rules } as ResolvedSystem;
  const system = { ...base, rules: resolveRules('dev', base, config) };
  const registry = new ConnectionRegistry(
    { errors: [], sources: [], systems: new Map([['dev', system]]), defaultSystem: 'dev' },
    { providers: [createInlineProvider()], fetch: sap.fetch },
  );
  const client = new Client({ name: 'test', version: '1.0.0' });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([client.connect(a), createServer(registry).connect(b)]);
  return { client, statements: sap.statements, registry };
}

function textOf(result: unknown): string {
  return (result as { content: Array<{ text: string }> }).content[0].text;
}

describe('data rules over the protocol', () => {
  it('reads a table with hidden fields without them, and says so', async () => {
    const { client, statements } = await connect(RulesSchema.parse({ fields: { hide: ['KNA1-NAME1'] } }));

    const result = await client.callTool({ name: 'GetTableContents', arguments: { table_name: 'kna1' } });

    expect(result.isError).toBe(false);
    expect(textOf(result)).toMatch(/^# hidden by the rules: NAME1\n/u);
    expect(statements.at(-1)).toBe('SELECT MANDT, KUNNR, LAND1 FROM KNA1');
  });

  it('reads only the allowed fields of a table an allow list names', async () => {
    const { client, statements } = await connect(RulesSchema.parse({ fields: { allow: 'KNA1-KUNNR, KNA1-LAND1' } }));

    const result = await client.callTool({ name: 'GetTableContents', arguments: { table_name: 'KNA1' } });

    expect(textOf(result)).toMatch(/^# hidden by the rules: MANDT, NAME1\n/u);
    expect(statements.at(-1)).toBe('SELECT KUNNR, LAND1 FROM KNA1');
    const query = await client.callTool({ name: 'ExecuteQuery', arguments: { query: 'SELECT name1 FROM kna1' } });
    expect(textOf(query)).toMatch(/uses NAME1, which the rules hide/u);
  });

  it('refuses a query on a denied table behind a view, and one naming a hidden field', async () => {
    const { client } = await connect(
      RulesSchema.parse({ tables: { deny: ['KNA1'] }, fields: { hide: ['VBAK-KUNNR'] } }),
    );

    const viaView = await client.callTool({ name: 'ExecuteQuery', arguments: { query: 'SELECT * FROM zv_customer' } });
    expect(textOf(viaView)).toMatch(/ZV_CUSTOMER -> KNA1/u);
    const field = await client.callTool({
      name: 'ExecuteQuery',
      arguments: { query: 'SELECT vbeln, kunnr FROM vbak' },
    });
    expect(textOf(field)).toMatch(/uses KUNNR, which the rules hide/u);
    const fine = await client.callTool({ name: 'ExecuteQuery', arguments: { query: 'SELECT vbeln FROM vbak' } });
    expect(fine.isError).toBe(false);
  });

  it('holds the row limit, and says so', async () => {
    const { client, statements } = await connect(RulesSchema.parse({ maxRows: 10 }));

    const result = await client.callTool({
      name: 'ExecuteQuery',
      arguments: { query: 'SELECT a FROM t000', maxRows: 500 },
    });

    expect(textOf(result)).toMatch(/^# at most 10 rows per call on this system \(set by the configuration\)\n/u);
    expect(statements).toHaveLength(1);
    const small = await client.callTool({ name: 'GetTableContents', arguments: { table_name: 'T000', max_rows: 5 } });
    expect(textOf(small)).not.toMatch(/at most/u);
  });
  it('shows the rules in ListSystems as they are written', async () => {
    const { client } = await connect(
      RulesSchema.parse({
        tables: { allow: ['Z*', 'package:SZAD'], deny: ['class:a'], except: ['ZI_CUSTOMER'] },
        fields: { hide: ['*-IBAN', 'element:name1_gp'], allow: ['kna1-kunnr'] },
        maxRows: 20,
      }),
    );

    const listed = JSON.parse(textOf(await client.callTool({ name: 'ListSystems', arguments: {} })));
    expect(listed.systems[0]).toMatchObject({
      tables: { allow: [['Z*', 'package:SZAD']], deny: ['class:A'], except: ['ZI_CUSTOMER'] },
      hiddenFields: ['*-IBAN', 'element:NAME1_GP'],
      allowedFields: ['KNA1-KUNNR'],
      maxRows: 20,
    });
  });
});

describe('policy explain', () => {
  let rcDir: string;

  beforeEach(async () => {
    rcDir = await mkdtemp(join(tmpdir(), 'mcp-abap-adt-explain-'));
    const dev = {
      url: 'https://sap.example.com:44300',
      client: '100',
      username: 'DEVELOPER',
      password: 'secret',
      tables: { deny: ['class:A'], except: ['ZI_COUNTRY'] },
      maxRows: 20,
    };
    await writeFile(join(rcDir, 'mcp-abap-adt.config.json'), JSON.stringify({ systems: { dev } }), 'utf8');
  });

  afterEach(async () => {
    await rm(rcDir, { recursive: true, force: true });
  });

  async function run(system?: string, target?: string) {
    const out: string[] = [];
    const io: CliIo = {
      line: async () => '',
      secret: async () => '',
      yesNo: async () => false,
      out: (text) => void out.push(text),
      err: (text) => void out.push(text),
    };
    const code = await explain({ system, target }, { io, rcDir, env: {}, fetch: fakeSap().fetch });
    return { code, out: out.join('') };
  }

  it('says why a read is refused and shows what it passes through', async () => {
    const { code, out } = await run('dev', 'zv_customer');

    expect(code).toBe(1);
    expect(out).toContain('ZV_CUSTOMER on dev: may not be read');
    expect(out).toContain(
      'it reads KNA1 (ZV_CUSTOMER -> KNA1), and the configuration denies tables of delivery class A; excepted from its deny rules: ZI_COUNTRY.',
    );
    expect(out).toContain('  ZV_CUSTOMER  view, package ZOTHER\n');
    expect(out).toContain(
      '    KNA1  table, class A, package VS, component SD-MD-CM\n        deny class:A (the configuration)',
    );
  });

  it('says what applies to a read that may run, for a table and for a query', async () => {
    const table = await run('dev', 'T005');
    expect(table.code).toBe(0);
    expect(table.out).toContain('T005 on dev: may be read\n  at most 20 rows per call (set by the configuration)');

    const query = await run('dev', 'SELECT country FROM zi_country');
    expect(query.code).toBe(0);
    expect(query.out).toContain('This query on dev: may be read');
    expect(query.out).toContain('  ZI_COUNTRY  CDS entity, package ZBASE\n      except ZI_COUNTRY (the configuration)');
  });

  it('asks for a system and something to read', async () => {
    expect((await run('dev')).code).toBe(2);
    expect(await run('nope', 'T005')).toMatchObject({ code: 2, out: expect.stringContaining('Unknown system "nope"') });
  });
});

describe('AdtCatalog', () => {
  it('asks for names requested together in one statement, and caches the answer', async () => {
    const sap = fakeSap();
    const catalog = new AdtCatalog(
      new SapConnection('dev', testSystem(), { providers: [createInlineProvider()], fetch: sap.fetch }),
    );

    const [kna1, vbak, none] = await Promise.all([catalog.entry('KNA1'), catalog.entry('VBAK'), catalog.entry('NOPE')]);
    await catalog.entry('KNA1');

    expect([kna1, vbak, none]).toEqual([
      { tableClass: 'TRANSP', deliveryClass: 'A', replacement: '' },
      { tableClass: 'TRANSP', deliveryClass: 'A', replacement: '' },
      undefined,
    ]);
    expect(sap.statements).toEqual([
      // A name per line, since the data preview cuts a line off after 255 characters.
      "SELECT tabname, tabclass, contflag, viewref FROM dd02l WHERE tabname IN ('KNA1',\n'VBAK',\n'NOPE') AND as4local = 'A'",
    ]);
    expect(await catalog.fields('KNA1')).toEqual([
      { name: 'MANDT', dataElement: 'MANDT' },
      { name: 'KUNNR', dataElement: 'KUNNR' },
      { name: 'NAME1', dataElement: 'NAME1_GP' },
      { name: 'LAND1', dataElement: 'LAND1_GP' },
    ]);
    expect(await catalog.componentOf('VS')).toBe('SD-MD-CM');
    expect(await catalog.ddlSource('ZI_COUNTRY')).toContain('define view entity');
    expect(await catalog.ddlSource('ZI_NOPE')).toBeUndefined();
  });

  it('takes an answer that was cut off for an error', async () => {
    const cut = dataPreview([['KNA1', 'MANDT', 'MANDT', '0001']]).replace(
      '</dataPreview:tableData>',
      '<dataPreview:totalRows>2</dataPreview:totalRows></dataPreview:tableData>',
    );
    const fetch = (async () =>
      new Response(cut, { status: 200, headers: { 'x-csrf-token': 'TOKEN' } })) as unknown as typeof globalThis.fetch;
    const catalog = new AdtCatalog(
      new SapConnection('dev', testSystem(), { providers: [createInlineProvider()], fetch }),
    );

    await expect(catalog.fields('KNA1')).rejects.toThrow(/more rows than one lookup returns/u);
  });
});

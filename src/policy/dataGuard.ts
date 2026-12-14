import type { EffectiveRules, FieldList, RuleSource, TableList } from '../config/schema.js';
import { formatSelector, matchesPattern, tableOf, type TableSelector } from '../config/selectors.js';
import type { Catalog, FieldInfo } from './catalog.js';
import { parseCdsSource, type CdsDefinition } from './cdsSource.js';
import { describeSource } from './rules.js';
import { tokenizeSql, type ExtractedTables } from './sqlTables.js';

/** Tables that hold data; every other dictionary class is a view, a structure or an append. */
const TABLE_CLASSES = new Set(['TRANSP', 'CLUSTER', 'POOL']);

/** More objects than this behind one read is not checked but refused; no sane view nests that deep. */
const MAX_OBJECTS = 400;

interface NodeBase {
  name: string;
  /** Its object directory entry, which says what package it is in. */
  object?: { type: 'TABL' | 'VIEW' | 'DDLS'; name: string };
}

type DataNode = NodeBase &
  // A table with a replacement object is read through that view, whatever the table itself holds.
  (
    | { kind: 'table'; deliveryClass: string; replacement?: string }
    | { kind: 'view'; bases: string[] }
    | { kind: 'cds'; definition: CdsDefinition }
    // Why what it reads cannot be told, worded to follow "it".
    | { kind: 'unreadable'; error: string }
  );

/** How a GetTableContents call has to read a table so that hidden fields stay out of the result. */
export interface ReadPlan {
  /** The columns to select, in the table's order. */
  columns: string[];
  /** The fields left out. */
  hidden: string[];
}

export interface ReadCheck {
  /** Why the call may not run; absent when it may. */
  refusal?: string;
  /** The hidden fields of the tables the call names, which the caller has to keep out of the result. */
  hidden: Map<string, string[]>;
}

type AttributeKind = Exclude<TableSelector['kind'], 'name'>;

/** What a selector that is not a name denies, followed by the value it matched. */
const DENIED: Record<AttributeKind, string> = {
  class: 'tables of delivery class',
  package: 'objects in package',
  component: 'objects of application component',
};

class Refusal extends Error {}

/** The dictionary of one system for one check: every object is looked up once, and not more than MAX_OBJECTS. */
class Dictionary {
  readonly #nodes = new Map<string, Promise<DataNode>>();
  readonly #targets = new Map<string, Promise<string[]>>();

  constructor(readonly catalog: Catalog) {}

  node(name: string): Promise<DataNode> {
    let found = this.#nodes.get(name);
    if (!found) {
      if (this.#nodes.size >= MAX_OBJECTS) {
        throw new Refusal(
          `it reads more than ${MAX_OBJECTS} tables, views and CDS entities, which is too many to check`,
        );
      }
      found = loadNode(this.catalog, name);
      this.#nodes.set(name, found);
    }
    return found;
  }

  /**
   * What reading an object reads: the replacement view of a table, the bases of a view, and the data
   * sources of a CDS entity plus the targets of every association a path of it follows.
   */
  async reads(current: DataNode): Promise<string[]> {
    if (current.kind === 'table') return current.replacement ? [current.replacement] : [];
    if (current.kind === 'view') return current.bases;
    if (current.kind !== 'cds') return [];
    const reads = new Set(current.definition.sources);
    const { aliases, associations } = current.definition;
    for (const chain of current.definition.paths) {
      let owners = [current.name];
      // A path can start with a data source or its alias, and then goes on from the entity itself.
      const source = aliases.includes(chain[0]) && !associations.has(chain[0]);
      const behindSource = source || !chain[0].startsWith('_');
      for (const [index, alias] of chain.entries()) {
        if (index === 0 && source) continue;
        const qualifier = index === 0 && behindSource;
        const found = owners.map((owner) => this.#association(owner, alias));
        // Behind a data source the name is the source's, even where the entity has one of its own.
        if (index === 1 && behindSource) found.push(this.#inherited(current.definition, alias));
        // oxlint-disable-next-line no-await-in-loop -- each step needs the previous targets
        const targets = [...new Set((await Promise.all(found)).flat())];
        if (targets.length === 0 && !qualifier) {
          // A name without the underscore that no definition has as an association is a field.
          if (!alias.startsWith('_')) break;
          throw new Refusal(
            `${current.name} follows the path ${chain.join('.')}, and where ${alias} leads cannot be told`,
          );
        }
        for (const target of targets) reads.add(target);
        owners = qualifier ? [current.name, ...targets] : targets;
      }
    }
    return [...reads];
  }

  /**
   * Where an association of a CDS entity leads: its own target, or else every target its data sources
   * have for the name, since a source passes its associations on, as projections do.
   */
  #association(owner: string, alias: string): Promise<string[]> {
    const key = `${owner} ${alias}`;
    let found = this.#targets.get(key);
    if (!found) {
      found = this.#inherited({ sources: [owner] }, alias);
      this.#targets.set(key, found);
    }
    return found;
  }

  /** The targets the data sources of a definition have for an association, each source asked once. */
  async #inherited(definition: Pick<CdsDefinition, 'sources'>, alias: string): Promise<string[]> {
    const targets = new Set<string>();
    const asked = new Set(definition.sources);
    let layer = [...asked];
    while (layer.length > 0) {
      // oxlint-disable-next-line no-await-in-loop -- a source is only known once the one above it is read
      const nodes = await Promise.all(layer.map((name) => this.node(name)));
      layer = [];
      for (const current of nodes) {
        if (current.kind !== 'cds') continue;
        const own = current.definition.associations.get(alias);
        if (own) targets.add(own);
        else layer.push(...current.definition.sources.filter((source) => !asked.has(source)));
        for (const source of layer) asked.add(source);
      }
    }
    return [...targets];
  }

  /** Every name an object answers to: a CDS entity also goes by its data definition and its SQL view. */
  async names(current: DataNode): Promise<string[]> {
    if (current.object?.type !== 'DDLS') return [current.name];
    return [current.name, current.object.name, ...(await this.catalog.ddlObjects(current.object.name))];
  }

  /** What a selector of the given kind compares on an object, or undefined when the object has no such thing. */
  async value(current: DataNode, kind: AttributeKind): Promise<string | undefined> {
    if (kind === 'class') return current.kind === 'table' ? current.deliveryClass || undefined : undefined;
    if (!current.object) return undefined;
    const devclass = await this.catalog.packageOf(current.object.type, current.object.name);
    if (kind === 'package') return devclass;
    return devclass ? this.catalog.componentOf(devclass) : undefined;
  }

  /** The first selector an object matches, with the value that matched. */
  async match(
    current: DataNode,
    selectors: TableSelector[],
  ): Promise<{ selector: TableSelector; value: string } | undefined> {
    // Every name counts, so the other name of a CDS entity is no way around a list.
    const names = selectors.some((selector) => selector.kind === 'name') ? await this.names(current) : [];
    for (const selector of selectors) {
      const value = selector.kind === 'name' ? names.find((name) => matchesPattern(name, selector.pattern)) : undefined;
      if (value) return { selector, value };
    }
    for (const selector of selectors) {
      if (selector.kind === 'name') continue;
      // oxlint-disable-next-line no-await-in-loop -- lists are short, and the catalog caches every answer
      const value = await this.value(current, selector.kind);
      if (value !== undefined && matchesPattern(value, selector.pattern)) return { selector, value };
    }
    return undefined;
  }
}

function namesOnly(selectors: TableSelector[]): boolean {
  return selectors.every((selector) => selector.kind === 'name');
}

/** How many exceptions a refusal names. */
const NAMED_EXCEPTIONS = 10;

/**
 * What a source lets through its own deny lists, for the refusal.
 * A model told so reads that instead, without first asking what the rules are.
 */
function exceptionsOf(rules: EffectiveRules, source: RuleSource): string {
  const names = rules.tables.except
    .filter((list) => list.source === source)
    .flatMap((list) => list.selectors.map(formatSelector));
  if (names.length === 0) return '';
  const more = names.length > NAMED_EXCEPTIONS ? ' and others' : '';
  return `; excepted from its deny rules: ${names.slice(0, NAMED_EXCEPTIONS).join(', ')}${more}`;
}

function onlyAllows(list: TableList): string {
  return `${describeSource(list.source)} only allows ${list.selectors.map(formatSelector).join(', ') || 'nothing'}`;
}

/** Whether any rule looks at what GetTableContents and ExecuteQuery read. */
export function hasReadRules(rules: EffectiveRules): boolean {
  return rules.tables.allow.length > 0 || rules.tables.deny.length > 0 || fieldRules(rules).length > 0;
}

/**
 * Checks what a call reads against the table and field rules.
 *
 * `allow` is compared with the objects the call names. `deny` and hidden
 * fields are compared with everything it reads, following every view, CDS
 * entity and replacement view down to its tables; at and below an object the same source lists
 * under `except` they no longer apply. Anything that cannot be told, such as
 * what a table function reads, is refused while such a rule is in force.
 *
 * Hidden fields of a table the call names are returned for the caller to
 * leave out. Behind a view they cannot be told apart from its other columns,
 * so such a view is refused.
 */
export async function checkRead(
  catalog: () => Catalog,
  rules: EffectiveRules,
  tables: ExtractedTables | undefined,
  system: string,
): Promise<ReadCheck> {
  const hidden = new Map<string, string[]>();
  if (!tables || !hasReadRules(rules)) return { hidden };
  if ('error' in tables) {
    return {
      hidden,
      refusal:
        `This query cannot be checked against the table rules for system "${system}", so it is not run: ${tables.error}. ` +
        'Name every table plainly after FROM or JOIN.',
    };
  }
  const named = tables.tables.map((name) => name.toUpperCase());
  const refused = (root: string, reason: string) => `${root} may not be read on system "${system}": ${reason}.`;

  // A list of names is settled by the name alone, so a system with nothing else is never asked.
  for (const name of named) {
    for (const list of rules.tables.allow) {
      if (namesOnly(list.selectors) && !list.selectors.some((selector) => matchesPattern(name, selector.pattern))) {
        return { hidden, refusal: refused(name, onlyAllows(list)) };
      }
    }
  }
  const byDictionary = rules.tables.allow.filter((list) => !namesOnly(list.selectors));
  // The sources whose deny lists or field rules a read has to pass.
  const sources = [...new Set([...rules.tables.deny, ...fieldRules(rules)].map((rule) => rule.source))];
  if (byDictionary.length === 0 && sources.length === 0) return { hidden };

  const dictionary = new Dictionary(catalog());
  const visited = new Set<string>();

  const visit = async (name: string, trail: string[], exemptAbove: ReadonlySet<RuleSource>): Promise<void> => {
    const current = await dictionary.node(name);
    const path = [...trail, name];
    const behind = path.length > 1 ? `it reads ${name} (${path.join(' -> ')})` : undefined;

    if (!behind) {
      const allowed = await Promise.all(byDictionary.map((list) => dictionary.match(current, list.selectors)));
      const failed = byDictionary.find((_, index) => !allowed[index]);
      if (failed) throw new Refusal(onlyAllows(failed));
    }

    const exempt = new Set(exemptAbove);
    const exceptions = rules.tables.except.filter((list) => !exempt.has(list.source));
    const excepted = await Promise.all(exceptions.map((list) => dictionary.match(current, list.selectors)));
    for (const [index, list] of exceptions.entries()) if (excepted[index]) exempt.add(list.source);
    const open = sources.filter((source) => !exempt.has(source));
    if (open.length === 0) return;
    // Named, a table's hidden fields are left out; behind a view they refuse it, so the two are visited apart.
    const key = `${name}|${open.join(',')}|${behind ? 'behind' : 'named'}`;
    if (visited.has(key)) return;
    visited.add(key);

    if (current.kind === 'unreadable') {
      const whose = `the rules of ${describeSource(open[0])}`;
      throw new Refusal(
        behind
          ? `${behind}, which cannot be checked against ${whose}: ${current.error}`
          : `${current.error}, so it cannot be checked against ${whose}`,
      );
    }

    const denying = rules.tables.deny.filter((list) => !exempt.has(list.source));
    const denied = await Promise.all(denying.map((list) => dictionary.match(current, list.selectors)));
    for (const [index, list] of denying.entries()) {
      const hit = denied[index];
      const by = describeSource(list.source);
      const through = exceptionsOf(rules, list.source);
      if (hit?.selector.kind === 'name')
        throw new Refusal(`${behind ? `${behind}, which ${by} denies` : `${by} denies it`}${through}`);
      if (hit) {
        throw new Refusal(
          `${behind ? `${behind}, and ` : ''}${by} denies ${DENIED[hit.selector.kind]} ${hit.value}${through}`,
        );
      }
    }
    // A package that cannot be told must not pass a list that goes by package.
    const byPackage = denying.find((list) =>
      list.selectors.some((selector) => selector.kind === 'package' || selector.kind === 'component'),
    );
    if (byPackage && (await dictionary.value(current, 'package')) === undefined) {
      throw new Refusal(
        `${behind ? `${behind}, whose` : 'its'} package cannot be told, and ` +
          `${describeSource(byPackage.source)} denies by package or application component`,
      );
    }

    const inForce = fieldRules(rules).filter((rule) => !exempt.has(rule.source));
    if (current.kind !== 'table') {
      // A field rule only works on a table, and one that names something else must not pass for a restriction.
      const names = inForce.length > 0 ? await dictionary.names(current) : [];
      for (const rule of inForce) {
        const stray = rule.selectors.find((selector) => selector.kind === 'field' && names.includes(tableOf(selector)));
        if (!stray) continue;
        throw new Refusal(
          `${behind ? `${behind}, for which` : 'for it'} ${describeSource(rule.source)} has the field rule ${formatSelector(stray)}, ` +
            `and field rules only work on tables, which ${behind ? name : 'it'} is not; name the fields of the tables it reads instead`,
        );
      }
    } else if (inForce.length > 0) {
      const { fields, source } = hiddenFieldsOf(name, await dictionary.catalog.fields(name), inForce);
      // Behind its own replacement view a table's hidden fields are the ones the call already leaves out.
      if (source && behind && name !== path[0]) {
        const [what, from] = fields.length === 1 ? ['field', 'it'] : ['fields', 'them'];
        throw new Refusal(
          `${behind}, whose ${what} ${nameFields(fields)} ${fields.length === 1 ? 'is' : 'are'} hidden by ${describeSource(source)}, ` +
            `and which columns of ${path[0]} come from ${from} cannot be told; read ${name} directly`,
        );
      }
      if (source && !behind) hidden.set(name, fields);
    }

    const children = await dictionary.reads(current);
    await Promise.all(children.map((child) => visit(child, path, exempt)));
  };

  // One name after the other, so that the refusal of a query names its first table that fails, every time.
  for (const name of named) {
    try {
      // oxlint-disable-next-line no-await-in-loop -- see above; the lookups below one name still run together
      await visit(name, [], new Set());
    } catch (error) {
      if (error instanceof Refusal) return { hidden, refusal: refused(name, error.message) };
      const reason = error instanceof Error ? error.message : String(error);
      return {
        hidden,
        refusal: `What ${name} reads cannot be checked against the rules for system "${system}", so it is not read: ${reason}.`,
      };
    }
  }
  return { hidden };
}

async function loadNode(catalog: Catalog, name: string): Promise<DataNode> {
  const entry = await catalog.entry(name);
  if (entry && TABLE_CLASSES.has(entry.tableClass)) {
    return {
      kind: 'table',
      name,
      deliveryClass: entry.deliveryClass,
      replacement: entry.replacement || undefined,
      object: { type: 'TABL', name },
    };
  }
  if (entry && entry.tableClass !== 'VIEW') {
    return {
      kind: 'unreadable',
      name,
      error: `it is not a table or view (dictionary class ${entry.tableClass})`,
      object: { type: 'TABL', name },
    };
  }
  // The data definition behind a CDS entity, or behind the SQL view of one.
  const ddlName = await catalog.ddlName(name);
  if (entry) {
    const bases = await catalog.viewBases(name);
    if (bases.length > 0) {
      return { kind: 'view', name, bases, object: ddlName ? { type: 'DDLS', name: ddlName } : { type: 'VIEW', name } };
    }
  }

  const ddl = ddlName ?? name;
  const source = await catalog.ddlSource(ddl);
  if (source === undefined) {
    return { kind: 'unreadable', name, error: 'it is neither a table, a view nor a CDS entity on this system' };
  }
  const object = { type: 'DDLS', name: ddl } as const;
  const parsed = parseCdsSource(source);
  if ('error' in parsed) return { kind: 'unreadable', name, error: parsed.error, object };

  // An extension can add fields and associations of its own.
  const extensions = await catalog.extensions(ddl);
  const definition: CdsDefinition = { ...parsed, associations: new Map(parsed.associations), paths: [...parsed.paths] };
  for (const extension of extensions) {
    // oxlint-disable-next-line no-await-in-loop -- extensions are rare, and each is cached
    const text = await catalog.ddlSource(extension);
    const extra = text === undefined ? { error: 'its source could not be read' } : parseCdsSource(text);
    if ('error' in extra) {
      return { kind: 'unreadable', name, error: `its extension ${extension} cannot be read: ${extra.error}`, object };
    }
    for (const [alias, target] of extra.associations) definition.associations.set(alias, target);
    definition.paths.push(...extra.paths);
    definition.sources = [...new Set([...definition.sources, ...extra.sources])];
    definition.aliases = [...new Set([...definition.aliases, ...extra.aliases])];
  }
  return { kind: 'cds', name, definition, object };
}

type FieldRule = FieldList & { list: 'hide' | 'allow' };

/** The hide and allow lists for fields, each marked with which of the two it is. */
function fieldRules(rules: EffectiveRules): FieldRule[] {
  return [
    ...rules.hiddenFields.map((rule) => ({ ...rule, list: 'hide' as const })),
    ...rules.allowedFields.map((rule) => ({ ...rule, list: 'allow' as const })),
  ];
}

/**
 * The fields of a table that stay out of a result, and the source of the first rule that keeps one out.
 * A hide list keeps out what it matches. An allow list keeps out what it does not match, but only of
 * the tables it names, and where several name a table a field has to be on each of them.
 */
function hiddenFieldsOf(
  table: string,
  fields: FieldInfo[],
  rules: FieldRule[],
): { fields: string[]; source?: RuleSource } {
  const checks = rules.flatMap((rule) => {
    if (rule.list === 'hide') {
      return {
        source: rule.source,
        hides: (field: FieldInfo) =>
          rule.selectors.some((selector) =>
            selector.kind === 'field'
              ? matchesPattern(`${table}-${field.name}`, selector.pattern)
              : field.dataElement !== '' && matchesPattern(field.dataElement, selector.pattern),
          ),
      };
    }
    const own = rule.selectors.filter((selector) => tableOf(selector) === table);
    if (own.length === 0) return [];
    return {
      source: rule.source,
      hides: (field: FieldInfo) => !own.some((selector) => matchesPattern(`${table}-${field.name}`, selector.pattern)),
    };
  });
  const hidden = fields.filter((field) => checks.some((check) => check.hides(field)));
  return {
    fields: hidden.map((field) => field.name),
    source: hidden[0] && checks.find((check) => check.hides(hidden[0]))?.source,
  };
}

/** Field names for a message; a table limited to a few fields has too many hidden ones to spell out. */
export function nameFields(fields: string[]): string {
  const shown = 8;
  return fields.length <= shown
    ? fields.join(', ')
    : `${fields.slice(0, shown).join(', ')} and ${fields.length - shown} more`;
}

/**
 * Why a query may not run with these fields hidden. A query is refused when it
 * selects every column or names a hidden field anywhere, since which table a
 * column comes from cannot always be told; a field of the same name in
 * another table is refused with it.
 */
export function hiddenFieldRefusal(query: string, hidden: Map<string, string[]>, system: string): string | undefined {
  if (hidden.size === 0) return undefined;
  const names = new Set([...hidden.values()].flat());
  const tokens = tokenizeSql(query);
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    const previous = tokens[i - 1] ?? '';
    if (
      token === '*' &&
      (['SELECT', 'SINGLE', 'DISTINCT', 'FIELDS', ','].includes(previous) || previous.endsWith('~'))
    ) {
      return (
        `This query may not run on system "${system}": it selects every column of a table with hidden fields ` +
        `(${[...hidden].map(([table, fields]) => `${table}: ${nameFields(fields)}`).join('; ')}). List the columns it needs instead.`
      );
    }
    const field = token.slice(token.lastIndexOf('~') + 1);
    if (names.has(field)) {
      return `This query may not run on system "${system}": it uses ${field}, which the rules hide. Leave it out.`;
    }
  }
  return undefined;
}

/** The columns a GetTableContents call may select from a table with hidden fields. */
export async function readPlan(catalog: Catalog, table: string, hidden: string[]): Promise<ReadPlan> {
  const fields = await catalog.fields(table);
  const skip = new Set(hidden);
  return { columns: fields.map((field) => field.name).filter((name) => !skip.has(name)), hidden };
}

/** One object a read passes through, for `policy explain`. */
export interface ReadNode {
  name: string;
  /** What it is, with its delivery class, package and application component where it has them. */
  what: string;
  /** The entries of the rules it matches, such as `deny class:A (the configuration)`. */
  marks: string[];
  children: ReadNode[];
}

const KIND_WORDS = { table: 'table', view: 'view', cds: 'CDS entity' } as const;

/**
 * Everything reading an object reads, as a tree, with what the rules say to
 * each object on its own. Whether the read as a whole may run is for
 * checkRead to say, which also knows what an exception higher up lifts.
 */
export async function describeReads(catalog: Catalog, rules: EffectiveRules, name: string): Promise<ReadNode> {
  const dictionary = new Dictionary(catalog);
  const shown = new Set<string>();
  const lists = (['allow', 'deny', 'except'] as const).flatMap((list) =>
    rules.tables[list].map((entry) => ({ list, entry })),
  );

  const describe = async (object: string): Promise<ReadNode> => {
    if (shown.has(object)) return { name: object, what: 'shown above', marks: [], children: [] };
    shown.add(object);
    try {
      const current = await dictionary.node(object);
      const [deliveryClass, devclass, component] = await Promise.all(
        (['class', 'package', 'component'] as const).map((kind) => dictionary.value(current, kind)),
      );
      const what = [
        current.kind === 'unreadable' ? current.error : KIND_WORDS[current.kind],
        ...(deliveryClass ? [`class ${deliveryClass}`] : []),
        ...(devclass ? [`package ${devclass}`] : []),
        ...(component ? [`component ${component}`] : []),
      ].join(', ');

      const matches = await Promise.all(lists.map(({ entry }) => dictionary.match(current, entry.selectors)));
      const marks = lists.flatMap(({ list, entry }, index) => {
        const match = matches[index];
        return match ? [`${list} ${formatSelector(match.selector)} (${describeSource(entry.source)})`] : [];
      });
      if (current.kind === 'table' && fieldRules(rules).length > 0) {
        const { fields } = hiddenFieldsOf(object, await dictionary.catalog.fields(object), fieldRules(rules));
        if (fields.length > 0) marks.push(`hidden fields ${nameFields(fields)}`);
      }

      const children: ReadNode[] = [];
      for (const child of await dictionary.reads(current)) {
        // oxlint-disable-next-line no-await-in-loop -- in order, so a repeated object is spelt out where it first appears
        children.push(await describe(child));
      }
      return { name: object, what, marks, children };
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      return { name: object, what: `cannot be read: ${reason}`, marks: [], children: [] };
    }
  };

  return describe(name.toUpperCase());
}

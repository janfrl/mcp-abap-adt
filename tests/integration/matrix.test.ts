import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { loadAppConfig } from '../../src/config/load.js';
import { ConnectionRegistry } from '../../src/connection/registry.js';
import { createServer } from '../../src/server.js';

/**
 * Every tool against a real system, called the ways a model calls it: the right name, the name in lower case,
 * a name in a namespace, a name nobody has, and a name of another kind.
 * Opt-in like the rest of this folder: RUN_INTEGRATION=1, and INTEGRATION_SYSTEM to pick a system.
 * Only objects SAP ships are named, so it runs on any system.
 */
const runLive = process.env.RUN_INTEGRATION === '1';
const system = process.env.INTEGRATION_SYSTEM;

const UNKNOWN = 'ZZ_NO_SUCH_OBJECT_123';

interface Answer {
  text: string;
  isError: boolean;
}

let registry: ConnectionRegistry;
let client: Client;

/** Every tool and every argument this suite has passed, for the check at its end that none was left out. */
const used = new Set<string>();

async function call(name: string, args: Record<string, unknown>): Promise<Answer> {
  used.add(name);
  for (const argument of Object.keys(args)) used.add(`${name}.${argument}`);
  try {
    const result = (await client.callTool({ name, arguments: { ...(system ? { system } : {}), ...args } })) as {
      content: Array<{ text: string }>;
      isError?: boolean;
    };
    return { text: result.content[0]?.text ?? '', isError: result.isError === true };
  } catch (error) {
    // Arguments the schema refuses come back as a protocol error with some clients and as a result with others.
    return { text: error instanceof Error ? error.message : String(error), isError: true };
  }
}

/** What no answer may hold: SAP's XML as it came, which a model reads badly and pays for. */
function expectReadable(answer: Answer) {
  expect(answer.text).not.toMatch(/<\?xml|xmlns|<exc:|<\/\w+:\w+>/u);
  expect(answer.text.trim()).not.toBe('');
}

/** An error is a sentence short enough to act on, and never an HTML page or a stack. */
function expectError(answer: Answer) {
  expect(answer.isError, answer.text).toBe(true);
  expectReadable(answer);
  expect(answer.text.length, answer.text).toBeLessThan(400);
  expect(answer.text.split(/\s+/u).length, answer.text).toBeGreaterThanOrEqual(5);
}

/** The time the database took differs from call to call. */
const stable = (text: string) => text.replace(/db time [\d.]+ ms/u, '');

// [tool, the argument that names the object, a name SAP ships, further arguments]
const READS: Array<[string, string, string, Record<string, unknown>?]> = [
  ['GetProgram', 'program_name', 'RSABAPPROGRAM'],
  ['GetClass', 'class_name', 'CL_ABAP_CHAR_UTILITIES'],
  ['GetInterface', 'interface_name', 'IF_T100_MESSAGE'],
  ['GetFunctionGroup', 'function_group', 'SPO1'],
  ['GetFunction', 'function_name', 'POPUP_TO_CONFIRM'],
  ['GetInclude', 'include_name', 'LSPO1TOP'],
  ['GetStructure', 'structure_name', 'BAPIRET2'],
  ['GetTable', 'table_name', 'T005T'],
  ['GetTypeInfo', 'type_name', 'LAND1'],
  ['GetTransaction', 'transaction_name', 'SE38'],
  ['GetPackage', 'package_name', 'SABP_CONVERT'],
  ['GetCDSView', 'cds_view_name', 'I_LANGUAGE'],
  ['GetTableContents', 'table_name', 'T005T', { max_rows: 3 }],
  ['GetWhereUsed', 'object_name', 'CL_ABAP_CHAR_UTILITIES', { object_type: 'class', max_results: 5 }],
  ['SearchObject', 'query', 'CL_ABAP_CHAR*'],
];

// Tools whose answer for an unknown name is an error. SearchObject answers "No object matches".
const UNKNOWN_IS_ERROR = READS.filter(([tool]) => tool !== 'SearchObject');

describe.skipIf(!runLive)('every tool, called the ways a model calls it', { timeout: 240_000 }, () => {
  beforeAll(async () => {
    const { AMBIENT_HOME_ENV } = await import('../setup/hermeticHome.js');
    for (const [name, value] of Object.entries(AMBIENT_HOME_ENV)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    registry = new ConnectionRegistry(await loadAppConfig());
    client = new Client({ name: 'matrix', version: '1.0.0' });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await Promise.all([client.connect(clientTransport), createServer(registry).connect(serverTransport)]);
  });

  afterAll(async () => {
    await client?.close();
    await registry?.closeAll();
  });

  describe.each(READS)('%s', (tool, parameter, name, more = {}) => {
    it('answers readably, and the same for the name in lower case', async () => {
      const upper = await call(tool, { ...more, [parameter]: name });
      expect(upper.isError, upper.text).toBe(false);
      expectReadable(upper);

      const lower = await call(tool, { ...more, [parameter]: name.toLowerCase() });
      expect(lower.isError, lower.text).toBe(false);
      expect(stable(lower.text)).toBe(stable(upper.text));
    });
  });

  it.each(UNKNOWN_IS_ERROR)('%s reports a name nobody has as an error', async (tool, parameter, _name, more = {}) => {
    expectError(await call(tool, { ...more, [parameter]: UNKNOWN }));
  });

  it('reports a behavior and a service definition nobody has as an error', async () => {
    expectError(await call('GetBehaviorDefinition', { behavior_definition_name: UNKNOWN }));
    expectError(await call('GetServiceDefinition', { service_definition_name: UNKNOWN }));
  });

  describe('a name of another kind', () => {
    it.each([
      ['GetProgram', { program_name: 'CL_ABAP_CHAR_UTILITIES' }],
      ['GetClass', { class_name: 'IF_T100_MESSAGE' }],
      ['GetTable', { table_name: 'V_T005' }],
      ['GetTypeInfo', { type_name: 'BAPIRET2' }],
      ['GetTableContents', { table_name: 'BAPIRET2', max_rows: 3 }],
    ])('%s says so', async (tool, args) => {
      expectError(await call(tool, args));
    });
  });

  describe('objects in a namespace', () => {
    // What a system holds in SAP's own namespaces differs, so the names come from its search.
    const KINDS: Array<[string, string, string]> = [
      ['CLAS/OC', 'GetClass', 'class_name'],
      ['INTF/OI', 'GetInterface', 'interface_name'],
      ['FUGR/FF', 'GetFunction', 'function_name'],
      ['FUGR/F', 'GetFunctionGroup', 'function_group'],
      ['PROG/P', 'GetProgram', 'program_name'],
      ['PROG/I', 'GetInclude', 'include_name'],
      ['TABL/DT', 'GetTable', 'table_name'],
      ['TABL/DS', 'GetStructure', 'structure_name'],
      ['DTEL/DE', 'GetTypeInfo', 'type_name'],
      ['DOMA/DD', 'GetTypeInfo', 'type_name'],
      ['TRAN/T', 'GetTransaction', 'transaction_name'],
      ['DEVC/K', 'GetPackage', 'package_name'],
    ];

    it('reads one object of every kind it finds there, in either case', async () => {
      const found = new Map<string, string>();
      for (const query of ['/UI5/*', '/IWBEP/*', '/IWFND/*']) {
        // eslint-disable-next-line no-await-in-loop
        const hits = await call('SearchObject', { query, maxResults: 400 });
        for (const match of hits.text.matchAll(/^(\S+) (\S+) \(/gmu)) {
          if (!found.has(match[1])) found.set(match[1], match[2]);
        }
      }
      // A system without these namespaces has nothing to check here; one with them has classes at least.
      if (found.size === 0) return;

      const read: string[] = [];
      for (const [kind, tool, parameter] of KINDS) {
        const name = found.get(kind);
        if (!name) continue;
        // eslint-disable-next-line no-await-in-loop
        const upper = await call(tool, { [parameter]: name });
        expect(upper.isError, `${tool} ${name}: ${upper.text}`).toBe(false);
        expectReadable(upper);
        // eslint-disable-next-line no-await-in-loop
        const lower = await call(tool, { [parameter]: name.toLowerCase() });
        expect(stable(lower.text), `${tool} ${name.toLowerCase()}`).toBe(stable(upper.text));
        read.push(kind);
      }
      expect(read.length).toBeGreaterThan(0);
    });
  });

  describe('an unknown object is not mistaken for an empty answer', () => {
    it('says that a package does not exist', async () => {
      const answer = await call('GetPackage', { package_name: UNKNOWN });
      expectError(answer);
      expect(answer.text).toContain(`No package is named ${UNKNOWN}`);
    });

    it.each(['program', 'class', 'interface', 'table', 'cds_view'])(
      'says that a %s does not exist, where its usages are asked for',
      async (objectType) => {
        const answer = await call('GetWhereUsed', { object_type: objectType, object_name: UNKNOWN });
        expectError(answer);
        expect(answer.text).toContain(`is named ${UNKNOWN}`);
      },
    );

    it('checks a class that does not exist yet, and finds what a reader cannot see', async () => {
      const source = [
        'CLASS zcl_no_such_class_123 DEFINITION PUBLIC FINAL CREATE PUBLIC.',
        '  PUBLIC SECTION.',
        '    METHODS run.',
        'ENDCLASS.',
        'CLASS zcl_no_such_class_123 IMPLEMENTATION.',
        '  METHOD run.',
        '    DATA(text) = cl_abap_char_utilities=>no_such_attribute.',
        '  ENDMETHOD.',
        'ENDCLASS.',
      ].join('\n');
      const answer = await call('CheckSyntax', { object_type: 'class', object_name: 'ZCL_NO_SUCH_CLASS_123', source });
      expect(answer.isError, answer.text).toBe(false);
      expect(answer.text).toMatch(/^ZCL_NO_SUCH_CLASS_123 does not exist yet/u);
      expect(answer.text).toMatch(/\[E\] line 7, col \d+: .*NO_SUCH_ATTRIBUTE/u);

      const clean = await call('CheckSyntax', {
        object_type: 'class',
        object_name: 'ZCL_NO_SUCH_CLASS_123',
        source: source.replace('no_such_attribute', 'cr_lf'),
      });
      expect(clean.text).toMatch(/checked as a local class[^\n]*\nNo syntax errors or warnings found\.$/u);
    });

    it('checks an interface that does not exist yet', async () => {
      const source = 'INTERFACE zif_no_such_interface_123 PUBLIC.\n  METHODS run IMPORTING value TYPE.\nENDINTERFACE.';
      const answer = await call('CheckSyntax', {
        object_type: 'interface',
        object_name: 'ZIF_NO_SUCH_INTERFACE_123',
        source,
      });
      expect(answer.isError, answer.text).toBe(false);
      expect(answer.text).toMatch(/\[E\] line 2, col \d+: /u);
    });

    it('checks a new class as a local class of a program that does not exist', async () => {
      const source =
        'REPORT zz_no_such_program_123.\nCLASS lcl_new DEFINITION.\n  PUBLIC SECTION.\n    METHODS run.\nENDCLASS.\n' +
        'CLASS lcl_new IMPLEMENTATION.\n  METHOD run.\n    DATA(x) = 1 +.\n  ENDMETHOD.\nENDCLASS.';
      const answer = await call('CheckSyntax', {
        object_type: 'program',
        object_name: 'ZZ_NO_SUCH_PROGRAM_123',
        source,
      });
      expect(answer.isError, answer.text).toBe(false);
      expect(answer.text).toMatch(/^\[E\] line 8/u);
    });
  });

  describe('what one answer has to hold for the next call', () => {
    it('names the function group in the search, and reads the module without it', async () => {
      const search = await call('SearchObject', { query: 'POPUP_TO_CONFIRM' });
      expect(search.text).toMatch(/FUGR\/FF POPUP_TO_CONFIRM \(.*function group SPO1\)/u);

      const withGroup = await call('GetFunction', { function_name: 'POPUP_TO_CONFIRM', function_group: 'SPO1' });
      const without = await call('GetFunction', { function_name: 'POPUP_TO_CONFIRM' });
      expect(without.isError, without.text).toBe(false);
      expect(without.text).toBe(withGroup.text);
    });

    it('says which of domain and data element a name is not', async () => {
      const both = await call('GetTypeInfo', { type_name: 'LAND1' });
      expect(both.text).toMatch(/^Domain LAND1/u);
      expect(both.text).toContain('Data element LAND1');

      const domainOnly = await call('GetTypeInfo', { type_name: 'BOOLE' });
      expect(domainOnly.text).toMatch(/^Domain BOOLE/u);
      expect(domainOnly.text).toContain('No data element is named BOOLE.');
    });

    it('holds the count of a package and of a where-used list in the first line, whatever the limit', async () => {
      const packageAnswer = await call('GetPackage', { package_name: 'SABP_CONVERT', max_results: 1 });
      expect(packageAnswer.text.split('\n')[0]).toMatch(/^SABP_CONVERT: \d+ objects, showing the first 1\. By type: /u);

      const usages = await call('GetWhereUsed', {
        object_type: 'class',
        object_name: 'CL_ABAP_CHAR_UTILITIES',
        max_results: 1,
      });
      expect(usages.text.split('\n')[0]).toMatch(/^\d+ usages, showing the first 1 /u);
    });
  });

  describe('queries', () => {
    it.each([
      ['a statement with a syntax error', 'SELECT land1 landx FROM t005t WHERE'],
      ['a table nobody has', `SELECT * FROM ${UNKNOWN}`],
      ['a statement that writes', "DELETE FROM t005t WHERE land1 = '??'"],
    ])('reports %s as an error', async (_label, query) => {
      expectError(await call('ExecuteQuery', { query }));
    });

    it('answers a query without rows as a result, not as an error', async () => {
      const answer = await call('ExecuteQuery', { query: "SELECT land1 FROM t005t WHERE land1 = '??'" });
      expect(answer.isError, answer.text).toBe(false);
      expect(answer.text).toContain('0 rows');
    });
  });

  describe('limits and the other arguments', () => {
    it('lists as many entries as are asked for', async () => {
      expect((await call('GetTableContents', { table_name: 'T005T', max_rows: 1 })).text).toMatch(/# 1 of \d+ rows/u);
      expect((await call('ExecuteQuery', { query: 'SELECT land1 FROM t005t', maxRows: 1 })).text).toMatch(
        /# 1 of \d+ rows/u,
      );
      expect((await call('SearchObject', { query: 'CL_ABAP*', maxResults: 1 })).text).toMatch(
        /^1 object, the limit asked for/u,
      );
      const most = await call('GetPackage', { package_name: 'SABAPDEMOS', max_results: 1000 });
      expect(most.text.split('\n')[0]).toMatch(/^SABAPDEMOS: \d+ objects/u);
      expect(most.text.split('\n').length).toBeLessThanOrEqual(1001);
    });

    it.each([
      ['GetPackage', { package_name: 'SABAPDEMOS', max_results: 0 }],
      ['GetPackage', { package_name: 'SABAPDEMOS', max_results: 5000 }],
      ['GetTableContents', { table_name: 'T005T', max_rows: 0 }],
      ['GetTableContents', { table_name: 'T005T', max_rows: 1_000_000 }],
      ['ExecuteQuery', { query: 'SELECT land1 FROM t005t', maxRows: 0 }],
      ['SearchObject', { query: 'CL_ABAP*', maxResults: 1_000_000 }],
      ['GetWhereUsed', { object_type: 'class', object_name: 'CL_ABAP_CHAR_UTILITIES', max_results: 0 }],
      ['GetWhereUsed', { object_type: 'function', object_name: 'POPUP_TO_CONFIRM' }],
      ['ExecuteQuery', { query: 'SELECT land1 FROM t005t', timeoutMs: 1 }],
      ['GetTableContents', { table_name: 'T005T', timeoutMs: 1 }],
      ['GetWhereUsed', { object_type: 'class', object_name: 'CL_ABAP_CHAR_UTILITIES', timeoutMs: 1 }],
      ['GetClass', {}],
      ['GetClass', { class_name: 123 }],
    ])('%s refuses %o before SAP is asked', async (tool, args) => {
      const answer = await call(tool, args);
      expect(answer.isError, answer.text).toBe(true);
      expect(answer.text).toMatch(/Invalid arguments/u);
    });

    it('takes a time limit', async () => {
      const query = await call('ExecuteQuery', { query: 'SELECT land1 FROM t005t', maxRows: 1, timeoutMs: 60_000 });
      const rows = await call('GetTableContents', { table_name: 'T005T', max_rows: 1, timeoutMs: 60_000 });
      const usages = await call('GetWhereUsed', {
        object_type: 'class',
        object_name: 'CL_ABAP_CHAR_UTILITIES',
        max_results: 1,
        timeoutMs: 180_000,
      });
      for (const answer of [query, rows, usages]) expect(answer.isError, answer.text).toBe(false);
    });

    it('keeps the characters of a text as they are', async () => {
      // Message texts hold what XML has to escape on the way: & < > and quotes.
      const placeholders = await call('ExecuteQuery', {
        query: "SELECT text FROM t100 WHERE sprsl = 'E' AND arbgb = '00' AND msgnr = '001'",
      });
      expect(placeholders.text).toContain('&1&2&3');
      const brackets = await call('ExecuteQuery', {
        query: "SELECT text FROM t100 WHERE sprsl = 'E' AND arbgb = '00' AND text LIKE '%<%'",
        maxRows: 3,
      });
      expect(brackets.isError, brackets.text).toBe(false);
      const umlaut = await call('ExecuteQuery', {
        query: "SELECT landx FROM t005t WHERE spras = 'D' AND landx LIKE 'Ö%'",
      });
      expect(umlaut.text).toContain('Österreich');
      for (const answer of [placeholders, brackets, umlaut])
        expect(answer.text).not.toMatch(/&(amp|lt|gt|quot|apos|#\d+);/u);

      const message = await call('CheckSyntax', {
        object_type: 'program',
        object_name: 'ZZ_NO_SUCH_PROGRAM_123',
        source: 'this is not abap at all.',
      });
      expect(message.text).toContain('"THIS"');
    });

    it('answers what systems there are and what this one runs', async () => {
      const systems = await call('ListSystems', {});
      expect(systems.isError, systems.text).toBe(false);
      expect(JSON.parse(systems.text).systems.length).toBeGreaterThan(0);

      const info = await call('GetSystemInfo', {});
      expect(info.isError, info.text).toBe(false);
      expect(info.text).toContain('SAP_BASIS');
    });

    it.skipIf(!system)('takes the name of the system in another case', async () => {
      const name = system as string;
      const other = name === name.toLowerCase() ? name.toUpperCase() : name.toLowerCase();
      const answer = await call('GetProgram', { program_name: 'RSABAPPROGRAM', system: other });
      expect(answer.isError, answer.text).toBe(false);
    });

    it('reads a behavior and a service definition, where the system ships demo ones', async () => {
      const hits = await call('SearchObject', { query: 'DEMO_*', maxResults: 1000 });
      const first = (type: string) => new RegExp(`^${type} (\\S+) `, 'mu').exec(hits.text)?.[1];
      for (const [type, tool, parameter] of [
        ['BDEF/BDO', 'GetBehaviorDefinition', 'behavior_definition_name'],
        ['SRVD/SRV', 'GetServiceDefinition', 'service_definition_name'],
      ]) {
        const name = first(type);
        if (!name) continue;
        // eslint-disable-next-line no-await-in-loop
        const answer = await call(tool, { [parameter]: name });
        expect(answer.isError, `${tool} ${name}: ${answer.text}`).toBe(false);
        expectReadable(answer);
      }
    });
  });

  it('names the systems it knows where an unknown one is asked for', async () => {
    const result = (await client.callTool({
      name: 'GetProgram',
      arguments: { program_name: 'RSABAPPROGRAM', system: 'NO_SUCH_SYSTEM' },
    })) as { content: Array<{ text: string }>; isError?: boolean };
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain('Unknown system "NO_SUCH_SYSTEM"');
  });

  // Last on purpose, and meaningful only where the whole file ran.
  // GetAtcFindings leaves a worklist behind with every call, so it is called once, in live.test.ts.
  it('has called every tool, with every argument it takes', async () => {
    const { tools } = await client.listTools();
    const missing: string[] = [];
    for (const tool of tools) {
      if (tool.name === 'GetAtcFindings') continue;
      if (!used.has(tool.name)) missing.push(tool.name);
      for (const argument of Object.keys(tool.inputSchema.properties ?? {})) {
        if (argument !== 'system' && !used.has(`${tool.name}.${argument}`)) missing.push(`${tool.name}.${argument}`);
      }
    }

    expect(missing).toEqual([]);
  });
});

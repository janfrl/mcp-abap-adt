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

async function call(name: string, args: Record<string, unknown>): Promise<Answer> {
  const result = (await client.callTool({ name, arguments: { ...(system ? { system } : {}), ...args } })) as {
    content: Array<{ text: string }>;
    isError?: boolean;
  };
  return { text: result.content[0]?.text ?? '', isError: result.isError === true };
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

    it('does not call code free of errors that SAP did not check', async () => {
      const source =
        'CLASS zcl_no_such_class_123 DEFINITION PUBLIC.\nENDCLASS.\nCLASS zcl_no_such_class_123 IMPLEMENTATION.\nENDCLASS.';
      const answer = await call('CheckSyntax', { object_type: 'class', object_name: 'ZCL_NO_SUCH_CLASS_123', source });
      expect(answer.isError, answer.text).toBe(true);
      expect(answer.text).toContain('NOT checked');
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

  it('names the systems it knows where an unknown one is asked for', async () => {
    const result = (await client.callTool({
      name: 'GetProgram',
      arguments: { program_name: 'RSABAPPROGRAM', system: 'NO_SUCH_SYSTEM' },
    })) as { content: Array<{ text: string }>; isError?: boolean };
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain('Unknown system "NO_SUCH_SYSTEM"');
  });
});

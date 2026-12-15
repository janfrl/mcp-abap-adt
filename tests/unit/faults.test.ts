import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterEach, describe, expect, it } from 'vitest';

import { createInlineProvider } from '../../src/auth/providers/inline.js';
import { ConnectionRegistry } from '../../src/connection/registry.js';
import { setLogSink } from '../../src/lib/log.js';
import { TOOL_DEFINITIONS, createServer } from '../../src/server.js';
import { fakeFetch, testSystem, type FakeResponse } from '../helpers/fakeConnection.js';
import { SAMPLE_CALLS } from '../helpers/toolCalls.js';

afterEach(() => {
  setLogSink(undefined);
});

const HTML_PAGE =
  '<!DOCTYPE html><html><head><title>Logon</title></head><body><form><input name="sap-user"/>' +
  `${'<p>Please log on</p>'.repeat(200)}</form></body></html>`;
const ADT_ERROR =
  '<?xml version="1.0" encoding="utf-8"?><exc:exception xmlns:exc="http://www.sap.com/abapxml/types/communicationframework">' +
  '<namespace id="com.sap.adt"/><type id="ExceptionNotAuthorized"/><message lang="EN">No authorization for this object.</message>' +
  '<localizedMessage lang="EN">No authorization for this object.</localizedMessage><properties/></exc:exception>';

const FAULTS: Record<string, FakeResponse | Error> = {
  '401 with a logon page': { status: 401, body: HTML_PAGE },
  '403 in plain text': { status: 403, body: 'Forbidden' },
  '403 as an ADT error': { status: 403, body: ADT_ERROR },
  '404 with an HTML page': { status: 404, body: HTML_PAGE },
  '500 with an HTML page': { status: 500, body: HTML_PAGE },
  '500 as an ADT error': { status: 500, body: ADT_ERROR },
  '503 without a body': { status: 503, body: '' },
  'a connection that fails': new TypeError('fetch failed'),
  '200 with a logon page': { status: 200, body: HTML_PAGE, headers: { 'content-type': 'text/html' } },
  '200 without a body': { status: 200, body: '' },
  '200 with text that is no XML': { status: 200, body: 'this is not what was asked for' },
};

async function callWith(fault: FakeResponse | Error, tool: string) {
  const { fetchImpl } = fakeFetch((call) => {
    // The token request is answered, so that what fails is the call itself; a refused logon fails everything.
    const refusesAll = fault instanceof Error || fault.status === 401;
    if (!refusesAll && call.headers['x-csrf-token'] === 'fetch') return { headers: { 'x-csrf-token': 'TOKEN' } };
    return fault;
  });
  const registry = new ConnectionRegistry(
    { errors: [], sources: [], systems: new Map([['dev', testSystem({ allowFreeSql: true })]]), defaultSystem: 'dev' },
    { providers: [createInlineProvider()], fetch: fetchImpl },
  );
  const client = new Client({ name: 'faults', version: '1.0.0' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await Promise.all([client.connect(clientTransport), createServer(registry).connect(serverTransport)]);
  const result = (await client.callTool({ name: tool, arguments: SAMPLE_CALLS[tool] })) as {
    content: Array<{ text: string }>;
    isError?: boolean;
  };
  await client.close();
  return { text: result.content[0]?.text ?? '', isError: result.isError === true };
}

describe('every tool against every way a system can fail', () => {
  it('has a sample call for every tool', () => {
    expect(Object.keys(SAMPLE_CALLS).toSorted()).toEqual(TOOL_DEFINITIONS.map((tool) => tool.name).toSorted());
  });

  // A tool that passes on the text of an object: for it, an answer without text is an object without source.
  const SOURCE_TOOLS = new Set([
    'GetProgram',
    'GetClass',
    'GetFunctionGroup',
    'GetFunction',
    'GetStructure',
    'GetTable',
    'GetInclude',
    'GetCDSView',
    'GetInterface',
    'GetBehaviorDefinition',
    'GetServiceDefinition',
  ]);
  /** What only a result may say. A failure worded like this is believed. */
  const READS_AS_A_RESULT = /no objects|No object matches|No usages|No syntax errors|No findings|\b0 rows\b|is named/u;

  const cases = Object.keys(FAULTS).flatMap((fault) => Object.keys(SAMPLE_CALLS).map((tool) => [fault, tool]));

  it.each(cases)('%s: %s answers in a sentence and claims no result', async (label, tool) => {
    const answer = await callWith(FAULTS[label], tool);

    expect(answer.text.trim()).not.toBe('');
    expect(answer.text).not.toMatch(/<html|<!doctype|<\?xml|<exc:/iu);
    expect(answer.text).not.toMatch(/\n\s+at \S+ \(/u);
    expect(answer.text.length, answer.text).toBeLessThanOrEqual(600);
    expect(answer.text, answer.text).not.toMatch(READS_AS_A_RESULT);

    if (label === '200 with text that is no XML') {
      // Text in a shape the server does not know is passed on or refused, never read as an empty result.
      expect(answer.isError || answer.text.includes('this is not what was asked for'), answer.text).toBe(true);
    } else if (label === '200 without a body' && SOURCE_TOOLS.has(tool)) {
      expect(answer).toEqual({ isError: false, text: '(SAP returned no text for this object: its source is empty.)' });
    } else {
      expect(answer.isError, answer.text).toBe(true);
    }
  });

  it('asks once more where a system answers a session it dropped with a logon page', async () => {
    let asked = 0;
    const { fetchImpl } = fakeFetch(() => {
      asked += 1;
      if (asked === 1) return { body: 'REPORT one.', setCookie: ['SAP_SESSIONID=abc; path=/'] };
      if (asked === 2) return { status: 200, body: HTML_PAGE, headers: { 'content-type': 'text/html' } };
      return { body: 'REPORT two.' };
    });
    const registry = new ConnectionRegistry(
      { errors: [], sources: [], systems: new Map([['dev', testSystem()]]), defaultSystem: 'dev' },
      { providers: [createInlineProvider()], fetch: fetchImpl },
    );
    const connection = registry.get('dev');

    expect((await connection.request('/sap/bc/adt/programs/programs/one/source/main')).data).toBe('REPORT one.');
    expect((await connection.request('/sap/bc/adt/programs/programs/two/source/main')).data).toBe('REPORT two.');
    expect(asked).toBe(3);
  });

  it('passes on source text that happens to hold HTML', async () => {
    const { fetchImpl } = fakeFetch(() => ({
      body: '<html><body>a page kept in a program</body></html>',
      headers: { 'content-type': 'text/plain; charset=utf-8' },
    }));
    const registry = new ConnectionRegistry(
      { errors: [], sources: [], systems: new Map([['dev', testSystem()]]), defaultSystem: 'dev' },
      { providers: [createInlineProvider()], fetch: fetchImpl },
    );

    const response = await registry.get('dev').request('/sap/bc/adt/programs/includes/zpage/source/main');

    expect(response.data).toContain('a page kept in a program');
  });
});

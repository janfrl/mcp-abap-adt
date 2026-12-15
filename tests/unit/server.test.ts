import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { LoggingMessageNotificationSchema } from '@modelcontextprotocol/sdk/types.js';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createInlineProvider } from '../../src/auth/providers/inline.js';
import { ConnectionRegistry } from '../../src/connection/registry.js';
import type { ResolvedAppConfig, ResolvedSystem } from '../../src/config/schema.js';
import { TOOL_DEFINITIONS, createServer } from '../../src/server.js';
import { logWarn, setLogSink } from '../../src/lib/log.js';
import { AuditLog } from '../../src/policy/audit.js';
import { resolveRules, type ConfigRules } from '../../src/policy/rules.js';
import { testSystem as system } from '../helpers/fakeConnection.js';

// The sink is module state that createServer sets; a test must not leave a
// closed server's sink behind for the next one.
afterEach(() => {
  setLogSink(undefined);
});

async function connectClient(config: Partial<ResolvedAppConfig> & { systems: Map<string, ResolvedSystem> }) {
  const resolved: ResolvedAppConfig = { errors: [], sources: [], ...config };
  const registry = new ConnectionRegistry(resolved, {
    providers: [createInlineProvider()],
    fetch: (async () => new Response('<abap>source</abap>', { status: 200 })) as unknown as typeof globalThis.fetch,
  });

  const client = new Client({ name: 'test', version: '1.0.0' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await Promise.all([client.connect(clientTransport), createServer(registry).connect(serverTransport)]);
  return client;
}

const singleSystem = { systems: new Map([['dev', system()]]), defaultSystem: 'dev' };

describe('tool surface', () => {
  it('exposes every ADT tool plus ListSystems', async () => {
    const client = await connectClient(singleSystem);

    const { tools } = await client.listTools();
    const names = tools.map((tool) => tool.name).toSorted();

    expect(names).toEqual([...TOOL_DEFINITIONS.map((tool) => tool.name), 'ListSystems'].toSorted());
    expect(tools).toHaveLength(22);
  });

  it('annotates every tool, ListSystems included, with only the ATC tool leaving a trace', async () => {
    const client = await connectClient(singleSystem);

    const { tools } = await client.listTools();

    for (const tool of tools) {
      expect(tool.annotations, tool.name).toBeDefined();
      expect(tool.annotations?.readOnlyHint, tool.name).toBe(tool.name !== 'GetAtcFindings');
      expect(tool.annotations?.destructiveHint, tool.name).toBe(false);
    }
  });

  it('keeps the original tool names and required arguments', async () => {
    const client = await connectClient(singleSystem);

    const { tools } = await client.listTools();
    const byName = Object.fromEntries(tools.map((tool) => [tool.name, tool]));

    expect(byName.GetProgram.inputSchema.required).toEqual(['program_name']);
    // The function group may still be given, and is looked up when it is not.
    expect(byName.GetFunction.inputSchema.required).toEqual(['function_name']);
    expect(byName.GetFunction.inputSchema.properties).toHaveProperty('function_group');
    // max_rows has a default, so it must not be required.
    expect(byName.GetTableContents.inputSchema.required).toEqual(['table_name']);
  });

  it('offers an optional system argument on every ADT tool', async () => {
    const client = await connectClient(singleSystem);

    const { tools } = await client.listTools();

    for (const tool of tools) {
      if (tool.name === 'ListSystems') continue;
      const properties = tool.inputSchema.properties as Record<string, unknown> | undefined;
      expect(properties, `${tool.name} has no properties`).toHaveProperty('system');
      expect(tool.inputSchema.required ?? []).not.toContain('system');
    }
  });

  it('leaves out of the tool list what tells a model nothing', async () => {
    const client = await connectClient(singleSystem);

    const { tools } = await client.listTools();

    for (const tool of tools) {
      expect(tool.inputSchema, tool.name).not.toHaveProperty('$schema');
      expect(tool, tool.name).not.toHaveProperty('execution');
      // What kind of call it is stays: a client decides by it whether to ask the user first.
      expect(tool.annotations?.readOnlyHint, tool.name).toBe(tool.name !== 'GetAtcFindings');
    }
  });

  it('names the systems once, when the client connects', async () => {
    const client = await connectClient({
      systems: new Map([
        ['dev', system()],
        ['qas', system()],
      ]),
      defaultSystem: 'dev',
    });

    expect(client.getInstructions()).toBe(
      'SAP systems: dev (default), qas. ListSystems shows what each one restricts.',
    );
  });
});

describe('tool calls', () => {
  it('routes a call to the default system', async () => {
    const client = await connectClient(singleSystem);

    const result = await client.callTool({
      name: 'GetProgram',
      arguments: { program_name: 'RSABAPPROGRAM' },
    });

    expect(result.isError).toBe(false);
    expect(result.content).toEqual([{ type: 'text', text: '<abap>source</abap>' }]);
  });

  it('takes a name without the blanks a caller left around it', async () => {
    const paths: string[] = [];
    const registry = new ConnectionRegistry(
      { errors: [], sources: [], ...singleSystem },
      {
        providers: [createInlineProvider()],
        fetch: (async (input: unknown) => {
          paths.push(new URL(String((input as { url?: string }).url ?? input)).pathname);
          return new Response('<abap>source</abap>', { status: 200 });
        }) as unknown as typeof globalThis.fetch,
      },
    );
    const client = new Client({ name: 'test', version: '1.0.0' });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await Promise.all([client.connect(clientTransport), createServer(registry).connect(serverTransport)]);

    await client.callTool({ name: 'GetClass', arguments: { class_name: ' ZCL_X\n' } });

    expect(paths).toContain('/sap/bc/adt/oo/classes/ZCL_X/source/main');
  });

  it('reports an unknown system as a readable tool error', async () => {
    const client = await connectClient(singleSystem);

    const result = await client.callTool({
      name: 'GetProgram',
      arguments: { program_name: 'RSABAPPROGRAM', system: 'nope' },
    });

    expect(result.isError).toBe(true);
    const text = (result.content as Array<{ text: string }>)[0].text;
    expect(text).toContain('Unknown system "nope"');
    expect(text).toContain('Configured systems: dev');
  });

  it('rejects a missing required argument', async () => {
    const client = await connectClient(singleSystem);

    const result = await client.callTool({ name: 'GetProgram', arguments: {} });

    expect(result.isError).toBe(true);
  });
});

describe('ExecuteQuery over the protocol', () => {
  const twoRows =
    '<dataPreview:tableData xmlns:dataPreview="http://www.sap.com/adt/dataPreview">' +
    '<dataPreview:columns><dataPreview:metadata dataPreview:name="MANDT"/><dataPreview:dataSet>' +
    '<dataPreview:data>000</dataPreview:data><dataPreview:data>100</dataPreview:data>' +
    '</dataPreview:dataSet></dataPreview:columns></dataPreview:tableData>';

  async function client() {
    const registry = new ConnectionRegistry(
      { systems: new Map([['dev', system()]]), defaultSystem: 'dev', errors: [], sources: [] },
      {
        providers: [createInlineProvider()],
        // ExecuteQuery posts, so the connection primes a CSRF token first.
        fetch: (async () =>
          new Response(twoRows, {
            status: 200,
            headers: { 'x-csrf-token': 'TEST-TOKEN' },
          })) as unknown as typeof globalThis.fetch,
      },
    );
    const mcp = new Client({ name: 'test', version: '1.0.0' });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await Promise.all([mcp.connect(a), createServer(registry).connect(b)]);
    return mcp;
  }

  it('returns CSV rather than the ADT XML', async () => {
    const result = await (
      await client()
    ).callTool({
      name: 'ExecuteQuery',
      arguments: { query: 'SELECT mandt FROM t000' },
    });

    expect(result.isError).toBe(false);
    expect((result.content as Array<{ text: string }>)[0].text).toBe(['# 2 rows', 'MANDT', '000', '100'].join('\n'));
  });

  it('requires a query', async () => {
    const result = await (await client()).callTool({ name: 'ExecuteQuery', arguments: {} });

    expect(result.isError).toBe(true);
  });

  it.each([
    ['above the cap', 99_999],
    ['below one', 0],
  ])('rejects maxRows %s before the handler runs', async (_label, maxRows) => {
    const result = await (
      await client()
    ).callTool({
      name: 'ExecuteQuery',
      arguments: { query: 'SELECT mandt FROM t000', maxRows },
    });

    expect(result.isError).toBe(true);
  });

  it('caps GetTableContents the same way', async () => {
    const result = await (
      await client()
    ).callTool({
      name: 'GetTableContents',
      arguments: { table_name: 'T000', max_rows: 99_999 },
    });

    expect(result.isError).toBe(true);
  });
});

/** Collects notifications/message the server pushes to the client. */
async function clientCollectingLogs() {
  const client = await connectClient(singleSystem);
  const seen: Array<{ level: string; data: unknown; logger?: string }> = [];
  client.setNotificationHandler(LoggingMessageNotificationSchema, (notification) => {
    seen.push(notification.params);
  });
  return { client, seen };
}

describe('logging over the protocol', () => {
  it('advertises the logging capability, so clients may set a level', async () => {
    const client = await connectClient(singleSystem);

    expect(client.getServerCapabilities()?.logging).toBeDefined();
  });

  it('accepts logging/setLevel', async () => {
    const client = await connectClient(singleSystem);

    await expect(client.setLoggingLevel('debug')).resolves.toBeDefined();
  });

  it('delivers a warning to the client rather than only to stderr', async () => {
    const { seen } = await clientCollectingLogs();

    logWarn('the session was replaced');
    await vi.waitFor(() => expect(seen).toHaveLength(1));

    expect(seen[0]).toMatchObject({ level: 'warning', logger: 'mcp-abap-adt', data: 'the session was replaced' });
  });

  it('honours the level the client asked for', async () => {
    const { client, seen } = await clientCollectingLogs();
    // "error" outranks "warning", so a warning must not be delivered.
    await client.setLoggingLevel('error');

    logWarn('should be filtered out');
    await new Promise((resolve) => setTimeout(resolve, 50));

    expect(seen).toEqual([]);
  });
});

describe('ListSystems', () => {
  it('describes the systems without revealing credentials', async () => {
    const client = await connectClient({
      systems: new Map([
        ['dev', system({ password: 'top-secret' })],
        ['prd', system({ url: 'https://prd.example.com', password: 'other-secret' })],
      ]),
      defaultSystem: 'dev',
    });

    const result = await client.callTool({ name: 'ListSystems', arguments: {} });
    const text = (result.content as Array<{ text: string }>)[0].text;
    const payload = JSON.parse(text) as {
      defaultSystem: string;
      systems: Array<{ name: string; isDefault: boolean; credentialSource: string }>;
    };

    expect(payload.defaultSystem).toBe('dev');
    expect(payload.systems.map((entry) => entry.name)).toEqual(['dev', 'prd']);
    expect(payload.systems[0]).toMatchObject({ isDefault: true, credentialSource: 'inline' });
    expect(text).not.toContain('top-secret');
    expect(text).not.toContain('DEVELOPER');
  });

  it('still answers when the configuration is broken', async () => {
    const client = await connectClient({
      systems: new Map(),
      errors: [{ scope: 'global', message: 'No SAP system is configured.' }],
    });

    const { tools } = await client.listTools();
    expect(tools).toHaveLength(22);

    const result = await client.callTool({ name: 'ListSystems', arguments: {} });
    expect((result.content as Array<{ text: string }>)[0].text).toContain('No SAP system is configured.');
  });
});

function restricted(name: string, overrides: Partial<ResolvedSystem>, config: ConfigRules = {}): ResolvedSystem {
  const resolved = { ...system(), ...overrides };
  return { ...resolved, rules: resolveRules(name, resolved, config) };
}

async function connectRestricted(
  systems: Record<string, ResolvedSystem>,
  audit = new AuditLog({ enabled: false, dir: '', required: false }),
  body = '<abap>source</abap>',
) {
  const registry = new ConnectionRegistry(
    { errors: [], sources: [], systems: new Map(Object.entries(systems)), defaultSystem: Object.keys(systems)[0] },
    {
      providers: [createInlineProvider()],
      fetch: (async () => new Response(body, { status: 200 })) as unknown as typeof globalThis.fetch,
    },
  );
  const client = new Client({ name: 'test', version: '1.0.0' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await Promise.all([client.connect(clientTransport), createServer(registry, { audit }).connect(serverTransport)]);
  return client;
}

function textOf(result: unknown): string {
  return (result as { content: Array<{ text: string }> }).content[0].text;
}

describe('rules over the protocol', () => {
  let auditDir: string;

  beforeEach(async () => {
    auditDir = await mkdtemp(join(tmpdir(), 'mcp-abap-adt-audit-'));
  });

  afterEach(async () => {
    await rm(auditDir, { recursive: true, force: true });
  });

  it('does not offer a tool that no system may use', async () => {
    const client = await connectRestricted({
      dev: restricted('dev', { tools: { deny: ['ExecuteQuery'] } }),
      qas: restricted('qas', { allowFreeSql: false }),
    });

    const names = (await client.listTools()).tools.map((tool) => tool.name);
    expect(names).not.toContain('ExecuteQuery');
    expect(names).toContain('GetTableContents');
    expect(names).toContain('ListSystems');
  });

  it('offers only ListSystems when every system is blocked', async () => {
    const client = await connectRestricted({ prd: restricted('prd', { role: 'production' }) });

    expect((await client.listTools()).tools.map((tool) => tool.name)).toEqual(['ListSystems']);
    const listed = JSON.parse(textOf(await client.callTool({ name: 'ListSystems', arguments: {} })));
    expect(listed.systems[0]).toMatchObject({ role: 'production', blocked: expect.stringMatching(/production/) });
  });

  it('refuses a tool on the system that disables it, and runs it on another', async () => {
    const client = await connectRestricted({
      dev: restricted('dev', {}),
      qas: restricted('qas', { tools: { deny: ['GetProgram'] } }),
    });

    const refused = await client.callTool({ name: 'GetProgram', arguments: { program_name: 'ZFOO', system: 'qas' } });
    expect(refused.isError).toBe(true);
    expect(textOf(refused)).toBe('Error: GetProgram is switched off for system "qas" by the configuration.');
    const allowed = await client.callTool({ name: 'GetProgram', arguments: { program_name: 'ZFOO', system: 'dev' } });
    expect(allowed.isError).toBe(false);
  });

  it('applies the rules of a system whose name is written in another case', async () => {
    const client = await connectRestricted({
      dev: restricted('dev', {}),
      qas: restricted('qas', { tools: { deny: ['GetProgram'] } }),
    });

    const refused = await client.callTool({ name: 'GetProgram', arguments: { program_name: 'ZFOO', system: ' QAS ' } });

    expect(refused.isError).toBe(true);
    expect(textOf(refused)).toBe('Error: GetProgram is switched off for system "qas" by the configuration.');
  });

  it('checks the table that is read, whatever blanks and case it is named with', async () => {
    const client = await connectRestricted({ dev: restricted('dev', { tables: { allow: ['S*'] } }) });

    const denied = await client.callTool({ name: 'GetTableContents', arguments: { table_name: ' usr02\n' } });
    expect(denied.isError).toBe(true);
    expect(textOf(denied)).toMatch(/USR02/iu);

    const allowed = await client.callTool({ name: 'GetTableContents', arguments: { table_name: ' sflight ' } });
    // Past the rules: what stops it is the stand-in for SAP, which hands out no token.
    expect(textOf(allowed)).toContain('CSRF token');
  });

  it('checks every table a query reads, and refuses a query it cannot read', async () => {
    const client = await connectRestricted({ dev: restricted('dev', { tables: { allow: ['S*'] } }) });

    const joined = await client.callTool({
      name: 'ExecuteQuery',
      arguments: { query: 'SELECT * FROM scarr AS a INNER JOIN usr02 AS b ON a~carrid = b~bname' },
    });
    expect(textOf(joined)).toMatch(/USR02 may not be read on system "dev"/);
    const path = await client.callTool({
      name: 'ExecuteQuery',
      arguments: { query: String.raw`SELECT \_carrier-carrname FROM sflight` },
    });
    expect(textOf(path)).toMatch(/cannot be checked against the table rules/);
    const table = await client.callTool({ name: 'GetTableContents', arguments: { table_name: 'usr02' } });
    expect(textOf(table)).toMatch(/only allows S\*/);
  });

  it('records allowed and refused calls in the audit log, without query text', async () => {
    const client = await connectRestricted(
      { dev: restricted('dev', { tables: { allow: ['T*'] } }) },
      new AuditLog({ enabled: true, dir: auditDir, required: false }),
    );

    await client.callTool({ name: 'GetProgram', arguments: { program_name: 'ZFOO' } });
    await client.callTool({
      name: 'ExecuteQuery',
      arguments: { query: "SELECT * FROM usr02 WHERE bname = 'SOMEONE'" },
    });

    const [file] = await readdir(auditDir);
    const text = await readFile(join(auditDir, file), 'utf8');
    expect(text).not.toContain('SOMEONE');
    const entries = text
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line));
    expect(entries).toMatchObject([
      { tool: 'GetProgram', system: 'dev', decision: 'allowed', subject: { program_name: 'ZFOO' } },
      { tool: 'ExecuteQuery', system: 'dev', decision: 'refused', subject: { tables: ['USR02'] } },
    ]);
  });

  it('records a call as refused when the system default check variant may not run', async () => {
    const client = await connectRestricted(
      { dev: restricted('dev', { atcVariants: { deny: ['ZSYSTEM_DEFAULT'] } }) },
      new AuditLog({ enabled: true, dir: auditDir, required: false }),
      '<atc:customizing xmlns:atc="http://www.sap.com/adt/atc"><properties>' +
        '<property name="systemCheckVariant" value="ZSYSTEM_DEFAULT"/></properties></atc:customizing>',
    );

    const result = await client.callTool({
      name: 'GetAtcFindings',
      arguments: { object_type: 'program', object_name: 'ZFOO' },
    });

    expect(textOf(result)).toContain('The system default ZSYSTEM_DEFAULT is not allowed.');
    const [file] = await readdir(auditDir);
    expect(JSON.parse(await readFile(join(auditDir, file), 'utf8'))).toMatchObject({
      tool: 'GetAtcFindings',
      decision: 'refused',
      reason: expect.stringContaining('ZSYSTEM_DEFAULT'),
    });
  });

  it('refuses every call when a required audit log cannot be written', async () => {
    const blocker = join(auditDir, 'file');
    await writeFile(blocker, '', 'utf8');
    const client = await connectRestricted(
      { dev: restricted('dev', {}) },
      new AuditLog({ enabled: true, dir: blocker, required: true }),
    );

    const result = await client.callTool({ name: 'GetProgram', arguments: { program_name: 'ZFOO' } });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toMatch(/requires an audit log/);
  });
});

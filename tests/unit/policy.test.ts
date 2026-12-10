import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { loadAppConfig } from '../../src/config/load.js';
import {
  PolicySystemSchema,
  RulesSchema,
  TeamPolicySchema,
  type EffectiveRules,
  type ResolvedSystem,
  type TeamPolicy,
} from '../../src/config/schema.js';
import { AuditLog, auditSubject } from '../../src/policy/audit.js';
import type { Catalog } from '../../src/policy/catalog.js';
import { checkRead } from '../../src/policy/dataGuard.js';
import {
  allowedAtcVariants,
  atcVariantRefusal,
  resolveRules,
  toolRefusal,
  type ConfigRules,
} from '../../src/policy/rules.js';
import { extractTables } from '../../src/policy/sqlTables.js';
import { TOOL_NAMES } from '../../src/policy/tools.js';
import { TOOL_DEFINITIONS } from '../../src/server.js';
import { testSystem } from '../helpers/fakeConnection.js';

function policy(input: Record<string, unknown>, name = 'team'): TeamPolicy {
  const { systems = {}, ...section } = input as { systems?: Record<string, unknown> };
  return {
    ...TeamPolicySchema.parse(section),
    name,
    systems: Object.fromEntries(Object.entries(systems).map(([key, entry]) => [key, PolicySystemSchema.parse(entry)])),
  };
}

/** A dictionary in which every name is a table, which is all the rules of these tests need to know. */
const TABLES_ONLY: Catalog = {
  entry: async () => ({ tableClass: 'TRANSP', deliveryClass: 'A' }),
  viewBases: async () => [],
  ddlName: async () => undefined,
  ddlObjects: async () => [],
  ddlSource: async () => undefined,
  extensions: async () => [],
  packageOf: async () => 'ZTEST',
  componentOf: async () => undefined,
  fields: async () => [],
};

async function tableRefusal(rules: EffectiveRules, table: string, system: string) {
  return (await checkRead(() => TABLES_ONLY, rules, { tables: [table] }, system)).refusal;
}

function rulesOf(
  system: Partial<ResolvedSystem>,
  config: ConfigRules = {},
  team: TeamPolicy | TeamPolicy[] = [],
  name = 'dev',
) {
  return resolveRules(name, { ...testSystem(), ...system }, config, [team].flat());
}

describe('tool names', () => {
  it('match the tools the server registers', () => {
    expect([...TOOL_NAMES].toSorted()).toEqual(TOOL_DEFINITIONS.map((tool) => tool.name).toSorted());
  });
});

describe('extractTables', () => {
  it.each([
    ['SELECT carrid FROM sflight', ['SFLIGHT']],
    ["SELECT * FROM /abc/tab WHERE x = 'FROM usr02'", ['/ABC/TAB']],
    ['SELECT a~carrid FROM scarr AS a INNER JOIN spfli AS b ON a~carrid = b~carrid', ['SCARR', 'SPFLI']],
    ['SELECT * FROM ( scarr AS a LEFT OUTER JOIN spfli AS b ON a~carrid = b~carrid )', ['SCARR', 'SPFLI']],
    ['SELECT * FROM sflight WHERE carrid IN ( SELECT carrid FROM scarr )', ['SFLIGHT', 'SCARR']],
    ['WITH +c AS ( SELECT carrid FROM scarr ) SELECT * FROM +c', ['SCARR']],
    ['SELECT * FROM zcds( p_date = @sy-datum )', ['ZCDS']],
    ['SELECT * FROM t000 " FROM usr02\n', ['T000']],
    ['* FROM usr02\nSELECT * FROM t000', ['T000']],
  ])('reads %s', (sql, tables) => {
    expect(extractTables(sql)).toEqual({ tables });
  });

  it.each([
    ['SELECT \\_carrier-carrname FROM zi_flight', /association path/],
    ['SELECT * FROM scarr, spfli', /commas/],
    ['SELECT 1', /no FROM/],
    ['SELECT * FROM @itab AS x', /not a table name/],
  ])('refuses to guess for %s', (sql, error) => {
    const result = extractTables(sql);
    expect('error' in result && result.error).toMatch(error);
  });
});

describe('resolveRules', () => {
  it('leaves a system without rules unrestricted', () => {
    const rules = rulesOf({});
    expect(rules.blocked).toBeUndefined();
    expect(toolRefusal(rules, 'ExecuteQuery', 'dev')).toBeUndefined();
  });

  it('blocks production unless the configuration opens it', () => {
    expect(rulesOf({ role: 'production' }).blocked).toMatch(/production systems are blocked/);
    expect(rulesOf({ role: 'production' }, { roles: { production: { blocked: false } } }).blocked).toBeUndefined();
    // The most specific level decides, so one production system can be opened on its own.
    expect(
      rulesOf({ role: 'production', blocked: false }, { roles: { production: { blocked: true } } }).blocked,
    ).toBeUndefined();
  });

  it('adds up deny lists and requires every allow list', () => {
    const rules = rulesOf(
      { tools: { deny: ['GetTableContents'] } },
      { rules: { tools: { allow: ['GetProgram', 'GetTableContents', 'ExecuteQuery'] } } },
    );
    expect(Object.keys(rules.disabledTools).toSorted()).toEqual(
      TOOL_NAMES.filter((tool) => tool !== 'GetProgram' && tool !== 'ExecuteQuery').toSorted(),
    );
  });

  it('treats free SQL switched off as ExecuteQuery switched off', () => {
    expect(rulesOf({ allowFreeSql: false }).disabledTools.ExecuteQuery).toBe('configuration');
    const team = policy({ systems: { dev: { url: testSystem().url, allowFreeSql: false } } });
    expect(rulesOf({}, {}, team).disabledTools.ExecuteQuery).toBe('team:team');
    // For all systems or a role, tools.deny says the same; a second spelling there would only invite doubt.
    expect(RulesSchema.safeParse({ allowFreeSql: false }).success).toBe(false);
  });

  it('lets a team file tighten but never loosen', async () => {
    const team = policy({
      rules: { tools: { deny: ['ExecuteQuery'] }, tables: { deny: ['USR*'] } },
      roles: { production: { blocked: false } },
    });
    const rules = rulesOf({ role: 'production', tools: { allow: [...TOOL_NAMES] } }, {}, team);
    expect(rules.blocked).toMatch(/production systems are blocked/);
    const open = rulesOf({}, {}, team);
    expect(toolRefusal(open, 'ExecuteQuery', 'dev')).toBe(
      'ExecuteQuery is switched off for system "dev" by team file "team".',
    );
    expect(await tableRefusal(open, 'usr02', 'dev')).toMatch(/team file "team" denies it/);
  });

  it('takes the role from the team file, matched by URL and client rather than name', () => {
    const team = policy({
      systems: {
        prod: { url: 'https://SAP.example.com:44300/sap/bc', client: '100', role: 'production', blocked: true },
      },
    });
    const rules = rulesOf({ role: 'sandbox' }, { roles: { production: { blocked: false } } }, team, 'whatever');
    expect(rules.role).toBe('production');
    expect(rules.blocked).toBe('team file "team" blocks this system');
    // A local entry without a client must not slip past an entry that names one.
    expect(rulesOf({ client: undefined }, {}, team).blocked).toBe('team file "team" blocks this system');
    expect(rulesOf({ client: '200' }, {}, team).blocked).toBeUndefined();
  });

  it('applies a role of its own once it is defined, and blocks one nobody defined', () => {
    const config: ConfigRules = { roles: { vendor: { tools: { deny: ['ExecuteQuery'] } } } };
    expect(rulesOf({ role: 'vendor' }, config).disabledTools.ExecuteQuery).toBe('configuration');
    expect(rulesOf({ role: 'vendor' }, {}, policy({ roles: { vendor: { blocked: true } } })).blocked).toBe(
      'team file "team" blocks systems with role vendor',
    );
    // A misspelt production must not slip past the production block.
    expect(rulesOf({ role: 'prodution' }).blocked).toMatch(/role "prodution" is not defined/);
  });

  it('prefers the entry for the exact client, and blocks on roles that still conflict', () => {
    const host = { url: 'https://sap.example.com:44300', role: 'production' };
    const exact = policy({ systems: { host, dev: { url: host.url, client: '100', role: 'development' } } });
    expect(rulesOf({}, {}, exact).role).toBe('development');
    const conflicting = policy({ systems: { a: host, b: { ...host, role: 'qa' } } });
    expect(rulesOf({}, {}, conflicting).blocked).toMatch(/conflicting roles \(production, qa\)/);
    // Two team files disagreeing is the same mistake.
    const other = policy({ systems: { b: { ...host, role: 'qa' } } }, 'other');
    expect(rulesOf({}, {}, [policy({ systems: { a: host } }), other]).blocked).toMatch(/conflicting roles/);
  });

  it('adds up the rules of several team files, each naming itself', async () => {
    const firm = policy({ rules: { tables: { deny: ['USR*'] } } }, 'firm');
    const team = policy({ blockUnlistedSystems: true, systems: { dev: { url: 'https://other.example.com' } } });
    const rules = rulesOf({}, {}, [firm, team]);
    expect(rules.blocked).toBe(
      'team file "team" only allows the systems it lists, and https://sap.example.com:44300 client 100 is not one of them',
    );
    expect(await tableRefusal(rulesOf({}, {}, [firm]), 'USR02', 'dev')).toBe(
      'USR02 may not be read on system "dev": team file "firm" denies it.',
    );
  });

  it('blocks unlisted systems when a team file says so', () => {
    const team = policy({ blockUnlistedSystems: true, systems: { dev: { url: 'https://dev.example.com' } } });
    expect(rulesOf({}, {}, team).blocked).toMatch(/only allows the systems it lists/);
    expect(rulesOf({ url: 'https://dev.example.com' }, {}, team).blocked).toBeUndefined();
  });

  it('blocks everything when told a team file cannot be used', () => {
    const rules = resolveRules('dev', testSystem(), {}, [], 'team file "x" cannot be used');
    expect(toolRefusal(rules, 'GetProgram', 'dev')).toBe('System "dev" is blocked: team file "x" cannot be used.');
  });
});

describe('table and variant checks', () => {
  it('matches patterns case-insensitively, with * for any run of characters', async () => {
    const rules = rulesOf({ tables: { allow: ['Z*', '/ABC/*', 'T000'], deny: ['ZSECRET'] } });
    expect(await tableRefusal(rules, 'zflight', 'dev')).toBeUndefined();
    expect(await tableRefusal(rules, '/abc/x', 'dev')).toBeUndefined();
    expect(await tableRefusal(rules, 'T0001', 'dev')).toMatch(/only allows Z\*, \/ABC\/\*, T000/);
    expect(await tableRefusal(rules, 'zsecret', 'dev')).toMatch(/denies it/);
  });

  it('allows only the variants every list has in common', () => {
    const team = policy({ rules: { atcVariants: { allow: ['ZSTRICT', 'ZBASE'] } } });
    const rules = rulesOf({ atcVariants: { allow: ['zbase', 'ZOTHER'] } }, {}, team);
    expect(allowedAtcVariants(rules)).toEqual(['ZBASE']);
    expect(atcVariantRefusal(rules, 'zbase', 'dev')).toBeUndefined();
    expect(atcVariantRefusal(rules, 'ZSTRICT', 'dev')).toMatch(/Allowed: ZBASE/);
  });

  it('refuses a denied variant, whatever the allow lists say', () => {
    const team = policy({ rules: { atcVariants: { deny: ['zslow'] } } });
    const open = rulesOf({}, {}, team);
    expect(allowedAtcVariants(open)).toBeUndefined();
    expect(atcVariantRefusal(open, 'ZFAST', 'dev')).toBeUndefined();
    expect(atcVariantRefusal(open, 'ZSLOW', 'dev')).toBe(
      'Check variant ZSLOW may not run on system "dev": team file "team" denies it.',
    );

    const both = rulesOf({ atcVariants: { allow: ['ZSLOW', 'ZBASE'] } }, {}, team);
    expect(allowedAtcVariants(both)).toEqual(['ZBASE']);
    expect(atcVariantRefusal(both, 'ZSLOW', 'dev')).toMatch(/denies it\. Allowed: ZBASE/);
    const none = rulesOf({ atcVariants: { allow: ['ZSLOW'] } }, {}, team);
    expect(atcVariantRefusal(none, 'ZBASE', 'dev')).toMatch(/its allow and deny lists leave none/);
    // A bare list would be read as neither, so it is not accepted.
    expect(RulesSchema.safeParse({ atcVariants: ['ZBASE'] }).success).toBe(false);
  });
});

describe('loading rules and team files', () => {
  let dir: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'mcp-abap-adt-policy-'));
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  const DEV = { url: 'https://dev.example.com', client: '100', username: 'U', password: 'p' };

  function load(overrides: Record<string, unknown>) {
    return loadAppConfig({ cwd: dir, homeDir: dir, configDir: dir, env: {}, overrides });
  }

  async function writeTeamFile(content: unknown, name = 'team') {
    await mkdir(join(dir, '.mcp-abap-adt', 'sources'), { recursive: true });
    const text = typeof content === 'string' ? content : JSON.stringify(content);
    await writeFile(join(dir, '.mcp-abap-adt', 'sources', `${name}.json`), text, 'utf8');
  }

  it('reads rules from all levels, with lists given as comma-separated text', async () => {
    const config = await load({
      rules: { tools: { deny: 'GetTableContents, ExecuteQuery' } },
      systems: { dev: { ...DEV, role: 'qa', atcVariants: { allow: 'ZVAR' } } },
    });
    const rules = config.systems.get('dev')?.rules;
    expect(rules?.role).toBe('qa');
    expect(Object.keys(rules?.disabledTools ?? {})).toEqual(['GetTableContents', 'ExecuteQuery']);
    expect(rules && allowedAtcVariants(rules)).toEqual(['ZVAR']);
    expect(config.teamFiles?.files).toEqual([]);
    expect(config.audit).toMatchObject({ enabled: false, required: false });
  });

  it('blocks every system when the rules are invalid, instead of dropping them', async () => {
    const config = await load({ rules: { tabels: { deny: ['USR02'] } }, systems: { dev: DEV } });
    expect(config.systems.get('dev')?.rules?.blocked).toMatch(/rules in the configuration are invalid/);
    expect(config.errors.map((error) => error.message).join()).toMatch(/every system is blocked/);
  });

  it('reports a tool name that does not exist', async () => {
    const config = await load({ rules: { tools: { deny: ['ExecuteQeury'] } }, systems: { dev: DEV } });
    expect(config.errors.map((error) => error.message).join()).toMatch(/does not exist: ExecuteQeury/);
  });

  it('applies a team file and forces the audit log on', async () => {
    await writeTeamFile({
      source: 'https://example.com/team.json',
      systems: { x: { url: DEV.url, role: 'qa', keychain: true } },
      policy: { audit: true },
    });
    const config = await load({ systems: { dev: DEV } });
    expect(config.teamFiles?.files).toMatchObject([
      { name: 'team', source: 'https://example.com/team.json', systems: ['x'] },
    ]);
    // Matched by URL, so the local name "dev" does not escape the team's role.
    expect(config.systems.get('dev')?.rules?.role).toBe('qa');
    expect(config.systems.get('x')).toMatchObject({ origin: 'team-file', teamFile: 'team', keychain: true });
    expect(config.audit).toMatchObject({ enabled: true, required: true, dir: join(dir, '.mcp-abap-adt', 'audit') });
  });

  it('lets local settings override a team system, but not its rules', async () => {
    await writeTeamFile({
      systems: { dev: { url: DEV.url, client: '100', keychain: true, role: 'qa', tools: { deny: ['ExecuteQuery'] } } },
    });
    const config = await load({
      systems: { dev: { language: 'DE', role: 'sandbox', tools: { allow: ['ExecuteQuery', 'GetProgram'] } } },
    });
    const dev = config.systems.get('dev');
    expect(dev).toMatchObject({ url: DEV.url, language: 'DE', origin: 'team-file' });
    expect(dev?.rules?.role).toBe('qa');
    expect(dev?.rules?.disabledTools.ExecuteQuery).toBe('team:team');
  });

  it('takes a system defined twice from the older team file, and applies the rules of both', async () => {
    await writeTeamFile(
      { added: '2026-01-01T00:00:00.000Z', systems: { dev: { url: DEV.url, client: '100' } } },
      'b-firm',
    );
    await writeTeamFile(
      {
        added: '2026-02-01T00:00:00.000Z',
        systems: {
          dev: { url: 'https://elsewhere.example.com' },
          copy: { url: DEV.url, client: '100' },
        },
        policy: { rules: { tools: { deny: ['ExecuteQuery'] } } },
      },
      'a-team',
    );
    const config = await load({});
    expect(config.teamFiles?.files.map((file) => file.name)).toEqual(['b-firm', 'a-team']);
    expect(config.systems.get('dev')).toMatchObject({ url: DEV.url, teamFile: 'b-firm' });
    expect(config.systems.has('copy')).toBe(false);
    expect(config.systems.get('dev')?.rules?.disabledTools.ExecuteQuery).toBe('team:a-team');
    const messages = config.errors.map((error) => error.message).join('\n');
    expect(messages).toContain('Team file "a-team" defines a system "dev" as well');
    expect(messages).toContain('System "copy" in team file "a-team" has the URL and client of "dev"');
  });

  it('blocks every system when a team file is unusable', async () => {
    await writeTeamFile('{ "policy": { "rules": { "blocked": "no" } } }');
    const config = await load({ systems: { dev: DEV } });
    expect(config.teamFiles?.files[0].error).toBeDefined();
    expect(config.systems.get('dev')?.rules?.blocked).toMatch(/team file "team" cannot be used/);
  });

  it('says that "policy" has no effect in a configuration', async () => {
    const config = await load({ policy: { audit: true }, systems: { dev: DEV } });
    expect(config.errors.map((error) => error.message).join()).toMatch(/"policy" has no effect/);
  });
});

describe('audit log', () => {
  let dir: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'mcp-abap-adt-audit-'));
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('keeps names and drops source text and query text', () => {
    expect(auditSubject('CheckSyntax', { object_name: 'ZFOO', source: 'secret' })).toEqual({ object_name: 'ZFOO' });
    expect(auditSubject('ExecuteQuery', { query: "SELECT * FROM t WHERE n = 'Name'", maxRows: 5 }, ['T'])).toEqual({
      maxRows: 5,
      tables: ['T'],
    });
  });

  it('appends one JSON line per call to a file per month', async () => {
    const log = new AuditLog({ enabled: true, dir, required: false }, () => new Date('2026-10-27T10:00:00Z'));
    await log.record({ tool: 'GetProgram', system: 'dev', decision: 'allowed', subject: { program_name: 'ZFOO' } });
    await log.record({ tool: 'GetProgram', system: 'prd', decision: 'refused', reason: 'blocked', subject: {} });

    expect(await readdir(dir)).toEqual(['2026-10.jsonl']);
    const lines = (await readFile(join(dir, '2026-10.jsonl'), 'utf8'))
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line));
    expect(lines).toEqual([
      {
        time: '2026-10-27T10:00:00.000Z',
        tool: 'GetProgram',
        system: 'dev',
        decision: 'allowed',
        subject: { program_name: 'ZFOO' },
      },
      {
        time: '2026-10-27T10:00:00.000Z',
        tool: 'GetProgram',
        system: 'prd',
        decision: 'refused',
        reason: 'blocked',
        subject: {},
      },
    ]);
  });

  it('refuses when a required log cannot be written, and only warns otherwise', async () => {
    const blocker = join(dir, 'file');
    await writeFile(blocker, '', 'utf8');
    const entry = { tool: 'GetProgram', decision: 'allowed' as const, subject: {} };

    await expect(
      new AuditLog({ enabled: true, dir: join(blocker, 'audit'), required: true }).record(entry),
    ).rejects.toThrow(/requires an audit log/);
    await expect(
      new AuditLog({ enabled: true, dir: join(blocker, 'audit'), required: false }).record(entry),
    ).resolves.toBeUndefined();
  });
});

import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { config } from '../../src/cli/config.js';
import { policy } from '../../src/cli/policy.js';
import { setup } from '../../src/cli/setup.js';
import { sources } from '../../src/cli/sources.js';
import { loadAppConfig } from '../../src/config/load.js';
import type { CliIo } from '../../src/cli/storeCredentials.js';

let workDir: string;
let rcDir: string;
let teamFile: string;
let teamPath: string;

beforeEach(async () => {
  workDir = await mkdtemp(join(tmpdir(), 'mcp-abap-adt-sources-cmd-'));
  rcDir = join(workDir, 'home');
  await mkdir(rcDir);
  teamFile = join(workDir, 'team.json');
  teamPath = join(rcDir, '.mcp-abap-adt', 'sources', 'team.json');
});

afterEach(async () => {
  await rm(workDir, { recursive: true, force: true });
});

function collectingIo() {
  const out: string[] = [];
  const err: string[] = [];
  const io: CliIo = {
    line: async () => '',
    secret: async () => '',
    yesNo: async () => false,
    out: (text) => void out.push(text),
    err: (text) => void err.push(text),
  };
  return { io, out: () => out.join(''), err: () => err.join('') };
}

const TEAM = {
  defaultSystem: 'dev',
  systems: {
    dev: { url: 'https://dev.example.com', client: '100', role: 'development' },
    qas: { url: 'https://qas.example.com', client: '200', role: 'qa', tools: { deny: ['ExecuteQuery'] } },
    prd: { url: 'https://prd.example.com', client: '300', role: 'production' },
  },
  policy: {
    roles: { production: { blocked: true }, qa: { tables: { deny: ['USR*'] } } },
    audit: true,
  },
};

async function runSetup(team: unknown = TEAM) {
  await writeFile(teamFile, JSON.stringify(team), 'utf8');
  const { io, out, err } = collectingIo();
  const code = await setup({ from: teamFile, skipCredentials: true }, { io, rcDir, env: {} });
  return { code, out: out(), err: err() };
}

describe('setup --from with rules', () => {
  it('keeps the rules in the team file, and nothing in the rc file', async () => {
    const { code, out } = await runSetup();

    expect(code).toBe(0);
    expect(out).toContain(
      'rules:               rules for roles production, qa; rules for dev, qas, prd; audit log required',
    );
    expect(JSON.parse(await readFile(teamPath, 'utf8'))).toMatchObject({
      source: teamFile,
      policy: { audit: true, roles: { production: { blocked: true } } },
      systems: {
        qas: { url: 'https://qas.example.com', client: '200', role: 'qa', tools: { deny: ['ExecuteQuery'] } },
        prd: { url: 'https://prd.example.com', client: '300', role: 'production' },
      },
    });
    expect(existsSync(join(rcDir, '.mcp-abap-adtrc'))).toBe(false);
  });

  it('rejects an invalid policy section before writing anything', async () => {
    const { code, err } = await runSetup({ ...TEAM, policy: { audit: 'yes' } });

    expect(code).toBe(2);
    expect(err).toContain('The team file is invalid - policy.audit');
    expect(existsSync(teamPath)).toBe(false);
  });

  it('refuses rules outside the policy section, where they would bind nobody', async () => {
    const { code, err } = await runSetup({ ...TEAM, rules: { blocked: true } });

    expect(code).toBe(2);
    expect(err).toContain('belong under "policy"');
  });

  it('warns about a tool name that does not exist', async () => {
    const team = structuredClone(TEAM);
    team.systems.qas.tools.deny = ['ExecuteQeury'];
    const { code, out } = await runSetup(team);

    expect(code).toBe(0);
    expect(out).toMatch(/warning: +Team file "team" \(systems\.qas\) names a tool that does not exist: ExecuteQeury/u);
  });
});

describe('policy', () => {
  it('shows each system with its role, status and restrictions', async () => {
    await runSetup();
    await writeFile(join(rcDir, '.mcp-abap-adtrc'), 'roles.production.blocked=false\n', 'utf8');
    const { io, out } = collectingIo();

    expect(await policy({}, { io, rcDir, env: {} })).toBe(0);
    expect(out()).toContain('Team files    team');
    expect(out()).toContain('(required by a team file)');
    // The local opening does not lift the team's block.
    expect(out()).toMatch(/prd\s+production\s+BLOCKED: team file "team" blocks systems with role production/u);
    expect(out()).toMatch(/qas\s+qa\s+open\s+ExecuteQuery\(team\)\s+not USR\*\(team\)/u);
  });
});

describe('config with team files', () => {
  it('says when opening a system locally leaves it blocked by a team file', async () => {
    await runSetup({ ...TEAM, policy: { roles: { production: { blocked: true } } } });
    const { io, out } = collectingIo();

    expect(await config({ key: 'systems.prd.blocked', value: 'false' }, { io, rcDir })).toBe(1);
    expect(out()).toContain('But prd stays blocked: team file "team" blocks systems with role production.');
  });
});

describe('sources', () => {
  it('lists the team files with their systems and rules', async () => {
    await runSetup();
    const { io, out } = collectingIo();

    expect(await sources({}, { io, rcDir, env: {} })).toBe(0);
    expect(out()).toMatch(/team\s+\S*team\.json\s+\d{4}-\d{2}-\d{2}\s+dev, qas, prd\s+.*audit log required/u);
  });

  it('refreshes a team file from where setup got it, and names systems that need a password', async () => {
    await runSetup();
    const { added } = JSON.parse(await readFile(teamPath, 'utf8'));
    const changed: { systems: Record<string, unknown>; policy: { audit: boolean } } = structuredClone(TEAM);
    changed.policy.audit = false;
    changed.systems.sbx = { url: 'https://sbx.example.com', client: '001' };
    delete changed.systems.prd;
    await writeFile(teamFile, JSON.stringify(changed), 'utf8');
    const { io, out } = collectingIo();

    expect(await sources({ action: 'refresh' }, { io, rcDir, env: {} })).toBe(0);
    expect(out()).toContain(`Updated team file "team" from ${teamFile}`);
    expect(out()).toContain('removed:  prd');
    expect(out()).toContain('store-credentials --systems sbx');
    const written = JSON.parse(await readFile(teamPath, 'utf8'));
    expect(written.policy.audit).toBe(false);
    expect(written.added).toBe(added);
    expect(existsSync(`${teamPath}.bak`)).toBe(true);
  });

  it('says how to get a team file when there is none to refresh', async () => {
    const { io, err } = collectingIo();

    expect(await sources({ action: 'refresh' }, { io, rcDir, env: {} })).toBe(2);
    expect(err()).toContain('mcp-abap-adt setup --from');
  });

  it('cannot refresh a team file that does not say where it came from', async () => {
    await mkdir(join(rcDir, '.mcp-abap-adt', 'sources'), { recursive: true });
    await writeFile(join(rcDir, '.mcp-abap-adt', 'sources', 'local.json'), JSON.stringify({ systems: {} }), 'utf8');
    const { io, err } = collectingIo();

    expect(await sources({ action: 'refresh', name: 'local' }, { io, rcDir, env: {} })).toBe(2);
    expect(err()).toContain('does not say where it came from');
  });

  it('removes a team file with its systems and rules', async () => {
    await runSetup();
    const { io, out, err } = collectingIo();

    expect(await sources({ action: 'remove', name: 'nope' }, { io, rcDir, env: {} })).toBe(2);
    expect(err()).toContain('Team files: team');
    expect(await sources({ action: 'remove', name: 'team' }, { io, rcDir, env: {} })).toBe(0);
    expect(out()).toContain('(dev, qas, prd)');
    expect(existsSync(teamPath)).toBe(false);
    const after = await loadAppConfig({ cwd: rcDir, homeDir: rcDir, configDir: rcDir, env: {} });
    expect(after.systems.size).toBe(0);
  });
});

describe('config with rules', () => {
  const RC = 'systems.dev.url="https://dev.example.com"\nsystems.dev.client="100"\nsystems.dev.keychain=true\n';

  it('sets lists, roles and role-wide rules, and shows them', async () => {
    await writeFile(join(rcDir, '.mcp-abap-adtrc'), RC, 'utf8');
    const { io, out } = collectingIo();

    expect(
      await config({ key: 'systems.dev.tools.deny', value: 'ExecuteQuery, GetTableContents' }, { io, rcDir }),
    ).toBe(0);
    expect(await config({ key: 'systems.dev.role', value: 'QA' }, { io, rcDir })).toBe(0);
    expect(await config({ key: 'roles.production.blocked', value: 'false' }, { io, rcDir })).toBe(0);
    const rc = await readFile(join(rcDir, '.mcp-abap-adtrc'), 'utf8');
    expect(rc).toContain('systems.dev.tools.deny="ExecuteQuery,GetTableContents"');
    expect(rc).toContain('systems.dev.role="qa"');
    expect(rc).toContain('roles.production.blocked=false');

    expect(await config({}, { io, rcDir })).toBe(0);
    expect(out()).toContain('role=qa off: ExecuteQuery,GetTableContents');
  });

  it('sets denied tables, exceptions, hidden fields and a row limit, and shows them', async () => {
    await writeFile(join(rcDir, '.mcp-abap-adtrc'), RC, 'utf8');
    const { io, out, err } = collectingIo();

    expect(await config({ key: 'roles.development.tables.deny', value: 'class:a, PA*' }, { io, rcDir })).toBe(0);
    expect(await config({ key: 'roles.development.tables.except', value: 'package:ZANON*' }, { io, rcDir })).toBe(0);
    expect(await config({ key: 'systems.dev.role', value: 'development' }, { io, rcDir })).toBe(0);
    expect(await config({ key: 'systems.dev.fields.hide', value: '*-IBAN,element:AD_SMTPADR' }, { io, rcDir })).toBe(0);
    expect(await config({ key: 'systems.dev.fields.allow', value: 'KNA1-KUNNR,KNA1-LAND1' }, { io, rcDir })).toBe(0);
    expect(await config({ key: 'systems.dev.maxRows', value: '20' }, { io, rcDir })).toBe(0);
    expect(await config({ key: 'systems.dev.fields.hide', value: 'NAME1' }, { io, rcDir })).toBe(2);
    expect(err()).toContain('TABLE-FIELD');
    expect(await config({ key: 'systems.dev.tables.deny', value: 'pakage:ZHR*' }, { io, rcDir })).toBe(2);
    expect(err()).toContain('unknown prefix');

    expect(await config({}, { io, rcDir })).toBe(0);
    expect(out()).toContain(
      'not class:A,PA* except package:ZANON* hide *-IBAN,element:AD_SMTPADR fields KNA1-KUNNR,KNA1-LAND1 max 20 rows',
    );
  });

  it('defines a role of its own by setting a rule for it', async () => {
    await writeFile(join(rcDir, '.mcp-abap-adtrc'), RC, 'utf8');
    const { io, out } = collectingIo();

    expect(await config({ key: 'roles.vendor.tools.deny', value: 'ExecuteQuery' }, { io, rcDir })).toBe(0);
    expect(await config({ key: 'systems.dev.role', value: 'Vendor' }, { io, rcDir })).toBe(0);
    expect(await config({}, { io, rcDir })).toBe(0);
    expect(out()).toContain('role=vendor off: ExecuteQuery');
  });

  it('rejects a role nobody defined and undoes a misspelt tool name', async () => {
    await writeFile(join(rcDir, '.mcp-abap-adtrc'), RC, 'utf8');
    const { io, err } = collectingIo();

    expect(await config({ key: 'systems.dev.role', value: 'prodution' }, { io, rcDir })).toBe(2);
    expect(err()).toContain('its role "prodution" is not defined');
    expect(await config({ key: 'roles.pro.d.blocked', value: 'true' }, { io, rcDir })).toBe(2);
    expect(await config({ key: 'rules.tools.deny', value: 'ExecuteQeury' }, { io, rcDir })).toBe(2);
    expect(err()).toContain('does not exist: ExecuteQeury');
    expect(await readFile(join(rcDir, '.mcp-abap-adtrc'), 'utf8')).toBe(RC);
  });

  it('removes a nested setting and the objects it leaves empty', async () => {
    await writeFile(join(rcDir, '.mcp-abap-adtrc'), `${RC}systems.dev.tables.deny="USR02"\n`, 'utf8');
    const { io } = collectingIo();

    expect(await config({ key: 'systems.dev.tables.deny', unset: true }, { io, rcDir })).toBe(0);
    expect(await readFile(join(rcDir, '.mcp-abap-adtrc'), 'utf8')).not.toContain('tables');
  });
});

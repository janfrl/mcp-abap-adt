import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { setup } from '../../src/cli/setup.js';
import { loadAppConfig } from '../../src/config/load.js';
import type { CliIo } from '../../src/cli/storeCredentials.js';

let workDir: string;
let rcDir: string;
let teamFile: string;

beforeEach(async () => {
  workDir = await mkdtemp(join(tmpdir(), 'mcp-abap-adt-setup-'));
  rcDir = join(workDir, 'home');
  await mkdir(rcDir);
  teamFile = join(workDir, 'team-systems.jsonc');
});

afterEach(async () => {
  await rm(workDir, { recursive: true, force: true });
});

const TEAM = {
  defaultSystem: 'dev',
  systems: {
    dev: { url: 'https://dev.example.com', client: '100', keychain: true },
    qas: { url: 'https://qas.example.com', client: '200', keychain: true },
  },
};

/** A kept team file, by name. */
async function teamFileOf(name: string): Promise<Record<string, any>> {
  return JSON.parse(await readFile(join(rcDir, '.mcp-abap-adt', 'sources', `${name}.json`), 'utf8'));
}

function scriptedIo(answers: { line?: string[]; secret?: string[]; yesNo?: boolean[] } = {}) {
  const out: string[] = [];
  const err: string[] = [];
  const io: CliIo = {
    line: async () => answers.line?.shift() ?? '',
    secret: async () => answers.secret?.shift() ?? '',
    yesNo: async () => answers.yesNo?.shift() ?? false,
    out: (text) => void out.push(text),
    err: (text) => void err.push(text),
  };
  return { io, out: () => out.join(''), err: () => err.join('') };
}

function fakeBackend() {
  const store = new Map<string, string>();
  return {
    store,
    backend: {
      getPassword: async (_service: string, account: string) => store.get(account) ?? null,
      setPassword: async (_service: string, account: string, secret: string) => void store.set(account, secret),
    },
  };
}

function fakeFetch(status: number, body = JSON.stringify(TEAM)) {
  const calls: Array<{ url: string; headers: Record<string, string> }> = [];
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    calls.push({ url, headers: (init?.headers ?? {}) as Record<string, string> });
    return new Response(body, { status });
  };
  return { fetch, calls };
}

/** A stdin stand-in whose chunks arrive later, the way a paste does: setup must already be listening. */
function terminal(chunks: string[], isTTY = true) {
  const stream = Object.assign(new PassThrough(), { isTTY });
  setTimeout(() => {
    for (const chunk of chunks) stream.write(chunk);
  }, 0);
  return stream;
}

describe('setup --from', () => {
  it('onboards a fresh machine: a team file plus one password for all systems', async () => {
    // JSONC on purpose - the shared file should be allowed to carry comments.
    await writeFile(teamFile, `{\n  // our landscape\n  ${JSON.stringify(TEAM).slice(1)}`, 'utf8');
    const { backend, store } = fakeBackend();
    const { io, out } = scriptedIo({ line: ['TEAM_USER'], secret: ['pw'], yesNo: [true] });

    const code = await setup({ from: teamFile }, { io, backend, rcDir });

    expect(code).toBe(0);
    expect(await teamFileOf('team-systems')).toMatchObject({
      source: teamFile,
      defaultSystem: 'dev',
      systems: { dev: { url: 'https://dev.example.com' }, qas: { client: '200' } },
    });
    // The team's systems stay in the team file, so a later change to it reaches this machine.
    expect(existsSync(join(rcDir, '.mcp-abap-adtrc'))).toBe(false);
    // One password, two keychain entries, Fiori account convention.
    expect(JSON.parse(store.get('https://dev.example.com/100') ?? '')).toEqual({
      username: 'TEAM_USER',
      password: 'pw',
    });
    expect(store.has('https://qas.example.com/200')).toBe(true);
    expect(out()).toContain('systems:             dev, qas');
    expect(out()).toContain('doctor');
  });

  it('keeps local settings, drops what only repeats the team file, and leaves a .bak behind', async () => {
    await writeFile(teamFile, JSON.stringify(TEAM), 'utf8');
    await writeFile(
      join(rcDir, '.mcp-abap-adtrc'),
      'defaultSystem="qas"\nsystems.dev.url="https://dev.example.com"\nsystems.dev.allowSelfSigned=true\n',
      'utf8',
    );
    const { backend } = fakeBackend();
    const { io } = scriptedIo();

    const code = await setup({ from: teamFile, skipCredentials: true }, { io, backend, rcDir });

    expect(code).toBe(0);
    const rc = await readFile(join(rcDir, '.mcp-abap-adtrc'), 'utf8');
    // The user's own default and their TLS exception survive the team list.
    expect(rc).toContain('defaultSystem="qas"');
    expect(rc).toContain('systems.dev.allowSelfSigned=true');
    // A copy of the team's url would shadow every later change to it.
    expect(rc).not.toContain('systems.dev.url');
    expect(existsSync(join(rcDir, '.mcp-abap-adtrc.bak'))).toBe(true);

    const config = await loadAppConfig({ cwd: rcDir, homeDir: rcDir, configDir: rcDir, env: {} });
    expect(config.defaultSystem).toBe('qas');
    expect(config.systems.get('dev')).toMatchObject({
      url: 'https://dev.example.com',
      allowSelfSigned: true,
      origin: 'team-file',
      teamFile: 'team-systems',
    });
  });

  it('replaces the team file when the same source is set up again, and names one by --name', async () => {
    await writeFile(teamFile, JSON.stringify(TEAM), 'utf8');
    const { io } = scriptedIo();
    await setup({ from: teamFile, skipCredentials: true }, { io, backend: fakeBackend().backend, rcDir });
    const first = await teamFileOf('team-systems');

    await writeFile(teamFile, JSON.stringify({ systems: { dev: TEAM.systems.dev } }), 'utf8');
    await setup({ from: teamFile, skipCredentials: true }, { io, backend: fakeBackend().backend, rcDir });
    await setup({ from: teamFile, skipCredentials: true, name: 'firm' }, { io, backend: fakeBackend().backend, rcDir });

    const again = await teamFileOf('team-systems');
    expect(Object.keys(again.systems)).toEqual(['dev']);
    // Which of two team files wins a clash depends on when it was first set up, which a refresh must not change.
    expect(again.added).toBe(first.added);
    expect((await teamFileOf('firm')).source).toBe(teamFile);
  });

  it('refuses a team file name that cannot be one', async () => {
    const { io, err } = scriptedIo();

    const code = await setup({ from: teamFile, name: '../x' }, { io, backend: fakeBackend().backend, rcDir });

    expect(code).toBe(2);
    expect(err()).toContain('team file name');
  });

  it('stores the password for the connection that will actually be used, not the one in the team file', async () => {
    // Local settings win the merge, so the effective dev system points at the
    // local url and client. The keychain entry is keyed by exactly those; one
    // written for the team file's url would leave the real connection without
    // a password while setup reports success.
    await writeFile(teamFile, JSON.stringify(TEAM), 'utf8');
    await writeFile(
      join(rcDir, '.mcp-abap-adtrc'),
      'systems.dev.url="https://local.example.com"\nsystems.dev.client="200"\n',
      'utf8',
    );
    const { backend, store } = fakeBackend();
    const { io, out } = scriptedIo({ line: ['someone'], secret: ['pw'], yesNo: [true] });

    const code = await setup({ from: teamFile }, { io, backend, rcDir });

    expect(code).toBe(0);
    expect(store.has('https://local.example.com/200')).toBe(true);
    expect(store.has('https://dev.example.com/100')).toBe(false);
    expect(store.has('https://qas.example.com/200')).toBe(true);
    expect(out()).toContain('https://local.example.com/200');
  });

  it('leaves a system alone whose local entry already names a password source', async () => {
    await writeFile(teamFile, JSON.stringify(TEAM), 'utf8');
    await writeFile(join(rcDir, '.mcp-abap-adtrc'), 'systems.dev.passwordEnv="SAP_DEV_PASSWORD"\n', 'utf8');
    const { backend, store } = fakeBackend();
    const { io } = scriptedIo({ line: ['someone'], secret: ['pw'], yesNo: [true] });

    const code = await setup({ from: teamFile }, { io, backend, rcDir });

    expect(code).toBe(0);
    expect(store.has('https://dev.example.com/100')).toBe(false);
    expect(store.has('https://qas.example.com/200')).toBe(true);
  });

  describe('from an https URL', () => {
    const URL_OK = 'https://raw.example.com/team/main/sap-systems.jsonc';

    it('downloads the list and continues exactly like a local file', async () => {
      const { fetch, calls } = fakeFetch(200);
      const { backend, store } = fakeBackend();
      const { io, out } = scriptedIo({ line: ['someone'], secret: ['pw'], yesNo: [true] });

      const code = await setup({ from: URL_OK }, { io, backend, rcDir, fetch, env: {} });

      expect(code).toBe(0);
      expect(calls).toHaveLength(1);
      expect(calls[0].headers.Authorization).toBeUndefined();
      expect(await teamFileOf('sap-systems')).toMatchObject({
        source: URL_OK,
        systems: { dev: { url: 'https://dev.example.com' } },
      });
      expect(store.has('https://dev.example.com/100')).toBe(true);
      expect(out()).toContain(`systems from:        ${URL_OK}`);
    });

    const URL_GITHUB = 'https://raw.githubusercontent.com/team/setup/main/sap-systems.jsonc';

    it('sends a GitHub token to GitHub, so a private repository works', async () => {
      const { fetch, calls } = fakeFetch(200);
      const { io } = scriptedIo();

      const code = await setup(
        { from: URL_GITHUB, skipCredentials: true },
        { io, backend: fakeBackend().backend, rcDir, fetch, env: { GITHUB_TOKEN: 'ghp_x' } },
      );

      expect(code).toBe(0);
      expect(calls[0].headers.Authorization).toBe('Bearer ghp_x');
    });

    it('keeps a GitHub token away from every other host', async () => {
      for (const from of [URL_OK, 'https://github.com.example.com/team/sap-systems.jsonc']) {
        const { fetch, calls } = fakeFetch(200);
        const { io } = scriptedIo();

        const code = await setup(
          { from, skipCredentials: true },
          { io, backend: fakeBackend().backend, rcDir, fetch, env: { GITHUB_TOKEN: 'ghp_x', GH_TOKEN: 'ghp_y' } },
        );

        expect(code).toBe(0);
        expect(calls[0].headers.Authorization).toBeUndefined();
      }
    });

    it('sends the token named for the download to whatever host the URL points at', async () => {
      const { fetch, calls } = fakeFetch(200);
      const { io } = scriptedIo();

      const code = await setup(
        { from: URL_OK, skipCredentials: true },
        {
          io,
          backend: fakeBackend().backend,
          rcDir,
          fetch,
          env: { MCP_ABAP_ADT_SOURCES_TOKEN: 'glpat-x', GITHUB_TOKEN: 'ghp_x' },
        },
      );

      expect(code).toBe(0);
      expect(calls[0].headers.Authorization).toBe('Bearer glpat-x');
    });

    it('takes the file name from the raw URL of the GitLab files API', async () => {
      const { fetch, calls } = fakeFetch(200);
      const { io } = scriptedIo();
      const from =
        'https://gitlab.example.com/api/v4/projects/42/repository/files/config%2Fsap-systems.jsonc/raw?ref=main';

      const code = await setup(
        { from, skipCredentials: true },
        { io, backend: fakeBackend().backend, rcDir, fetch, env: {} },
      );

      expect(code).toBe(0);
      expect(calls[0].url).toBe(from);
      expect(await teamFileOf('sap-systems')).toMatchObject({ source: from });
    });

    it('explains a 404 from GitHub as the private-repository case', async () => {
      const { fetch } = fakeFetch(404, 'Not Found');
      const { io, err } = scriptedIo();

      const code = await setup({ from: URL_GITHUB }, { io, backend: fakeBackend().backend, rcDir, fetch, env: {} });

      expect(code).toBe(2);
      expect(err()).toContain('HTTP 404');
      expect(err()).toContain('GITHUB_TOKEN');
      expect(err()).toContain('clone');
      expect(existsSync(join(rcDir, '.mcp-abap-adtrc'))).toBe(false);
    });

    it('names the token of this server when another host refuses the download', async () => {
      const { fetch } = fakeFetch(401, 'Unauthorized');
      const { io, err } = scriptedIo();

      const code = await setup({ from: URL_OK }, { io, backend: fakeBackend().backend, rcDir, fetch, env: {} });

      expect(code).toBe(2);
      expect(err()).toContain('HTTP 401');
      expect(err()).toContain('MCP_ABAP_ADT_SOURCES_TOKEN');
      expect(err()).not.toContain('GITHUB_TOKEN');
    });

    it('refuses plain http', async () => {
      const { fetch, calls } = fakeFetch(200);
      const { io, err } = scriptedIo();

      const code = await setup(
        { from: 'http://raw.example.com/sap-systems.jsonc' },
        { io, backend: fakeBackend().backend, rcDir, fetch, env: {} },
      );

      expect(code).toBe(2);
      expect(err()).toContain('https');
      expect(calls).toHaveLength(0);
    });

    it('applies the data-only rule to the URL path as well', async () => {
      const { fetch, calls } = fakeFetch(200);
      const { io, err } = scriptedIo();

      const code = await setup(
        { from: 'https://raw.example.com/team.ts' },
        { io, backend: fakeBackend().backend, rcDir, fetch, env: {} },
      );

      expect(code).toBe(2);
      expect(err()).toContain('data, not code');
      expect(calls).toHaveLength(0);
    });
  });

  describe('pasted into the terminal', () => {
    it('reads the object up to its closing brace and continues like a file', async () => {
      const stdin = terminal([
        '{\n  "systems": {\n',
        '    "dev": { "url": "https://dev.example.com", "client": "100" }\n',
        '  }\n}\n',
      ]);
      const { backend, store } = fakeBackend();
      const { io, out } = scriptedIo({ line: ['someone'], secret: ['pw'], yesNo: [true] });

      const code = await setup({}, { io, backend, rcDir, stdin });

      expect(code).toBe(0);
      expect(out()).toContain('Paste the systems JSON');
      expect(out()).toContain('systems from:        pasted input');
      // Pasted systems are the user's own, so they go into the rc file rather than a team file.
      expect(await readFile(join(rcDir, '.mcp-abap-adtrc'), 'utf8')).toContain(
        'systems.dev.url="https://dev.example.com"',
      );
      expect(existsSync(join(rcDir, '.mcp-abap-adt', 'sources'))).toBe(false);
      expect(store.has('https://dev.example.com/100')).toBe(true);
    });

    it('ignores braces inside strings and comments', async () => {
      const stdin = terminal([
        '{ // a } in a comment\n',
        '  "systems": { "dev": { "url": "https://dev.example.com/}", "client": "100" } }\n}\n',
      ]);
      const { io } = scriptedIo();

      const code = await setup({ skipCredentials: true }, { io, backend: fakeBackend().backend, rcDir, stdin });

      expect(code).toBe(0);
      expect(await readFile(join(rcDir, '.mcp-abap-adtrc'), 'utf8')).toContain('https://dev.example.com/}');
    });

    it('works from a pipe when credentials are skipped', async () => {
      const stdin = terminal([JSON.stringify(TEAM)], false);
      setTimeout(() => stdin.end(), 5);
      const { io } = scriptedIo();

      const code = await setup({ skipCredentials: true }, { io, backend: fakeBackend().backend, rcDir, stdin });

      expect(code).toBe(0);
      expect(existsSync(join(rcDir, '.mcp-abap-adtrc'))).toBe(true);
    });

    it('adds a second paste to the first instead of replacing it', async () => {
      const paste = (system: string) =>
        setup(
          { skipCredentials: true },
          {
            io: scriptedIo().io,
            backend: fakeBackend().backend,
            rcDir,
            stdin: terminal([JSON.stringify({ systems: { [system]: { url: `https://${system}.example.com` } } })]),
          },
        );

      expect(await paste('dev')).toBe(0);
      expect(await paste('qas')).toBe(0);

      const rc = await readFile(join(rcDir, '.mcp-abap-adtrc'), 'utf8');
      expect(rc).toContain('systems.dev.url="https://dev.example.com"');
      expect(rc).toContain('systems.qas.url="https://qas.example.com"');
    });

    it('refuses rules in pasted input, which have no source to be refreshed from', async () => {
      const stdin = terminal([JSON.stringify({ ...TEAM, policy: { audit: true } })]);
      const { io, err } = scriptedIo();

      const code = await setup({ skipCredentials: true }, { io, backend: fakeBackend().backend, rcDir, stdin });

      expect(code).toBe(2);
      expect(err()).toContain('setup --from <file>');
      expect(existsSync(join(rcDir, '.mcp-abap-adtrc'))).toBe(false);
    });

    it('refuses --name, which only names a team file', async () => {
      const { io, err } = scriptedIo();

      const code = await setup({ name: 'firm' }, { io, backend: fakeBackend().backend, rcDir, stdin: terminal([]) });

      expect(code).toBe(2);
      expect(err()).toContain('--name names a team file');
    });

    it('refuses a pipe that would also have to answer the password prompts', async () => {
      const stdin = terminal([JSON.stringify(TEAM)], false);
      const { io, err } = scriptedIo();

      const code = await setup({}, { io, backend: fakeBackend().backend, rcDir, stdin });

      expect(code).toBe(2);
      expect(err()).toContain('--skip-credentials');
      expect(err()).toContain('--from');
    });

    it('reports input that ends before the object is complete', async () => {
      const stdin = terminal(['{ "systems": {'], false);
      setTimeout(() => stdin.end(), 5);
      const { io, err } = scriptedIo();

      const code = await setup({ skipCredentials: true }, { io, backend: fakeBackend().backend, rcDir, stdin });

      expect(code).toBe(2);
      expect(err()).toContain('before the JSON object was complete');
      expect(existsSync(join(rcDir, '.mcp-abap-adtrc'))).toBe(false);
    });
  });

  it('refuses anything that is not data', async () => {
    const tsFile = join(workDir, 'team.ts');
    await writeFile(tsFile, 'export default {}', 'utf8');
    const { io, err } = scriptedIo();

    const code = await setup({ from: tsFile }, { io, backend: fakeBackend().backend, rcDir });

    expect(code).toBe(2);
    expect(err()).toContain('data, not code');
  });

  it('refuses a team file that wants to extend other files', async () => {
    await writeFile(teamFile, JSON.stringify({ extends: ['github:evil/repo'], ...TEAM }), 'utf8');
    const { io, err } = scriptedIo();

    const code = await setup({ from: teamFile }, { io, backend: fakeBackend().backend, rcDir });

    expect(code).toBe(2);
    expect(err()).toContain('self-contained');
  });

  it('rejects an invalid team file with the offending field named', async () => {
    await writeFile(teamFile, JSON.stringify({ systems: { dev: { url: 'not-a-url' } } }), 'utf8');
    const { io, err } = scriptedIo();

    const code = await setup({ from: teamFile }, { io, backend: fakeBackend().backend, rcDir });

    expect(code).toBe(2);
    expect(err()).toContain('dev');
  });

  it('skips the keychain entirely with --skip-credentials', async () => {
    await writeFile(teamFile, JSON.stringify(TEAM), 'utf8');
    const { backend, store } = fakeBackend();
    const { io } = scriptedIo();

    const code = await setup({ from: teamFile, skipCredentials: true }, { io, backend, rcDir });

    expect(code).toBe(0);
    expect(store.size).toBe(0);
  });

  it('rejects a system name the rc file format cannot carry', async () => {
    // Measured: a dot nests, whitespace drops the line, digits build an array.
    await writeFile(teamFile, JSON.stringify({ systems: { 's4h.dev': { url: 'https://x.example.com' } } }), 'utf8');
    const { io, err } = scriptedIo();

    const code = await setup({ from: teamFile }, { io, backend: fakeBackend().backend, rcDir });

    expect(code).toBe(2);
    expect(err()).toContain('s4h.dev');
    expect(err()).toContain('rc file format');
  });

  it('enables the keychain for systems that name no credential source', async () => {
    // A team file exists for per-user credentials; its author should not need
    // to know a schema default to get working onboarding.
    await writeFile(
      teamFile,
      JSON.stringify({ systems: { dev: { url: 'https://dev.example.com', client: '100' } } }),
      'utf8',
    );
    const { backend, store } = fakeBackend();
    const { io, out } = scriptedIo({ line: ['U'], secret: ['pw'], yesNo: [true] });

    const code = await setup({ from: teamFile }, { io, backend, rcDir });

    expect(code).toBe(0);
    expect(out()).toContain('keychain enabled:    dev');
    expect(store.has('https://dev.example.com/100')).toBe(true);
    expect((await teamFileOf('team-systems')).systems.dev.keychain).toBe(true);
  });

  it('says so instead of printing Done when nothing uses the keychain', async () => {
    await writeFile(
      teamFile,
      JSON.stringify({ systems: { dev: { url: 'https://dev.example.com', passwordEnv: 'DEV_PW' } } }),
      'utf8',
    );
    const { backend, store } = fakeBackend();
    const { io, out } = scriptedIo();

    const code = await setup({ from: teamFile }, { io, backend, rcDir });

    expect(code).toBe(0);
    expect(out()).toContain('no password was stored');
    expect(store.size).toBe(0);
  });

  it('carries importFioriSystems when the team file sets it', async () => {
    await writeFile(teamFile, JSON.stringify({ importFioriSystems: true, ...TEAM }), 'utf8');
    const { io } = scriptedIo();

    const code = await setup({ from: teamFile, skipCredentials: true }, { io, backend: fakeBackend().backend, rcDir });

    expect(code).toBe(0);
    expect((await teamFileOf('team-systems')).importFioriSystems).toBe(true);
  });

  it('explains itself when there is neither --from nor a terminal to paste into', async () => {
    const { io, err } = scriptedIo();

    const code = await setup({}, { io, backend: fakeBackend().backend, rcDir, stdin: terminal([], false) });

    expect(code).toBe(2);
    expect(err()).toContain('Usage:');
    expect(err()).toContain('--from');
    expect(err()).toContain('--skip-credentials');
  });
});

import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { extname, join, resolve } from 'node:path';
import type { Readable } from 'node:stream';
import { loadConfig } from 'c12';
import { defu } from 'defu';

import { loadKeychainBackend } from '../auth/providers/keychain.js';
import { loadAppConfig } from '../config/load.js';
import { defaultSourcesDir } from '../config/paths.js';
import {
  AppConfigFileSchema,
  formatIssues,
  SourceFileSchema,
  SystemConfigSchema,
  type ResolvedSystem,
} from '../config/schema.js';
import {
  fileNameOf,
  isTeamFileName,
  readTeamFiles,
  ruleFieldsOf,
  teamFileNameFor,
  teamFilePath,
  teamPolicyOf,
  withoutRuleFields,
  writeTeamFile,
  type TeamFile,
} from '../config/teamFiles.js';
import { defaultRcDir, isRcSafeName, rcPathIn, rcSystems, readRc, writeRc, type RcConfig } from './rcFile.js';
import { defaultIo, storeBulk, type CliDeps, type CliIo } from './storeCredentials.js';

export interface SetupOptions {
  /** Path or https URL of the shared team list (.json or .jsonc). Without it, the JSON is read from stdin. */
  from?: string;
  username?: string;
  skipCredentials?: boolean;
  /** Name of the team file; by default its file name, which also names it in every refusal it causes. */
  name?: string;
}

export interface SetupDeps extends CliDeps {
  /** Directory holding the rc file and the team files; tests point this at a scratch directory. */
  rcDir?: string;
  fetch?: typeof globalThis.fetch;
  env?: NodeJS.ProcessEnv;
  stdin?: Readable & { isTTY?: boolean };
}

/**
 * Finds where a pasted JSON object ends, so the user only has to press Enter
 * after it: braces inside strings and comments do not count.
 */
class JsonEndScanner {
  #depth = 0;
  #started = false;
  #state: 'code' | 'string' | 'line-comment' | 'block-comment' = 'code';
  #escaped = false;
  #previous = '';

  /** Returns the index in `chunk` at which the top-level object closes, or -1. */
  feed(chunk: string): number {
    for (let i = 0; i < chunk.length; i++) {
      const char = chunk[i];
      switch (this.#state) {
        case 'string':
          if (this.#escaped) this.#escaped = false;
          else if (char === '\\') this.#escaped = true;
          else if (char === '"') this.#state = 'code';
          break;
        case 'line-comment':
          if (char === '\n') this.#state = 'code';
          break;
        case 'block-comment':
          if (char === '/' && this.#previous === '*') this.#state = 'code';
          break;
        default:
          if (char === '"') this.#state = 'string';
          else if (char === '/' && chunk[i + 1] === '/') this.#state = 'line-comment';
          else if (char === '/' && chunk[i + 1] === '*') this.#state = 'block-comment';
          else if (char === '{') {
            this.#depth += 1;
            this.#started = true;
          } else if (char === '}') {
            this.#depth -= 1;
            if (this.#started && this.#depth === 0) return i;
          }
      }
      this.#previous = char;
    }
    return -1;
  }
}

/** Resolves with the pasted object, or undefined when the stream ends before it is complete. */
function readPastedJson(stream: Readable): Promise<string | undefined> {
  return new Promise((settle) => {
    const scanner = new JsonEndScanner();
    let text = '';
    const done = (value: string | undefined) => {
      stream.off('data', onData);
      stream.off('end', onEnd);
      stream.pause();
      settle(value);
    };
    const onData = (chunk: string | Buffer) => {
      const piece = typeof chunk === 'string' ? chunk : chunk.toString('utf8');
      const end = scanner.feed(piece);
      text += end >= 0 ? piece.slice(0, end + 1) : piece;
      if (end >= 0 || text.length > MAX_TEAM_FILE_BYTES) done(end >= 0 ? text : undefined);
    };
    const onEnd = () => done(undefined);
    stream.on('data', onData);
    stream.on('end', onEnd);
    stream.resume();
  });
}

/** The paste route: `setup` with nothing else reads the object from the terminal, or from a pipe. */
async function readTeamFileFromStdin(
  options: SetupOptions,
  deps: SetupDeps,
  io: CliIo,
): Promise<TeamFileSource | number> {
  const stdin = deps.stdin ?? process.stdin;
  if (stdin.isTTY) {
    io.out('Paste the systems JSON (the same object a config file holds), then press Enter:\n');
  } else if (!options.skipCredentials) {
    // The prompts for username and password would read from the same pipe.
    io.err(
      'Usage: mcp-abap-adt setup [--from <path or https URL>] [--username <user>] [--skip-credentials]\n' +
        'Without --from, the systems JSON is read from the terminal. From a pipe, add --skip-credentials and ' +
        'run store-credentials --all afterwards.\n',
    );
    return 2;
  }

  const text = await readPastedJson(stdin);
  if (text === undefined) {
    io.err('The input ended before the JSON object was complete; nothing was written.\n');
    return 2;
  }
  const dir = await mkdtemp(join(tmpdir(), 'mcp-abap-adt-setup-'));
  const file = join(dir, 'team-systems.jsonc');
  await writeFile(file, text, 'utf8');
  return { file, cleanup: () => rm(dir, { recursive: true, force: true }) };
}

/** Generous for a system list; a limit only so a wrong URL cannot stream anything into memory. */
const MAX_TEAM_FILE_BYTES = 256 * 1024;

interface TeamFileSource {
  file: string;
  cleanup?: () => Promise<void>;
}

/** Names an access token for whatever host a team file is fetched from. */
const SOURCES_TOKEN_ENV = 'MCP_ABAP_ADT_SOURCES_TOKEN';

const GITHUB_DOMAINS = ['github.com', 'githubusercontent.com', 'ghe.com'];

function isGitHubHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  return GITHUB_DOMAINS.some((domain) => host === domain || host.endsWith(`.${domain}`));
}

/**
 * The token that makes a private file readable. GITHUB_TOKEN and GH_TOKEN, the
 * names the gh CLI and GitHub Actions use, sit in many environments for other
 * reasons, so they only go to GitHub: sent to any host, they would be handed
 * to whoever wrote the URL someone was told to run setup with. The variable of
 * this server is set for the download, so it goes wherever the URL points.
 */
function downloadToken(url: URL, env: NodeJS.ProcessEnv): string | undefined {
  if (env[SOURCES_TOKEN_ENV]) return env[SOURCES_TOKEN_ENV];
  return isGitHubHost(url.hostname) ? env.GITHUB_TOKEN || env.GH_TOKEN : undefined;
}

/** A local path, or an https URL that is downloaded to a temporary file so both take the same path from here. */
async function resolveTeamFile(from: string, deps: SetupDeps, io: CliIo): Promise<TeamFileSource | number> {
  let url: URL | undefined;
  if (/^[a-z][a-z0-9+.-]*:\/\//iu.test(from)) {
    try {
      url = new URL(from);
    } catch {
      io.err(`"${from}" is not a valid URL.\n`);
      return 2;
    }
  }

  // Data only, never code: a shared file gets edited by whoever can push to
  // the team repo, and .ts configs execute on load. The same reasoning bans
  // `extends`, which can pull further files from anywhere.
  const extension = extname(url ? fileNameOf(from) : from).toLowerCase();
  if (extension !== '.json' && extension !== '.jsonc') {
    io.err(
      `The team file must be .json or .jsonc, not "${extension || '(none)'}": a shared file must be data, not code.\n`,
    );
    return 2;
  }

  if (!url) {
    const file = resolve(from);
    if (!existsSync(file)) {
      io.err(`No file at ${file}.\n`);
      return 2;
    }
    return { file };
  }

  if (url.protocol !== 'https:') {
    io.err('The team file URL must use https: the systems in it are where passwords get sent.\n');
    return 2;
  }
  const token = downloadToken(url, deps.env ?? process.env);
  const headers: Record<string, string> = { Accept: 'application/json, text/plain, */*' };
  if (token) headers.Authorization = `Bearer ${token}`;

  let response: Response;
  try {
    response = await (deps.fetch ?? globalThis.fetch)(url, { headers, redirect: 'follow' });
  } catch (error) {
    io.err(`Could not download ${url.href}: ${error instanceof Error ? error.message : String(error)}\n`);
    return 2;
  }
  if (!response.ok) {
    const hint = ![401, 403, 404].includes(response.status)
      ? ''
      : isGitHubHost(url.hostname)
        ? ' A private repository answers like this without a token: set GITHUB_TOKEN, or clone the repository and pass the local path instead.'
        : ` A file that needs a login answers like this: set ${SOURCES_TOKEN_ENV} to an access token for ${url.hostname}, or fetch the file yourself and pass the local path instead.`;
    io.err(`Could not download ${url.href}: HTTP ${response.status}.${hint}\n`);
    return 2;
  }
  const text = await response.text();
  if (text.length > MAX_TEAM_FILE_BYTES) {
    io.err(`${url.href} is larger than ${MAX_TEAM_FILE_BYTES} bytes, which no system list is.\n`);
    return 2;
  }

  return copyToTemp(text, extension);
}

async function copyToTemp(text: string, extension: string): Promise<TeamFileSource> {
  const dir = await mkdtemp(join(tmpdir(), 'mcp-abap-adt-setup-'));
  const file = join(dir, `team-systems${extension}`);
  await writeFile(file, text, 'utf8');
  return { file, cleanup: () => rm(dir, { recursive: true, force: true }) };
}

/** Reads a team file as data; `extends` is refused, since it could pull in further files from anywhere. */
async function readTeamObject(file: string, io: CliIo): Promise<Record<string, unknown> | number> {
  const loaded = await loadConfig({
    configFile: file,
    rcFile: false,
    dotenv: false,
    globalRc: false,
    packageJson: false,
    extend: false,
  });
  const raw = (loaded.config ?? {}) as Record<string, unknown>;
  if ('extends' in raw) {
    io.err('The team file must be self-contained; "extends" is not followed.\n');
    return 2;
  }
  return raw;
}

/** A team file from a path or an https URL, read the way setup reads it. */
export async function fetchTeamObject(
  from: string,
  deps: SetupDeps,
  io: CliIo,
): Promise<Record<string, unknown> | number> {
  const source = await resolveTeamFile(from, deps, io);
  if (typeof source === 'number') return source;
  try {
    return await readTeamObject(source.file, io);
  } finally {
    await source.cleanup?.();
  }
}

/** Remembered in the team file so `sources refresh` can fetch it again from anywhere; a path only works absolute. */
export function locationOf(from: string | undefined): string | undefined {
  if (!from) return undefined;
  return /^[a-z][a-z0-9+.-]*:\/\//iu.test(from) ? from : resolve(from);
}

/** Where the team files are kept: next to the rc file, unless MCP_ABAP_ADT_SOURCES says otherwise. */
export function sourcesDirFor(deps: SetupDeps): string {
  return (deps.env ?? process.env).MCP_ABAP_ADT_SOURCES ?? defaultSourcesDir(deps.rcDir ?? defaultRcDir());
}

interface CheckedSystems {
  /** The raw entries, plus the keychain where none was named. */
  entries: Record<string, Record<string, unknown>>;
  systems: Array<[string, ResolvedSystem]>;
  keychainDefaulted: string[];
}

export interface BuiltTeamFile extends CheckedSystems {
  content: Record<string, unknown>;
}

/**
 * Checks the systems of a team file or of pasted JSON. Such a list is authored
 * once, so a broken entry is rejected here, before it spreads, while a running
 * server tolerates one so a typo cannot take it down.
 *
 * Kept from the raw entries, not the parsed ones: parsing fills every schema
 * default, which would freeze today's defaults into everyone's copy - a later
 * release changing a default would never reach them.
 */
function checkSystems(systemsIn: Record<string, unknown>): CheckedSystems | { error: string } {
  const keychainDefaulted: string[] = [];
  const systems: Array<[string, ResolvedSystem]> = [];
  const entries: Record<string, Record<string, unknown>> = {};
  for (const [name, value] of Object.entries(systemsIn)) {
    // rc9 flattens system names into dotted keys, and pasted systems and local
    // overrides of team systems land in the rc file. A dot nests, whitespace makes the line
    // unparseable, and an all-digit name turns `systems` into a sparse array -
    // each of them silently, on the next read.
    if (!isRcSafeName(name)) {
      return {
        error: `system name "${name}" cannot survive the rc file format: use letters, digits, _ or - (not digits only), without spaces or dots`,
      };
    }
    const system = SystemConfigSchema.safeParse(value);
    if (!system.success) return { error: `system "${name}": ${formatIssues(system.error)}` };
    // A shared list's whole point is per-user credentials from the keychain. An
    // entry that names no credential source at all means exactly that, so the
    // author should not have to know a schema default to get working onboarding.
    const entry = { ...(value as Record<string, unknown>) };
    if (!('keychain' in entry) && !system.data.password && !system.data.passwordEnv) {
      entry.keychain = true;
      system.data.keychain = true;
      keychainDefaulted.push(name);
    }
    entries[name] = entry;
    systems.push([name, { ...system.data, origin: 'config-file' }]);
  }
  if (systems.length === 0) return { error: 'it holds no systems' };
  return { entries, systems, keychainDefaulted };
}

/** Checks a team file and turns it into what is kept of it. */
export function buildTeamFile(
  raw: Record<string, unknown>,
  location: string | undefined,
  added: string,
): BuiltTeamFile | { error: string } {
  const parsed = AppConfigFileSchema.safeParse(raw);
  if (!parsed.success) return { error: formatIssues(parsed.error) };
  const misplaced = ['rules', 'roles', 'audit'].filter((key) => key in raw);
  if (misplaced.length > 0) {
    return { error: `${misplaced.join(', ')} belong under "policy" in a team file, where they bind everyone` };
  }
  const checked = checkSystems(parsed.data.systems);
  if ('error' in checked) return checked;

  const content = {
    ...(location ? { source: location } : {}),
    added,
    ...(parsed.data.defaultSystem ? { defaultSystem: parsed.data.defaultSystem } : {}),
    // The usage text promises "the same object a config file holds", so the flag travels too.
    ...('importFioriSystems' in raw ? { importFioriSystems: parsed.data.importFioriSystems } : {}),
    systems: checked.entries,
    ...(raw.policy === undefined ? {} : { policy: raw.policy }),
  };
  const file = SourceFileSchema.safeParse(content);
  if (!file.success) return { error: formatIssues(file.error) };
  const { error } = teamPolicyOf('', file.data);
  if (error) return { error };
  return { ...checked, content };
}

/** What a team file restricts, in a few words. */
export function describeTeamRules(content: { systems?: unknown; policy?: unknown }): string {
  const policy = (content.policy ?? {}) as {
    rules?: object;
    roles?: object;
    blockUnlistedSystems?: boolean;
    audit?: boolean;
  };
  const restricted = Object.entries(content.systems as Record<string, Record<string, unknown>>)
    .filter(([, entry]) => Object.keys(ruleFieldsOf(entry)).length > 0)
    .map(([name]) => name);
  return [
    policy.rules ? 'rules for all systems' : '',
    policy.roles ? `rules for roles ${Object.keys(policy.roles).join(', ')}` : '',
    restricted.length > 0 ? `rules for ${restricted.join(', ')}` : '',
    policy.blockUnlistedSystems ? 'other systems blocked' : '',
    policy.audit ? 'audit log required' : '',
  ]
    .filter(Boolean)
    .join('; ');
}

/**
 * What the loader finds wrong with a team file, such as a clash with another
 * one or a misspelt tool name; said when it is written, while it can still be fixed.
 */
export async function teamFileWarnings(name: string, dir: string, deps: SetupDeps): Promise<string[]> {
  const rcDir = deps.rcDir;
  const loaded = await loadAppConfig({
    sourcesDir: dir,
    ...(rcDir ? { homeDir: rcDir, cwd: rcDir, configDir: rcDir, env: deps.env ?? {} } : {}),
  });
  return loaded.errors
    .map((error) => error.message)
    .filter((message) => message.toLowerCase().includes(`team file "${name}"`));
}

function asText(value: unknown): string {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return value.toString();
  return JSON.stringify(value) ?? '';
}

/** rc values come back coerced, so a client "100" may read as the number 100. */
function sameValue(a: unknown, b: unknown): boolean {
  return asText(a) === asText(b);
}

/**
 * Earlier versions copied a team file's systems into the rc file, where they
 * would now shadow every later change to the team file. What only repeats the
 * team file is dropped; whatever differs is a local setting and stays.
 */
function dropRepeats(rc: RcConfig, teamSystems: Record<string, Record<string, unknown>>) {
  const next = structuredClone(rc);
  const systems = rcSystems(next);
  const cleaned: string[] = [];
  for (const [name, entry] of Object.entries(teamSystems)) {
    const local = systems[name];
    if (!local) continue;
    const remaining = Object.fromEntries(
      Object.entries(local).filter(([field, value]) => !(field in entry) || !sameValue(value, entry[field])),
    );
    if (Object.keys(remaining).length === Object.keys(local).length) continue;
    cleaned.push(name);
    if (Object.keys(remaining).length === 0) delete systems[name];
    else systems[name] = remaining;
  }
  return { config: next, cleaned };
}

/**
 * Onboarding as one command: read a list of systems and store the credentials
 * for everything in it - so a new team member runs `setup --from <file>` once
 * instead of clicking six systems together and being asked six times for the
 * same password. A list from a path or URL is kept whole as a team file, which
 * `sources refresh` can fetch again; pasted JSON has nowhere to be fetched
 * from, so it is the user's own and goes into the rc file.
 *
 * Returns the process exit code.
 */
export async function setup(options: SetupOptions, deps: SetupDeps = {}): Promise<number> {
  const io = deps.io ?? defaultIo;
  if (options.name !== undefined && !options.from) {
    io.err('--name names a team file, which only setup --from <path or https URL> keeps.\n');
    return 2;
  }
  if (options.name !== undefined && !isTeamFileName(options.name)) {
    io.err(`"${options.name}" cannot be a team file name: use lower-case letters, digits, _ or -.\n`);
    return 2;
  }

  const source = options.from
    ? await resolveTeamFile(options.from, deps, io)
    : await readTeamFileFromStdin(options, deps, io);
  if (typeof source === 'number') return source;
  try {
    const raw = await readTeamObject(source.file, io);
    if (typeof raw === 'number') return raw;
    const written = options.from
      ? await keepTeamFile(raw, options.from, options, deps, io)
      : await mergePasted(raw, deps, io);
    if (typeof written === 'number') return written;
    return await storeAndFinish(written, options, deps, io);
  } finally {
    await source.cleanup?.();
  }
}

/** A name for a new team file, made unique against the ones already kept. */
function freshName(location: string, files: TeamFile[]): string {
  const base = teamFileNameFor(location);
  const taken = new Set(files.map((file) => file.info.name));
  if (!taken.has(base)) return base;
  let suffix = 2;
  while (taken.has(`${base}-${suffix}`)) suffix += 1;
  return `${base}-${suffix}`;
}

/** The systems just written, each with the settings it will actually connect with. */
type Written = Array<[string, unknown]>;

async function keepTeamFile(
  raw: Record<string, unknown>,
  from: string,
  options: SetupOptions,
  deps: SetupDeps,
  io: CliIo,
): Promise<Written | number> {
  const dir = sourcesDirFor(deps);
  const { files } = await readTeamFiles(dir);
  const location = locationOf(from) as string;
  // Setting up the same source again replaces its team file rather than adding a second one.
  const name =
    options.name ?? files.find((file) => file.info.source === location)?.info.name ?? freshName(location, files);
  const added = files.find((file) => file.info.name === name)?.info.added ?? new Date().toISOString();

  const built = buildTeamFile(raw, location, added);
  if ('error' in built) {
    io.err(`The team file is invalid - ${built.error}\n`);
    return 2;
  }
  const teamPath = teamFilePath(dir, name);
  const replaced = await writeTeamFile(dir, name, built.content);

  const rcPath = rcPathIn(deps.rcDir ?? defaultRcDir());
  const { config: rc, existed: hadRc } = await readRc(rcPath);
  const teamSystems = built.content.systems as Record<string, Record<string, unknown>>;
  const { config: cleanedRc, cleaned } = dropRepeats(rc, teamSystems);
  if (cleaned.length > 0) await writeRc(rcPath, cleanedRc, hadRc);
  const localSystems = rcSystems(cleanedRc);

  io.out(`Wrote team file "${name}" to ${teamPath}${replaced ? ' (previous version kept as .bak)' : ''}.\n`);
  // Named back so a wrong URL, and with it a wrong destination for passwords, is visible.
  io.out(`  systems from:        ${from}\n`);
  io.out(`  systems:             ${built.systems.map(([system]) => system).join(', ')}\n`);
  const rules = describeTeamRules(built.content);
  if (rules) io.out(`  rules:               ${rules}\n`);
  const local = built.systems.map(([system]) => system).filter((system) => system in localSystems);
  if (local.length > 0) io.out(`  local settings kept: ${local.join(', ')}\n`);
  if (cleaned.length > 0) {
    io.out(
      `  rc file:             dropped what only repeated the team file for ${cleaned.join(', ')} (previous version in ${rcPath}.bak)\n`,
    );
  }
  if (built.keychainDefaulted.length > 0) {
    io.out(
      `  keychain enabled:    ${built.keychainDefaulted.join(', ')} (no credential source named in the team file)\n`,
    );
  }
  for (const warning of await teamFileWarnings(name, dir, deps)) io.out(`  warning:             ${warning}\n`);
  return built.systems.map(([system]) => [
    system,
    defu(localSystems[system] ?? {}, withoutRuleFields(teamSystems[system])),
  ]);
}

/**
 * Pasted JSON goes into the rc file, with everything local winning: a personal
 * allowSelfSigned or defaultSystem must survive pasting the list again.
 */
async function mergePasted(raw: Record<string, unknown>, deps: SetupDeps, io: CliIo): Promise<Written | number> {
  const parsed = AppConfigFileSchema.safeParse(raw);
  if (!parsed.success) {
    io.err(`The pasted JSON is invalid: ${formatIssues(parsed.error)}\n`);
    return 2;
  }
  // Binding rules need a source to be refreshed from, and would be the user's to change in the rc file anyway.
  const notHere = ['policy', 'rules', 'roles', 'audit'].filter((key) => key in raw);
  if (notHere.length > 0) {
    io.err(
      `The pasted JSON has ${notHere.map((key) => `"${key}"`).join(', ')}, which setup does not take from pasted input. ` +
        'Rules for a team belong in a team file: save the JSON as a .json file and run mcp-abap-adt setup --from <file>. ' +
        'Rules of your own are set with mcp-abap-adt config.\n',
    );
    return 2;
  }
  const checked = checkSystems(parsed.data.systems);
  if ('error' in checked) {
    io.err(`The pasted JSON is invalid - ${checked.error}\n`);
    return 2;
  }

  const rcPath = rcPathIn(deps.rcDir ?? defaultRcDir());
  const { config: existing, existed: hadRc } = await readRc(rcPath);
  const merged = defu(existing, {
    ...(parsed.data.defaultSystem ? { defaultSystem: parsed.data.defaultSystem } : {}),
    // The usage text promises "the same object a config file holds", so the flag must travel too.
    ...('importFioriSystems' in raw ? { importFioriSystems: parsed.data.importFioriSystems } : {}),
    systems: checked.entries,
  });
  await writeRc(rcPath, merged, hadRc);

  const existingSystems = rcSystems(existing);
  const names = checked.systems.map(([system]) => system);
  const added = names.filter((system) => !(system in existingSystems));
  const kept = names.filter((system) => system in existingSystems);
  io.out(`Wrote ${rcPath}${hadRc ? ` (previous version in ${rcPath}.bak)` : ''}.\n`);
  io.out('  systems from:        pasted input\n');
  if (added.length > 0) io.out(`  added:               ${added.join(', ')}\n`);
  if (kept.length > 0) io.out(`  kept local settings: ${kept.join(', ')}\n`);
  if (checked.keychainDefaulted.length > 0) {
    io.out(`  keychain enabled:    ${checked.keychainDefaulted.join(', ')} (no credential source named)\n`);
  }
  const mergedSystems = rcSystems(merged);
  return names.map((system) => [system, mergedSystems[system]]);
}

async function storeAndFinish(written: Written, options: SetupOptions, deps: SetupDeps, io: CliIo): Promise<number> {
  if (!options.skipCredentials) {
    // Keyed by the effective url and client, not the list's: local settings win.
    const targets: Array<[string, ResolvedSystem]> = [];
    const unusable: string[] = [];
    for (const [system, settings] of written) {
      const effective = SystemConfigSchema.safeParse(settings);
      if (!effective.success) {
        unusable.push(system);
        continue;
      }
      if (effective.data.keychain && !effective.data.password && !effective.data.passwordEnv) {
        targets.push([system, { ...effective.data, origin: 'config-file' }]);
      }
    }
    if (unusable.length > 0) {
      io.out(
        `  not stored:          ${unusable.join(', ')} (the local settings make it invalid; ListSystems names the problem)\n`,
      );
    }
    if (targets.length > 0) {
      const backend = deps.backend ?? (await loadKeychainBackend());
      const code = await storeBulk(targets, { username: options.username }, backend, io);
      if (code !== 0) return code;
    } else {
      // "Done." after silently storing nothing sent users to their first tool
      // call convinced their password was saved.
      io.out('No system in the list uses the keychain, so no password was stored.\n');
    }
  }

  io.out(
    '\nDone. Point your MCP client at the command: mcp-abap-adt\n' +
      'Check the result with:                       mcp-abap-adt doctor\n',
  );
  return 0;
}

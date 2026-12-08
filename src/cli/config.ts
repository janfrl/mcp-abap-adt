import { readFile, rm, writeFile } from 'node:fs/promises';

import { loadAppConfig } from '../config/load.js';
import { RoleNameSchema, STANDARD_ROLES, type ResolvedAppConfig, type ResolvedSystem } from '../config/schema.js';
import { ConnectionRegistry } from '../connection/registry.js';
import { defaultRcDir, isRcSafeName, rcPathIn, readRc, writeRc, type RcConfig } from './rcFile.js';
import { defaultIo, type CliDeps } from './storeCredentials.js';
import { summariseRules } from './rulesSummary.js';
import { closest } from './suggest.js';
import { renderTable } from './table.js';

type ValueType = 'string' | 'boolean' | 'number' | 'list' | 'role';

/** The restrictions, settable for all systems, per role and per system. */
const RULE_KEYS: Record<string, ValueType> = {
  blocked: 'boolean',
  'tools.allow': 'list',
  'tools.deny': 'list',
  'tables.allow': 'list',
  'tables.deny': 'list',
  'tables.except': 'list',
  'fields.allow': 'list',
  'fields.hide': 'list',
  maxRows: 'number',
  'atcVariants.allow': 'list',
  'atcVariants.deny': 'list',
};

function prefixed(prefix: string, keys: Record<string, ValueType>): Record<string, ValueType> {
  return Object.fromEntries(Object.entries(keys).map(([key, type]) => [`${prefix}.${key}`, type]));
}

export const GLOBAL_KEYS: Record<string, ValueType> = {
  defaultSystem: 'string',
  importFioriSystems: 'boolean',
  'audit.enabled': 'boolean',
  'audit.dir': 'string',
  ...prefixed('rules', RULE_KEYS),
  ...Object.assign({}, ...STANDARD_ROLES.map((role) => prefixed(`roles.${role}`, RULE_KEYS))),
};

/**
 * Every per-system setting except `password`; a test keeps this in step with
 * SystemConfigSchema. Nested settings are spelt with dots.
 */
export const SYSTEM_KEYS: Record<string, ValueType> = {
  url: 'string',
  client: 'string',
  language: 'string',
  authType: 'string',
  username: 'string',
  passwordEnv: 'string',
  keychain: 'boolean',
  allowSelfSigned: 'boolean',
  allowFreeSql: 'boolean',
  timeoutMs: 'number',
  role: 'role',
  ...RULE_KEYS,
};

const GLOBAL_KEYS_HELP =
  'defaultSystem, importFioriSystems, audit.enabled, audit.dir, rules.<rule>, roles.<role>.<rule>';

const DEFAULTS: Record<string, unknown> = {
  authType: 'basic',
  keychain: false,
  allowSelfSigned: false,
  allowFreeSql: true,
  timeoutMs: 60_000,
};

export interface ConfigOptions {
  key?: string;
  value?: string;
  unset?: boolean;
}

export interface ConfigDeps extends CliDeps {
  /** Directory holding the rc file; tests point this at a scratch directory. */
  rcDir?: string;
  env?: NodeJS.ProcessEnv;
}

type Key = { path: string[]; type: ValueType } | { error: string };

function parseKey(key: string): Key {
  if (key in GLOBAL_KEYS) return { path: key.split('.'), type: GLOBAL_KEYS[key] };
  // A role of its own comes into being by setting a rule for it.
  const ownRole = /^roles\.([^.]+)\.(.+)$/u.exec(key);
  if (ownRole && ownRole[2] in RULE_KEYS) {
    const role = RoleNameSchema.safeParse(ownRole[1]);
    if (!role.success) return { error: `"${ownRole[1]}" cannot be a role name: ${role.error.issues[0].message}.` };
    return { path: ['roles', role.data, ...ownRole[2].split('.')], type: RULE_KEYS[ownRole[2]] };
  }
  const match = /^systems\.([^.]+)\.(.+)$/u.exec(key);
  const guess = match ? undefined : closest(key, Object.keys(GLOBAL_KEYS));
  if (guess) return { error: `Unknown setting "${key}". Did you mean "${guess}"?` };
  if (!match) {
    return {
      error:
        `Unknown setting "${key}". Settings: ${GLOBAL_KEYS_HELP}, ` +
        `and per system systems.<name>.<${Object.keys(SYSTEM_KEYS).join('|')}>. ` +
        `Rules: ${Object.keys(RULE_KEYS).join(', ')}. Standard roles: ${STANDARD_ROLES.join(', ')}; roles.<name>.<rule> defines another.`,
    };
  }
  const [, name, field] = match;
  if (field === 'password') {
    return { error: 'A password is not set here, since it would land in a file: use mcp-abap-adt store-credentials.' };
  }
  if (!(field in SYSTEM_KEYS)) {
    const fieldGuess = closest(field, Object.keys(SYSTEM_KEYS));
    return {
      error: fieldGuess
        ? `Unknown system setting "${field}". Did you mean "${fieldGuess}"?`
        : `Unknown system setting "${field}". Settings: ${Object.keys(SYSTEM_KEYS).join(', ')}.`,
    };
  }
  if (!isRcSafeName(name))
    return { error: `"${name}" cannot be a system name: use letters, digits, _ or - (not digits only).` };
  return { path: ['systems', name, ...field.split('.')], type: SYSTEM_KEYS[field] };
}

function coerce(raw: string, type: ValueType): unknown {
  if (type === 'boolean') {
    const normalised = raw.trim().toLowerCase();
    if (['true', 'yes', 'on', '1'].includes(normalised)) return true;
    if (['false', 'no', 'off', '0'].includes(normalised)) return false;
    throw new Error(`"${raw}" is not true or false.`);
  }
  if (type === 'number') {
    if (!/^\d+$/u.test(raw.trim())) throw new Error(`"${raw}" is not a whole number.`);
    return Number(raw.trim());
  }
  if (type === 'role') {
    // Whether the role is defined is the loader's check, which undoes the change when it is not.
    const role = RoleNameSchema.safeParse(raw);
    if (!role.success) throw new Error(`"${raw}" cannot be a role name: ${role.error.issues[0].message}.`);
    return role.data;
  }
  if (type === 'list') {
    // Stored as one comma-separated string, which is what an rc file can hold readably.
    return raw
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean)
      .join(',');
  }
  return raw;
}

/** Arrays and comma-separated strings are the same list. */
function comparable(value: unknown): string {
  return JSON.stringify(Array.isArray(value) ? value.join(',') : value);
}

/** Sets or removes a value at a path and drops the objects that end up empty. */
function setAt(root: RcConfig, path: string[], value: unknown, unset: boolean): void {
  const parents: RcConfig[] = [root];
  let node = root;
  for (const segment of path.slice(0, -1)) {
    const child = node[segment];
    node[segment] = child && typeof child === 'object' && !Array.isArray(child) ? { ...(child as RcConfig) } : {};
    node = node[segment] as RcConfig;
    parents.push(node);
  }
  const field = path.at(-1) as string;
  if (unset) delete node[field];
  else node[field] = value;
  for (let depth = path.length - 2; depth >= 0; depth--) {
    const child = parents[depth][path[depth]] as RcConfig;
    if (Object.keys(child).length > 0) break;
    // An empty systems object stays: it is where the next system goes.
    if (depth === 0 && path[0] === 'systems') break;
    delete parents[depth][path[depth]];
  }
}

function valueAt(settings: Record<string, unknown>, path: string[]): unknown {
  return path.reduce<unknown>((node, segment) => (node as Record<string, unknown> | undefined)?.[segment], settings);
}

function load(deps: ConfigDeps, rcDir: string): Promise<ResolvedAppConfig> {
  // With an injected rcDir (tests) the lookup stays inside it; otherwise it is the ambient one the server uses.
  return loadAppConfig(deps.rcDir ? { homeDir: rcDir, cwd: rcDir, configDir: rcDir, env: deps.env ?? {} } : {});
}

function settingsOf(system: ResolvedSystem): string {
  return Object.entries(system)
    .filter(
      ([key, value]) =>
        key in SYSTEM_KEYS && !['url', 'client', 'keychain', 'role', 'blocked'].includes(key) && value !== undefined,
    )
    .filter(([key, value]) => DEFAULTS[key] !== value)
    .map(([key, value]) => `${key}=${String(value)}`)
    .join(' ');
}

function show(resolved: ResolvedAppConfig, rcPath: string): string {
  const registry = new ConnectionRegistry(resolved);
  const rows = registry
    .listSystems()
    .map((entry) => [
      `${entry.name}${entry.isDefault ? ' *' : ''}`,
      entry.url,
      entry.client ?? '',
      entry.origin,
      entry.credentialSource,
      settingsOf(resolved.systems.get(entry.name) as ResolvedSystem),
      summariseRules(resolved.systems.get(entry.name)?.rules),
    ]);
  const { teamFiles, audit } = resolved;
  const teams = (teamFiles?.files ?? []).map((file) => `${file.name}${file.error ? ' (UNUSABLE)' : ''}`);
  const lines = [
    `defaultSystem       ${resolved.defaultSystem ?? '(none)'}`,
    `importFioriSystems  ${resolved.importFioriSystems === true}`,
    `team files          ${teams.length > 0 ? teams.join(', ') : '(none)'}`,
    `audit log           ${audit?.enabled ? `${audit.dir}${audit.required ? ' (required by a team file)' : ''}` : 'off'}`,
    '',
    rows.length > 0
      ? renderTable(['system', 'url', 'client', 'origin', 'credentials', 'settings', 'restrictions'], rows)
      : 'No systems.',
  ];
  if (resolved.errors.length > 0) {
    lines.push('', 'Problems:', ...resolved.errors.map((error) => `  [${error.scope}] ${error.message}`));
  }
  lines.push('', `Changes go to ${rcPath}. Change one with: mcp-abap-adt config <setting> <value>`);
  return `${lines.join('\n')}\n`;
}

/** `config` alone shows the effective configuration; with a setting it reads, sets or unsets it in the rc file. */
export async function config(options: ConfigOptions, deps: ConfigDeps = {}): Promise<number> {
  const io = deps.io ?? defaultIo;
  const rcDir = deps.rcDir ?? defaultRcDir();
  const rcPath = rcPathIn(rcDir);

  if (!options.key) {
    io.out(show(await load(deps, rcDir), rcPath));
    return 0;
  }

  const key = parseKey(options.key);
  if ('error' in key) {
    io.err(`${key.error}\n`);
    return 2;
  }

  const { config: rc, existed } = await readRc(rcPath);
  const field = key.path.at(-1) as string;

  if (options.value === undefined && !options.unset) {
    const current = valueAt(rc, key.path);
    io.out(current === undefined ? `${options.key} is not set in ${rcPath}.\n` : `${JSON.stringify(current)}\n`);
    return 0;
  }

  let value: unknown;
  if (!options.unset) {
    try {
      value = coerce(options.value as string, key.type);
    } catch (error) {
      io.err(`${error instanceof Error ? error.message : String(error)}\n`);
      return 2;
    }
  }

  const next = structuredClone(rc);
  setAt(next, key.path, value, options.unset === true);

  const before = await load(deps, rcDir);
  const previousText = existed ? await readFile(rcPath, 'utf8') : undefined;
  await writeRc(rcPath, next, existed);

  // Written first and checked with the loader the server uses; a value that makes the configuration worse is undone.
  const after = await load(deps, rcDir);
  const known = new Set(before.errors.map((error) => `${error.scope}|${error.message}`));
  const introduced = after.errors.filter((error) => !known.has(`${error.scope}|${error.message}`));
  // Checked directly: another source may be overriding the default, which would hide the loader's own error.
  if (
    field === 'defaultSystem' &&
    !options.unset &&
    !after.systems.has(String(value)) &&
    !introduced.some((error) => error.message.includes('defaultSystem'))
  ) {
    introduced.push({
      scope: 'global',
      message: `"${String(value)}" is not a configured system. Configured systems: ${[...after.systems.keys()].join(', ') || '(none)'}.`,
    });
  }
  if (introduced.length > 0) {
    if (previousText === undefined) await rm(rcPath, { force: true });
    else await writeFile(rcPath, previousText, 'utf8');
    io.err(
      `Not changed, since it would break the configuration:\n${introduced.map((error) => `  ${error.message}`).join('\n')}\n`,
    );
    return 2;
  }

  io.out(
    `${options.unset ? `Removed ${options.key}` : `${options.key} = ${String(value)}`} (in ${rcPath}). Restart your MCP clients to pick it up.\n`,
  );

  // The rc file is the lowest layer; a config file, the environment or a .env can still win.
  if (!options.unset) {
    const effective =
      key.path[0] === 'systems'
        ? valueAt((after.systems.get(key.path[1]) ?? {}) as Record<string, unknown>, key.path.slice(2))
        : key.path.length === 1
          ? (after as unknown as Record<string, unknown>)[field]
          : valueAt(
              (after.layers ?? []).find((layer) => valueAt(layer.config, key.path) !== undefined)?.config ?? {},
              key.path,
            );
    if (effective !== undefined && comparable(effective) !== comparable(value)) {
      const winner = (after.layers ?? []).find(
        (layer) => !layer.source.endsWith('.mcp-abap-adtrc') && valueAt(layer.config, key.path) !== undefined,
      );
      io.out(
        `But ${options.key} is ${JSON.stringify(effective)} in effect, because ${winner ? winner.source : 'another source'} ` +
          'sets it and takes precedence. Change it there, or it stays in effect.\n',
      );
      return 1;
    }
    // The team files decide a system's role wherever they name one.
    const role =
      key.path[0] === 'systems' && field === 'role' ? after.systems.get(key.path[1])?.rules?.role : undefined;
    if (role && role !== value) {
      io.out(`But a team file makes ${key.path[1]} a ${role} system, and that role is in effect.\n`);
      return 1;
    }
    // Opening a system locally cannot lift a block from a team file.
    const blocked =
      key.path[0] === 'systems' && field === 'blocked' && value === false
        ? after.systems.get(key.path[1])?.rules?.blocked
        : undefined;
    if (blocked) {
      io.out(`But ${key.path[1]} stays blocked: ${blocked}.\n`);
      return 1;
    }
  }
  return 0;
}

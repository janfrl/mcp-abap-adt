import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { parseEnv } from 'node:util';

import { loadConfig } from 'c12';
import { defu } from 'defu';

import { logWarn } from '../lib/log.js';
import { reportUnknownTools, resolveRules, undefinedRole, type ConfigRules } from '../policy/rules.js';
import { discoverFioriSystems } from './fiori.js';
import { defaultAuditDir, defaultSourcesDir, userConfigDir } from './paths.js';
import {
  AppConfigFileSchema,
  AuditConfigSchema,
  type AuditSettings,
  type ConfigError,
  type ConfigLayer,
  formatIssues,
  type ResolvedAppConfig,
  type ResolvedSystem,
  RolesSchema,
  RULE_FIELDS,
  RulesSchema,
  SystemConfigSchema,
  type TeamPolicy,
} from './schema.js';
import { readTeamFiles, teamSettings, type TeamFile } from './teamFiles.js';

export { formatIssues };

/** Base name c12 uses to find mcp-abap-adt.config.{ts,jsonc,yaml,...} and rc files. */
export const CONFIG_NAME = 'mcp-abap-adt';

/** Name of the system synthesised from the SAP_* environment variables. */
export const ENV_SYSTEM_NAME = 'default';

const ENV_KEYS = ['SAP_URL', 'SAP_USERNAME', 'SAP_PASSWORD', 'SAP_CLIENT'] as const;

/** Replaced by SAP_ALLOW_SELF_SIGNED, which matches the config key and its polarity. */
const LEGACY_TLS_ENV = 'TLS_REJECT_UNAUTHORIZED';

export interface LoadAppConfigOptions {
  cwd?: string;
  /** Explicit config file path; also read from MCP_ABAP_ADT_CONFIG. */
  configFile?: string;
  env?: NodeJS.ProcessEnv;
  /** Home directory to search for the Fiori tools store (tests override this). */
  homeDir?: string;
  /** Settings from the command line, which win over the file and the environment. */
  overrides?: AppConfigOverrides;
  /** Directory of the team files; also read from MCP_ABAP_ADT_SOURCES. */
  sourcesDir?: string;
  /** Where the team files and the audit log live by default (tests override this). */
  configDir?: string;
}

/**
 * Anything the config file can express, supplied without a file. JSON carries
 * its own types, which a flat environment variable cannot: `client` has to stay
 * the string "100" rather than becoming the number 100.
 */
export interface AppConfigOverrides {
  defaultSystem?: string;
  importFioriSystems?: boolean;
  systems?: Record<string, unknown>;
}

function parseBoolean(value: string | undefined): boolean | undefined {
  const normalised = value?.trim().toLowerCase();
  if (!normalised) return undefined;
  if (['1', 'true', 'yes'].includes(normalised)) return true;
  if (['0', 'false', 'no'].includes(normalised)) return false;
  return undefined;
}

/**
 * Reads settings from the environment: the whole configuration as JSON in
 * MCP_ABAP_ADT_CONFIG_JSON, plus flat variables for the two that are wanted
 * often enough to deserve a short spelling of their own.
 */
function readEnvConfig(env: NodeJS.ProcessEnv, errors: ConfigError[], sources: string[]): AppConfigOverrides {
  const overrides: AppConfigOverrides = {};

  const json = env.MCP_ABAP_ADT_CONFIG_JSON?.trim();
  if (json) {
    try {
      const parsed: unknown = JSON.parse(json);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new Error('the value is not a JSON object');
      }
      Object.assign(overrides, parsed);
      sources.push('MCP_ABAP_ADT_CONFIG_JSON');
    } catch (error) {
      errors.push({
        scope: 'global',
        message: `MCP_ABAP_ADT_CONFIG_JSON could not be read: ${error instanceof Error ? error.message : String(error)}`,
      });
    }
  }

  const importFiori = parseBoolean(env.SAP_IMPORT_FIORI_SYSTEMS);
  if (importFiori !== undefined) {
    overrides.importFioriSystems = importFiori;
    sources.push('SAP_IMPORT_FIORI_SYSTEMS');
  }

  const defaultSystem = env.SAP_DEFAULT_SYSTEM?.trim();
  if (defaultSystem) {
    overrides.defaultSystem = defaultSystem;
    sources.push('SAP_DEFAULT_SYSTEM');
  }

  return overrides;
}

/**
 * Lays a config-file entry over an imported system so an override only has to
 * name what it changes. Without this, adjusting one setting on a system that
 * came from the SAP Fiori tools store would mean repeating its url and client.
 */
function mergeOverride(base: ResolvedSystem, override: unknown): unknown {
  if (!override || typeof override !== 'object' || Array.isArray(override)) return override;
  const explicit = Object.fromEntries(Object.entries(override).filter(([, value]) => value !== undefined));
  return { ...base, ...explicit };
}

/**
 * Fills `env` from the .env file in `cwd`, leaving every variable that is
 * already set alone. It has to run before anything reads the environment: the
 * SAP_* variables and MCP_ABAP_ADT_CONFIG are read first, so a .env loaded on
 * the way to the config file would arrive too late for them.
 */
function loadDotenv(cwd: string, env: NodeJS.ProcessEnv): void {
  let text: string;
  try {
    text = readFileSync(join(cwd, '.env'), 'utf8');
  } catch {
    return; // absent, which is the normal case
  }
  for (const [name, value] of Object.entries(parseEnv(text))) {
    if (env[name] === undefined) env[name] = value;
  }
}

/** The files of a directory whose names start with a prefix; none when the directory cannot be read. */
function filesStartingWith(dir: string, prefix: string): string[] {
  try {
    return readdirSync(dir)
      .filter((name) => name.startsWith(prefix))
      .map((name) => join(dir, name));
  } catch {
    return [];
  }
}

/**
 * The config file a failed load was reading, since the JSON, YAML and TOML parsers do not name it.
 * Without a named file it is the one the working directory holds; with several, which one failed cannot be told.
 */
function configFileBehind(named: string | undefined, cwd: string, reason: string): string | undefined {
  const candidates = named
    ? [resolve(cwd, named)]
    : [
        ...filesStartingWith(cwd, `${CONFIG_NAME}.config.`),
        ...filesStartingWith(join(cwd, '.config'), `${CONFIG_NAME}.`),
      ];
  return candidates.length === 1 && !reason.includes(basename(candidates[0])) ? candidates[0] : undefined;
}

/**
 * Loads the server configuration from a config file, the SAP Fiori tools store
 * and the SAP_* environment variables.
 *
 * This function never throws. A stdio MCP server that dies before the
 * handshake surfaces in clients as an opaque "server failed to start", so
 * every problem is collected in `errors` instead and reported through the
 * ListSystems tool and stderr.
 */
export async function loadAppConfig(options: LoadAppConfigOptions = {}): Promise<ResolvedAppConfig> {
  const env = options.env ?? process.env;
  loadDotenv(options.cwd ?? process.cwd(), env);
  const errors: ConfigError[] = [];
  const sources: string[] = [];
  const systems = new Map<string, ResolvedSystem>();

  // Precedence: command line over environment over file. c12 applies
  // `overrides` above every discovered layer and merges with defu, which is a
  // deep merge, so `systems` combines entry by entry rather than being
  // replaced. A file is therefore optional; the common setup needs none.
  const envSources: string[] = [];
  const overrides = defu(options.overrides ?? {}, readEnvConfig(env, errors, envSources));
  sources.push(...envSources);
  // Highest precedence first, so a caller can tell which layer a setting comes from.
  const layers: ConfigLayer[] = [];
  if (Object.keys(overrides).length > 0) {
    const label = [options.overrides ? 'the command line' : '', ...envSources].filter(Boolean).join(', ');
    layers.push({ source: label, config: overrides as Record<string, unknown> });
  }

  let rawConfig: unknown = {};
  try {
    const loaded = await loadConfig<AppConfigOverrides>({
      name: CONFIG_NAME,
      cwd: options.cwd,
      configFile: options.configFile ?? env.MCP_ABAP_ADT_CONFIG,
      // Loaded above already, before the environment is read.
      dotenv: false,
      // Also reads .mcp-abap-adtrc from the user's config directory, which is
      // the only way to configure the server once for several MCP clients: a
      // client spawns it with a filtered environment, so a machine-wide
      // MCP_ABAP_ADT_CONFIG never arrives. rc files coerce types, which the
      // client field allows for.
      globalRc: true,
      overrides,
    });
    rawConfig = loaded.config ?? {};
    for (const layer of loaded.layers ?? []) {
      if (!layer.configFile) continue;
      sources.push(layer.configFile);
      const source = layer.cwd ? `${layer.configFile}.* in ${layer.cwd}` : layer.configFile;
      layers.push({ source, config: (layer.config ?? {}) as Record<string, unknown> });
    }
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    const file = configFileBehind(options.configFile ?? env.MCP_ABAP_ADT_CONFIG, options.cwd ?? process.cwd(), reason);
    errors.push({
      scope: 'global',
      message: `Could not read the configuration${file ? ` in ${file}` : ''}: ${reason}`,
    });
    // Losing the file must not lose the command line and the environment too.
    rawConfig = overrides;
  }

  const configDir = options.configDir ?? userConfigDir(env);
  // Without XDG_CONFIG_HOME, c12 also reads the rc file in ~/.config and lets it win over the one in the home directory.
  // Every command of this server writes the latter, so a change made there could silently stay without effect.
  const shadowingRc = join(options.homeDir ?? homedir(), '.config', `.${CONFIG_NAME}rc`);
  if (!env.XDG_CONFIG_HOME && dirname(shadowingRc) !== configDir && existsSync(shadowingRc)) {
    errors.push({
      scope: 'global',
      message: `${shadowingRc} is read as well and overrides ${join(configDir, `.${CONFIG_NAME}rc`)}, which the commands of this server write to. Move its settings there and delete it.`,
    });
  }

  // Team files lie below every local layer: their connection settings are
  // defaults a user can override, while their rules are applied further down.
  const teamDir = options.sourcesDir ?? env.MCP_ABAP_ADT_SOURCES ?? defaultSourcesDir(configDir);
  const team = await readTeamFiles(teamDir);
  const teamLayer = teamSettings(team.files, errors);
  rawConfig = defu(rawConfig as Record<string, unknown>, teamLayer.config);
  for (const { info, file } of team.files) {
    if (!file) continue;
    sources.push(`team file ${info.path}`);
    const own = Object.fromEntries(
      Object.entries(teamLayer.config.systems as Record<string, unknown>).filter(
        ([name]) => teamLayer.owners.get(name) === info.name,
      ),
    );
    layers.push({ source: `team file "${info.name}" (${info.path})`, config: { ...file, systems: own } });
  }

  const appParsed = AppConfigFileSchema.safeParse(rawConfig);
  const app = appParsed.success ? appParsed.data : AppConfigFileSchema.parse({});
  if (!appParsed.success) {
    errors.push({
      scope: 'global',
      message: `Invalid configuration: ${formatIssues(appParsed.error)}`,
    });
  }

  // Imported systems are resolved first so config-file entries can override
  // individual settings on them instead of replacing them wholesale.
  const imported = new Map<string, ResolvedSystem>();
  // Systems whose rules could not be read; they are blocked rather than run without them.
  const brokenRules = new Map<string, string>();
  if (app.importFioriSystems) {
    const discovered = await discoverFioriSystems(options.homeDir);
    errors.push(...discovered.errors);
    sources.push(...discovered.sources);
    for (const [name, system] of discovered.systems) {
      imported.set(name, { ...system, origin: 'fiori-tools' });
    }
  }

  for (const [name, value] of Object.entries(app.systems)) {
    const base = imported.get(name);
    const parsed = SystemConfigSchema.safeParse(base ? mergeOverride(base, value) : value);
    if (!parsed.success) {
      // A broken override leaves the imported system in place rather than
      // removing it: a typo in one optional setting should not cost access to
      // the whole system. Entries with no import to fall back on are dropped.
      // An override that restricts the system is the exception: falling back
      // would run it without the restriction, so it is blocked instead.
      if (base && hasRuleField(value)) brokenRules.set(name, 'its rules in the configuration are invalid');
      errors.push({
        scope: `system:${name}`,
        message: base
          ? `The override for imported system "${name}" was ignored, the imported settings are used instead: ${formatIssues(parsed.error)}`
          : `Invalid system "${name}": ${formatIssues(parsed.error)}`,
      });
      continue;
    }
    imported.delete(name);
    const teamFile = teamLayer.owners.get(name);
    systems.set(name, {
      ...parsed.data,
      origin: teamFile ? 'team-file' : base ? 'fiori-tools' : 'config-file',
      ...(teamFile ? { teamFile } : {}),
    });
    if (parsed.data.password) {
      logWarn(
        `system "${name}" has a plaintext password in the configuration file. Prefer "passwordEnv" or "keychain": true.`,
      );
    }
  }

  for (const [name, system] of imported) systems.set(name, system);

  applyEnvFallback({ env, systems, errors, sources });

  // Over the final set, so imported and SAP_* systems are covered too.
  // Allowed, because local trial systems speak plain http; but said once.
  for (const [name, system] of systems) {
    if (system.url.startsWith('http:')) {
      logWarn(`system "${name}" uses plain http, so its password travels unencrypted. Fine for a local sandbox only.`);
    }
  }

  const defaultSystem = resolveDefaultSystem(app.defaultSystem, systems, errors);

  const configRules = readConfigRules(app, errors);
  const teamBroken = checkTeamFiles(team, teamDir, errors);
  const policies = team.files.flatMap((file) => (file.policy ? [file.policy] : []));
  for (const [name, system] of systems) {
    const reason = teamBroken ?? configRules.error ?? brokenRules.get(name);
    system.rules = resolveRules(name, system, configRules, policies, reason);
    const unknownRole = undefinedRole(system.rules.role, configRules, policies);
    if (unknownRole)
      errors.push({ scope: `system:${name}`, message: `System "${name}" is blocked, since ${unknownRole}.` });
  }
  const audit = readAudit(app.audit, policies, configDir, errors);

  if (systems.size === 0) {
    errors.push({
      scope: 'global',
      message: await describeNothingConfigured(app.importFioriSystems, options.homeDir),
    });
  }

  return {
    defaultSystem,
    importFioriSystems: app.importFioriSystems,
    systems,
    errors,
    sources,
    layers,
    teamFiles: { dir: teamDir, files: team.files.map((file) => file.info) },
    audit,
  };
}

function hasRuleField(value: unknown): boolean {
  return Boolean(value) && typeof value === 'object' && RULE_FIELDS.some((field) => field in (value as object));
}

/**
 * The rules for all systems and per role. Invalid ones block every system
 * until they are fixed: a misspelt restriction must not turn into none.
 */
function readConfigRules(
  app: { rules?: unknown; roles?: unknown; policy?: unknown },
  errors: ConfigError[],
): ConfigRules & { error?: string } {
  if (app.policy !== undefined) {
    errors.push({
      scope: 'global',
      message:
        '"policy" has no effect in a configuration; it belongs in a team file, added with mcp-abap-adt setup --from.',
    });
  }
  const rules = RulesSchema.optional().safeParse(app.rules);
  const roles = RolesSchema.optional().safeParse(app.roles);
  const problems = [
    ...(rules.success ? [] : [`rules: ${formatIssues(rules.error)}`]),
    ...(roles.success ? [] : [`roles: ${formatIssues(roles.error)}`]),
  ];
  if (problems.length > 0) {
    errors.push({
      scope: 'global',
      message: `Invalid rules, so every system is blocked until they are fixed: ${problems.join('; ')}`,
    });
    return { error: 'the rules in the configuration are invalid' };
  }
  reportUnknownTools(rules.data, 'rules', errors);
  for (const [role, roleRules] of Object.entries(roles.data ?? {})) {
    reportUnknownTools(roleRules, `roles.${role}`, errors);
  }
  return { rules: rules.data, roles: roles.data };
}

/** Reports what is wrong with the team files, and returns why every system is blocked when one cannot be used. */
function checkTeamFiles(
  team: { files: TeamFile[]; error?: string },
  dir: string,
  errors: ConfigError[],
): string | undefined {
  if (team.error) {
    errors.push({
      scope: 'global',
      message: `The team files in ${dir} cannot be read, so every system is blocked: ${team.error}`,
    });
    return `the team files cannot be read: ${team.error}`;
  }
  let broken: string | undefined;
  for (const { info, policy } of team.files) {
    if (info.error) {
      errors.push({
        scope: 'global',
        message: `Team file "${info.name}" (${info.path}) cannot be used, so every system is blocked: ${info.error}`,
      });
      broken ??= `team file "${info.name}" cannot be used: ${info.error}`;
      continue;
    }
    if (!policy) continue;
    const where = `Team file "${info.name}"`;
    reportUnknownTools(policy.rules, `${where} (policy.rules)`, errors);
    for (const [role, rules] of Object.entries(policy.roles ?? {})) {
      reportUnknownTools(rules, `${where} (policy.roles.${role})`, errors);
    }
    for (const [name, entry] of Object.entries(policy.systems)) {
      reportUnknownTools(entry, `${where} (systems.${name})`, errors);
    }
  }
  return broken;
}

/** On by the configuration or by a team file; a team file that requires it also makes it fail closed. */
function readAudit(raw: unknown, policies: TeamPolicy[], configDir: string, errors: ConfigError[]): AuditSettings {
  const required = policies.some((policy) => policy.audit);
  const parsed = AuditConfigSchema.optional().safeParse(raw);
  if (!parsed.success) {
    errors.push({
      scope: 'global',
      message: `Invalid audit settings, so the audit log is on with its defaults: ${formatIssues(parsed.error)}`,
    });
    return { enabled: true, dir: defaultAuditDir(configDir), required };
  }
  return {
    enabled: required || parsed.data?.enabled === true,
    dir: parsed.data?.dir ?? defaultAuditDir(configDir),
    required,
  };
}

/** Names at most this many systems before summarising the rest. */
const HINT_LIMIT = 5;

/**
 * The message for a server with nothing to connect to.
 *
 * When importing was not asked for, this looks in the SAP Fiori tools store to
 * report what is sitting there unused. Naming the systems is the difference
 * between a wall of options and one that obviously applies. Adopting them
 * without being asked would be something else entirely: it would hand a model
 * read access to every system a developer has saved, production included, which
 * is why `importFioriSystems` stays off by default.
 *
 * Only the store's metadata is read, never a credential; those live in the OS
 * keychain and are fetched per system on its first request.
 */
async function describeNothingConfigured(importedAlready: boolean, homeDir?: string): Promise<string> {
  const base = 'No SAP system is configured.';
  const routes =
    'Add systems with mcp-abap-adt setup (or add for a single one), or set SAP_URL, SAP_USERNAME, SAP_PASSWORD and SAP_CLIENT.';

  if (!importedAlready) {
    const available = await findImportableSystems(homeDir);
    if (available.length > 0) {
      const shown = available.slice(0, HINT_LIMIT).join(', ');
      const rest = available.length - HINT_LIMIT;
      const listed = rest > 0 ? `${shown} and ${rest} more` : shown;
      return `${base} ${available.length} system${available.length === 1 ? '' : 's'} saved by the SAP Fiori tools VS Code extension could be used (${listed}): mcp-abap-adt config importFioriSystems true, or SAP_IMPORT_FIORI_SYSTEMS=true, adopts them together with their stored passwords. ${routes}`;
    }
  }

  return `${base} ${importedAlready ? routes : `mcp-abap-adt config importFioriSystems true adopts systems saved by the SAP Fiori tools VS Code extension. ${routes}`}`;
}

/** A look, not a load: discovery problems are somebody else's message. */
async function findImportableSystems(homeDir?: string): Promise<string[]> {
  try {
    const discovered = await discoverFioriSystems(homeDir);
    return [...discovered.systems.keys()];
  } catch {
    return [];
  }
}

function isTruthy(value: string): boolean {
  return value === '1' || value === 'true' || value === 'yes';
}

/**
 * SAP_ALLOW_SELF_SIGNED mirrors the config key in both name and polarity.
 * TLS_REJECT_UNAUTHORIZED is the inverted spelling older versions documented
 * (but never read); it still works so an upgrade needs no edit.
 */
function readAllowSelfSigned(env: NodeJS.ProcessEnv): boolean {
  const current = env.SAP_ALLOW_SELF_SIGNED?.trim().toLowerCase();
  if (current) return isTruthy(current);

  const legacy = env[LEGACY_TLS_ENV]?.trim().toLowerCase();
  if (!legacy) return false;

  logWarn(
    `${LEGACY_TLS_ENV} is deprecated; use SAP_ALLOW_SELF_SIGNED=true instead (note the inverted meaning: ${LEGACY_TLS_ENV}=0 equals SAP_ALLOW_SELF_SIGNED=true).`,
  );
  return legacy === '0' || legacy === 'false';
}

/** Unlike the others this one defaults to true, so only an explicit no counts. */
function readAllowFreeSql(env: NodeJS.ProcessEnv): boolean {
  const value = env.SAP_ALLOW_FREE_SQL?.trim().toLowerCase();
  if (!value) return true;
  return !(value === '0' || value === 'false' || value === 'no');
}

function applyEnvFallback(ctx: {
  env: NodeJS.ProcessEnv;
  systems: Map<string, ResolvedSystem>;
  errors: ConfigError[];
  sources: string[];
}): void {
  const { env, systems, errors, sources } = ctx;
  const present = ENV_KEYS.filter((key) => env[key]);
  if (present.length === 0) return;

  if (present.length < ENV_KEYS.length) {
    const missing = ENV_KEYS.filter((key) => !env[key]);
    errors.push({
      scope: 'global',
      message: `Incomplete SAP_* environment configuration, missing: ${missing.join(', ')}. Set all of ${ENV_KEYS.join(', ')}, or add systems with mcp-abap-adt setup.`,
    });
    return;
  }

  if (systems.has(ENV_SYSTEM_NAME)) {
    errors.push({
      scope: 'global',
      message: `The SAP_* environment variables were ignored because a system named "${ENV_SYSTEM_NAME}" is already configured.`,
    });
    return;
  }

  const parsed = SystemConfigSchema.safeParse({
    url: env.SAP_URL,
    client: env.SAP_CLIENT,
    language: env.SAP_LANGUAGE || undefined,
    username: env.SAP_USERNAME,
    password: env.SAP_PASSWORD,
    allowSelfSigned: readAllowSelfSigned(env),
    allowFreeSql: readAllowFreeSql(env),
  });

  if (!parsed.success) {
    errors.push({
      scope: `system:${ENV_SYSTEM_NAME}`,
      message: `Invalid SAP_* environment configuration: ${formatIssues(parsed.error)}`,
    });
    return;
  }

  systems.set(ENV_SYSTEM_NAME, { ...parsed.data, origin: 'environment' });
  sources.push('SAP_* environment variables');
}

function resolveDefaultSystem(
  configured: string | undefined,
  systems: Map<string, ResolvedSystem>,
  errors: ConfigError[],
): string | undefined {
  if (configured) {
    if (systems.has(configured)) return configured;
    errors.push({
      scope: 'global',
      message: `defaultSystem "${configured}" is not a configured system. Known systems: ${[...systems.keys()].join(', ') || '(none)'}.`,
    });
  }
  if (systems.has(ENV_SYSTEM_NAME)) return ENV_SYSTEM_NAME;
  if (systems.size === 1) return [...systems.keys()][0];
  return undefined;
}

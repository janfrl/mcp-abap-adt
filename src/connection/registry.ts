import { credentialSourceOf, defaultCredentialProviders } from '../auth/resolve.js';
import type { CredentialProvider, CredentialSource } from '../auth/types.js';
import type {
  AuditSettings,
  ConfigError,
  EffectiveRules,
  ResolvedAppConfig,
  Role,
  SystemOrigin,
  TeamFileInfo,
} from '../config/schema.js';
import { formatSelector, type FieldSelector, type TableSelector } from '../config/selectors.js';
import { allowedAtcVariants, deniedAtcVariants, UNRESTRICTED } from '../policy/rules.js';
import { SapConnection, type SapConnectionDeps } from './SapConnection.js';

/** Raised when a tool asks for a system that is not configured. */
export class UnknownSystemError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UnknownSystemError';
  }
}

/** Non-secret description of a configured system, safe to hand to a model. */
export interface SystemInfo {
  name: string;
  url: string;
  client?: string;
  language?: string;
  authType: string;
  credentialSource: CredentialSource | 'none';
  allowSelfSigned: boolean;
  allowFreeSql: boolean;
  isDefault: boolean;
  /** Where the system was defined, which is where a change has to be made. */
  origin: SystemOrigin;
  /** The team file that defines the system, when it comes from one. */
  teamFile?: string;
  role?: Role;
  /** Why every tool call on the system is refused. */
  blocked?: string;
  disabledTools?: string[];
  /**
   * What GetTableContents and ExecuteQuery may read. An entry is a name with `*` as a wildcard, or
   * `class:` (delivery class), `package:` or `component:` (application component). A call has to name
   * something on each allow list; nothing it reads, a view's tables included, may be on deny, unless
   * it is read through something on except.
   */
  tables?: { allow?: string[][]; deny?: string[]; except?: string[] };
  /** Fields left out of every result: `TABLE-FIELD`, or `element:` for a data element. */
  hiddenFields?: string[];
  /** As `TABLE-FIELD`: of a table named here, only these fields are shown. Other tables keep all of theirs. */
  allowedFields?: string[];
  maxRows?: number;
  /** The check variants GetAtcFindings may run: only those under allow, where it is given, and none under deny. */
  atcVariants?: { allow?: string[]; deny?: string[] };
}

export interface ConnectionRegistryDeps extends SapConnectionDeps {
  providers?: CredentialProvider[];
}

function unique(selectors: Array<TableSelector | FieldSelector>): string[] {
  return [...new Set(selectors.map(formatSelector))];
}

/** The table rules of a system as they are written in a configuration; lists that say nothing are left out. */
function tableRulesOf(rules: EffectiveRules): SystemInfo['tables'] {
  const allow = rules.tables.allow.map((list) => unique(list.selectors));
  const deny = unique(rules.tables.deny.flatMap((list) => list.selectors));
  const except = unique(rules.tables.except.flatMap((list) => list.selectors));
  if (allow.length === 0 && deny.length === 0 && except.length === 0) return undefined;
  return {
    ...(allow.length > 0 ? { allow } : {}),
    ...(deny.length > 0 ? { deny } : {}),
    ...(except.length > 0 ? { except } : {}),
  };
}

/** Owns one lazily created SapConnection per configured system. */
export class ConnectionRegistry {
  readonly #connections = new Map<string, SapConnection>();
  readonly #providers: CredentialProvider[];

  constructor(
    private readonly config: ResolvedAppConfig,
    private readonly deps: ConnectionRegistryDeps = {},
  ) {
    this.#providers = deps.providers ?? defaultCredentialProviders();
  }

  get defaultSystem(): string | undefined {
    return this.config.defaultSystem;
  }

  get configErrors(): ConfigError[] {
    return this.config.errors;
  }

  get systemNames(): string[] {
    return [...this.config.systems.keys()];
  }

  get teamFiles(): TeamFileInfo[] {
    return this.config.teamFiles?.files ?? [];
  }

  get audit(): AuditSettings | undefined {
    return this.config.audit;
  }

  /** The restrictions in effect for a configured system. */
  rulesFor(name: string): EffectiveRules {
    return this.config.systems.get(name)?.rules ?? UNRESTRICTED;
  }

  get(systemName?: string): SapConnection {
    const wanted = systemName ?? this.config.defaultSystem;
    if (!wanted) {
      throw new UnknownSystemError(
        `No system was given and no default system is configured. ${this.#available()} ` +
          'Pass the "system" argument, or set a default: mcp-abap-adt default <name>',
      );
    }

    // A name is written in another case more often than it is wrong.
    // The connection carries the configured spelling, which is what the rules of a system are looked up by.
    const name = this.config.systems.has(wanted)
      ? wanted
      : this.systemNames.find((known) => known.toLowerCase() === wanted.toLowerCase());
    const system = name === undefined ? undefined : this.config.systems.get(name);
    if (name === undefined || !system) {
      throw new UnknownSystemError(`Unknown system "${wanted}". ${this.#available()}`);
    }

    let connection = this.#connections.get(name);
    if (!connection) {
      connection = new SapConnection(name, system, {
        fetch: this.deps.fetch,
        providers: this.#providers,
      });
      this.#connections.set(name, connection);
    }
    return connection;
  }

  listSystems(): SystemInfo[] {
    return [...this.config.systems].map(([name, system]) => {
      const rules = system.rules ?? UNRESTRICTED;
      const disabledTools = Object.keys(rules.disabledTools);
      const atcVariants = allowedAtcVariants(rules);
      const info: SystemInfo = {
        name,
        url: system.url,
        client: system.client,
        language: system.language,
        authType: system.authType,
        credentialSource: credentialSourceOf(system, this.#providers) ?? 'none',
        allowSelfSigned: system.allowSelfSigned,
        allowFreeSql: system.allowFreeSql && !rules.disabledTools.ExecuteQuery,
        isDefault: name === this.config.defaultSystem,
        origin: system.origin,
      };
      if (system.teamFile) info.teamFile = system.teamFile;
      // Restrictions only appear when there are any, which keeps an unrestricted system's entry short.
      if (rules.role) info.role = rules.role;
      if (rules.blocked) info.blocked = rules.blocked;
      if (disabledTools.length > 0) info.disabledTools = disabledTools;
      const tables = tableRulesOf(rules);
      if (tables) info.tables = tables;
      const hiddenFields = unique(rules.hiddenFields.flatMap((rule) => rule.selectors));
      if (hiddenFields.length > 0) info.hiddenFields = hiddenFields;
      const allowedFields = unique(rules.allowedFields.flatMap((rule) => rule.selectors));
      if (allowedFields.length > 0) info.allowedFields = allowedFields;
      if (rules.maxRows) info.maxRows = rules.maxRows.limit;
      const deniedVariants = deniedAtcVariants(rules);
      if (atcVariants || deniedVariants.length > 0) {
        info.atcVariants = {
          ...(atcVariants ? { allow: atcVariants } : {}),
          ...(deniedVariants.length > 0 ? { deny: deniedVariants } : {}),
        };
      }
      return info;
    });
  }

  async closeAll(): Promise<void> {
    await Promise.all([...this.#connections.values()].map((connection) => connection.close()));
    this.#connections.clear();
  }

  #available(): string {
    const names = this.systemNames;
    return names.length ? `Configured systems: ${names.join(', ')}.` : 'No systems are configured.';
  }
}

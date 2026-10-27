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
  /** A table has to match a pattern in each allow list and none in deny. */
  tables?: { allow?: string[][]; deny?: string[] };
  /** The check variants GetAtcFindings may run: only those under allow, where it is given, and none under deny. */
  atcVariants?: { allow?: string[]; deny?: string[] };
}

export interface ConnectionRegistryDeps extends SapConnectionDeps {
  providers?: CredentialProvider[];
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
    const name = systemName ?? this.config.defaultSystem;
    if (!name) {
      throw new UnknownSystemError(
        `No system was given and no default system is configured. ${this.#available()} ` +
          'Pass the "system" argument, or set a default: mcp-abap-adt default <name>',
      );
    }

    const system = this.config.systems.get(name);
    if (!system) {
      throw new UnknownSystemError(`Unknown system "${name}". ${this.#available()}`);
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
      const tableAllow = rules.tables.allow.map((list) => list.patterns);
      const tableDeny = rules.tables.deny.flatMap((list) => list.patterns);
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
      if (tableAllow.length > 0 || tableDeny.length > 0) {
        info.tables = {};
        if (tableAllow.length > 0) info.tables.allow = tableAllow;
        if (tableDeny.length > 0) info.tables.deny = tableDeny;
      }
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

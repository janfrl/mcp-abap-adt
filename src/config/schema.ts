import { z } from 'zod';

import {
  parseAllowedField,
  parseFieldSelector,
  parseTableSelector,
  type FieldSelector,
  type TableSelector,
} from './selectors.js';

/**
 * Authentication methods a system can use. Only Basic authentication is
 * implemented today; on-premise ADT (`/sap/bc/adt`) is a plain ICF node and
 * does not accept OAuth bearer tokens, so an OAuth option would only ever
 * apply to the BTP ABAP Environment.
 */
export const AUTH_TYPES = ['basic'] as const;
export type AuthType = (typeof AUTH_TYPES)[number];

export function formatIssues(error: { issues: Array<{ path: PropertyKey[]; message: string }> }): string {
  return error.issues.map((issue) => `${issue.path.join('.') || '(root)'}: ${issue.message}`).join('; ');
}

/**
 * The roles every configuration knows, from least to most sensitive. Further
 * ones are defined by naming them under `roles`; only production is blocked
 * by default.
 */
export const STANDARD_ROLES = ['sandbox', 'development', 'qa', 'production'] as const;

/** A role name has to survive the rc file format, which nests on dots. */
export const RoleNameSchema = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z][a-z0-9_-]*$/u, 'a role name is lower-case letters, digits, _ or -, starting with a letter');

export type Role = string;

/**
 * A list of names. An rc file has no arrays worth writing by hand, so a
 * comma-separated string counts as a list too.
 */
function listOf<Item extends z.ZodType>(item: Item) {
  return z.preprocess(
    (value) =>
      typeof value === 'string'
        ? value
            .split(',')
            .map((entry) => entry.trim())
            .filter(Boolean)
        : value,
    z.array(item),
  );
}

const NameListSchema = listOf(z.string().trim().min(1));

const AllowDenySchema = z.strictObject({ allow: NameListSchema.optional(), deny: NameListSchema.optional() });

/** A list whose entries have to read as selectors; what is wrong with one is said in its own words. */
function selectorList(parse: (text: string) => object) {
  return listOf(
    z
      .string()
      .trim()
      .min(1)
      .superRefine((value, context) => {
        const parsed = parse(value);
        if ('error' in parsed) context.addIssue({ code: 'custom', message: String(parsed.error) });
      }),
  );
}

/**
 * Which tables, views and CDS entities GetTableContents and ExecuteQuery may read. An entry is a name,
 * in which `*` matches any run of characters, or one of `class:A` (the delivery class of a table),
 * `package:ZHR*` and `component:PA*` (the package or application component an object belongs to).
 */
const TableRulesSchema = z.strictObject({
  /** What a call may name. What a view named here reads in turn is not compared with this list. */
  allow: selectorList(parseTableSelector).optional(),
  /** What may not be read, neither directly nor through a view or CDS entity, however deeply nested. */
  deny: selectorList(parseTableSelector).optional(),
  /** Reviewed objects that are read as they are: neither `deny` nor hidden fields apply to them or behind them. */
  except: selectorList(parseTableSelector).optional(),
});

const FieldRulesSchema = z.strictObject({
  /**
   * The only fields shown of the tables named here, as `TABLE-FIELD` with the table spelt out and
   * `*` allowed in the field. A table no entry names keeps all its fields.
   */
  allow: selectorList(parseAllowedField).optional(),
  /**
   * Fields left out of every result: `TABLE-FIELD`, with `*` on either side, or `element:NAME`
   * for every field typed with that data element, in every table.
   */
  hide: selectorList(parseFieldSelector).optional(),
});

/**
 * Restrictions that can be set for all systems, per role and per system.
 * Lists add up across these levels: a deny anywhere denies, and a name has to
 * pass every allow list that exists.
 */
export const RulesSchema = z.strictObject({
  /** Refuses every tool call on the system. */
  blocked: z.boolean().optional(),
  /** Tool names. A tool disabled for every system is not offered at all. */
  tools: AllowDenySchema.optional(),
  tables: TableRulesSchema.optional(),
  fields: FieldRulesSchema.optional(),
  /** The most rows one call may return. */
  maxRows: z.number().int().positive().optional(),
  /** ATC check variants GetAtcFindings may run: only those on allow, where there is one, and none on deny. */
  atcVariants: AllowDenySchema.optional(),
});

export type Rules = z.infer<typeof RulesSchema>;

export const RolesSchema = z.record(RoleNameSchema, RulesSchema);

export type RoleRules = z.infer<typeof RolesSchema>;

export const AuditConfigSchema = z.strictObject({
  enabled: z.boolean().default(false),
  /** Directory for the monthly log files; defaults to .mcp-abap-adt/audit in the user's config directory. */
  dir: z.string().min(1).optional(),
});

const ClientSchema = z
  .union([z.string(), z.number().int().nonnegative()])
  .transform(String)
  .refine((value) => /^\d{3}$/.test(value), 'client must be a three digit SAP client, e.g. "100"');

export const SystemConfigSchema = z.object({
  /** Base URL of the SAP system, e.g. https://vhcalnplci.dummy.nodomain:44300 */
  // A user:password@ part would be echoed by ListSystems and doctor, which
  // promise to show no credentials, and the connection drops it anyway.
  url: z.url().refine(
    (value) => {
      // A value z.url() already rejected is not this check's business.
      if (!URL.canParse(value)) return true;
      const parsed = new URL(value);
      return parsed.username === '' && parsed.password === '';
    },
    { message: 'must not carry a username or password - use "keychain": true or "passwordEnv" instead' },
  ),
  /**
   * Three digit SAP client. Omitted means the system's default client is used.
   *
   * A number is accepted as well as a string, because rc files coerce types and
   * would otherwise turn a written 100 into something the schema rejects. The
   * conversion is lossless for every valid client: rc9 only makes a number of a
   * value without a leading zero, and those survive String() unchanged, while
   * 010 and 000 stay strings. A number that is not three digits still fails
   * below rather than being padded into a different client.
   */
  client: ClientSchema.optional(),
  /** Two letter logon language, e.g. "EN". */
  language: z.string().min(1).optional(),
  authType: z.enum(AUTH_TYPES).default('basic'),
  username: z.string().min(1).optional(),
  /** Plaintext password. Discouraged — prefer passwordEnv or keychain. */
  password: z.string().optional(),
  /** Name of an environment variable holding the password. */
  passwordEnv: z.string().min(1).optional(),
  /** Look the credentials up in the OS keychain (SAP Fiori tools compatible). */
  keychain: z.boolean().default(false),
  /** Accept self-signed / untrusted TLS certificates for this system only. */
  allowSelfSigned: z.boolean().default(false),
  /**
   * Allow the ExecuteQuery tool to run free SELECT statements against this
   * system. On by default: the alternative is GetTableContents, which reads
   * whole tables with SELECT *, so switching this off makes a model read more
   * data rather than less. Turn it off where any ad-hoc query is unwelcome.
   */
  allowFreeSql: z.boolean().default(true),
  // One minute rather than thirty seconds: a full GetTableContents or a heavy
  // join legitimately crosses 30s, and the cost of the higher ceiling is only
  // paid when a host hangs - failures still arrive as fast as ever.
  timeoutMs: z.number().int().positive().default(60_000),
  /** A standard role or one defined under `roles`. Production systems are blocked unless opened deliberately. */
  role: RoleNameSchema.optional(),
  blocked: RulesSchema.shape.blocked,
  tools: RulesSchema.shape.tools,
  tables: RulesSchema.shape.tables,
  fields: RulesSchema.shape.fields,
  maxRows: RulesSchema.shape.maxRows,
  atcVariants: RulesSchema.shape.atcVariants,
});

export type SystemConfig = z.infer<typeof SystemConfigSchema>;
export type SystemConfigInput = z.input<typeof SystemConfigSchema>;

/** The fields of a system entry that restrict it; in a team file they are binding. */
export const RULE_FIELDS = [
  'role',
  'blocked',
  'tools',
  'tables',
  'fields',
  'maxRows',
  'atcVariants',
  'allowFreeSql',
] as const;

export const AppConfigFileSchema = z.object({
  /** Name of the system used when a tool call omits the `system` argument. */
  defaultSystem: z.string().optional(),
  /** Adopt systems saved by the SAP Fiori tools VS Code extension. */
  importFioriSystems: z.boolean().default(false),
  /**
   * Systems are validated one by one so a single malformed entry does not
   * take down the whole configuration.
   */
  systems: z.record(z.string(), z.unknown()).default({}),
  // Validated on their own as well: a typo in a rule must block, not cost every system.
  rules: z.unknown().optional(),
  roles: z.unknown().optional(),
  audit: z.unknown().optional(),
  /** Only meaningful in a team file, where it holds the rules that bind. */
  policy: z.unknown().optional(),
});

export type AppConfigFile = z.input<typeof AppConfigFileSchema>;

/** A system a team file restricts, recognised by its URL and client rather than by its local name. */
export const PolicySystemSchema = RulesSchema.extend({
  url: z.url(),
  client: ClientSchema.optional(),
  role: RoleNameSchema.optional(),
  /** `false` switches ExecuteQuery off, as it does in a configuration. */
  allowFreeSql: z.boolean().optional(),
});

export type PolicySystem = z.infer<typeof PolicySystemSchema>;

/** The `policy` section of a team file: rules that local settings cannot loosen. */
export const TeamPolicySchema = z.strictObject({
  rules: RulesSchema.optional(),
  roles: RolesSchema.optional(),
  /** Blocks every system that matches none of the team file's systems. */
  blockUnlistedSystems: z.boolean().default(false),
  /** Switches the audit log on for everyone. */
  audit: z.boolean().default(false),
});

/** The rules of one team file: its `policy` section plus the rule fields of its systems. */
export interface TeamPolicy extends z.infer<typeof TeamPolicySchema> {
  /** The team file's name, which every refusal it causes names. */
  name: string;
  systems: Record<string, PolicySystem>;
}

/**
 * A team file as `setup --from` keeps it, one per source. Its connection
 * settings give way to local ones, its rules bind. Nothing but setup and
 * `sources refresh` writes it, so anything unexpected in it is an error.
 */
export const SourceFileSchema = z.strictObject({
  /** Path or https URL it came from, so `sources refresh` can fetch it again; absent when not recorded. */
  source: z.string().optional(),
  /** When it was first set up; of two team files defining the same system, the older one wins. */
  added: z.string().optional(),
  defaultSystem: z.string().optional(),
  importFioriSystems: z.boolean().optional(),
  systems: z.record(z.string(), z.record(z.string(), z.unknown())).default({}),
  policy: TeamPolicySchema.optional(),
});

export type SourceFile = z.infer<typeof SourceFileSchema>;

/** Where a system's definition came from. Reported by ListSystems. */
export type SystemOrigin = 'config-file' | 'environment' | 'fiori-tools' | 'team-file';

/** What a restriction was set by, named in every refusal: the configuration, or `team:<name>` for a team file. */
export type RuleSource = 'configuration' | `team:${string}`;

/** The restrictions in effect for one system, all levels and the team files combined. */
export interface EffectiveRules {
  role?: Role;
  /** Why the system is blocked; absent when it is not. */
  blocked?: string;
  /** Disabled tool names, each with what disabled it. */
  disabledTools: Record<string, RuleSource>;
  tables: { allow: TableList[]; deny: TableList[]; except: TableList[] };
  hiddenFields: FieldList[];
  /** Each list limits the tables it names to the fields it lists. */
  allowedFields: FieldList[];
  /** The smallest row limit any level sets. */
  maxRows?: { limit: number; source: RuleSource };
  atcVariants: Record<'allow' | 'deny', Array<{ variants: string[]; source: RuleSource }>>;
}

/** One table list of one level, with what set it. */
export interface TableList {
  selectors: TableSelector[];
  source: RuleSource;
}

/** One field list of one level, with what set it. */
export interface FieldList {
  selectors: FieldSelector[];
  source: RuleSource;
}

export interface ResolvedSystem extends SystemConfig {
  origin: SystemOrigin;
  /** The team file that defines the system, when it comes from one. */
  teamFile?: string;
  /** Set by the loader; a system without it is unrestricted. */
  rules?: EffectiveRules;
}

export interface AuditSettings {
  enabled: boolean;
  dir: string;
  /** Required by a team file: a call that cannot be logged is refused. */
  required: boolean;
}

export interface TeamFileInfo {
  name: string;
  path: string;
  /** Where it came from; absent when not recorded. */
  source?: string;
  added?: string;
  /** The systems it defines, by their names in it. */
  systems: string[];
  /** Why the file could not be used; every system is blocked then. */
  error?: string;
}

/** A non-fatal configuration problem, surfaced through ListSystems and stderr. */
export interface ConfigError {
  /** 'global' or `system:<name>` */
  scope: string;
  message: string;
}

export interface ResolvedAppConfig {
  defaultSystem?: string;
  importFioriSystems?: boolean;
  systems: Map<string, ResolvedSystem>;
  errors: ConfigError[];
  /** Human readable list of the layers that contributed, for diagnostics. */
  sources: string[];
  /** The layers with their raw settings, highest precedence first. */
  layers?: ConfigLayer[];
  /** The directory team files are kept in, and the ones found there, oldest first. */
  teamFiles?: { dir: string; files: TeamFileInfo[] };
  audit?: AuditSettings;
}

export interface ConfigLayer {
  source: string;
  config: Record<string, unknown>;
}

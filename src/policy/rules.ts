import {
  STANDARD_ROLES,
  type ConfigError,
  type EffectiveRules,
  type PolicySystem,
  type ResolvedSystem,
  type Role,
  type RoleRules,
  type RuleSource,
  type Rules,
  type TeamPolicy,
} from '../config/schema.js';
import { parseAllowedField, parseFieldSelector, parseTableSelector } from '../config/selectors.js';
import { TOOL_NAMES, isToolName } from './tools.js';

/** Rules that restrict nothing yet. */
export function noRules(): EffectiveRules {
  return {
    disabledTools: {},
    tables: { allow: [], deny: [], except: [] },
    hiddenFields: [],
    allowedFields: [],
    atcVariants: { allow: [], deny: [] },
  };
}

/** The rules of a system nothing restricts. */
export const UNRESTRICTED: EffectiveRules = Object.freeze(noRules());

/** The rules a configuration sets for all systems and per role. */
export interface ConfigRules {
  rules?: Rules;
  roles?: RoleRules;
}

/** How a refusal names what restricted the system. */
export function describeSource(source: RuleSource): string {
  return source === 'configuration' ? 'the configuration' : `team file "${source.slice('team:'.length)}"`;
}

/**
 * Team file entries are matched by URL and client, never by name: a local name
 * is whatever the user typed. A client missing on either side matches any,
 * since leaving the client out must not be a way around a rule.
 */
function matchingPolicySystems(system: ResolvedSystem, policy: TeamPolicy): PolicySystem[] {
  const origin = new URL(system.url).origin.toLowerCase();
  return Object.values(policy.systems).filter(
    (entry) =>
      new URL(entry.url).origin.toLowerCase() === origin &&
      (!entry.client || !system.client || entry.client === system.client),
  );
}

/**
 * The role the team files give a system. An entry naming the system's own
 * client is more specific than one for the whole host and wins over it; two
 * entries that still disagree, in one team file or in two, block the system.
 */
function policyRole(system: ResolvedSystem, matched: PolicySystem[]): { role?: Role; conflict?: string } {
  const exact = matched.filter((entry) => entry.role && entry.client && entry.client === system.client);
  const roles = [...new Set((exact.length > 0 ? exact : matched).map((entry) => entry.role).filter(Boolean))];
  if (roles.length > 1) return { conflict: `the team files give it conflicting roles (${roles.join(', ')})` };
  return { role: roles[0] };
}

/**
 * A role nobody defined is most likely a typo, and a misspelt production would
 * otherwise slip past the production block; such a system is blocked instead.
 */
export function undefinedRole(role: Role | undefined, config: ConfigRules, policies: TeamPolicy[]): string | undefined {
  if (!role || (STANDARD_ROLES as readonly string[]).includes(role)) return undefined;
  if (config.roles?.[role] || policies.some((policy) => policy.roles?.[role])) return undefined;
  return `its role "${role}" is not defined: define roles.${role}, or use one of ${STANDARD_ROLES.join(', ')}`;
}

/**
 * Why the configuration blocks a system. Unlike the lists, `blocked` is decided
 * by the most specific level that sets it, so one production system can be
 * opened without opening all of them.
 */
function configBlocked(name: string, system: ResolvedSystem, role: Role | undefined, config: ConfigRules) {
  if (system.blocked !== undefined) return system.blocked ? `systems.${name}.blocked is true` : undefined;
  const byRole = role ? config.roles?.[role]?.blocked : undefined;
  if (byRole !== undefined) return byRole ? `roles.${role}.blocked is true` : undefined;
  if (config.rules?.blocked !== undefined) return config.rules.blocked ? 'rules.blocked is true' : undefined;
  if (role === 'production') {
    return (
      'production systems are blocked unless the configuration says otherwise ' +
      `(roles.production.blocked or systems.${name}.blocked set to false)`
    );
  }
  return undefined;
}

function policyBlocked(system: ResolvedSystem, role: Role | undefined, policy: TeamPolicy, matched: PolicySystem[]) {
  const by = `team file "${policy.name}"`;
  if (policy.blockUnlistedSystems && matched.length === 0) {
    return `${by} only allows the systems it lists, and ${system.url}${system.client ? ` client ${system.client}` : ''} is not one of them`;
  }
  if (matched.some((entry) => entry.blocked)) return `${by} blocks this system`;
  if (role && policy.roles?.[role]?.blocked) return `${by} blocks systems with role ${role}`;
  if (policy.rules?.blocked) return `${by} blocks all systems`;
  return undefined;
}

/**
 * Combines everything that restricts one system: the configuration for all
 * systems, for the system's role and for the system itself, and the rules of
 * every team file on top. A team file can only add restrictions; nothing it
 * says loosens the configuration or another team file, and nothing local
 * loosens a team file. Being only additive, the order of the files is moot.
 *
 * `blockedBecause` blocks the system outright, for rules that could not be
 * read: those must not quietly turn into no rules.
 */
export function resolveRules(
  name: string,
  system: ResolvedSystem,
  config: ConfigRules,
  policies: TeamPolicy[] = [],
  blockedBecause?: string,
): EffectiveRules {
  const matches = policies.map((policy) => ({ policy, matched: matchingPolicySystems(system, policy) }));
  // The team decides what a system is; a local role only counts where no team file names one.
  const fromPolicy = policyRole(
    system,
    matches.flatMap(({ matched }) => matched),
  );
  const role = fromPolicy.role ?? (fromPolicy.conflict ? undefined : system.role);

  // Team files first, so a refusal names the restriction the user cannot change locally.
  const levels: Array<{ rules: (Rules & { allowFreeSql?: boolean }) | undefined; source: RuleSource }> = [
    ...matches.flatMap(({ policy, matched }) => {
      const source = `team:${policy.name}` as const;
      return [
        { rules: policy.rules, source },
        { rules: role ? policy.roles?.[role] : undefined, source },
        ...matched.map((entry) => ({ rules: entry, source })),
      ];
    }),
    { rules: config.rules, source: 'configuration' },
    { rules: role ? config.roles?.[role] : undefined, source: 'configuration' },
    { rules: system, source: 'configuration' },
  ];

  const effective = noRules();
  if (role) effective.role = role;

  const blocked =
    blockedBecause ??
    fromPolicy.conflict ??
    undefinedRole(role, config, policies) ??
    matches.map(({ policy, matched }) => policyBlocked(system, role, policy, matched)).find(Boolean) ??
    configBlocked(name, system, role, config);
  if (blocked) effective.blocked = blocked;

  for (const { rules, source } of levels) {
    if (!rules) continue;
    for (const tool of rules.tools?.deny ?? []) {
      if (isToolName(tool)) effective.disabledTools[tool] ??= source;
    }
    if (rules.tools?.allow) {
      const allowed = new Set(rules.tools.allow);
      for (const tool of TOOL_NAMES) if (!allowed.has(tool)) effective.disabledTools[tool] ??= source;
    }
    // A system setting older than the rules: free SQL off and ExecuteQuery denied are the same restriction.
    if (rules.allowFreeSql === false) effective.disabledTools.ExecuteQuery ??= source;
    for (const list of ['allow', 'deny', 'except'] as const) {
      const entries = rules.tables?.[list];
      // An empty allow list still allows nothing; an empty deny or except list says nothing.
      if (entries && (list === 'allow' || entries.length > 0)) {
        effective.tables[list].push({ selectors: entries.map((entry) => selector(parseTableSelector, entry)), source });
      }
    }
    if (rules.fields?.hide?.length) {
      effective.hiddenFields.push({
        selectors: rules.fields.hide.map((entry) => selector(parseFieldSelector, entry)),
        source,
      });
    }
    if (rules.fields?.allow?.length) {
      effective.allowedFields.push({
        selectors: rules.fields.allow.map((entry) => selector(parseAllowedField, entry)),
        source,
      });
    }
    if (rules.maxRows !== undefined && (!effective.maxRows || rules.maxRows < effective.maxRows.limit)) {
      effective.maxRows = { limit: rules.maxRows, source };
    }
    const variants = rules.atcVariants;
    // An empty allow list still allows nothing; an empty deny list says nothing.
    if (variants?.allow) effective.atcVariants.allow.push({ variants: upper(variants.allow), source });
    if (variants?.deny?.length) effective.atcVariants.deny.push({ variants: upper(variants.deny), source });
  }
  return effective;
}

function upper(names: string[]): string[] {
  return names.map((name) => name.toUpperCase());
}

/** The schema has checked every entry by the time it gets here; one that does not parse is a bug, not a setting. */
function selector<Parsed extends object>(parse: (text: string) => Parsed | { error: string }, entry: string): Parsed {
  const parsed = parse(entry);
  if ('error' in parsed) throw new Error(`Invalid rule entry: ${parsed.error}`);
  return parsed;
}

/** Reports tool names no tool has: a typo in a deny list would otherwise restrict nothing. */
export function reportUnknownTools(rules: Rules | undefined, where: string, errors: ConfigError[], scope = 'global') {
  const unknown = [...(rules?.tools?.allow ?? []), ...(rules?.tools?.deny ?? [])].filter((tool) => !isToolName(tool));
  if (unknown.length > 0) {
    errors.push({
      scope,
      message: `${where} names ${unknown.length === 1 ? 'a tool that does not exist' : 'tools that do not exist'}: ${unknown.join(', ')}. Tools: ${TOOL_NAMES.join(', ')}.`,
    });
  }
}

/** Why a tool may not run on a system, or undefined when it may. */
export function toolRefusal(rules: EffectiveRules, tool: string, system: string): string | undefined {
  if (rules.blocked) return `System "${system}" is blocked: ${rules.blocked}.`;
  const source = rules.disabledTools[tool];
  if (source) return `${tool} is switched off for system "${system}" by ${describeSource(source)}.`;
  return undefined;
}

/** The variants every allow list has and no deny list names, or undefined when no allow list restricts them. */
export function allowedAtcVariants(rules: EffectiveRules): string[] | undefined {
  const { allow, deny } = rules.atcVariants;
  if (allow.length === 0) return undefined;
  const [first, ...rest] = allow;
  return first.variants.filter(
    (variant) =>
      rest.every((list) => list.variants.includes(variant)) && !deny.some((list) => list.variants.includes(variant)),
  );
}

/** The variants any deny list names. */
export function deniedAtcVariants(rules: EffectiveRules): string[] {
  return [...new Set(rules.atcVariants.deny.flatMap((list) => list.variants))];
}

/** Why a check variant may not run on a system, or undefined when it may. */
export function atcVariantRefusal(rules: EffectiveRules, variant: string, system: string): string | undefined {
  const name = variant.toUpperCase();
  const denying = rules.atcVariants.deny.find((list) => list.variants.includes(name));
  const allowed = allowedAtcVariants(rules);
  if (!denying && (!allowed || allowed.includes(name))) return undefined;
  if (allowed && allowed.length === 0) {
    return `No check variant may run on system "${system}": its allow and deny lists leave none.`;
  }
  const instead = allowed ? ` Allowed: ${allowed.join(', ')}; pass one of them as check_variant.` : '';
  return denying
    ? `Check variant ${variant} may not run on system "${system}": ${describeSource(denying.source)} denies it.${instead}`
    : `Check variant ${variant} may not run on system "${system}".${instead}`;
}

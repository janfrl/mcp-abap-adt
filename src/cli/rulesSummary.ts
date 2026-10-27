import type { EffectiveRules, RuleSource } from '../config/schema.js';
import { allowedAtcVariants, deniedAtcVariants } from '../policy/rules.js';

/** Marks a restriction from a team file with its name, so it is not hunted for locally. */
export function teamMark(source: RuleSource): string {
  return source === 'configuration' ? '' : `(${source.slice('team:'.length)})`;
}

/** The check variants a system may run, and those it may not; empty when nothing restricts them. */
export function atcParts(rules: EffectiveRules): string[] {
  const allowed = allowedAtcVariants(rules);
  const denied = deniedAtcVariants(rules);
  return [
    ...(allowed ? [allowed.join(',') || '(none)'] : []),
    ...(denied.length > 0 ? [`not ${denied.join(',')}`] : []),
  ];
}

/** One table cell for a system's restrictions. */
export function summariseRules(rules: EffectiveRules | undefined): string {
  if (!rules) return '';
  const parts: string[] = [];
  if (rules.role) parts.push(`role=${rules.role}`);
  if (rules.blocked) {
    parts.push('BLOCKED');
    return parts.join(' ');
  }
  const disabled = Object.entries(rules.disabledTools);
  if (disabled.length > 0) {
    parts.push(`off: ${disabled.map(([tool, source]) => `${tool}${teamMark(source)}`).join(',')}`);
  }
  for (const { patterns, source } of rules.tables.allow) {
    parts.push(`tables: ${patterns.join(',')}${teamMark(source)}`);
  }
  for (const { patterns, source } of rules.tables.deny) {
    parts.push(`not: ${patterns.join(',')}${teamMark(source)}`);
  }
  const variants = atcParts(rules);
  if (variants.length > 0) parts.push(`atc: ${variants.join(' ')}`);
  return parts.join(' ');
}

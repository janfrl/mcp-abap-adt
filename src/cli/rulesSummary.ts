import type { EffectiveRules, ResolvedAppConfig, RuleSource } from '../config/schema.js';
import { formatSelector, type FieldSelector, type TableSelector } from '../config/selectors.js';
import { allowedAtcVariants, deniedAtcVariants } from '../policy/rules.js';

/** Marks a restriction from a team file with its name, so it is not hunted for locally. */
export function teamMark(source: RuleSource): string {
  return source === 'configuration' ? '' : `(${source.slice('team:'.length)})`;
}

/** The table rules, hidden fields and row limit of a system, one phrase per list. */
export function dataRuleParts(rules: EffectiveRules): string[] {
  const lists = (
    word: string,
    entries: Array<{ selectors: Array<TableSelector | FieldSelector>; source: RuleSource }>,
  ) =>
    entries.map(
      (list) => `${word} ${list.selectors.map(formatSelector).join(',') || '(nothing)'}${teamMark(list.source)}`,
    );
  return [
    ...lists('only', rules.tables.allow),
    ...lists('not', rules.tables.deny),
    ...lists('except', rules.tables.except),
    ...lists('hide', rules.hiddenFields),
    ...lists('fields', rules.allowedFields),
    ...(rules.maxRows ? [`max ${rules.maxRows.limit} rows${teamMark(rules.maxRows.source)}`] : []),
  ];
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
  for (const part of dataRuleParts(rules)) parts.push(part);
  const variants = atcParts(rules);
  if (variants.length > 0) parts.push(`atc: ${variants.join(' ')}`);
  return parts.join(' ');
}

/**
 * The team files and the audit log as `config` and `policy` both show them, so
 * the two commands word the same state the same way. Each line is a value
 * without its label; a further line continues the one before.
 */
export function teamFilesValue(config: ResolvedAppConfig): string[] {
  const files = config.teamFiles?.files ?? [];
  if (files.length === 0) return [`none (in ${config.teamFiles?.dir ?? 'the sources directory'})`];
  return [
    files.map((file) => `${file.name}${file.error ? ' (UNUSABLE, every system is blocked)' : ''}`).join(', '),
    `in ${config.teamFiles?.dir}; mcp-abap-adt sources lists them`,
  ];
}

export function auditLogValue(config: ResolvedAppConfig): string {
  const audit = config.audit;
  if (!audit?.enabled) return 'off (mcp-abap-adt config audit.enabled true)';
  return `on, in ${audit.dir}${audit.required ? ' (required by a team file)' : ''}`;
}

/** A label padded to `width`, then its value lines, the further ones indented to the value. */
export function labelled(label: string, width: number, values: string[]): string[] {
  return values.map((value, index) => `${(index === 0 ? label : '').padEnd(width)}${value}`);
}

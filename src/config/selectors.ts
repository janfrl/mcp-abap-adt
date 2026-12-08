/** The delivery classes of the ABAP Dictionary: A application data, C customizing, L temporary data, and so on. */
export const DELIVERY_CLASSES = ['A', 'C', 'L', 'G', 'E', 'S', 'W'] as const;

/**
 * What an entry of a table list compares: the name, the delivery class of a
 * table, or the package or application component an object belongs to.
 */
export type TableSelectorKind = 'name' | 'class' | 'package' | 'component';

/** One entry of a table list, such as `KNA1`, `Z*`, `class:A`, `package:ZHR*` or `component:PA*`. */
export interface TableSelector {
  kind: TableSelectorKind;
  /** In upper case; `*` matches any run of characters. */
  pattern: string;
}

/** One entry of a field list: `KNA1-NAME1`, `*-IBAN`, or `element:AD_SMTPADR` for a data element. */
export interface FieldSelector {
  kind: 'field' | 'element';
  pattern: string;
}

const TABLE_PREFIXES = ['class', 'package', 'component'] as const;

/** Splits `prefix:rest`; ABAP names have no colon, so one always marks a prefix. */
function split(text: string): { prefix?: string; rest: string } {
  const colon = text.indexOf(':');
  if (colon === -1) return { rest: text.trim().toUpperCase() };
  return {
    prefix: text.slice(0, colon).trim().toLowerCase(),
    rest: text
      .slice(colon + 1)
      .trim()
      .toUpperCase(),
  };
}

export function parseTableSelector(text: string): TableSelector | { error: string } {
  const { prefix, rest } = split(text);
  if (rest === '' || /\s/u.test(rest)) return { error: `"${text}" is not a name` };
  if (prefix === undefined) return { kind: 'name', pattern: rest };
  if (!(TABLE_PREFIXES as readonly string[]).includes(prefix)) {
    return { error: `"${text}" has an unknown prefix; write a name, class:, package: or component:` };
  }
  if (prefix === 'class' && !(DELIVERY_CLASSES as readonly string[]).includes(rest)) {
    return { error: `"${text}" is not a delivery class; those are ${DELIVERY_CLASSES.join(', ')}` };
  }
  return { kind: prefix as TableSelectorKind, pattern: rest };
}

export function parseFieldSelector(text: string): FieldSelector | { error: string } {
  const { prefix, rest } = split(text);
  if (prefix === 'element') {
    return rest === '' || /\s/u.test(rest)
      ? { error: `"${text}" names no data element` }
      : { kind: 'element', pattern: rest };
  }
  if (prefix !== undefined || !/^[^-\s]+-[^-\s]+$/u.test(rest)) {
    return {
      error: `"${text}" is not a field; write TABLE-FIELD, such as KNA1-NAME1 or *-IBAN, or element:<data element>`,
    };
  }
  return { kind: 'field', pattern: rest };
}

/**
 * An entry of a field allow list. It limits the table it names to the fields it lists, so the table
 * has to be spelt out: with a pattern for it, one entry would cut down tables nobody had in mind.
 */
export function parseAllowedField(text: string): FieldSelector | { error: string } {
  const parsed = parseFieldSelector(text);
  if ('error' in parsed) return parsed;
  if (parsed.kind !== 'field' || tableOf(parsed).includes('*')) {
    return {
      error: `"${text}" names no table; write TABLE-FIELD with the table spelt out, such as KNA1-KUNNR or KNA1-ADR*`,
    };
  }
  return parsed;
}

/** The table part of a TABLE-FIELD selector. */
export function tableOf(selector: FieldSelector): string {
  return selector.pattern.slice(0, selector.pattern.indexOf('-'));
}

/** A selector as it is written in a configuration. */
export function formatSelector(selector: TableSelector | FieldSelector): string {
  return selector.kind === 'name' || selector.kind === 'field'
    ? selector.pattern
    : `${selector.kind}:${selector.pattern}`;
}

function globToRegExp(pattern: string): RegExp {
  const escaped = pattern.replaceAll(/[.+?^${}()|[\]\\]/gu, String.raw`\$&`).replaceAll('*', '.*');
  return new RegExp(`^${escaped}$`, 'u');
}

/** Whether a name in upper case matches a pattern, in which `*` stands for any run of characters. */
export function matchesPattern(name: string, pattern: string): boolean {
  return pattern.includes('*') ? globToRegExp(pattern).test(name) : name === pattern;
}

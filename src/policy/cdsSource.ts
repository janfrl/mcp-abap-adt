/** What a CDS data definition reads, as far as its source says so. */
export interface CdsDefinition {
  /** The data sources after FROM, JOIN, PROJECTION ON and SOURCE, in upper case. */
  sources: string[];
  /** Association and composition names with their targets. */
  associations: Map<string, string>;
  /**
   * Path expressions as chains of association names, such as [_CUSTOMER, _ADDRESS]. Following a path is
   * what makes a target's data part of the result.
   */
  paths: string[][];
  /** True for EXTEND VIEW, which adds to another definition rather than standing alone. */
  extension: boolean;
}

export type ParsedCds = CdsDefinition | { error: string };

/**
 * Removes comments, string literals and annotations, the places where a word
 * like FROM can appear without being a clause. Annotation values are
 * stripped with their brackets, since an array or object can span lines.
 */
function stripNoise(source: string): string {
  let out = '';
  let i = 0;
  while (i < source.length) {
    const char = source[i];
    const next = source[i + 1];
    if ((char === '/' && next === '/') || (char === '-' && next === '-')) {
      while (i < source.length && source[i] !== '\n') i += 1;
    } else if (char === '/' && next === '*') {
      const end = source.indexOf('*/', i + 2);
      i = end === -1 ? source.length : end + 2;
      out += ' ';
    } else if (char === "'") {
      i += 1;
      while (i < source.length && !(source[i] === "'" && source[i + 1] !== "'")) i += source[i] === "'" ? 2 : 1;
      i += 1;
      out += ' ';
    } else if (char === '@') {
      i = skipAnnotation(source, i);
      out += ' ';
    } else {
      out += char;
      i += 1;
    }
  }
  return out;
}

/** An annotation runs to the end of its value: a bracketed value to its closing bracket, anything else to the line end. */
function skipAnnotation(source: string, start: number): number {
  let i = start + 1;
  while (i < source.length && /[\w.<]/u.test(source[i])) i += 1;
  while (i < source.length && (source[i] === ' ' || source[i] === '\t')) i += 1;
  if (source[i] !== ':') return i;
  i += 1;
  while (i < source.length && (source[i] === ' ' || source[i] === '\t' || source[i] === '\n' || source[i] === '\r'))
    i += 1;
  if (source[i] !== '[' && source[i] !== '{') {
    let quoted = false;
    for (; i < source.length; i += 1) {
      if (source[i] === "'") quoted = !quoted;
      if (!quoted && (source[i] === '\n' || source[i] === ',')) return i;
    }
    return i;
  }
  let depth = 0;
  let quoted = false;
  for (; i < source.length; i += 1) {
    if (source[i] === "'") quoted = !quoted;
    if (quoted) continue;
    if (source[i] === '[' || source[i] === '{') depth += 1;
    if (source[i] === ']' || source[i] === '}') depth -= 1;
    if (depth === 0) return i + 1;
  }
  return i;
}

const NAME = /^[A-Z_/][A-Z0-9_/]*$/u;

/** Words between ASSOCIATION or COMPOSITION and the target that are part of the cardinality. */
const CARDINALITY = new Set(['[', ']', '..', '.', '*', ',', 'TO', 'OF', 'EXACT', 'ONE', 'MANY', 'CHILD', 'PARENT']);

/**
 * Reads what a CDS data definition takes its data from. Anything it cannot
 * place makes it an error rather than a guess, since the rules that protect
 * data depend on it: a definition it misreads must be refused, not passed.
 *
 * Associations count only when a path expression follows them, because only
 * then do their targets contribute data; exposing one in the select list
 * hands a consumer the path, and a consumer's path is checked where it is used.
 */
export function parseCdsSource(source: string): ParsedCds {
  const text = stripNoise(source).toUpperCase();
  const tokens = text.match(/\$?[\w/]+|\.\.|\S/gu) ?? [];

  const definition = tokens.findIndex((token) => token === 'DEFINE' || token === 'EXTEND');
  if (definition === -1) return { error: 'it is not a data definition this server can read' };
  const extension = tokens[definition] === 'EXTEND';
  const kind = new Set(tokens.slice(definition + 1, definition + 5));
  for (const unsupported of ['FUNCTION', 'CUSTOM', 'ABSTRACT', 'EXTERNAL']) {
    if (kind.has(unsupported)) {
      return {
        error: `it is ${unsupported === 'FUNCTION' ? 'a table function, whose data comes from ABAP code' : `a ${unsupported.toLowerCase()} entity`}, and what it reads cannot be told from its definition`,
      };
    }
  }

  const sources = new Set<string>();
  const associations = new Map<string, string>();
  const paths: string[][] = [];
  for (let i = definition; i < tokens.length; i++) {
    const token = tokens[i];
    const take = (index: number): ParsedCds | undefined => {
      let j = index;
      while (tokens[j] === '(') j += 1;
      const name = tokens[j];
      if (!name || !NAME.test(name)) {
        return { error: `it has "${name ?? '(nothing)'}" after ${token}, which is not a data source` };
      }
      if (name !== 'SELECT') sources.add(name);
      return undefined;
    };

    // SOURCE is a clause only as the first word of a hierarchy; elsewhere it can be an element name.
    const hierarchySource = token === 'SOURCE' && tokens[i - 1] === '(' && tokens[i - 2] === 'HIERARCHY';
    if (token === 'FROM' || token === 'JOIN' || hierarchySource) {
      const failed = take(i + 1);
      if (failed) return failed;
    } else if (token === 'PROJECTION' && tokens[i + 1] === 'ON') {
      const failed = take(i + 2);
      if (failed) return failed;
    } else if (token === 'ASSOCIATION' || token === 'COMPOSITION') {
      // "redirected to composition child X" in a projection only exposes an association of the base.
      if (tokens[i - 1] === 'TO' && tokens[i - 2] === 'REDIRECTED') continue;
      let j = i + 1;
      while (j < tokens.length && (CARDINALITY.has(tokens[j]) || /^\d+$/u.test(tokens[j]))) j += 1;
      const target = tokens[j];
      // A hierarchy's "child to parent association _x" names the association, not a target.
      if (!target || !NAME.test(target) || target.startsWith('_')) continue;
      let alias = target;
      if (tokens[j + 1] === 'AS' && tokens[j + 2] && NAME.test(tokens[j + 2])) alias = tokens[j + 2];
      associations.set(alias, target);
      // The ON condition names the target's fields through the association, which reads nothing yet.
      let k = j + 1;
      while (k < tokens.length && !['{', 'ASSOCIATION', 'COMPOSITION'].includes(tokens[k])) k += 1;
      i = k - 1;
    } else if (token.startsWith('_') && tokens[i - 1] !== '.') {
      const chain = readPath(tokens, i);
      if (chain.length > 0) paths.push(chain);
    }
  }
  if (sources.size === 0 && !extension) return { error: 'it names no data source' };
  return { sources: [...sources], associations, paths, extension };
}

/**
 * The associations a path starting at `start` follows: each name followed by
 * a dot or a filter. The last name of _A._B only exposes _B and reads nothing.
 */
function readPath(tokens: string[], start: number): string[] {
  const chain: string[] = [];
  let i = start;
  while (tokens[i]?.startsWith('_')) {
    let next = i + 1;
    if (tokens[next] === '[') {
      let depth = 0;
      for (; next < tokens.length; next += 1) {
        if (tokens[next] === '[') depth += 1;
        if (tokens[next] === ']') depth -= 1;
        if (depth === 0) break;
      }
      next += 1;
      // A filter alone already reads the target.
      chain.push(tokens[i]);
      if (tokens[next] !== '.') break;
    } else if (tokens[next] === '.') {
      chain.push(tokens[i]);
    } else {
      break;
    }
    i = next + 1;
  }
  return chain;
}

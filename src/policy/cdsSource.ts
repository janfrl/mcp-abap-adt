/** What a CDS data definition reads, as far as its source says so. */
export interface CdsDefinition {
  /** The data sources after FROM, JOIN, PROJECTION ON and SOURCE, in upper case. */
  sources: string[];
  /** What a data source goes by in the definition: its alias, or its own name where it has none. */
  aliases: string[];
  /** Association and composition names with their targets. */
  associations: Map<string, string>;
  /**
   * Path expressions as chains of names, such as [_CUSTOMER, _ADDRESS] or [SO, _CUSTOMER]. Following an
   * association is what makes its target's data part of the result. The first name can also be a data
   * source or its alias; which names are associations is told from the definitions, not from the name.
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
/** What a path can start with: a name, or $projection and its like. */
const PATH_START = /^\$?[A-Z_/][A-Z0-9_/]*$/u;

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
 * An association need not start with an underscore, so every dotted name is kept as a path.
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
  const aliases = new Set<string>();
  const associations = new Map<string, string>();
  const paths = new Map<string, string[]>();
  for (let i = definition; i < tokens.length; i++) {
    const token = tokens[i];
    /** Takes the data source at `index` and returns where its name is. */
    const take = (index: number): number | { error: string } => {
      let j = index;
      while (tokens[j] === '(') j += 1;
      const name = tokens[j];
      if (!name || !NAME.test(name)) {
        return { error: `it has "${name ?? '(nothing)'}" after ${token}, which is not a data source` };
      }
      if (name === 'SELECT') return j;
      sources.add(name);
      // A path as data source reads the target of each of its associations, the last one too.
      const chain = readPath(tokens, j, true);
      if (chain.length > 1) paths.set(chain.join('.'), chain);
      // The alias follows the parameters and the path, if there are any.
      let k = j + 1;
      while (tokens[k] === '(' || tokens[k] === '[' || tokens[k] === '.') {
        k = tokens[k] === '.' ? k + 2 : closing(tokens, k) + 1;
      }
      const alias = tokens[k] === 'AS' ? tokens[k + 1] : undefined;
      aliases.add(alias && NAME.test(alias) ? alias : (chain.at(-1) ?? name));
      return j;
    };

    // SOURCE is a clause only as the first word of a hierarchy; elsewhere it can be an element name.
    const hierarchySource = token === 'SOURCE' && tokens[i - 1] === '(' && tokens[i - 2] === 'HIERARCHY';
    const projection = token === 'PROJECTION' && tokens[i + 1] === 'ON';
    if (token === 'FROM' || token === 'JOIN' || hierarchySource || projection) {
      const taken = take(projection ? i + 2 : i + 1);
      if (typeof taken !== 'number') return taken;
      i = taken;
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
    } else if (tokens[i - 1] !== '.' && PATH_START.test(token)) {
      const chain = readPath(tokens, i);
      if (chain.length > 0) paths.set(chain.join('.'), chain);
    }
  }
  if (sources.size === 0 && !extension) return { error: 'it names no data source' };
  return { sources: [...sources], aliases: [...aliases], associations, paths: [...paths.values()], extension };
}

/** The index of the bracket that closes the one at `open`. */
function closing(tokens: string[], open: number): number {
  const [up, down] = tokens[open] === '(' ? ['(', ')'] : ['[', ']'];
  let depth = 0;
  for (let i = open; i < tokens.length; i += 1) {
    if (tokens[i] === up) depth += 1;
    if (tokens[i] === down && --depth === 0) return i;
  }
  return tokens.length;
}

/**
 * The names a path starting at `start` follows: each name followed by a dot
 * or a filter, parameters aside. The last name of _A._B only exposes _B and
 * reads nothing, unless the path is a data source, which is read as a `whole`.
 */
function readPath(tokens: string[], start: number, whole = false): string[] {
  const chain: string[] = [];
  let i = start;
  while (tokens[i] !== undefined && PATH_START.test(tokens[i])) {
    let next = i + 1;
    if (tokens[next] === '(') next = closing(tokens, next) + 1;
    const filtered = tokens[next] === '[';
    if (filtered) next = closing(tokens, next) + 1;
    const followed = tokens[next] === '.';
    // A filter alone already reads the target.
    if (followed || filtered || whole) chain.push(tokens[i]);
    if (!followed) break;
    i = next + 1;
  }
  // $projection, $session and their like are never associations.
  return chain[0]?.startsWith('$') ? chain.slice(1) : chain;
}

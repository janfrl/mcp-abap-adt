/**
 * Literals and comments go first, so a FROM inside a string or a comment is not
 * taken for a clause. ABAP SQL quotes with ' and `, doubling the quote to
 * escape it; " starts a comment to the end of the line, * in the first column a
 * whole-line one.
 */
function stripLiteralsAndComments(sql: string): string {
  let out = '';
  let quote: string | undefined;
  let lineStart = true;
  for (let i = 0; i < sql.length; i++) {
    const char = sql[i];
    if (quote) {
      if (char === quote) {
        if (sql[i + 1] === quote) i += 1;
        else {
          quote = undefined;
          out += ' ';
        }
      }
      continue;
    }
    if (char === "'" || char === '`') {
      quote = char;
    } else if (char === '"' || (char === '*' && lineStart)) {
      while (i < sql.length && sql[i] !== '\n') i += 1;
      out += '\n';
      lineStart = true;
      continue;
    } else {
      out += char;
    }
    lineStart = char === '\n';
  }
  return out;
}

const NAME = /^[A-Z0-9_/]+$/u;

/** The words and symbols of a statement in upper case, without its literals and comments. */
export function tokenizeSql(sql: string): string[] {
  return (
    stripLiteralsAndComments(sql)
      .toUpperCase()
      .match(/[\w/+~@$]+|\S/gu) ?? []
  );
}

export type ExtractedTables = { tables: string[] } | { error: string };

/**
 * The tables and views a SELECT reads, as far as its text says so - or why that
 * cannot be told. Table rules depend on this, so anything it cannot place is an
 * error rather than a guess: a query it misreads must be refused, not run.
 *
 * What it cannot see is what a view reads in turn. That is for the dictionary
 * to say, which deny lists and hidden fields are checked against.
 */
export function extractTables(sql: string): ExtractedTables {
  const tokens = tokenizeSql(sql);
  if (tokens.includes('\\')) {
    return {
      error: 'the query follows an association path (\\), and the tables it reaches cannot be told from its text',
    };
  }

  const tables = new Set<string>();
  let clauses = 0;
  for (let i = 0; i < tokens.length; i++) {
    if (tokens[i] !== 'FROM' && tokens[i] !== 'JOIN') continue;
    clauses += 1;
    let j = i + 1;
    while (tokens[j] === '(') j += 1;
    const next = tokens[j];
    // A subquery brings its own FROM; a common table expression (+name) was read where it was defined.
    if (next === 'SELECT' || next?.startsWith('+')) continue;
    if (!next || !NAME.test(next)) {
      return { error: `the query has "${next ?? '(nothing)'}" after ${tokens[i]}, which is not a table name` };
    }
    tables.add(next);
    // ABAP SQL has no comma joins, but a list that is not read must not run either.
    let k = j + 1;
    if (tokens[k] === 'AS') k += 2;
    if (tokens[k] === ',') return { error: `the query lists several tables after ${tokens[i]} with commas` };
  }
  if (clauses === 0) return { error: 'the query has no FROM clause' };
  return { tables: [...tables] };
}

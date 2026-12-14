/** A column of a demo table; a bare name is enough for the dictionary tables, whose columns nobody is shown. */
export type DemoColumn = string | { name: string; description?: string; key?: boolean };

/** A table of the demo system, as its file under `system/all/datapreview` holds it. */
export interface DemoTable {
  columns: DemoColumn[];
  rows: string[][];
}

export interface SelectResult {
  columns: Array<{ name: string; description: string; key: boolean }>;
  /** Every row the statement matches; the data preview cuts them to the rows asked for. */
  rows: string[][];
}

/** Thrown for a statement the demo system has no answer to, so that it fails the run instead of answering nothing. */
export class UnknownStatement extends Error {}

const STATEMENT =
  /^SELECT\s+(?<list>.+?)\s+FROM\s+(?<table>[\w/]+)(?:\s+WHERE\s+(?<where>.+?))?(?:\s+ORDER\s+BY\s+(?<order>\w+)(?:\s+(?<direction>ASCENDING|DESCENDING))?)?$/isu;

type Condition = (row: string[]) => boolean;

function literals(list: string): string[] {
  return [...list.matchAll(/'((?:[^']|'')*)'/gu)].map((match) => match[1].replaceAll("''", "'"));
}

/**
 * Runs one SELECT against the demo tables.
 * It knows what the server sends and the examples ask: a column list or `*`, one table,
 * conditions joined by AND that compare a column with a literal or an IN list, and ORDER BY one column.
 * Anything else is an UnknownStatement.
 */
export function runSelect(sql: string, tableNamed: (name: string) => DemoTable | undefined): SelectResult {
  const statement = STATEMENT.exec(sql.trim())?.groups;
  if (!statement) throw new UnknownStatement(`the demo system cannot read this statement: ${sql}`);
  const table = tableNamed(statement.table.toUpperCase());
  if (!table) throw new UnknownStatement(`the demo system has no table ${statement.table.toUpperCase()}: ${sql}`);

  const columns = table.columns.map((column) =>
    typeof column === 'string'
      ? { name: column, description: column, key: false }
      : { name: column.name, description: column.description ?? column.name, key: column.key === true },
  );
  const position = (name: string): number => {
    const index = columns.findIndex((column) => column.name === name.trim().toUpperCase());
    if (index < 0) throw new UnknownStatement(`${statement.table.toUpperCase()} has no column ${name.trim()}: ${sql}`);
    return index;
  };

  const conditions: Condition[] = (statement.where ?? '')
    .split(/\s+AND\s+/iu)
    .filter(Boolean)
    .map((text) => {
      const inList = /^(\w+)\s+IN\s*\((.*)\)$/isu.exec(text.trim());
      if (inList) {
        const index = position(inList[1]);
        const values = new Set(literals(inList[2]));
        return (row) => values.has(row[index]);
      }
      const equals = /^(\w+)\s*=\s*('(?:[^']|'')*')$/su.exec(text.trim());
      if (equals) {
        const index = position(equals[1]);
        const [value] = literals(equals[2]);
        return (row) => row[index] === value;
      }
      throw new UnknownStatement(`the demo system cannot read the condition "${text.trim()}": ${sql}`);
    });

  let rows = table.rows.filter((row) => conditions.every((condition) => condition(row)));
  if (statement.order) {
    const index = position(statement.order);
    const sign = statement.direction?.toUpperCase() === 'DESCENDING' ? -1 : 1;
    rows = rows.toSorted((a, b) => sign * a[index].localeCompare(b[index], 'en'));
  }

  const list = statement.list.trim();
  const selected = list === '*' ? columns.map((_, index) => index) : list.split(',').map(position);
  return {
    columns: selected.map((index) => columns[index]),
    rows: rows.map((row) => selected.map((index) => row[index])),
  };
}

function escapeXml(text: string): string {
  return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
}

/**
 * The answer of the ADT data preview, in the column-oriented shape real systems return:
 * the total, the statement as SAP ran it, the database time, and per column its metadata and values.
 */
export function dataPreviewXml(result: SelectResult, sql: string, rowNumber: number): string {
  const shown = result.rows.slice(0, rowNumber);
  const columns = result.columns
    .map((column, index) => {
      const data = shown
        .map((row) =>
          row[index] === '' ? '<dataPreview:data/>' : `<dataPreview:data>${escapeXml(row[index])}</dataPreview:data>`,
        )
        .join('');
      return (
        `<dataPreview:columns><dataPreview:metadata dataPreview:name="${column.name}" dataPreview:type="C" ` +
        `dataPreview:description="${escapeXml(column.description)}" dataPreview:keyAttribute="${column.key}" ` +
        `dataPreview:colType="" dataPreview:isKeyFigure="false"/>` +
        `<dataPreview:dataSet>${data}</dataPreview:dataSet></dataPreview:columns>`
      );
    })
    .join('');
  // Invented, but not the same for every answer: it grows with the rows read.
  const time = (0.8 + result.rows.length * 0.1).toFixed(1);
  return (
    '<?xml version="1.0" encoding="utf-8"?>' +
    '<dataPreview:tableData xmlns:dataPreview="http://www.sap.com/adt/dataPreview">' +
    `<dataPreview:totalRows>${result.rows.length}</dataPreview:totalRows>` +
    '<dataPreview:isHanaAnalyticalView>false</dataPreview:isHanaAnalyticalView>' +
    `<dataPreview:executedQueryString>${escapeXml(sql.trim())}   INTO     TABLE @DATA(LT_RESULT)   UP TO ${rowNumber}  ROWS   .</dataPreview:executedQueryString>` +
    `<dataPreview:queryExecutionTime>${time}</dataPreview:queryExecutionTime>` +
    columns +
    '</dataPreview:tableData>'
  );
}

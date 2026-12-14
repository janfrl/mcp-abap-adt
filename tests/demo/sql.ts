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
  /^SELECT\s+(?<distinct>DISTINCT\s+)?(?<list>.+?)\s+FROM\s+(?<table>[\w/]+)(?:\s+WHERE\s+(?<where>.+?))?(?:\s+GROUP\s+BY\s+(?<group>.+?))?(?:\s+ORDER\s+BY\s+(?<order>.+?))?$/isu;

type Condition = (row: string[]) => boolean;

/** What a statement selects: a column of the table, or with source -1 the number of rows. */
interface Item {
  name: string;
  description: string;
  key: boolean;
  source: number;
}

function literals(list: string): string[] {
  return [...list.matchAll(/'((?:[^']|'')*)'/gu)].map((match) => match[1].replaceAll("''", "'"));
}

/** A LIKE pattern as a test: % stands for any text, _ for one character. */
function likeTest(pattern: string): (value: string) => boolean {
  const source = pattern.replaceAll(/[%_]|[^\w\s]/gu, (char) => {
    if (char === '%') return '.*';
    return char === '_' ? '.' : `\\${char}`;
  });
  const test = new RegExp(`^${source}$`, 's');
  return (value) => test.test(value);
}

/** Compares two rows by the sort keys, each a position in the row and a direction. */
function compareBy(keys: Array<{ index: number; sign: number }>): (a: string[], b: string[]) => number {
  return (a, b) => {
    for (const key of keys) {
      const compared = key.sign * a[key.index].localeCompare(b[key.index], 'en', { numeric: true });
      if (compared !== 0) return compared;
    }
    return 0;
  };
}

/**
 * Runs one SELECT against the demo tables.
 * It knows what the server sends and what a model commonly asks: a column list or `*`, DISTINCT, COUNT(*), aliases, one table, conditions joined by AND, GROUP BY and ORDER BY.
 * Anything else is an UnknownStatement.
 */
export function runSelect(sql: string, tableNamed: (name: string) => DemoTable | undefined): SelectResult {
  const statement = STATEMENT.exec(sql.trim())?.groups;
  const unknown = () => new UnknownStatement(`the demo system cannot read this statement: ${sql}`);
  if (!statement) throw unknown();
  const tableName = statement.table.toUpperCase();
  const table = tableNamed(tableName);
  if (!table) throw new UnknownStatement(`the demo system has no table ${tableName}: ${sql}`);

  const columns = table.columns.map((column) =>
    typeof column === 'string'
      ? { name: column, description: column, key: false }
      : { name: column.name, description: column.description ?? column.name, key: column.key === true },
  );
  const find = (name: string): number => columns.findIndex((column) => column.name === name.trim().toUpperCase());
  const position = (name: string): number => {
    const index = find(name);
    if (index < 0) throw new UnknownStatement(`${tableName} has no column ${name.trim()}: ${sql}`);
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
      const compared = /^(\w+)\s*(=|<>|LIKE)\s*('(?:[^']|'')*')$/isu.exec(text.trim());
      if (compared) {
        const index = position(compared[1]);
        const [value] = literals(compared[3]);
        const operator = compared[2].toUpperCase();
        if (operator === 'LIKE') {
          const matches = likeTest(value);
          return (row) => matches(row[index]);
        }
        return operator === '=' ? (row) => row[index] === value : (row) => row[index] !== value;
      }
      const filled = /^(\w+)\s+IS\s+NOT\s+(?:NULL|INITIAL)$/iu.exec(text.trim());
      if (filled) {
        const index = position(filled[1]);
        return (row) => row[index] !== '';
      }
      throw new UnknownStatement(`the demo system cannot read the condition "${text.trim()}": ${sql}`);
    });
  const matching = table.rows.filter((row) => conditions.every((condition) => condition(row)));

  const list = statement.list.trim();
  const items: Item[] =
    list === '*'
      ? columns.map(({ name, description, key }, index) => ({ name, description, key, source: index }))
      : list.split(',').map((text) => {
          const item = /^(?<expression>COUNT\(\s*\*\s*\)|\w+)(?:\s+AS\s+(?<alias>\w+))?$/iu.exec(text.trim())?.groups;
          if (!item) throw new UnknownStatement(`${tableName} has no column ${text.trim()}: ${sql}`);
          if (item.expression.includes('(')) {
            const name = (item.alias ?? 'COUNT').toUpperCase();
            return { name, description: name, key: false, source: -1 };
          }
          const source = position(item.expression);
          return item.alias
            ? { name: item.alias.toUpperCase(), description: columns[source].description, key: false, source }
            : {
                name: columns[source].name,
                description: columns[source].description,
                key: columns[source].key,
                source,
              };
        });

  const grouped = Boolean(statement.group) || items.some((item) => item.source < 0);
  let rows: string[][];
  if (grouped) {
    const by = (statement.group ?? '').split(',').filter(Boolean).map(position);
    if (items.some((item) => item.source >= 0 && !by.includes(item.source))) throw unknown();
    const groups = new Map<string, string[][]>();
    // Without GROUP BY the rows are one group, and it is there even when no row matches.
    if (by.length === 0) groups.set('', []);
    for (const row of matching) {
      const key = by.map((index) => row[index]).join('\n');
      groups.set(key, [...(groups.get(key) ?? []), row]);
    }
    rows = [...groups.values()].map((group) =>
      items.map((item) => (item.source < 0 ? String(group.length) : group[0][item.source])),
    );
  } else {
    rows = matching.map((row) => items.map((item) => row[item.source]));
  }

  if (statement.order) {
    const keys = statement.order.split(',').map((text) => {
      const key = /^(?<name>\w+)(?:\s+(?<direction>ASCENDING|DESCENDING))?$/iu.exec(text.trim())?.groups;
      if (!key) throw unknown();
      const selected = items.findIndex(
        (item) => item.name === key.name.toUpperCase() || (item.source >= 0 && item.source === find(key.name)),
      );
      return { name: key.name, selected, sign: key.direction?.toUpperCase() === 'DESCENDING' ? -1 : 1 };
    });
    if (keys.every((key) => key.selected >= 0)) {
      rows = rows.toSorted(compareBy(keys.map((key) => ({ index: key.selected, sign: key.sign }))));
    } else {
      // Sorted by a column that is not selected: the rows of the table give the value, which only works while each still stands for one row.
      if (grouped) throw unknown();
      const width = items.length;
      const sortable = matching.map((row, index) => rows[index].concat(row));
      const byKeys = keys.map((key) => ({
        index: key.selected >= 0 ? key.selected : width + position(key.name),
        sign: key.sign,
      }));
      rows = sortable.toSorted(compareBy(byKeys)).map((row) => row.slice(0, width));
    }
  }

  if (statement.distinct) {
    const seen = new Set<string>();
    rows = rows.filter((row) => {
      const key = row.join('\n');
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }

  return { columns: items.map(({ name, description, key }) => ({ name, description, key })), rows };
}

function escapeXml(text: string): string {
  return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
}

/**
 * The answer of the ADT data preview, in the column-oriented shape real systems return: the total, the statement as SAP ran it, the database time, and per column its metadata and values.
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

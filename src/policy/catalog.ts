import type { SapConnection } from '../connection/SapConnection.js';
import { AdtHttpError } from '../connection/errors.js';
import { parseDataPreview } from '../lib/dataPreview.js';

/** An ABAP Dictionary entry as DD02L has it. */
export interface DictionaryEntry {
  tableClass: string;
  deliveryClass: string;
  /** The replacement object: the view ABAP SQL reads in place of the table, as for MSEG on S/4HANA. */
  replacement?: string;
}

export interface FieldInfo {
  name: string;
  dataElement: string;
}

/**
 * What the rules that protect data need to know about a system's ABAP
 * Dictionary. Every method takes one name and is batched behind the scenes,
 * so a caller can ask for each object on its own without costing a request each.
 */
export interface Catalog {
  /** DD02L: whether a name is a table, a view or neither. */
  entry(name: string): Promise<DictionaryEntry | undefined>;
  /** DD26S: the tables and views a dictionary view reads. */
  viewBases(view: string): Promise<string[]>;
  /** DDLDEPENDENCY: the data definition that defines a CDS entity or its SQL view. */
  ddlName(name: string): Promise<string | undefined>;
  /** DDLDEPENDENCY: the names a data definition defines, which are a CDS entity and its SQL view. */
  ddlObjects(ddlName: string): Promise<string[]>;
  /** The source of a data definition, or undefined when there is none. */
  ddlSource(ddlName: string): Promise<string | undefined>;
  /** DDDDLSRC: the data definitions that extend one. */
  extensions(ddlName: string): Promise<string[]>;
  /** TADIR: the package of an object, keyed by its type (TABL, VIEW or DDLS). */
  packageOf(type: string, name: string): Promise<string | undefined>;
  /** TDEVC and DF14L: the application component of a package, such as PA-PA. */
  componentOf(devclass: string): Promise<string | undefined>;
  /** DD03L: the fields of a table, in their order. */
  fields(table: string): Promise<FieldInfo[]>;
}

/** The dictionary changes rarely, and a stale answer only lasts this long. */
const CACHE_MS = 10 * 60_000;
/** Names per IN list, which keeps each statement well inside what the data preview accepts. */
const BATCH = 40;
/** Rows per lookup; an answer that does not fit is an error, never a shorter answer. */
const MAX_ROWS = 50_000;

type BatchFn<V> = (keys: string[]) => Promise<Map<string, V>>;

/**
 * Collects the keys asked for in one tick and fetches them with one query, the
 * way a data loader does; answers are cached for a while, failures are not.
 */
function batched<V>(fetch: BatchFn<V>, missing: V) {
  const cache = new Map<string, { at: number; value: Promise<V> }>();
  let queue: Array<{ key: string; resolve: (value: V) => void; reject: (error: unknown) => void }> = [];

  const flush = async () => {
    const jobs = queue;
    queue = [];
    const keys = [...new Set(jobs.map((job) => job.key))];
    try {
      const found = new Map<string, V>();
      for (let i = 0; i < keys.length; i += BATCH) {
        // oxlint-disable-next-line no-await-in-loop -- one statement at a time spares the system
        for (const [key, value] of await fetch(keys.slice(i, i + BATCH))) found.set(key, value);
      }
      for (const job of jobs) job.resolve(found.has(job.key) ? (found.get(job.key) as V) : missing);
    } catch (error) {
      for (const job of jobs) {
        cache.delete(job.key);
        job.reject(error);
      }
    }
  };

  return (key: string): Promise<V> => {
    const hit = cache.get(key);
    if (hit && Date.now() - hit.at < CACHE_MS) return hit.value;
    const value = new Promise<V>((resolve, reject) => {
      if (queue.length === 0) queueMicrotask(() => void flush());
      queue.push({ key, resolve, reject });
    });
    cache.set(key, { at: Date.now(), value });
    return value;
  };
}

/** One name per line: the data preview cuts a line off after 255 characters, and a name cut in two is no statement. */
function inList(keys: string[]): string {
  return keys.map((key) => `'${key.replaceAll("'", "''")}'`).join(',\n');
}

/** Groups rows by their first column. */
function grouped<T>(rows: string[][], value: (row: string[]) => T): Map<string, T[]> {
  const map = new Map<string, T[]>();
  for (const row of rows) map.set(row[0], [...(map.get(row[0]) ?? []), value(row)]);
  return map;
}

/** The catalog of one system, read through the ADT data preview. */
export class AdtCatalog implements Catalog {
  constructor(private readonly connection: SapConnection) {}

  /** Runs a lookup; anything but all its rows is an error, since a rule must never pass on an answer it could not read. */
  private async select(sql: string): Promise<string[][]> {
    const response = await this.connection.request('/sap/bc/adt/datapreview/freestyle', {
      method: 'POST',
      body: sql,
      query: { rowNumber: MAX_ROWS },
      headers: { 'Content-Type': 'text/plain', Accept: 'application/xml, text/plain, */*' },
    });
    const parsed = parseDataPreview(response.data);
    if (!parsed) throw new Error(`the ABAP Dictionary answered in an unexpected form to: ${sql}`);
    if (parsed.rows.length >= MAX_ROWS || (parsed.totalRows ?? 0) > parsed.rows.length) {
      throw new Error(`the ABAP Dictionary has more rows than one lookup returns (${MAX_ROWS}) for: ${sql}`);
    }
    return parsed.rows.map((row) => row.map((cell) => cell.trim()));
  }

  readonly entry = batched<DictionaryEntry | undefined>(async (names) => {
    const rows = await this.select(
      `SELECT tabname, tabclass, contflag, viewref FROM dd02l WHERE tabname IN (${inList(names)}) AND as4local = 'A'`,
    );
    return new Map(
      rows.map(([name, tableClass, deliveryClass, replacement]) => [name, { tableClass, deliveryClass, replacement }]),
    );
  }, undefined);

  readonly viewBases = batched<string[]>(
    async (views) =>
      grouped(
        await this.select(
          `SELECT viewname, tabname FROM dd26s WHERE viewname IN (${inList(views)}) AND as4local = 'A'`,
        ),
        (row) => row[1],
      ),
    [],
  );

  readonly ddlName = batched<string | undefined>(async (names) => {
    const rows = await this.select(
      `SELECT objectname, ddlname FROM ddldependency WHERE objectname IN (${inList(names)}) AND state = 'A'`,
    );
    return new Map(rows.map(([name, ddl]) => [name, ddl]));
  }, undefined);

  readonly ddlObjects = batched<string[]>(
    async (ddls) =>
      grouped(
        await this.select(
          `SELECT ddlname, objectname FROM ddldependency WHERE ddlname IN (${inList(ddls)}) AND state = 'A'`,
        ),
        (row) => row[1],
      ),
    [],
  );

  readonly extensions = batched<string[]>(
    async (ddls) =>
      grouped(
        await this.select(
          `SELECT parentname, ddlname FROM ddddlsrc WHERE parentname IN (${inList(ddls)}) AND as4local = 'A'`,
        ),
        (row) => row[1],
      ),
    [],
  );

  readonly packageOf = (type: string, name: string) => this.tadir(`${type}:${name}`);

  private readonly tadir = batched<string | undefined>(async (keys) => {
    const names = keys.map((key) => key.slice(key.indexOf(':') + 1));
    const rows = await this.select(
      `SELECT object, obj_name, devclass FROM tadir WHERE pgmid = 'R3TR' AND object IN ('TABL', 'VIEW', 'DDLS') AND obj_name IN (${inList(names)})`,
    );
    return new Map(rows.map(([type, name, devclass]) => [`${type}:${name}`, devclass]));
  }, undefined);

  readonly componentOf = batched<string | undefined>(async (packages) => {
    const owners = await this.select(`SELECT devclass, component FROM tdevc WHERE devclass IN (${inList(packages)})`);
    const ids = [...new Set(owners.map((row) => row[1]).filter(Boolean))];
    const names =
      ids.length === 0
        ? new Map<string, string>()
        : new Map(
            (
              await this.select(
                `SELECT fctr_id, ps_posid FROM df14l WHERE fctr_id IN (${inList(ids)}) AND as4local = 'A'`,
              )
            ).map(([id, posid]) => [id, posid]),
          );
    return new Map(owners.map(([devclass, id]) => [devclass, names.get(id)]));
  }, undefined);

  readonly fields = batched<FieldInfo[]>(async (tables) => {
    const rows = await this.select(
      `SELECT tabname, fieldname, rollname, position FROM dd03l WHERE tabname IN (${inList(tables)}) AND as4local = 'A'`,
    );
    const real = rows
      // .INCLUDE and .APPEND mark where a structure is included; its fields follow as rows of their own.
      .filter((row) => !row[1].startsWith('.'))
      .toSorted((a, b) => Number(a[3]) - Number(b[3]));
    return grouped(real, ([, name, dataElement]) => ({ name, dataElement }));
  }, []);

  readonly ddlSource = async (ddlName: string): Promise<string | undefined> => {
    const cached = this.sources.get(ddlName);
    if (cached && Date.now() - cached.at < CACHE_MS) return cached.value;
    const value = this.connection
      .request(`/sap/bc/adt/ddic/ddl/sources/${encodeURIComponent(ddlName.toLowerCase())}/source/main`)
      .then((response) => response.data)
      .catch((error: unknown) => {
        if (error instanceof AdtHttpError && error.status === 404) return undefined;
        this.sources.delete(ddlName);
        throw error;
      });
    this.sources.set(ddlName, { at: Date.now(), value });
    return value;
  };

  private readonly sources = new Map<string, { at: number; value: Promise<string | undefined> }>();
}

const catalogs = new WeakMap<SapConnection, Catalog>();

/** One catalog per connection, so its cache lives as long as the connection does. */
export function catalogFor(connection: SapConnection): Catalog {
  let catalog = catalogs.get(connection);
  if (!catalog) {
    catalog = new AdtCatalog(connection);
    catalogs.set(connection, catalog);
  }
  return catalog;
}

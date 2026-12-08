import { loadAppConfig } from '../config/load.js';
import { ConnectionRegistry, UnknownSystemError } from '../connection/registry.js';
import { catalogFor } from '../policy/catalog.js';
import { checkRead, describeReads, hiddenFieldRefusal, nameFields, type ReadNode } from '../policy/dataGuard.js';
import { describeSource, toolRefusal } from '../policy/rules.js';
import { extractTables } from '../policy/sqlTables.js';
import { defaultRcDir } from './rcFile.js';
import type { SetupDeps } from './setup.js';
import { defaultIo } from './storeCredentials.js';

export interface ExplainOptions {
  system?: string;
  /** A table, view or CDS entity, or a whole SELECT statement. */
  target?: string;
  configFile?: string;
  sourcesDir?: string;
}

const USAGE = 'Usage: mcp-abap-adt policy explain <system> <table, view or "SELECT ...">\n';

function render(node: ReadNode, depth: number): string[] {
  const indent = '  '.repeat(depth + 1);
  return [
    `${indent}${node.name}  ${node.what}`,
    ...node.marks.map((mark) => `${indent}    ${mark}`),
    ...node.children.flatMap((child) => render(child, depth + 1)),
  ];
}

/**
 * Says whether a read may run on a system, by the same check the server
 * applies, and shows everything the read passes through with the delivery
 * class, package and application component the rules can go by. It reads the
 * system's ABAP Dictionary, so it needs the system and its credentials.
 *
 * Returns the process exit code: 0 when the read may run, 1 when it may not.
 */
export async function explain(options: ExplainOptions, deps: SetupDeps = {}): Promise<number> {
  const io = deps.io ?? defaultIo;
  const target = options.target?.trim();
  if (!options.system || !target) {
    io.err(USAGE);
    return 2;
  }
  const rcDir = deps.rcDir ?? defaultRcDir();
  const config = await loadAppConfig({
    configFile: options.configFile,
    sourcesDir: options.sourcesDir,
    ...(deps.rcDir ? { homeDir: rcDir, cwd: rcDir, configDir: rcDir, env: deps.env ?? {} } : {}),
  });
  const registry = new ConnectionRegistry(config, deps.fetch ? { fetch: deps.fetch } : {});
  try {
    const connection = registry.get(options.system);
    const system = connection.name;
    const rules = registry.rulesFor(system);
    const query = /\s/u.test(target) ? target : undefined;
    const subject = query ? 'This query' : target.toUpperCase();
    const report = (refused: boolean, notes: string[], reads: string[] = []) => {
      io.out(
        [
          `${subject} on ${system}: ${refused ? 'may not be read' : 'may be read'}`,
          ...notes.map((note) => `  ${note}`),
          ...(reads.length > 0 ? ['', 'What it reads:', ...reads] : []),
        ].join('\n') + '\n',
      );
      return refused ? 1 : 0;
    };

    // A table can be read by either tool; a query only by one.
    const tools = query ? ['ExecuteQuery'] : ['GetTableContents', 'ExecuteQuery'];
    const off = tools.flatMap((tool) => toolRefusal(rules, tool, system) ?? []);
    if (off.length === tools.length) return report(true, [...new Set(off)]);

    const tables = query ? extractTables(query) : { tables: [subject] };
    const catalog = catalogFor(connection);
    const checked = await checkRead(() => catalog, rules, tables, system);
    const refusal = checked.refusal ?? (query ? hiddenFieldRefusal(query, checked.hidden, system) : undefined);
    const notes = [
      ...(refusal ? [refusal] : []),
      ...off,
      ...(refusal ? [] : [...checked.hidden].map(([table, fields]) => `left out of ${table}: ${nameFields(fields)}`)),
      ...(rules.maxRows && !refusal
        ? [`at most ${rules.maxRows.limit} rows per call (set by ${describeSource(rules.maxRows.source)})`]
        : []),
    ];
    const trees =
      'error' in tables ? [] : await Promise.all(tables.tables.map((name) => describeReads(catalog, rules, name)));
    return report(
      refusal !== undefined,
      notes,
      trees.flatMap((tree) => render(tree, 0)),
    );
  } catch (error) {
    if (!(error instanceof UnknownSystemError)) throw error;
    io.err(`${error.message}\n`);
    return 2;
  } finally {
    await registry.closeAll().catch(() => undefined);
  }
}

import type { SapConnection } from '../connection/SapConnection.js';
import type { EffectiveRules } from '../config/schema.js';
import { compactDataPreview } from '../lib/dataPreview.js';
import { nameFields, type ReadPlan } from '../policy/dataGuard.js';
import { QUERY_TIMEOUT_FLOOR_MS } from './handleExecuteQuery.js';
import { return_error, return_text, type ToolResult } from '../lib/result.js';

/**
 * The select list for a table with hidden fields. ABAP source lines end at 255
 * characters, and the data preview runs the statement as source, so a long
 * list is broken into lines.
 */
function selectList(plan: ReadPlan | undefined): string {
  if (!plan) return '*';
  const lines: string[] = [];
  let line = '';
  for (const column of plan.columns) {
    if (line && line.length + column.length > 180) {
      lines.push(`${line},`);
      line = '';
    }
    line = line ? `${line}, ${column}` : column;
  }
  lines.push(line);
  return lines.join('\n');
}

export async function handleGetTableContents(
  connection: SapConnection,
  args: { table_name: string; max_rows?: number; timeoutMs?: number },
  _rules?: EffectiveRules,
  context: { plan?: ReadPlan } = {},
): Promise<ToolResult> {
  try {
    const tableName = args.table_name.toUpperCase();
    // Guard against anything but a plain table/view name (namespaces like /NS/TAB are allowed)
    if (!/^[A-Z0-9_/]+$/.test(tableName)) {
      throw new Error(`Invalid table name: ${args.table_name}`);
    }

    const response = await connection.request('/sap/bc/adt/datapreview/freestyle', {
      method: 'POST',
      body: `SELECT ${selectList(context.plan)} FROM ${tableName}`,
      query: { rowNumber: args.max_rows ?? 100 },
      headers: { 'Content-Type': 'text/plain', Accept: 'application/xml, text/plain, */*' },
      timeoutMs: args.timeoutMs ?? Math.max(connection.config.timeoutMs, QUERY_TIMEOUT_FLOOR_MS),
    });
    const text = compactDataPreview(response.data);
    return return_text(context.plan ? `# hidden by the rules: ${nameFields(context.plan.hidden)}\n${text}` : text);
  } catch (error) {
    return return_error(error);
  }
}

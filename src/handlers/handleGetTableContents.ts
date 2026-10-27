import type { SapConnection } from '../connection/SapConnection.js';
import { compactDataPreview } from '../lib/dataPreview.js';
import { QUERY_TIMEOUT_FLOOR_MS } from './handleExecuteQuery.js';
import { return_error, return_text, type ToolResult } from '../lib/result.js';

export async function handleGetTableContents(
  connection: SapConnection,
  args: { table_name: string; max_rows?: number; timeoutMs?: number },
): Promise<ToolResult> {
  try {
    const tableName = args.table_name.toUpperCase();
    // Guard against anything but a plain table/view name (namespaces like /NS/TAB are allowed)
    if (!/^[A-Z0-9_/]+$/.test(tableName)) {
      throw new Error(`Invalid table name: ${args.table_name}`);
    }

    const response = await connection.request('/sap/bc/adt/datapreview/freestyle', {
      method: 'POST',
      body: `SELECT * FROM ${tableName}`,
      query: { rowNumber: args.max_rows ?? 100 },
      headers: { 'Content-Type': 'text/plain', Accept: 'application/xml, text/plain, */*' },
      timeoutMs: args.timeoutMs ?? Math.max(connection.config.timeoutMs, QUERY_TIMEOUT_FLOOR_MS),
    });
    return return_text(compactDataPreview(response.data));
  } catch (error) {
    return return_error(error);
  }
}

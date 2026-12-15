import { AdtHttpError } from '../connection/errors.js';
import type { SapConnection } from '../connection/SapConnection.js';
import { leanXml } from '../lib/adtXml.js';
import { return_error, return_text, type ToolResult } from '../lib/result.js';

/**
 * A domain and a data element often share a name, and a caller rarely knows which of the two it means.
 * So both are asked for, and the answer holds whatever the name stands for.
 */
export async function handleGetTypeInfo(connection: SapConnection, args: { type_name: string }): Promise<ToolResult> {
  const name = encodeURIComponent(args.type_name);
  const found: string[] = [];
  const failures: unknown[] = [];
  for (const kind of ['domains', 'dataelements']) {
    try {
      // One after the other: a first call would otherwise log on twice.
      // eslint-disable-next-line no-await-in-loop
      found.push(leanXml((await connection.request(`/sap/bc/adt/ddic/${kind}/${name}`)).data));
    } catch (error) {
      failures.push(error);
    }
  }
  if (found.length > 0) return return_text(found.join('\n'));

  // Anything but "not found" says more than that the name is unknown: no authorization, no connection.
  const other = failures.find((failure) => !(failure instanceof AdtHttpError && failure.status === 404));
  return return_error(other ?? new Error(`No domain and no data element is named ${args.type_name.toUpperCase()}.`));
}

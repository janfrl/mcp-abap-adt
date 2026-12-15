import convert from 'xml-js';

import type { SapConnection } from '../connection/SapConnection.js';
import { functionGroupOf } from '../lib/adtUri.js';
import { attr, child } from '../lib/adtXml.js';
import { asArray } from '../lib/dataPreview.js';
import { return_error, return_response, type ToolResult } from '../lib/result.js';

/**
 * The function group a function module belongs to, from the object search.
 * ADT addresses a function module through its group, which a caller who knows the module's name rarely knows.
 */
async function findFunctionGroup(connection: SapConnection, functionName: string): Promise<string | undefined> {
  const response = await connection.request('/sap/bc/adt/repository/informationsystem/search', {
    query: { operation: 'quickSearch', query: functionName, objectType: 'FUGR/FF', maxResults: 20 },
  });
  const parsed = convert.xml2js(response.data, { compact: true }) as any;
  // Anything but a list must not read as "no such function module".
  if (!child(parsed, 'objectReferences')) {
    throw new Error(
      `The function group of ${functionName.toUpperCase()} could not be looked up: SAP did not answer the search with a list of objects. Pass function_group.`,
    );
  }
  const found = asArray<any>(child(child(parsed, 'objectReferences'), 'objectReference'));
  const wanted = functionName.toUpperCase();
  const hit = found.find((node) => attr(node, 'type') === 'FUGR/FF' && attr(node, 'name').toUpperCase() === wanted);
  return hit ? functionGroupOf(attr(hit, 'uri')) : undefined;
}

export async function handleGetFunction(
  connection: SapConnection,
  args: { function_name: string; function_group?: string },
): Promise<ToolResult> {
  try {
    const group = args.function_group?.trim() || (await findFunctionGroup(connection, args.function_name));
    if (!group) throw new Error(`No function module is named ${args.function_name.toUpperCase()}.`);
    const module = encodeURIComponent(args.function_name);
    const path = `/sap/bc/adt/functions/groups/${encodeURIComponent(group)}/fmodules/${module}/source/main`;
    return return_response(await connection.request(path));
  } catch (error) {
    return return_error(error);
  }
}

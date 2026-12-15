import convert from 'xml-js';

import type { SapConnection } from '../connection/SapConnection.js';
import { functionGroupOf } from '../lib/adtUri.js';
import { attr, child } from '../lib/adtXml.js';
import { asArray } from '../lib/dataPreview.js';
import { return_error, return_text, type ToolResult } from '../lib/result.js';

/**
 * One line per object found: type, name, package and description.
 * A function module or include also names its function group, without which it cannot be read.
 */
function formatSearch(xml: string, query: string, limit: number): string {
  const parsed = convert.xml2js(xml, { compact: true }) as any;
  const found = asArray<any>(child(child(parsed, 'objectReferences'), 'objectReference'));
  if (found.length === 0) return `No object matches "${query}".`;
  const lines = found.map((node) => {
    const group = functionGroupOf(attr(node, 'uri'));
    const where = [attr(node, 'packageName'), group && `function group ${group}`].filter(Boolean).join(', ');
    const description = attr(node, 'description');
    return `${attr(node, 'type') || '?'} ${attr(node, 'name')}${where ? ` (${where})` : ''}${description ? `  ${description}` : ''}`;
  });
  // The search does not say how many objects match, only that it stopped at the limit.
  const header =
    found.length >= limit
      ? `${found.length} objects, the limit asked for; there may be more:`
      : `${found.length} ${found.length === 1 ? 'object' : 'objects'}:`;
  return [header, ...lines].join('\n');
}

export async function handleSearchObject(
  connection: SapConnection,
  args: { query: string; maxResults?: number },
): Promise<ToolResult> {
  try {
    const limit = args.maxResults ?? 100;
    const response = await connection.request('/sap/bc/adt/repository/informationsystem/search', {
      query: {
        operation: 'quickSearch',
        query: args.query,
        maxResults: limit,
      },
    });
    return return_text(formatSearch(response.data, args.query, limit));
  } catch (error) {
    return return_error(error);
  }
}

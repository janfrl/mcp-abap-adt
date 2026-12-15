import convert from 'xml-js';

import type { SapConnection } from '../connection/SapConnection.js';
import { return_error, return_text, type ToolResult } from '../lib/result.js';

/** How many types the header counts when the list is cut. */
const COUNTED_TYPES = 12;

/**
 * One line per object: type, name and description.
 * The header states the real total before the list is cut, and what the cut leaves out by type: a package can hold thousands of objects.
 */
function formatPackage(
  name: string,
  objects: Array<{ type: string; name: string; description: string }>,
  limit: number,
) {
  if (objects.length === 0) return `${name.toUpperCase()}: no objects.`;
  const shown = objects.slice(0, limit);
  const lines = shown.map(
    (object) => `${object.type} ${object.name}${object.description ? `  ${object.description}` : ''}`,
  );
  if (shown.length === objects.length)
    return [`${name.toUpperCase()}: ${objects.length} ${objects.length === 1 ? 'object' : 'objects'}:`, ...lines].join(
      '\n',
    );

  const counts = new Map<string, number>();
  for (const object of objects) counts.set(object.type, (counts.get(object.type) ?? 0) + 1);
  const byCount = [...counts].toSorted((a, b) => b[1] - a[1]);
  const named = byCount.slice(0, COUNTED_TYPES).map(([type, count]) => `${type} ${count}`);
  if (byCount.length > COUNTED_TYPES) named.push(`${byCount.length - COUNTED_TYPES} more types`);
  return [
    `${name.toUpperCase()}: ${objects.length} objects, showing the first ${shown.length}. By type: ${named.join(', ')}.`,
    ...lines,
  ].join('\n');
}

export async function handleGetPackage(
  connection: SapConnection,
  args: { package_name: string; max_results?: number },
): Promise<ToolResult> {
  try {
    const response = await connection.request('/sap/bc/adt/repository/nodestructure', {
      method: 'POST',
      query: {
        parent_type: 'DEVC/K',
        parent_name: args.package_name,
        withShortDescriptions: true,
      },
    });

    // xml2js is typed as Element | ElementCompact; the compact form is a plain
    // object tree that only makes sense to index dynamically.
    const result = convert.xml2js(response.data, { compact: true }) as any;

    const nodes = result['asx:abap']?.['asx:values']?.DATA?.TREE_CONTENT?.SEU_ADT_REPOSITORY_OBJ_NODE ?? [];
    const objects = (Array.isArray(nodes) ? nodes : [nodes])
      .filter((node: any) => node.OBJECT_NAME?._text && node.OBJECT_URI?._text)
      .map((node: any) => ({
        type: String(node.OBJECT_TYPE?._text ?? '?'),
        name: String(node.OBJECT_NAME._text),
        description: String(node.DESCRIPTION?._text ?? ''),
      }));

    return return_text(formatPackage(args.package_name, objects, args.max_results ?? 100));
  } catch (error) {
    return return_error(error);
  }
}

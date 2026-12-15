import convert from 'xml-js';

import { isObjectNotFound } from '../connection/errors.js';
import type { SapConnection } from '../connection/SapConnection.js';
import { unrecognized } from '../lib/adtXml.js';
import { return_error, return_text, type ToolResult } from '../lib/result.js';

/** How many types the header counts. */
const COUNTED_TYPES = 12;

/**
 * One line per object: type, name and description.
 * The header states the total and the count per type whether the list is cut or not, so that nobody asks for a thousand objects to count them.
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
  const counts = new Map<string, number>();
  for (const object of objects) counts.set(object.type, (counts.get(object.type) ?? 0) + 1);
  const byCount = [...counts].toSorted((a, b) => b[1] - a[1]);
  const named = byCount.slice(0, COUNTED_TYPES).map(([type, count]) => `${type} ${count}`);
  if (byCount.length > COUNTED_TYPES) named.push(`${byCount.length - COUNTED_TYPES} more types`);
  const total = `${objects.length} ${objects.length === 1 ? 'object' : 'objects'}`;
  const cut = shown.length < objects.length ? `, showing the first ${shown.length}` : '';
  return [`${name.toUpperCase()}: ${total}${cut}. By type: ${named.join(', ')}.`, ...lines].join('\n');
}

/** Whether SAP describes the package: only its description says yes, and only its "not found" says no. */
async function packageExists(connection: SapConnection, name: string): Promise<'yes' | 'no' | 'unclear'> {
  try {
    const described = await connection.request(`/sap/bc/adt/packages/${encodeURIComponent(name)}`);
    return described.data.trim() === '' ? 'unclear' : 'yes';
  } catch (error) {
    return isObjectNotFound(error) ? 'no' : 'unclear';
  }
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

    // SAP answers a package it does not know with nothing at all, which would read as a package without objects.
    if (objects.length === 0) {
      const there = await packageExists(connection, args.package_name);
      if (there === 'no') throw new Error(`No package is named ${args.package_name.toUpperCase()}.`);
      // Without a tree, "no objects" is said only of a package SAP has just described.
      if (!result['asx:abap'] && (there !== 'yes' || response.data.trim() !== '')) {
        return return_text(unrecognized(response.data, 'the objects of a package'));
      }
    }

    return return_text(formatPackage(args.package_name, objects, args.max_results ?? 100));
  } catch (error) {
    return return_error(error);
  }
}

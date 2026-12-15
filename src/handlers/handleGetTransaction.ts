import { AdtHttpError } from '../connection/errors.js';
import type { SapConnection } from '../connection/SapConnection.js';
import { leanXml } from '../lib/adtXml.js';
import { return_error, return_text, type ToolResult } from '../lib/result.js';
import { attribute, childElements, childNamed, localName, rootElement } from '../lib/xmlLines.js';

/** What the facets asked for are called; any other keeps the name SAP gives it. */
const FACETS: Record<string, string | undefined> = { PACKAGE: 'Package', APPL: 'Application component' };

/**
 * A transaction as lines of text: its code, type and title, then one line per facet.
 * SAP lists the entries of a facet from the outermost to the one the transaction sits in, so a line reads as a path.
 * The XML itself is the fallback for an answer that does not look as expected.
 */
function describe(xml: string): string {
  const root = rootElement(xml);
  const object = childNamed(root, 'object');
  const name = attribute(object, 'name');
  if (!name) return leanXml(xml);

  const type = attribute(object, 'type');
  const title = attribute(object, 'text');
  const paths = new Map<string, string[]>();
  for (const property of childElements(root).filter((element) => localName(element.name) === 'property')) {
    const facet = attribute(property, 'facet');
    const text = attribute(property, 'text');
    const step = `${attribute(property, 'name')}${text ? ` (${text})` : ''}`;
    paths.set(facet, [...(paths.get(facet) ?? []), step]);
  }
  return [
    `${name}${type ? ` (${type})` : ''}${title ? `: ${title}` : ''}`,
    ...[...paths].map(([facet, steps]) => `${FACETS[facet] ?? facet}: ${steps.join(' > ')}`),
  ].join('\n');
}

export async function handleGetTransaction(
  connection: SapConnection,
  args: { transaction_name: string },
): Promise<ToolResult> {
  // SAP knows transaction codes in upper case only, and takes any other spelling for an unknown one.
  const name = args.transaction_name.trim().toUpperCase();
  try {
    const response = await connection.request('/sap/bc/adt/repository/informationsystem/objectproperties/values', {
      query: {
        uri: `/sap/bc/adt/vit/wb/object_type/trant/object_name/${name}`,
        facet: ['package', 'appl'],
      },
    });
    return return_text(describe(response.data));
  } catch (error) {
    // The name is all that varies in this request, and SAP answers an unknown one with "semantic errors".
    const unknown = error instanceof AdtHttpError && (error.status === 422 || error.status === 404);
    return return_error(unknown ? new Error(`No transaction is named ${name}.`) : error);
  }
}

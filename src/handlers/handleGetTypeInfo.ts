import { AdtHttpError } from '../connection/errors.js';
import type { SapConnection } from '../connection/SapConnection.js';
import { leanXml } from '../lib/adtXml.js';
import { errorText, return_error, return_text, type ToolResult } from '../lib/result.js';
import { attribute, childElements, childNamed, elementLines, localName, rootElement } from '../lib/xmlLines.js';

const KINDS = [
  { path: 'domains', label: 'Domain', noun: 'domain' },
  { path: 'dataelements', label: 'Data element', noun: 'data element' },
] as const;

/**
 * A domain or data element as lines of text: a heading with name, description and package, then every field SAP returns.
 * The XML itself is the fallback for an answer that does not look as expected.
 */
function describe(label: string, xml: string): string {
  const root = rootElement(xml);
  const name = attribute(root, 'name');
  if (!root || !name) return leanXml(xml);

  const description = attribute(root, 'description');
  const packageName = attribute(childNamed(root, 'packageRef'), 'name');
  const version = attribute(root, 'version');
  const heading =
    `${label} ${name}` +
    (description ? `: ${description}` : '') +
    (packageName ? ` (package ${packageName})` : '') +
    (version && version !== 'active' ? ` [${version}]` : '');

  // Who answers for the object and who touched it last: asked for often, and nowhere else to be had.
  const responsible = attribute(root, 'responsible');
  const changedBy = attribute(root, 'changedBy');
  const changedAt = attribute(root, 'changedAt').slice(0, 10);
  const people = [
    responsible && `Responsible: ${responsible}`,
    changedAt && `Last changed: ${changedAt}${changedBy ? ` by ${changedBy}` : ''}`,
  ].filter(Boolean);

  // The fields sit one level down, in an element that only wraps them.
  const content = childElements(root).filter((element) => localName(element.name) !== 'packageRef');
  const fields = content.length === 1 ? elementLines(content[0]) : elementLines({ elements: content });
  return [heading, ...people, ...fields].join('\n');
}

/**
 * A domain and a data element often share a name, and a caller rarely knows which of the two it means.
 * So both are asked for, and the answer holds whatever the name stands for and says what it is not.
 */
export async function handleGetTypeInfo(connection: SapConnection, args: { type_name: string }): Promise<ToolResult> {
  const name = encodeURIComponent(args.type_name);
  const shown = args.type_name.toUpperCase();
  const found: string[] = [];
  const notes: string[] = [];
  const failures: unknown[] = [];
  for (const kind of KINDS) {
    try {
      // One after the other: a first call would otherwise log on twice.
      // eslint-disable-next-line no-await-in-loop
      found.push(describe(kind.label, (await connection.request(`/sap/bc/adt/ddic/${kind.path}/${name}`)).data));
    } catch (error) {
      failures.push(error);
      notes.push(
        error instanceof AdtHttpError && error.status === 404
          ? `No ${kind.noun} is named ${shown}.`
          : `The ${kind.noun} could not be read: ${errorText(error)}`,
      );
    }
  }
  // Said in so many words: a reader of one half otherwise goes looking for the other.
  if (found.length > 0) return return_text([found.join('\n\n'), ...notes].join('\n'));

  // Anything but "not found" says more than that the name is unknown: no authorization, no connection.
  const other = failures.find((failure) => !(failure instanceof AdtHttpError && failure.status === 404));
  return return_error(other ?? new Error(`No domain and no data element is named ${shown}.`));
}

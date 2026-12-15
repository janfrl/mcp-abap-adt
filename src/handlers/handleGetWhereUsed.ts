import convert from 'xml-js';

import { isObjectNotFound } from '../connection/errors.js';
import type { SapConnection } from '../connection/SapConnection.js';
import { uriFragmentFields } from '../lib/adtUri.js';
import { attr, child, unrecognized } from '../lib/adtXml.js';
import { asArray } from '../lib/dataPreview.js';
import { return_error, return_text, type ToolResult } from '../lib/result.js';

export type UsageObjectType = 'program' | 'class' | 'interface' | 'table' | 'cds_view';

const KIND: Record<UsageObjectType, string> = {
  program: 'program',
  class: 'class',
  interface: 'interface',
  table: 'table',
  cds_view: 'CDS view',
};

/** The object's own ADT URI, not its /source/main - usageReferences addresses the repository object itself. */
const OBJECT_URI: Record<UsageObjectType, (name: string) => string> = {
  program: (name) => `/sap/bc/adt/programs/programs/${encodeURIComponent(name)}`,
  class: (name) => `/sap/bc/adt/oo/classes/${encodeURIComponent(name)}`,
  interface: (name) => `/sap/bc/adt/oo/interfaces/${encodeURIComponent(name)}`,
  table: (name) => `/sap/bc/adt/ddic/tables/${encodeURIComponent(name)}`,
  cds_view: (name) => `/sap/bc/adt/ddic/ddl/sources/${encodeURIComponent(name.toUpperCase())}`,
};

interface UsageReference {
  uri: string;
  usageInformation: string;
  type: string;
  name: string;
  description: string;
  packageName: string;
}

interface UsageResult {
  references: UsageReference[];
  /** Grouping nodes dropped, reported where nothing else is left, so that the filter stays auditable. */
  omitted: number;
}

/**
 * Returns undefined only when the expected root is missing entirely - an
 * unfamiliar response shape, not a real "nothing uses this object" answer.
 * Mirrors compactDataPreview's fallback: an unrecognised variant should cost
 * the caller detail, not the whole answer.
 *
 * SAP answers with a tree flattened into one list, and only the leaves are
 * usages: a package or function group appears as a grouping node for the hits
 * beneath it. The two are told apart by `usageInformation`, which only a real
 * usage carries - the type does not help, since a grouping node has one too
 * (`FUGR/F`). Measured on T100: 697 of 1432 entries were grouping nodes, and
 * a model reading the unfiltered list would count them as callers.
 *
 * `omitted` is carried out rather than discarded: were a system ever to leave
 * the attribute off its real hits, a silent filter would hide them all.
 * So an answer without any usage says how many entries it dropped.
 * An answer with usages does not: two models read the second number as doubt about the first.
 */
function parseUsageReferences(xml: string): UsageResult | undefined {
  let parsed: any;
  try {
    parsed = convert.xml2js(xml, { compact: true });
  } catch {
    return undefined;
  }

  const result = child(parsed, 'usageReferenceResult');
  if (!result) return undefined;

  const nodes = asArray(child(child(result, 'referencedObjects'), 'referencedObject'));
  const references: UsageReference[] = [];
  let omitted = 0;

  for (const node of nodes) {
    const usageInformation = attr(node, 'usageInformation');
    if (!usageInformation) {
      omitted += 1;
      continue;
    }

    const adtObject = child(node, 'adtObject');
    const packageRef = child(adtObject, 'packageRef');
    const uri = attr(node, 'uri');
    references.push({
      uri,
      usageInformation,
      // A hit inside a method has no type on its adtObject; ADT puts it in the
      // URI fragment instead (`#type=CLAS%2FOM;name=...`). Without this, every
      // such usage reads as type "?".
      type: attr(adtObject, 'type') || uriFragmentFields(uri).type || '',
      name: attr(adtObject, 'name'),
      description: attr(adtObject, 'description'),
      packageName: attr(packageRef, 'name'),
    });
  }

  return { references, omitted };
}

/**
 * The header states the real total before the list is cut, so a truncated
 * answer can never read as a shorter one - the same reason GetAtcFindings
 * names its total. A widely used object is where this matters: T100 answers
 * with 735 usages, which no model reads to the end and none should be told it
 * has seen in full.
 */
const ADT_ROOT = '/sap/bc/adt/';

/** What nearly every usage is: a direct one in productive code. A line says so only when it is something else. */
const USUAL_USAGE = 'gradeDirect,includeProductive';

/** The place of a usage as a reader needs it: without the root every one shares, and with names readable. */
function shortUri(uri: string): string {
  const path = uri.startsWith(ADT_ROOT) ? uri.slice(ADT_ROOT.length) : uri;
  try {
    return decodeURIComponent(path);
  } catch {
    return path;
  }
}

function formatUsageReferences(result: UsageResult, limit: number): string {
  const { references, omitted } = result;
  const grouping = omitted > 0 ? ` SAP listed ${omitted} entries, all of them grouping nodes such as packages.` : '';
  if (references.length === 0) return `No usages found.${grouping}`;

  const shown = references.slice(0, limit);
  const counts = [`${references.length} ${references.length === 1 ? 'usage' : 'usages'}`];
  if (shown.length < references.length) counts.push(`showing the first ${shown.length}`);

  const lines = shown.map((r) => {
    const location = r.packageName ? `${r.name} (${r.packageName})` : r.name;
    const kind = r.usageInformation === USUAL_USAGE ? '' : ` [${r.usageInformation}]`;
    return `${r.type || '?'} ${location}${kind}: ${shortUri(r.uri)}`;
  });
  const unusual = shown.some((r) => r.usageInformation !== USUAL_USAGE);
  const legend = `paths below ${ADT_ROOT}${unusual ? `; ${USUAL_USAGE} unless marked` : ''}`;
  return [`${counts.join(', ')} (${legend}):`, ...lines].join('\n');
}

/** Whether the object is there; any doubt counts as yes, so that only a clear "not found" turns an empty list into an error. */
async function exists(connection: SapConnection, uri: string): Promise<boolean> {
  try {
    await connection.request(uri);
    return true;
  } catch (error) {
    return !isObjectNotFound(error);
  }
}

/**
 * The ADT "where-used list", the same one Eclipse's Ctrl+Shift+H runs. Purely
 * a lookup against SAP's usage-reference index; the request body is fixed and
 * carries no content of its own, only the target `uri` as a query parameter.
 */
export async function handleGetWhereUsed(
  connection: SapConnection,
  args: { object_type: UsageObjectType; object_name: string; max_results?: number; timeoutMs?: number },
): Promise<ToolResult> {
  try {
    const uri = OBJECT_URI[args.object_type](args.object_name);
    const body = `<?xml version="1.0" encoding="UTF-8"?>
<usagereferences:usageReferenceRequest xmlns:usagereferences="http://www.sap.com/adt/ris/usageReferences">
  <usagereferences:affectedObjects/>
</usagereferences:usageReferenceRequest>`;

    const response = await connection.request('/sap/bc/adt/repository/informationsystem/usageReferences', {
      method: 'POST',
      query: { uri },
      body,
      headers: { 'Content-Type': 'application/*', Accept: 'application/*' },
      timeoutMs: args.timeoutMs,
    });

    const result = parseUsageReferences(response.data);
    if (!result) return return_text(unrecognized(response.data, 'a where-used list'));
    // SAP answers with an empty list for an object it does not know, which would read as "nothing uses it".
    if (result.references.length === 0 && result.omitted === 0 && !(await exists(connection, uri))) {
      throw new Error(`No ${KIND[args.object_type]} is named ${args.object_name.toUpperCase()}.`);
    }
    return return_text(formatUsageReferences(result, args.max_results ?? 100));
  } catch (error) {
    return return_error(error);
  }
}

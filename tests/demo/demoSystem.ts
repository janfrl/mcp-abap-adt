import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { DEMO_PASSWORD, DEMO_USER } from './keychain.js';
import { dataPreviewXml, runSelect, UnknownStatement, type DemoTable } from './sql.js';

/**
 * The demo landscape: three invented SAP systems that answer ADT requests from the files under `system/`.
 *
 * An answer that is the same whatever is asked is a file, and its path is the path of the request below `/sap/bc/adt`, in lower case.
 * So `system/dev/oo/classes/zcl_pricing/source/main.abap` answers `GET /sap/bc/adt/oo/classes/ZCL_PRICING/source/main` on dev.
 * A file under `system/all` answers on every system.
 * An answer that depends on the request is built from data.
 * The data preview runs the statement it is sent against the tables in `datapreview/`, the dictionary tables among them.
 * The list of check variants and the quick search are filtered by the pattern asked for.
 *
 * Nothing here is taken from a real system.
 * Table names such as KNA1 are SAP's, so that an example reads at a glance; their fields are a handful, and every row is invented.
 */
const ROOT = fileURLToPath(new URL('./system/', import.meta.url));

/** Where the team shares its file; `setup --from` downloads it from here. */
export const TEAM_FILE_URL = 'https://raw.githubusercontent.com/your-org/sap-mcp-setup/main/sap-systems.jsonc';

const ADT = '/sap/bc/adt/';
const WORKLIST_ID = 'DEMO0000000000000000000000000001';

export interface DemoLandscape {
  fetch: typeof globalThis.fetch;
  /** Systems that do not answer, as when the VPN is down. */
  down: Set<string>;
  /** The requests the systems got since this was last called, one line each. */
  takeRequests(): string[];
  /**
   * What a system was asked and has no answer to.
   * A run that leaves anything here has to fail.
   */
  unexpected: string[];
}

export function teamFileText(): string {
  return readFileSync(join(ROOT, 'sap-systems.jsonc'), 'utf8');
}

/** The file that answers a path on a system: its own, or the one every system shares. */
function answerFile(system: string, path: string): string | undefined {
  const segments = path.toLowerCase().split('/').filter(Boolean).map(decodeURIComponent);
  const name = segments.pop();
  for (const root of [system, 'all']) {
    const dir = join(ROOT, root, ...segments);
    let entries: string[];
    try {
      entries = readdirSync(dir);
    } catch {
      continue;
    }
    const file = entries.find((entry) => entry.split('.')[0] === name);
    if (file) return readFileSync(join(dir, file), 'utf8');
  }
  return undefined;
}

const NO_USAGES =
  '<?xml version="1.0" encoding="utf-8"?><usageReferences:usageReferenceResult ' +
  'xmlns:usageReferences="http://www.sap.com/adt/ris/usageReferences"><usageReferences:referencedObjects/>' +
  '</usageReferences:usageReferenceResult>';

/**
 * What a syntax check answers.
 * A class or interface the system does not know is not checked at all, as on a real system.
 * Of the errors ABAP knows, this one finds a single kind: an expression that ends in an operator.
 */
function checkRun(system: string, request: string): string {
  const uri = /adtcore:uri="([^"]+)"/u.exec(request)?.[1] ?? '';
  const object = /\/oo\/(classes|interfaces)\/([^/]+)/u.exec(uri);
  const report = (attributes: string, messages = '') =>
    '<?xml version="1.0" encoding="utf-8"?><chkrun:checkRunReports xmlns:chkrun="http://www.sap.com/adt/checkrun">' +
    `<chkrun:checkReport chkrun:reporter="abapCheckRun" chkrun:triggeringUri="${uri}" ${attributes}>${messages}` +
    '</chkrun:checkReport></chkrun:checkRunReports>';

  if (object && answerFile(system, `oo/${object[1]}/${object[2]}/source/main`) === undefined) {
    const kind = object[1] === 'classes' ? 'CLASS' : 'INTERFACE';
    const name = decodeURIComponent(object[2]).toUpperCase();
    return report(`chkrun:status="notProcessed" chkrun:statusText="Resource ${kind} ${name} does not exist."`);
  }

  const source = Buffer.from(/<chkrun:content>([^<]*)</u.exec(request)?.[1] ?? '', 'base64').toString('utf8');
  const line = source.split('\n').findIndex((text) => /[-+*/]\s*\.\s*$/u.test(text));
  const messages =
    line === -1
      ? ''
      : `<chkrun:checkMessageList><chkrun:checkMessage chkrun:uri="${uri}#start=${line + 1},0" chkrun:type="E" ` +
        'chkrun:shortText="Incomplete expression: Operand (e.g. field) missing at end of statement."/>' +
        '</chkrun:checkMessageList>';
  return report('chkrun:status="processed" chkrun:statusText="The object has been checked"', messages);
}

function lastSegment(uri: string): string {
  return uri.split('/').at(-1) ?? '';
}

/** What /atc/variants answers: the names matching the pattern, which may end in `*`. */
function variantList(names: string[], pattern: string): string {
  const wanted = pattern.toUpperCase();
  const matching = names.filter((name) =>
    wanted.endsWith('*') ? name.startsWith(wanted.slice(0, -1)) : name === wanted,
  );
  return (
    '<?xml version="1.0" encoding="utf-8"?>' +
    '<nameditem:namedItemList xmlns:nameditem="http://www.sap.com/adt/nameditem">' +
    `<nameditem:totalItemCount>${matching.length}</nameditem:totalItemCount>` +
    matching
      .map(
        (name) =>
          `<nameditem:namedItem><nameditem:name>${name}</nameditem:name>` +
          '<nameditem:description/><nameditem:data/></nameditem:namedItem>',
      )
      .join('') +
    '</nameditem:namedItemList>'
  );
}

interface DemoObject {
  type: string;
  name: string;
  package: string;
  description: string;
}

/** What the quick search answers: the objects whose name matches the pattern, in which `*` stands for any text. */
function searchResult(objects: DemoObject[], pattern: string, limit: number): string {
  const [head, ...rest] = pattern.toUpperCase().split('*');
  const matching = objects.filter((object) => {
    if (rest.length === 0) return object.name.startsWith(head);
    let from = head.length;
    if (!object.name.startsWith(head)) return false;
    for (const part of rest) {
      const at = object.name.indexOf(part, from);
      if (at < 0) return false;
      from = at + part.length;
    }
    return true;
  });
  return (
    '<?xml version="1.0" encoding="utf-8"?><adtcore:objectReferences xmlns:adtcore="http://www.sap.com/adt/core">' +
    matching
      .slice(0, limit)
      .map(
        (object) =>
          `<adtcore:objectReference adtcore:uri="/sap/bc/adt/demo/${object.name.toLowerCase()}" adtcore:type="${object.type}" ` +
          `adtcore:name="${object.name}" adtcore:packageName="${object.package}" adtcore:description="${object.description}"/>`,
      )
      .join('') +
    '</adtcore:objectReferences>'
  );
}

interface Answer {
  status?: number;
  body?: string;
  headers?: Record<string, string>;
}

function readHeaders(raw: unknown): Map<string, string> {
  const headers = new Map<string, string>();
  if (raw && typeof (raw as Iterable<[string, string]>)[Symbol.iterator] === 'function') {
    for (const [key, value] of raw as Iterable<[string, string]>) headers.set(key.toLowerCase(), value);
  } else if (raw && typeof raw === 'object') {
    for (const [key, value] of Object.entries(raw)) headers.set(key.toLowerCase(), String(value));
  }
  return headers;
}

/** A table of a system, with its rows. */
function table(system: string, name: string): DemoTable | undefined {
  const text = answerFile(system, `datapreview/${name}`);
  return text === undefined ? undefined : (JSON.parse(text) as DemoTable);
}

export function createDemoLandscape(): DemoLandscape {
  const down = new Set<string>();
  const unexpected: string[] = [];
  let requests: string[] = [];
  /** The object the last ATC run checked, per system: the worklist read that follows is about it. */
  const lastRun = new Map<string, string>();

  /** The answer of a system to one request it understands; undefined for one it does not. */
  const answer = (system: string, method: string, url: URL, body: string): Answer | undefined => {
    const path = url.pathname.slice(ADT.length);
    const fileOr = (file: string): Answer | undefined => {
      const text = answerFile(system, file);
      return text === undefined ? undefined : { body: text };
    };

    if (method === 'POST' && path === 'datapreview/freestyle') {
      const rowNumber = Number(url.searchParams.get('rowNumber') ?? 100);
      return {
        body: dataPreviewXml(
          runSelect(body, (name) => table(system, name)),
          body,
          rowNumber,
        ),
      };
    }
    if (method === 'POST' && path === 'repository/informationsystem/usageReferences') {
      // SAP lists nothing for an object it does not know, and for one nobody uses.
      return fileOr(`${path}/${lastSegment(url.searchParams.get('uri') ?? '')}`) ?? { body: NO_USAGES };
    }
    if (method === 'POST' && path === 'checkruns') return { body: checkRun(system, body) };
    if (method === 'GET' && path === 'atc/customizing') return fileOr(path);
    if (method === 'GET' && path === 'atc/variants') {
      const names = JSON.parse(answerFile(system, path) ?? '[]') as string[];
      return { body: variantList(names, url.searchParams.get('name') ?? '*') };
    }
    if (method === 'POST' && path === 'atc/worklists') return { body: WORKLIST_ID };
    if (method === 'POST' && path === 'atc/runs') {
      const object = lastSegment(/adtcore:uri="([^"]+)"/u.exec(body)?.[1] ?? '');
      lastRun.set(system, object);
      return fileOr(`${path}/${object}`);
    }
    if (method === 'GET' && path === `atc/worklists/${WORKLIST_ID}`) {
      return fileOr(`atc/worklists/${lastRun.get(system) ?? ''}`);
    }
    if (method === 'GET' && path === 'repository/informationsystem/search') {
      const objects = JSON.parse(answerFile(system, path) ?? '[]') as DemoObject[];
      const limit = Number(url.searchParams.get('maxResults') ?? 100);
      return { body: searchResult(objects, url.searchParams.get('query') ?? '', limit) };
    }
    if (method === 'GET' && path === 'discovery') {
      return { body: '<?xml version="1.0" encoding="utf-8"?><app:service xmlns:app="http://www.w3.org/2007/app"/>' };
    }
    if (method === 'GET') {
      // Anything else that is read is an object: there, or not there.
      return (
        fileOr(path) ??
        // An object is there as soon as its source is.
        (answerFile(system, `${path}/source/main`) === undefined ? undefined : { body: '' }) ?? {
          status: 404,
          body: (answerFile(system, 'not-found') ?? '').trim().replaceAll('{path}', url.pathname),
        }
      );
    }
    return undefined;
  };

  /** One line per request: system, method and path, status, and what the body asks for. */
  const record = (system: string, method: string, url: URL, status: number, note: string): void => {
    const query = [...url.searchParams].filter(([key]) => !key.startsWith('sap-'));
    const search = query.length > 0 ? `?${query.map(([key, value]) => `${key}=${value}`).join('&')}` : '';
    requests.push(`${system}  ${method} ${url.pathname}${search}  ${status}${note ? `  ${note}` : ''}`);
  };

  const fetchImpl = async (input: unknown, init: Record<string, unknown> = {}): Promise<Response> => {
    const url = new URL(
      typeof input === 'string'
        ? input
        : String((input as { href?: string; url?: string }).href ?? (input as { url?: string }).url),
    );
    if (url.href === TEAM_FILE_URL) return new Response(teamFileText(), { status: 200 });

    const system = url.hostname.split('.')[0];
    const method = typeof init.method === 'string' ? init.method.toUpperCase() : 'GET';
    const headers = readHeaders(init.headers);
    const body = typeof init.body === 'string' ? init.body : '';
    // What undici reports for a host that does not answer.
    if (down.has(system)) throw new TypeError('fetch failed');

    const respond = (status: number, text = '', responseHeaders: Record<string, string> = {}, note = '') => {
      record(system, method, url, status, note);
      return new Response(text, { status, headers: responseHeaders });
    };

    const expected = `Basic ${Buffer.from(`${DEMO_USER}:${DEMO_PASSWORD}`).toString('base64')}`;
    if (headers.get('authorization') !== expected) {
      // Without credentials this is the logon challenge every system answers; with wrong ones it is a bug here.
      if (headers.has('authorization'))
        unexpected.push(`${system}: a request with credentials the keychain does not hold`);
      return respond(401, '', {
        'www-authenticate': `Basic realm="SAP NetWeaver Application Server [${system.toUpperCase()}]"`,
      });
    }
    if (headers.get('x-csrf-token') === 'fetch') {
      return respond(200, '', { 'x-csrf-token': 'DEMO-TOKEN' }, 'x-csrf-token: fetch');
    }
    if (!url.pathname.startsWith(ADT)) {
      unexpected.push(`${system}: ${method} ${url.pathname} is not an ADT path`);
      return respond(404);
    }

    const sql = url.pathname.endsWith('/datapreview/freestyle') ? body.replaceAll(/\s+/gu, ' ').trim() : '';
    try {
      const found = answer(system, method, url, body);
      if (!found) {
        unexpected.push(`${system}: no answer to ${method} ${url.pathname}${url.search}`);
        return respond(500, '', {}, sql);
      }
      return respond(found.status ?? 200, found.body ?? '', found.headers, sql);
    } catch (error) {
      if (!(error instanceof UnknownStatement)) throw error;
      unexpected.push(`${system}: ${error.message}`);
      return respond(400, error.message, {}, sql);
    }
  };

  return {
    fetch: fetchImpl as unknown as typeof globalThis.fetch,
    down,
    unexpected,
    takeRequests: () => {
      const taken = requests;
      requests = [];
      return taken;
    },
  };
}

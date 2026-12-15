import convert from 'xml-js';

import type { SapConnection } from '../connection/SapConnection.js';
import { asArray } from '../lib/dataPreview.js';
import { return_error, return_text, type ToolResult } from '../lib/result.js';

export type CheckableObjectType = 'program' | 'class' | 'interface';

/** The same URI shape GetProgram/GetClass/GetInterface already build. */
const SOURCE_PATH: Record<CheckableObjectType, (name: string) => string> = {
  program: (name) => `/sap/bc/adt/programs/programs/${encodeURIComponent(name)}/source/main`,
  class: (name) => `/sap/bc/adt/oo/classes/${encodeURIComponent(name)}/source/main`,
  interface: (name) => `/sap/bc/adt/oo/interfaces/${encodeURIComponent(name)}/source/main`,
};

/** SAP took the request and checked nothing. */
class NotChecked extends Error {}

interface CheckMessage {
  severity: string;
  line: number;
  offset: number;
  text: string;
}

/**
 * chkrun:checkMessage carries its position folded into the uri attribute as
 * "...#start=line,offset" rather than as separate line/offset attributes.
 */
function parseCheckMessages(xml: string): CheckMessage[] | undefined {
  let parsed: any;
  try {
    parsed = convert.xml2js(xml, { compact: true });
  } catch {
    return undefined;
  }
  // No check-run root (an HTML page parses fine as XML) must never read as "no messages".
  const runReports = parsed?.['chkrun:checkRunReports'];
  if (!runReports) return undefined;
  const reports = asArray(runReports['chkrun:checkReport']);

  // SAP answers a class or interface it does not know with a report that holds no message and says "notProcessed".
  const skipped = reports.find((report: any) => {
    const status = report?._attributes?.['chkrun:status'];
    return typeof status === 'string' && status !== 'processed';
  });
  if (skipped) {
    throw new NotChecked(String(skipped._attributes['chkrun:statusText'] ?? skipped._attributes['chkrun:status']));
  }

  return reports
    .flatMap((report: any) => asArray(report?.['chkrun:checkMessageList']?.['chkrun:checkMessage']))
    .map((message: any) => {
      const attrs = message?._attributes ?? {};
      const uri = typeof attrs['chkrun:uri'] === 'string' ? attrs['chkrun:uri'] : '';
      const position = /#start=(\d+),(\d+)/u.exec(uri);
      return {
        severity: String(attrs['chkrun:type'] ?? '?'),
        line: position ? Number(position[1]) : 0,
        offset: position ? Number(position[2]) : 0,
        text: String(attrs['chkrun:shortText'] ?? ''),
      };
    });
}

function formatCheckMessages(messages: CheckMessage[]): string {
  if (messages.length === 0) return 'No syntax errors or warnings found.';
  return messages.map((m) => `[${m.severity}] line ${m.line}, col ${m.offset}: ${m.text}`).join('\n');
}

/** The program a new class or interface is checked in. It need not exist, and nothing is saved under its name. */
const CHECK_PROGRAM = 'ZZ_MCP_SYNTAX_CHECK';

/** The word that makes a class or interface a global one, which a program may not hold. */
const DECLARED_PUBLIC = /\b((?:CLASS\s+\S+\s+DEFINITION|INTERFACE\s+\S+)\s+)PUBLIC\b/giu;

interface LocalForm {
  source: string;
  /** The line the REPORT statement was put in front of, and by how many columns that moved it. */
  line: number;
  shift: number;
}

/**
 * The text of a global class or interface as a local one of a program.
 * Nothing moves to another line, and only the first statement to another column:
 * the REPORT statement goes in front of it, and blanks take the place of PUBLIC.
 * Undefined for a text without a statement.
 */
function asLocalOfProgram(source: string): LocalForm | undefined {
  const lines = source.split('\n');
  const first = lines.findIndex(
    (line) => line.trim() !== '' && !line.startsWith('*') && !line.trimStart().startsWith('"'),
  );
  if (first === -1) return undefined;
  const prefix = `REPORT ${CHECK_PROGRAM}. `;
  lines[first] = prefix + lines[first];
  return {
    source: lines.join('\n').replaceAll(DECLARED_PUBLIC, (_match, head: string) => `${head}      `),
    line: first + 1,
    shift: prefix.length,
  };
}

/** One check-run of a text under the address of an object. Undefined for an answer that is no report. */
async function checkRun(
  connection: SapConnection,
  uri: string,
  source: string,
): Promise<{ messages: CheckMessage[] | undefined; raw: string }> {
  const content = Buffer.from(source, 'utf-8').toString('base64');
  const body = `<?xml version="1.0" encoding="UTF-8"?>
<chkrun:checkObjectList xmlns:chkrun="http://www.sap.com/adt/checkrun" xmlns:adtcore="http://www.sap.com/adt/core">
  <chkrun:checkObject adtcore:uri="${uri}" chkrun:version="active">
    <chkrun:artifacts>
      <chkrun:artifact chkrun:contentType="text/plain; charset=utf-8" chkrun:uri="${uri}">
        <chkrun:content>${content}</chkrun:content>
      </chkrun:artifact>
    </chkrun:artifacts>
  </chkrun:checkObject>
</chkrun:checkObjectList>`;

  const response = await connection.request('/sap/bc/adt/checkruns', {
    method: 'POST',
    query: { reporters: 'abapCheckRun' },
    body,
    headers: { 'Content-Type': 'application/*', Accept: 'application/*' },
  });
  return { messages: parseCheckMessages(response.data), raw: response.data };
}

/**
 * Runs SAP's own non-activating check-run (the same one the ABAP editor calls
 * on every keystroke) against source text supplied by the caller, not against
 * whatever is currently saved. Nothing is written or activated: the object
 * behind `object_name` only supplies syntax context (its type, its class
 * hierarchy, its used types), the text actually checked is `source`. POST is
 * required because ADT expects the source in the request body, exactly as
 * ExecuteQuery and GetTableContents already POST a read-only SELECT.
 *
 * A program need not exist for that. A class or interface must, or SAP checks
 * nothing; a new one is therefore checked as a local one of a program, which
 * is the same text but for the word PUBLIC.
 */
export async function handleCheckSyntax(
  connection: SapConnection,
  args: { object_type: CheckableObjectType; object_name: string; source: string },
): Promise<ToolResult> {
  try {
    let note = '';
    let result: Awaited<ReturnType<typeof checkRun>>;
    try {
      result = await checkRun(connection, SOURCE_PATH[args.object_type](args.object_name), args.source);
    } catch (error) {
      const local =
        error instanceof NotChecked && args.object_type !== 'program' ? asLocalOfProgram(args.source) : undefined;
      if (!(error instanceof NotChecked)) throw error;
      if (!local) throw new Error(`The source was NOT checked: ${error.message}`, { cause: error });

      try {
        result = await checkRun(connection, SOURCE_PATH.program(CHECK_PROGRAM), local.source);
      } catch (second) {
        if (!(second instanceof NotChecked)) throw second;
        throw new Error(`The source was NOT checked: ${error.message}`, { cause: second });
      }
      // The columns of the one line that got the REPORT statement in front are those of the text as it was passed.
      for (const message of result.messages ?? []) {
        if (message.line === local.line) message.offset = Math.max(0, message.offset - local.shift);
      }
      note =
        `${args.object_name.toUpperCase()} does not exist yet, and SAP checks a global ${args.object_type} only where it exists. ` +
        `The text was therefore checked as a local ${args.object_type} of a program: as passed, with the word PUBLIC left out of the definition. ` +
        'Lines and columns are those of the text passed.\n';
    }
    if (!result.messages) {
      throw new Error(
        `System "${connection.name}" did not answer with a check-run report, so the source was NOT verified. ` +
          `The answer began: ${result.raw.slice(0, 200).replaceAll(/\s+/gu, ' ')}`,
      );
    }
    return return_text(note + formatCheckMessages(result.messages));
  } catch (error) {
    return return_error(error);
  }
}

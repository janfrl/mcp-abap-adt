import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';

import type { EffectiveRules } from './config/schema.js';
import type { SapConnection } from './connection/SapConnection.js';
import type { ConnectionRegistry } from './connection/registry.js';
import { return_error, type ToolResult } from './lib/result.js';
import { AuditLog, auditSubject } from './policy/audit.js';
import { catalogFor } from './policy/catalog.js';
import { checkRead, hiddenFieldRefusal, readPlan, type ReadPlan } from './policy/dataGuard.js';
import { atcVariantRefusal, describeSource, toolRefusal } from './policy/rules.js';
import { extractTables, type ExtractedTables } from './policy/sqlTables.js';
import { SERVER_NAME, SERVER_VERSION } from './version.js';

import { handleCheckSyntax } from './handlers/handleCheckSyntax.js';
import { handleExecuteQuery } from './handlers/handleExecuteQuery.js';
import { defaultVariantRefusal, handleGetAtcFindings } from './handlers/handleGetAtcFindings.js';
import { handleGetBehaviorDefinition } from './handlers/handleGetBehaviorDefinition.js';
import { handleGetCDSView } from './handlers/handleGetCDSView.js';
import { handleGetClass } from './handlers/handleGetClass.js';
import { handleGetFunction } from './handlers/handleGetFunction.js';
import { handleGetFunctionGroup } from './handlers/handleGetFunctionGroup.js';
import { handleGetInclude } from './handlers/handleGetInclude.js';
import { handleGetInterface } from './handlers/handleGetInterface.js';
import { handleGetPackage } from './handlers/handleGetPackage.js';
import { handleGetProgram } from './handlers/handleGetProgram.js';
import { handleGetServiceDefinition } from './handlers/handleGetServiceDefinition.js';
import { handleGetStructure } from './handlers/handleGetStructure.js';
import { handleGetSystemInfo } from './handlers/handleGetSystemInfo.js';
import { handleGetTable } from './handlers/handleGetTable.js';
import { handleGetTableContents } from './handlers/handleGetTableContents.js';
import { handleGetTransaction } from './handlers/handleGetTransaction.js';
import { handleGetTypeInfo } from './handlers/handleGetTypeInfo.js';
import { handleGetWhereUsed } from './handlers/handleGetWhereUsed.js';
import { handleListSystems } from './handlers/handleListSystems.js';
import { handleSearchObject } from './handlers/handleSearchObject.js';
import { setLogSink } from './lib/log.js';

/**
 * Ceiling for both row-returning tools. A model asking for millions of rows
 * would hurt the SAP system long before the answer became useful.
 */
const MAX_ROW_LIMIT = 5000;

/**
 * Ceiling for ATC findings. Unlike rows, findings are read by a model rather
 * than aggregated, and a variant firing thousands of times on one object says
 * "this object needs a different conversation", not "return everything".
 */
const MAX_FINDING_LIMIT = 1000;

/**
 * Ceiling for where-used hits, for the same reason. A widely used standard
 * object has hundreds: T100 answers with 735 usages once the grouping nodes
 * are filtered out, which is a signal to ask a narrower question rather than
 * something to page through.
 */
const MAX_USAGE_LIMIT = 1000;

/** Mixed into every ADT tool so a call can pick which system to talk to. */
const systemArgument = {
  system: z
    .string()
    .optional()
    .describe('Name of a configured SAP system (see ListSystems). Uses the default system when omitted.'),
};

/** For the tools that can legitimately run for minutes. */
function timeoutArgument(defaultNote: string) {
  return z
    .number()
    .int()
    .min(1000)
    .max(600_000)
    .optional()
    .describe(`Time budget for this call in milliseconds. ${defaultNote}`);
}

/** What the checks before a call decided about how it may run. */
export interface CallContext {
  /** For GetTableContents on a table with hidden fields: the columns it may select. */
  plan?: ReadPlan;
}

interface ToolDefinition {
  name: string;
  description: string;
  inputSchema: z.ZodRawShape;
  handler: (connection: SapConnection, args: never, rules: EffectiveRules, context: CallContext) => Promise<ToolResult>;
  /** Leaves something on the SAP system (the ATC result entry); drives the MCP annotations. */
  leavesTrace: boolean;
}

/** Keeps each entry's schema and handler arguments checked against each other. */
function defineTool<Shape extends z.ZodRawShape>(
  name: string,
  description: string,
  inputSchema: Shape,
  handler: (
    connection: SapConnection,
    args: z.infer<z.ZodObject<Shape>>,
    rules: EffectiveRules,
    context: CallContext,
  ) => Promise<ToolResult>,
  options: { leavesTrace?: boolean } = {},
): ToolDefinition {
  return { name, description, inputSchema, handler, leavesTrace: options.leavesTrace ?? false };
}

const READ_ONLY_ANNOTATIONS = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
};
/** For a tool that leaves something on the SAP system: not read-only, and every call adds another entry. */
const LEAVES_TRACE_ANNOTATIONS = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: false,
  openWorldHint: false,
};

export const TOOL_DEFINITIONS: ToolDefinition[] = [
  defineTool(
    'GetProgram',
    'Retrieve the source code of an ABAP program.',
    { program_name: z.string().describe('Name of the ABAP program') },
    handleGetProgram,
  ),
  defineTool(
    'GetClass',
    'Retrieve the source code of an ABAP class.',
    { class_name: z.string().describe('Name of the ABAP class') },
    handleGetClass,
  ),
  defineTool(
    'GetFunctionGroup',
    'Retrieve the source code of an ABAP function group.',
    { function_group: z.string().describe('Name of the function group') },
    handleGetFunctionGroup,
  ),
  defineTool(
    'GetFunction',
    'Retrieve the source code of an ABAP function module.',
    {
      function_name: z.string().describe('Name of the function module'),
      function_group: z.string().describe('Name of the function group'),
    },
    handleGetFunction,
  ),
  defineTool(
    'GetStructure',
    'Retrieve the definition of an ABAP Dictionary structure.',
    { structure_name: z.string().describe('Name of the ABAP structure') },
    handleGetStructure,
  ),
  defineTool(
    'GetTable',
    'Retrieve the definition of an ABAP Dictionary table: its fields and keys.',
    { table_name: z.string().describe('Name of the ABAP table') },
    handleGetTable,
  ),
  defineTool(
    'GetTableContents',
    'Retrieve the rows of an ABAP table as CSV, with every column the rules for the system allow. ' +
      'Prefer ExecuteQuery when only some columns or rows are needed.',
    {
      table_name: z.string().describe('Name of the ABAP table'),
      max_rows: z.number().int().min(1).max(MAX_ROW_LIMIT).default(100).describe('Maximum number of rows to retrieve'),
      timeoutMs: timeoutArgument('Defaults to at least 60000. Raise it for large tables.'),
    },
    handleGetTableContents,
  ),
  defineTool(
    'ExecuteQuery',
    'Run one ABAP SQL SELECT and return the rows as CSV. ' +
      'Nothing but a SELECT runs. Use this rather than GetTableContents whenever only some columns or rows are needed: ' +
      'projecting and filtering keeps the answer small. Aggregates such as COUNT(*) work too. ' +
      'Dialect notes: ABAP SQL, exactly one SELECT statement, no trailing semicolon, ' +
      'ASCENDING/DESCENDING instead of ASC/DESC, and no LIMIT clause - use maxRows instead.',
    {
      query: z
        .string()
        .describe("The SELECT statement, for example: SELECT carrid, connid FROM sflight WHERE carrid = 'LH'"),
      maxRows: z.number().int().min(1).max(MAX_ROW_LIMIT).default(100).describe('Maximum number of rows to return'),
      timeoutMs: timeoutArgument(
        'Defaults to at least 60000, since queries run longer than metadata reads. ' +
          'Raise it for heavy joins or LIKE scans.',
      ),
    },
    handleExecuteQuery,
  ),
  defineTool(
    'GetSystemInfo',
    'Retrieve the release of the SAP system and its installed software component versions (CVERS). ' +
      'Use it to check ABAP/SAP version compatibility before generating code.',
    {},
    handleGetSystemInfo,
  ),
  defineTool(
    'GetPackage',
    'Retrieve the objects in an ABAP package.',
    { package_name: z.string().describe('Name of the ABAP package') },
    handleGetPackage,
  ),
  defineTool(
    'GetTypeInfo',
    'Retrieve an ABAP domain or, where no domain has the name, a data element.',
    { type_name: z.string().describe('Name of the domain or data element') },
    handleGetTypeInfo,
  ),
  defineTool(
    'GetInclude',
    'Retrieve the source code of an ABAP include.',
    { include_name: z.string().describe('Name of the ABAP include') },
    handleGetInclude,
  ),
  defineTool(
    'SearchObject',
    'Find ABAP objects by name, with the quick search of ADT.',
    {
      query: z.string().describe('Search query string (use * wildcard for partial match)'),
      maxResults: z
        .number()
        .int()
        .min(1)
        .max(MAX_USAGE_LIMIT)
        .default(100)
        .describe('Maximum number of results to return'),
    },
    handleSearchObject,
  ),
  defineTool(
    'GetTransaction',
    'Retrieve the properties of an ABAP transaction.',
    { transaction_name: z.string().describe('Name of the ABAP transaction') },
    handleGetTransaction,
  ),
  defineTool(
    'GetCDSView',
    'Retrieve the DDL source of a CDS view.',
    {
      cds_view_name: z.string().describe('Name of the CDS view (DDL source name, e.g. I_CURRENCY)'),
    },
    handleGetCDSView,
  ),
  defineTool(
    'GetInterface',
    'Retrieve the source code of an ABAP interface.',
    { interface_name: z.string().describe('Name of the ABAP interface') },
    handleGetInterface,
  ),
  defineTool(
    'GetBehaviorDefinition',
    'Retrieve the source code of a RAP behavior definition (BDEF). Needs about NW 7.54 or S/4HANA.',
    {
      behavior_definition_name: z.string().describe('Name of the RAP behavior definition (e.g. I_MY_ENTITY)'),
    },
    handleGetBehaviorDefinition,
  ),
  defineTool(
    'GetServiceDefinition',
    'Retrieve the source code of a RAP service definition (SRVD). Needs about NW 7.54 or S/4HANA.',
    {
      service_definition_name: z.string().describe('Name of the RAP service definition (e.g. Z_MY_SERVICE)'),
    },
    handleGetServiceDefinition,
  ),
  defineTool(
    'CheckSyntax',
    'Return the syntax messages for ABAP source text you supply, without saving or activating it. ' +
      'What is checked is `source`, never what the system currently stores, and nothing is saved or activated. The named object only ' +
      'lends context, and it does not have to exist: SAP checks the supplied text either way. So this ' +
      'validates brand-new code just as well as an edit to an existing object - there is no need to find ' +
      'a real target object first.',
    {
      object_type: z.enum(['program', 'class', 'interface']).describe('Kind of the ABAP object source belongs to'),
      object_name: z
        .string()
        .describe(
          'Name to check the source as. It need not exist - an existing object lends its context (its ' +
            'type, includes and class hierarchy), an invented name still gets the text checked. Nothing ' +
            'is written to it either way.',
        ),
      source: z.string().describe('The ABAP source text to check (may differ from what is currently active)'),
    },
    handleCheckSyntax,
  ),
  defineTool(
    'GetWhereUsed',
    "Retrieve the where-used list of an ABAP object. It is the list Eclipse ADT's " +
      'Ctrl+Shift+H shows. Use it before changing or removing an object to see what depends on it.',
    {
      object_type: z.enum(['program', 'class', 'interface', 'table', 'cds_view']).describe('Kind of the object'),
      object_name: z.string().describe('Name of the ABAP object to find usages of'),
      max_results: z
        .number()
        .int()
        .min(1)
        .max(MAX_USAGE_LIMIT)
        .default(100)
        .describe('Maximum number of usages to list. The real total is always reported, even when cut.'),
      timeoutMs: timeoutArgument('Defaults to the system timeout. Raise it for widely used objects.'),
    },
    handleGetWhereUsed,
  ),
  defineTool(
    'GetAtcFindings',
    'Retrieve the ABAP Test Cockpit (ATC) findings for one repository object. They show the quality ' +
      'rules a system actually enforces, which a syntax check does not reveal. It checks the object as stored in the ' +
      'system, never source text you supply (CheckSyntax does that), so a proposed change is covered only ' +
      'once it has been applied; findings carry a priority where 1 is the most ' +
      'severe. Note what this does on the server, since ADT offers no read-only way to run a check: the ' +
      'call creates an ATC worklist, a result container owned by the calling user that stays valid for ten ' +
      'days and is then removed by ATC housekeeping. No repository object, Customizing entry or business ' +
      'data is changed, and nothing is locked, activated or transported.',
    {
      object_type: z
        .enum(['program', 'class', 'interface', 'function_group', 'table', 'cds_view'])
        .describe('Kind of the object to check'),
      object_name: z.string().describe('Name of the ABAP object to retrieve ATC findings for'),
      check_variant: z
        .string()
        .optional()
        .describe(
          'Name of the ATC check variant to run. Defaults to the variant configured for the system ' +
            '(systemCheckVariant in the ATC customizing), which is what ADT itself uses. A variant this ' +
            'system does not offer is rejected with the names it does offer, rather than run: SAP would ' +
            'answer such a request by silently substituting its own default, and the findings would read ' +
            'as if they came from the variant that was asked for.',
        ),
      max_findings: z
        .number()
        .int()
        .min(1)
        .max(MAX_FINDING_LIMIT)
        .default(100)
        .describe('Maximum number of findings ATC should report (maximumVerdicts)'),
      timeoutMs: timeoutArgument('Defaults to the system timeout. Raise it for large objects or heavy variants.'),
    },
    handleGetAtcFindings,
    { leavesTrace: true },
  ),
];

/** The tables a call reads, for the table rules and the audit log; undefined for tools that read none. */
function tablesOf(tool: string, args: Record<string, unknown>): ExtractedTables | undefined {
  if (tool === 'GetTableContents') return { tables: [String(args.table_name).toUpperCase()] };
  if (tool === 'ExecuteQuery') return extractTables(String(args.query));
  return undefined;
}

/** The argument that sets how many rows a tool returns. */
const ROW_ARGUMENT: Record<string, string> = { GetTableContents: 'max_rows', ExecuteQuery: 'maxRows' };

/**
 * Applies the table and field rules to what a call reads. Rules that go by
 * more than the name are answered from the system's ABAP Dictionary, which
 * costs a few lookups per object the first time it is read.
 */
async function readRefusal(
  connection: SapConnection,
  rules: EffectiveRules,
  tool: string,
  args: Record<string, unknown>,
  tables: ExtractedTables | undefined,
  context: CallContext,
): Promise<string | undefined> {
  if (!tables) return undefined;
  const checked = await checkRead(() => catalogFor(connection), rules, tables, connection.name);
  if (checked.refusal || 'error' in tables) return checked.refusal;
  if (tool === 'ExecuteQuery') return hiddenFieldRefusal(String(args.query), checked.hidden, connection.name);
  const [table] = tables.tables;
  const hidden = checked.hidden.get(table);
  if (!hidden) return undefined;
  try {
    context.plan = await readPlan(catalogFor(connection), table, hidden);
  } catch (error) {
    return `The fields of ${table} on system "${connection.name}" cannot be read, so it is not read either: ${error instanceof Error ? error.message : String(error)}.`;
  }
  if (context.plan.columns.length === 0) {
    return `${table} may not be read on system "${connection.name}": the rules hide every one of its fields.`;
  }
  return undefined;
}

/** Holds a row argument to the rules' limit; returns a note for the result when it had to. */
function limitRows(rules: EffectiveRules, tool: string, args: Record<string, unknown>): string | undefined {
  const key = ROW_ARGUMENT[tool];
  if (!key || !rules.maxRows) return undefined;
  const asked = typeof args[key] === 'number' ? args[key] : 100;
  if (asked <= rules.maxRows.limit) return undefined;
  args[key] = rules.maxRows.limit;
  return `# at most ${rules.maxRows.limit} rows per call on this system (set by ${describeSource(rules.maxRows.source)})`;
}

/**
 * Offered when at least one system may use it. A tool no system may use is not
 * listed at all, so a model never plans around something it cannot call.
 */
function isOffered(registry: ConnectionRegistry, tool: string): boolean {
  const names = registry.systemNames;
  return names.length === 0 || names.some((name) => !toolRefusal(registry.rulesFor(name), tool, name));
}

export interface ServerDeps {
  audit?: AuditLog;
}

export function createServer(registry: ConnectionRegistry, deps: ServerDeps = {}): McpServer {
  // Declaring the logging capability makes the SDK answer logging/setLevel on
  // its own and drop anything below the level the client asked for.
  const server = new McpServer({ name: SERVER_NAME, version: SERVER_VERSION }, { capabilities: { logging: {} } });

  // Diagnostics reach the client through the protocol, where a user can
  // actually see them, instead of only a log file they have to go find.
  // Failures are swallowed on purpose: a notification sent before the
  // handshake, or after the transport closed, must never break a tool call.
  setLogSink((level, message) => {
    void server.server.sendLoggingMessage({ level, logger: SERVER_NAME, data: message }).catch(() => undefined);
  });

  const audit = deps.audit ?? new AuditLog(registry.audit ?? { enabled: false, dir: '', required: false });

  for (const tool of TOOL_DEFINITIONS) {
    if (!isOffered(registry, tool.name)) continue;
    server.registerTool(
      tool.name,
      {
        description: tool.description,
        inputSchema: { ...tool.inputSchema, ...systemArgument },
        annotations: tool.leavesTrace ? LEAVES_TRACE_ANNOTATIONS : READ_ONLY_ANNOTATIONS,
      },
      async (args) => {
        const { system, ...rest } = (args ?? {}) as { system?: string } & Record<string, unknown>;
        try {
          // Selecting an unknown system is a user mistake, not a protocol
          // failure, so it comes back as a readable tool error.
          const connection = registry.get(system);
          const rules = registry.rulesFor(connection.name);
          // Enforced here rather than in the handlers, so no tool can forget it.
          const tables = tablesOf(tool.name, rest);
          const context: CallContext = {};
          const refusal =
            toolRefusal(rules, tool.name, connection.name) ??
            // Decided here so the log says so; without a named variant the system default is the one that runs.
            (tool.name !== 'GetAtcFindings'
              ? undefined
              : typeof rest.check_variant === 'string' && rest.check_variant.trim()
                ? atcVariantRefusal(rules, rest.check_variant.trim(), connection.name)
                : await defaultVariantRefusal(connection, rules)) ??
            (await readRefusal(connection, rules, tool.name, rest, tables, context));
          const limited = refusal ? undefined : limitRows(rules, tool.name, rest);
          await audit.record({
            tool: tool.name,
            system: connection.name,
            decision: refusal ? 'refused' : 'allowed',
            ...(refusal ? { reason: refusal } : {}),
            subject: auditSubject(tool.name, rest, tables && ('error' in tables ? tables : tables.tables)),
          });
          if (refusal) return return_error(new Error(refusal));
          const result = await tool.handler(connection, rest as never, rules, context);
          if (limited && !result.isError && result.content[0]) {
            result.content[0].text = `${limited}\n${result.content[0].text}`;
          }
          return result;
        } catch (error) {
          return return_error(error);
        }
      },
    );
  }

  server.registerTool(
    'ListSystems',
    {
      description:
        'List the configured SAP systems, the default and any configuration problems. ' +
        'Each system comes with its restrictions: role, blocked, disabled tools, allowed and denied tables with ' +
        'their exceptions, hidden and allowed fields, row limit and ATC variants. Returns no credentials.',
      inputSchema: {},
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async () => handleListSystems(registry),
  );

  return server;
}

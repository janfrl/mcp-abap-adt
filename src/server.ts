import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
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

/**
 * How many entries a list shows.
 * A model that only wants a count otherwise asks for the maximum, and gets a long answer for one number.
 */
function listLimit(alwaysThere: string) {
  return z
    .number()
    .int()
    .min(1)
    .max(MAX_USAGE_LIMIT)
    .default(100)
    .describe(`Entries to list. Leave it out to count: the first line holds ${alwaysThere} whatever this is.`);
}

/** Mixed into every ADT tool so a call can pick which system to talk to. */
const systemArgument = {
  system: z.string().optional(),
};

/** For the tools that can legitimately run for minutes. */
function timeoutArgument(defaultNote: string) {
  return z.number().int().min(1000).max(600_000).optional().describe(`Time limit in ms. ${defaultNote}`);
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

/**
 * The arguments without the blanks a caller left around a name, which SAP takes as part of it.
 * Source text stays as it came.
 * Done once, before the rules see a call: what is checked and what is read must be the same name.
 */
function withoutBlanks<Args extends Record<string, unknown>>(args: Args): Args {
  const entries = Object.entries(args).map(([key, value]) => [
    key,
    typeof value === 'string' && key !== 'source' ? value.trim() : value,
  ]);
  return Object.fromEntries(entries) as Args;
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
    { program_name: z.string() },
    handleGetProgram,
  ),
  defineTool('GetClass', 'Retrieve the source code of an ABAP class.', { class_name: z.string() }, handleGetClass),
  defineTool(
    'GetFunctionGroup',
    'Retrieve the source code of an ABAP function group.',
    { function_group: z.string() },
    handleGetFunctionGroup,
  ),
  defineTool(
    'GetFunction',
    'Retrieve the source code of an ABAP function module.',
    {
      function_name: z.string(),
      function_group: z.string().optional().describe('Looked up when left out'),
    },
    handleGetFunction,
  ),
  defineTool(
    'GetStructure',
    'Retrieve the definition of an ABAP Dictionary structure.',
    { structure_name: z.string() },
    handleGetStructure,
  ),
  defineTool(
    'GetTable',
    'Retrieve the definition of an ABAP Dictionary table: its fields and keys.',
    { table_name: z.string() },
    handleGetTable,
  ),
  defineTool(
    'GetTableContents',
    'Retrieve the rows of an ABAP table as CSV. Prefer ExecuteQuery when only some columns or rows are needed.',
    {
      table_name: z.string(),
      max_rows: z.number().int().min(1).max(MAX_ROW_LIMIT).default(100),
      timeoutMs: timeoutArgument('Default 60000 or more.'),
    },
    handleGetTableContents,
  ),
  defineTool(
    'ExecuteQuery',
    'Run one ABAP SQL SELECT and return the rows as CSV; aggregates work. ' +
      'ABAP SQL: no semicolon, no LIMIT (use maxRows), ASCENDING/DESCENDING.',
    {
      query: z.string(),
      maxRows: z.number().int().min(1).max(MAX_ROW_LIMIT).default(100),
      timeoutMs: timeoutArgument('Default 60000 or more.'),
    },
    handleExecuteQuery,
  ),
  defineTool(
    'GetSystemInfo',
    'Retrieve the SAP release and the installed software components. Check it before writing version-dependent code.',
    {},
    handleGetSystemInfo,
  ),
  defineTool(
    'GetPackage',
    'Retrieve the objects in an ABAP package. The first line names the total and the count per type.',
    {
      package_name: z.string(),
      max_results: listLimit('the total and the count per type'),
    },
    handleGetPackage,
  ),
  defineTool(
    'GetTypeInfo',
    'Retrieve an ABAP domain or data element; both, where one name is both.',
    { type_name: z.string() },
    handleGetTypeInfo,
  ),
  defineTool(
    'GetInclude',
    'Retrieve the source code of an ABAP include.',
    { include_name: z.string() },
    handleGetInclude,
  ),
  defineTool(
    'SearchObject',
    'Find ABAP objects by name.',
    {
      query: z.string().min(1).describe('Name pattern; * is a wildcard'),
      maxResults: z.number().int().min(1).max(MAX_USAGE_LIMIT).default(100),
    },
    handleSearchObject,
  ),
  defineTool(
    'GetTransaction',
    'Retrieve the properties of an ABAP transaction.',
    { transaction_name: z.string() },
    handleGetTransaction,
  ),
  defineTool(
    'GetCDSView',
    'Retrieve the DDL source of a CDS view.',
    {
      cds_view_name: z.string().describe('DDL source name, e.g. I_CURRENCY'),
    },
    handleGetCDSView,
  ),
  defineTool(
    'GetInterface',
    'Retrieve the source code of an ABAP interface.',
    { interface_name: z.string() },
    handleGetInterface,
  ),
  defineTool(
    'GetBehaviorDefinition',
    'Retrieve the source code of a RAP behavior definition (BDEF).',
    {
      behavior_definition_name: z.string(),
    },
    handleGetBehaviorDefinition,
  ),
  defineTool(
    'GetServiceDefinition',
    'Retrieve the source code of a RAP service definition (SRVD).',
    {
      service_definition_name: z.string(),
    },
    handleGetServiceDefinition,
  ),
  defineTool(
    'CheckSyntax',
    'Check ABAP source text you supply for syntax errors. Nothing is saved or activated. ' +
      'A program named need not exist, so new code can be checked; a class or interface must exist.',
    {
      object_type: z.enum(['program', 'class', 'interface']),
      object_name: z.string().describe('Name to check the source as'),
      source: z.string(),
    },
    handleCheckSyntax,
  ),
  defineTool(
    'GetWhereUsed',
    'Retrieve the where-used list of an ABAP object: what depends on it. The first line names the total.',
    {
      object_type: z.enum(['program', 'class', 'interface', 'table', 'cds_view']),
      object_name: z.string(),
      max_results: listLimit('the total'),
      timeoutMs: timeoutArgument('Raise it for widely used objects.'),
    },
    handleGetWhereUsed,
  ),
  defineTool(
    'GetAtcFindings',
    'Run the ABAP Test Cockpit (ATC) on one object as the system stores it and return the findings; priority 1 is the most severe. ' +
      'Leaves an ATC worklist on the system, which ATC removes after ten days. Nothing else is changed.',
    {
      object_type: z.enum(['program', 'class', 'interface', 'function_group', 'table', 'cds_view']),
      object_name: z.string(),
      check_variant: z
        .string()
        .optional()
        .describe('ATC check variant; the one configured for the system when omitted'),
      max_findings: z.number().int().min(1).max(MAX_FINDING_LIMIT).default(100),
      timeoutMs: timeoutArgument('Raise it for large objects.'),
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

/** Systems named here cost a client one line; without it a model lists them first whenever a task names one. */
const NAMED_SYSTEMS = 20;

/** Told to the client once, when it connects: which systems there are, so that no call is needed to learn their names. */
function systemsNote(registry: ConnectionRegistry): string | undefined {
  const names = registry.systemNames;
  if (names.length === 0 || names.length > NAMED_SYSTEMS) return undefined;
  const list = names.map((name) => (name === registry.defaultSystem ? `${name} (default)` : name)).join(', ');
  return `SAP systems: ${list}. ListSystems shows what each one restricts.`;
}

/**
 * Drops from the tool list what the SDK adds to every tool and no model needs: the "$schema" line and the "execution" entry, which only states the default.
 * A client sends the list along with every request, so each of them is paid for again and again.
 * The SDK sets its handler when the first tool is registered; this has to be in place before.
 */
function leaveOutWhatSaysNothing(server: McpServer): void {
  const protocol = server.server;
  const set = protocol.setRequestHandler.bind(protocol);
  protocol.setRequestHandler = ((schema: unknown, handler: (...args: unknown[]) => unknown) =>
    set(
      schema as never,
      (schema !== ListToolsRequestSchema
        ? handler
        : async (...args: unknown[]) => {
            const result = (await handler(...args)) as { tools: Array<Record<string, unknown>> };
            for (const tool of result.tools) {
              delete (tool.inputSchema as Record<string, unknown> | undefined)?.$schema;
              if ((tool.execution as { taskSupport?: string } | undefined)?.taskSupport === 'forbidden')
                delete tool.execution;
            }
            return result;
          }) as never,
    )) as typeof protocol.setRequestHandler;
}

export interface ServerDeps {
  audit?: AuditLog;
}

export function createServer(registry: ConnectionRegistry, deps: ServerDeps = {}): McpServer {
  // Declaring the logging capability makes the SDK answer logging/setLevel on
  // its own and drop anything below the level the client asked for.
  const server = new McpServer(
    { name: SERVER_NAME, version: SERVER_VERSION },
    { capabilities: { logging: {} }, instructions: systemsNote(registry) },
  );
  leaveOutWhatSaysNothing(server);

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
        const { system, ...given } = (args ?? {}) as { system?: string } & Record<string, unknown>;
        const rest = withoutBlanks(given);
        try {
          // Selecting an unknown system is a user mistake, not a protocol
          // failure, so it comes back as a readable tool error.
          const connection = registry.get(system?.trim() || undefined);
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
        'List the configured SAP systems with what each restricts (tools, tables, fields, rows, ATC variants) and any configuration problems.',
      inputSchema: {},
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async () => handleListSystems(registry),
  );

  return server;
}

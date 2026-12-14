import { TEAM_FILE_URL } from './demoSystem.js';

/** One tool call, as an MCP client sends it. */
export interface ToolCall {
  tool: string;
  arguments: Record<string, unknown>;
}

interface Base {
  /** The file name under docs/examples, without extension, and the name the pages show it by. */
  name: string;
  title: string;
}

/** Terminal commands, run one after the other in the home directory the examples share. */
export interface CliExample extends Base {
  commands: string[];
  /** Systems that do not answer while the commands run. */
  down?: string[];
}

/** Tool calls against a freshly started server, so every example shows what a first call costs. */
export interface ToolExample extends Base {
  calls: ToolCall[];
}

/**
 * The examples, in the order they run.
 * The first commands set the machine up the way a colleague would, and everything after works with that setup.
 * Every call lands in the audit log, which the generator writes out last.
 */
export const SETUP: CliExample[] = [
  {
    name: 'setup',
    title: 'Setting up the team file',
    commands: [`mcp-abap-adt setup --from ${TEAM_FILE_URL}`],
  },
  {
    name: 'config-set',
    title: 'Setting a rule of your own',
    commands: ['mcp-abap-adt config rules.maxRows 10'],
  },
];

export const COMMANDS: CliExample[] = [
  { name: 'config', title: 'The configuration in effect', commands: ['mcp-abap-adt config'] },
  { name: 'sources', title: 'The team files', commands: ['mcp-abap-adt sources'] },
  { name: 'policy', title: 'The rules in effect', commands: ['mcp-abap-adt policy'] },
  {
    name: 'policy-explain-view',
    title: 'Explaining a view over a denied table',
    commands: ['mcp-abap-adt policy explain qas ZI_SALESORDER'],
  },
  {
    name: 'policy-explain-table',
    title: 'Explaining a table with hidden fields',
    commands: ['mcp-abap-adt policy explain dev KNA1'],
  },
  {
    name: 'policy-explain-query',
    title: 'Explaining a query',
    commands: ['mcp-abap-adt policy explain dev "SELECT kunnr, name1 FROM kna1"'],
  },
  { name: 'doctor', title: 'A setup with nothing to report', commands: ['mcp-abap-adt doctor --login'] },
  {
    name: 'doctor-unreachable',
    title: 'A system that does not answer',
    commands: ['mcp-abap-adt doctor'],
    down: ['qas'],
  },
];

export const TOOLS: ToolExample[] = [
  {
    name: 'list-systems',
    title: 'The systems and their restrictions',
    calls: [{ tool: 'ListSystems', arguments: {} }],
  },
  {
    name: 'source-two-systems',
    title: 'The same class on two systems',
    calls: [
      { tool: 'GetClass', arguments: { class_name: 'ZCL_PRICING', system: 'dev' } },
      { tool: 'GetClass', arguments: { class_name: 'ZCL_PRICING', system: 'qas' } },
    ],
  },
  {
    name: 'table-hidden-fields',
    title: 'A table with hidden fields and a row limit',
    calls: [{ tool: 'GetTableContents', arguments: { table_name: 'KNA1' } }],
  },
  {
    name: 'query-allowed',
    title: 'A query that names its columns',
    calls: [
      {
        tool: 'ExecuteQuery',
        arguments: { query: "SELECT kunnr, land1, ort01 FROM kna1 WHERE land1 = 'DE'", system: 'dev' },
      },
    ],
  },
  {
    name: 'query-hidden-field',
    title: 'A query over a table with hidden fields',
    calls: [{ tool: 'ExecuteQuery', arguments: { query: 'SELECT * FROM kna1', system: 'dev' } }],
  },
  {
    name: 'query-denied-table',
    title: 'A query on a denied table',
    calls: [
      {
        tool: 'ExecuteQuery',
        arguments: { query: "SELECT vbeln, netwr FROM vbak WHERE erdat >= '20260101'", system: 'qas' },
      },
    ],
  },
  {
    name: 'view-over-denied-table',
    title: 'A view over a denied table',
    calls: [{ tool: 'GetTableContents', arguments: { table_name: 'ZI_SALESORDER', system: 'qas' } }],
  },
  {
    name: 'view-excepted',
    title: 'A reviewed view over a denied table',
    calls: [{ tool: 'GetTableContents', arguments: { table_name: 'ZI_CUSTOMER_COUNTRY', max_rows: 5, system: 'qas' } }],
  },
  {
    name: 'table-denied-by-name',
    title: 'A table denied by name',
    calls: [{ tool: 'GetTableContents', arguments: { table_name: 'USR02', max_rows: 10, system: 'qas' } }],
  },
  {
    name: 'where-used',
    title: 'The where-used list of a class',
    calls: [
      { tool: 'GetWhereUsed', arguments: { object_type: 'class', object_name: 'ZCL_SALES_ORDER', system: 'qas' } },
    ],
  },
  {
    name: 'atc-findings',
    title: 'ATC findings with the system default variant',
    calls: [
      { tool: 'GetAtcFindings', arguments: { object_type: 'class', object_name: 'ZCL_SALES_ORDER', system: 'qas' } },
    ],
  },
  {
    name: 'atc-variant-not-offered',
    title: 'A check variant the system does not offer',
    calls: [
      {
        tool: 'GetAtcFindings',
        arguments: { object_type: 'class', object_name: 'ZCL_SALES_ORDER', check_variant: 'ZTEAM_STRICT' },
      },
    ],
  },
  {
    name: 'production-blocked',
    title: 'A blocked production system',
    calls: [{ tool: 'GetProgram', arguments: { program_name: 'ZSALES_ORDER_REPORT', system: 'prd' } }],
  },
  {
    name: 'errors',
    title: 'Errors as a client receives them',
    calls: [
      { tool: 'GetClass', arguments: { class_name: 'ZCL_PRICING', system: 'tst' } },
      { tool: 'GetClass', arguments: { class_name: 'ZCL_NO_SUCH_CLASS', system: 'dev' } },
    ],
  },
];

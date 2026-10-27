/**
 * Every tool rules can name. ListSystems is not among them: it is how a user
 * finds out why something is refused, so it is always offered. A test keeps
 * this in step with the tools the server registers.
 */
export const TOOL_NAMES = [
  'GetProgram',
  'GetClass',
  'GetFunctionGroup',
  'GetFunction',
  'GetStructure',
  'GetTable',
  'GetTableContents',
  'ExecuteQuery',
  'GetSystemInfo',
  'GetPackage',
  'GetTypeInfo',
  'GetInclude',
  'SearchObject',
  'GetTransaction',
  'GetCDSView',
  'GetInterface',
  'GetBehaviorDefinition',
  'GetServiceDefinition',
  'CheckSyntax',
  'GetWhereUsed',
  'GetAtcFindings',
] as const;

export type ToolName = (typeof TOOL_NAMES)[number];

export function isToolName(name: string): name is ToolName {
  return (TOOL_NAMES as readonly string[]).includes(name);
}

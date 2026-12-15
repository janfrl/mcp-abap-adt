/**
 * One ordinary call per tool: the arguments a model would pass for an object that exists.
 * Tests that have to reach every tool take their calls from here, so a tool added without one is noticed.
 */
export const SAMPLE_CALLS: Record<string, Record<string, unknown>> = {
  GetProgram: { program_name: 'ZREPORT' },
  GetClass: { class_name: 'ZCL_X' },
  GetFunctionGroup: { function_group: 'ZGROUP' },
  GetFunction: { function_name: 'Z_MODULE', function_group: 'ZGROUP' },
  GetStructure: { structure_name: 'ZSTRUCT' },
  GetTable: { table_name: 'ZTAB' },
  GetTableContents: { table_name: 'ZTAB' },
  ExecuteQuery: { query: 'SELECT * FROM ztab' },
  GetSystemInfo: {},
  GetPackage: { package_name: 'ZPKG' },
  GetTypeInfo: { type_name: 'ZTYPE' },
  GetInclude: { include_name: 'ZINCL' },
  SearchObject: { query: 'Z*' },
  GetTransaction: { transaction_name: 'ZTX' },
  GetCDSView: { cds_view_name: 'ZI_VIEW' },
  GetInterface: { interface_name: 'ZIF_X' },
  GetBehaviorDefinition: { behavior_definition_name: 'ZI_VIEW' },
  GetServiceDefinition: { service_definition_name: 'ZUI_VIEW' },
  CheckSyntax: { object_type: 'program', object_name: 'ZREPORT', source: 'REPORT zreport.' },
  GetWhereUsed: { object_type: 'class', object_name: 'ZCL_X' },
  GetAtcFindings: { object_type: 'class', object_name: 'ZCL_X', check_variant: 'DEFAULT' },
};

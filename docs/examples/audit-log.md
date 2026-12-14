---
title: "The audit log of the calls above"
kind: "log"
entries:
  - time: "2026-10-05T09:12:41.000Z"
    tool: "GetClass"
    system: "dev"
    decision: "allowed"
  - time: "2026-10-05T09:12:43.837Z"
    tool: "GetClass"
    system: "qas"
    decision: "allowed"
  - time: "2026-10-05T09:12:46.674Z"
    tool: "GetTableContents"
    system: "dev"
    decision: "allowed"
  - time: "2026-10-05T09:12:49.511Z"
    tool: "ExecuteQuery"
    system: "dev"
    decision: "allowed"
  - time: "2026-10-05T09:12:52.348Z"
    tool: "ExecuteQuery"
    system: "dev"
    decision: "refused"
  - time: "2026-10-05T09:12:55.185Z"
    tool: "ExecuteQuery"
    system: "qas"
    decision: "refused"
  - time: "2026-10-05T09:12:58.022Z"
    tool: "GetTableContents"
    system: "qas"
    decision: "refused"
  - time: "2026-10-05T09:13:00.859Z"
    tool: "GetTableContents"
    system: "qas"
    decision: "allowed"
  - time: "2026-10-05T09:13:03.696Z"
    tool: "GetTableContents"
    system: "qas"
    decision: "refused"
  - time: "2026-10-05T09:13:06.533Z"
    tool: "GetWhereUsed"
    system: "dev"
    decision: "allowed"
  - time: "2026-10-05T09:13:09.370Z"
    tool: "GetWhereUsed"
    system: "qas"
    decision: "allowed"
  - time: "2026-10-05T09:13:12.207Z"
    tool: "GetAtcFindings"
    system: "dev"
    decision: "allowed"
  - time: "2026-10-05T09:13:15.044Z"
    tool: "GetAtcFindings"
    system: "dev"
    decision: "allowed"
  - time: "2026-10-05T09:13:17.881Z"
    tool: "GetProgram"
    system: "prd"
    decision: "refused"
  - time: "2026-10-05T09:13:20.718Z"
    tool: "GetClass"
    system: "dev"
    decision: "allowed"
---

```json [~/.mcp-abap-adt/audit/2026-10.jsonl]
{"time":"2026-10-05T09:12:41.000Z","tool":"GetClass","system":"dev","decision":"allowed","subject":{"class_name":"ZCL_PRICING"}}
{"time":"2026-10-05T09:12:43.837Z","tool":"GetClass","system":"qas","decision":"allowed","subject":{"class_name":"ZCL_PRICING"}}
{"time":"2026-10-05T09:12:46.674Z","tool":"GetTableContents","system":"dev","decision":"allowed","subject":{"table_name":"KNA1","max_rows":10,"tables":["KNA1"]}}
{"time":"2026-10-05T09:12:49.511Z","tool":"ExecuteQuery","system":"dev","decision":"allowed","subject":{"maxRows":10,"tables":["KNA1"]}}
{"time":"2026-10-05T09:12:52.348Z","tool":"ExecuteQuery","system":"dev","decision":"refused","reason":"This query may not run on system \"dev\": it selects every column of a table with hidden fields (KNA1: NAME1, STCEG). List the columns it needs instead.","subject":{"maxRows":100,"tables":["KNA1"]}}
{"time":"2026-10-05T09:12:55.185Z","tool":"ExecuteQuery","system":"qas","decision":"refused","reason":"VBAK may not be read on system \"qas\": team file \"sap-systems\" denies tables of delivery class A.","subject":{"maxRows":100,"tables":["VBAK"]}}
{"time":"2026-10-05T09:12:58.022Z","tool":"GetTableContents","system":"qas","decision":"refused","reason":"ZI_SALESORDER may not be read on system \"qas\": it reads VBAK (ZI_SALESORDER -> VBAK), and team file \"sap-systems\" denies tables of delivery class A.","subject":{"table_name":"ZI_SALESORDER","max_rows":100,"tables":["ZI_SALESORDER"]}}
{"time":"2026-10-05T09:13:00.859Z","tool":"GetTableContents","system":"qas","decision":"allowed","subject":{"table_name":"ZI_CUSTOMER_COUNTRY","max_rows":5,"tables":["ZI_CUSTOMER_COUNTRY"]}}
{"time":"2026-10-05T09:13:03.696Z","tool":"GetTableContents","system":"qas","decision":"refused","reason":"USR02 may not be read on system \"qas\": team file \"sap-systems\" denies it.","subject":{"table_name":"USR02","max_rows":10,"tables":["USR02"]}}
{"time":"2026-10-05T09:13:06.533Z","tool":"GetWhereUsed","system":"dev","decision":"allowed","subject":{"object_type":"class","object_name":"ZCL_SALES_ORDER","max_results":100}}
{"time":"2026-10-05T09:13:09.370Z","tool":"GetWhereUsed","system":"qas","decision":"allowed","subject":{"object_type":"class","object_name":"ZCL_SALES_ORDER","max_results":100}}
{"time":"2026-10-05T09:13:12.207Z","tool":"GetAtcFindings","system":"dev","decision":"allowed","subject":{"object_type":"class","object_name":"ZCL_SALES_ORDER","max_findings":100}}
{"time":"2026-10-05T09:13:15.044Z","tool":"GetAtcFindings","system":"dev","decision":"allowed","subject":{"object_type":"class","object_name":"ZCL_SALES_ORDER","check_variant":"ZTEAM_STRICT","max_findings":100}}
{"time":"2026-10-05T09:13:17.881Z","tool":"GetProgram","system":"prd","decision":"refused","reason":"System \"prd\" is blocked: team file \"sap-systems\" blocks systems with role production.","subject":{"program_name":"ZSALES_ORDER_REPORT"}}
{"time":"2026-10-05T09:13:20.718Z","tool":"GetClass","system":"dev","decision":"allowed","subject":{"class_name":"ZCL_NO_SUCH_CLASS"}}
```

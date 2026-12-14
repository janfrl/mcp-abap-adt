---
title: "A view over a denied table"
kind: "tool"
calls:
  - tool: "GetTableContents"
    system: "qas"
    subject: "ZI_SALESORDER"
    decision: "refused"
    isError: true
requests:
  - "qas  GET /sap/bc/adt/datapreview/freestyle?rowNumber=50000  200  x-csrf-token: fetch"
  - "qas  POST /sap/bc/adt/datapreview/freestyle?rowNumber=50000  200  SELECT tabname, tabclass, contflag, viewref FROM dd02l WHERE tabname IN ('ZI_SALESORDER') AND as4local = 'A'"
  - "qas  POST /sap/bc/adt/datapreview/freestyle?rowNumber=50000  200  SELECT objectname, ddlname FROM ddldependency WHERE objectname IN ('ZI_SALESORDER') AND state = 'A'"
  - "qas  GET /sap/bc/adt/ddic/ddl/sources/zi_salesorder/source/main  200"
  - "qas  POST /sap/bc/adt/datapreview/freestyle?rowNumber=50000  200  SELECT parentname, ddlname FROM ddddlsrc WHERE parentname IN ('ZI_SALESORDER') AND as4local = 'A'"
  - "qas  POST /sap/bc/adt/datapreview/freestyle?rowNumber=50000  200  SELECT ddlname, objectname FROM ddldependency WHERE ddlname IN ('ZI_SALESORDER') AND state = 'A'"
  - "qas  POST /sap/bc/adt/datapreview/freestyle?rowNumber=50000  200  SELECT tabname, tabclass, contflag, viewref FROM dd02l WHERE tabname IN ('VBAK') AND as4local = 'A'"
---

```json [GetTableContents]
{
  "table_name": "ZI_SALESORDER",
  "system": "qas"
}
```

```text [Result, isError: true]
Error: ZI_SALESORDER may not be read on system "qas": it reads VBAK (ZI_SALESORDER -> VBAK), and team file "sap-systems" denies tables of delivery class A.
```

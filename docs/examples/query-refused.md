---
title: "Queries the rules refuse"
kind: "tool"
calls:
  - tool: "ExecuteQuery"
    system: "dev"
    subject: "KNA1"
    decision: "refused"
    isError: true
  - tool: "ExecuteQuery"
    system: "qas"
    subject: "VBAK"
    decision: "refused"
    isError: true
requests:
  - "dev  GET /sap/bc/adt/datapreview/freestyle?rowNumber=50000  200  x-csrf-token: fetch"
  - "dev  POST /sap/bc/adt/datapreview/freestyle?rowNumber=50000  200  SELECT tabname, tabclass, contflag, viewref FROM dd02l WHERE tabname IN ('KNA1') AND as4local = 'A'"
  - "dev  POST /sap/bc/adt/datapreview/freestyle?rowNumber=50000  200  SELECT tabname, fieldname, rollname, position FROM dd03l WHERE tabname IN ('KNA1') AND as4local = 'A'"
  - "qas  GET /sap/bc/adt/datapreview/freestyle?rowNumber=50000  200  x-csrf-token: fetch"
  - "qas  POST /sap/bc/adt/datapreview/freestyle?rowNumber=50000  200  SELECT tabname, tabclass, contflag, viewref FROM dd02l WHERE tabname IN ('VBAK') AND as4local = 'A'"
---

```json [ExecuteQuery]
{
  "query": "SELECT * FROM kna1",
  "system": "dev"
}
```

```text [Result, isError: true]
Error: This query may not run on system "dev": it selects every column of a table with hidden fields (KNA1: NAME1, STCEG). List the columns it needs instead.
```

```json [ExecuteQuery]
{
  "query": "SELECT vbeln, netwr FROM vbak WHERE erdat >= '20260101'",
  "system": "qas"
}
```

```text [Result, isError: true]
Error: VBAK may not be read on system "qas": team file "sap-systems" denies tables of delivery class A.
```

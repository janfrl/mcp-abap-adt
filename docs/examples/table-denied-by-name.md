---
title: "A table denied by name"
kind: "tool"
calls:
  - tool: "GetTableContents"
    system: "qas"
    subject: "USR02"
    decision: "refused"
    isError: true
requests:
  - "qas  GET /sap/bc/adt/datapreview/freestyle?rowNumber=50000  200  x-csrf-token: fetch"
  - "qas  POST /sap/bc/adt/datapreview/freestyle?rowNumber=50000  200  SELECT tabname, tabclass, contflag, viewref FROM dd02l WHERE tabname IN ('USR02') AND as4local = 'A'"
---

```json [GetTableContents]
{
  "table_name": "USR02",
  "max_rows": 10,
  "system": "qas"
}
```

```text [Result, isError: true]
Error: USR02 may not be read on system "qas": team file "sap-systems" denies it.
```

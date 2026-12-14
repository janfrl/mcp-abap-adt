---
title: "A query on a denied table"
kind: "tool"
requests:
  - "qas  GET /sap/bc/adt/datapreview/freestyle?rowNumber=50000  200  x-csrf-token: fetch"
  - "qas  POST /sap/bc/adt/datapreview/freestyle?rowNumber=50000  200  SELECT tabname, tabclass, contflag, viewref FROM dd02l WHERE tabname IN ('VBAK') AND as4local = 'A'"
---

```json [ExecuteQuery]
{
  "query": "SELECT vbeln, netwr FROM vbak WHERE erdat >= '20260101'",
  "system": "qas"
}
```

```text [Result, isError: true]
Error: VBAK may not be read on system "qas": team file "sap-systems" denies tables of delivery class A; excepted from its deny rules: ZI_CUSTOMER_COUNTRY.
```

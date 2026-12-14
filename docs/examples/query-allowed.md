---
title: "A query that names its columns"
kind: "tool"
calls:
  - tool: "ExecuteQuery"
    system: "dev"
    subject: "KNA1"
    decision: "allowed"
    isError: false
requests:
  - "dev  GET /sap/bc/adt/datapreview/freestyle?rowNumber=50000  200  x-csrf-token: fetch"
  - "dev  POST /sap/bc/adt/datapreview/freestyle?rowNumber=50000  200  SELECT tabname, tabclass, contflag, viewref FROM dd02l WHERE tabname IN ('KNA1') AND as4local = 'A'"
  - "dev  POST /sap/bc/adt/datapreview/freestyle?rowNumber=50000  200  SELECT tabname, fieldname, rollname, position FROM dd03l WHERE tabname IN ('KNA1') AND as4local = 'A'"
  - "dev  POST /sap/bc/adt/datapreview/freestyle?rowNumber=10  200  SELECT kunnr, land1, ort01 FROM kna1 WHERE land1 = 'DE'"
---

```json [ExecuteQuery]
{
  "query": "SELECT kunnr, land1, ort01 FROM kna1 WHERE land1 = 'DE'",
  "system": "dev"
}
```

```text [Result]
# at most 10 rows per call on this system (set by the configuration)
# SELECT kunnr, land1, ort01 FROM kna1 WHERE land1 = 'DE' INTO TABLE @DATA(LT_RESULT) UP TO 10 ROWS .
# 6 rows (db time 1.4 ms)
KUNNR,LAND1,ORT01
0000100001,DE,Hamburg
0000100002,DE,München
0000100005,DE,Bremen
0000100008,DE,Köln
0000100010,DE,Leipzig
0000100012,DE,Berlin
```

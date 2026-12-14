---
title: "A table with hidden fields and a row limit"
kind: "tool"
calls:
  - tool: "GetTableContents"
    system: "dev"
    subject: "KNA1"
    decision: "allowed"
    isError: false
requests:
  - "dev  GET /sap/bc/adt/datapreview/freestyle?rowNumber=50000  200  x-csrf-token: fetch"
  - "dev  POST /sap/bc/adt/datapreview/freestyle?rowNumber=50000  200  SELECT tabname, tabclass, contflag, viewref FROM dd02l WHERE tabname IN ('KNA1') AND as4local = 'A'"
  - "dev  POST /sap/bc/adt/datapreview/freestyle?rowNumber=50000  200  SELECT tabname, fieldname, rollname, position FROM dd03l WHERE tabname IN ('KNA1') AND as4local = 'A'"
  - "dev  POST /sap/bc/adt/datapreview/freestyle?rowNumber=10  200  SELECT MANDT, KUNNR, LAND1, ORT01 FROM KNA1"
---

```json [GetTableContents]
{
  "table_name": "KNA1"
}
```

```text [Result]
# at most 10 rows per call on this system (set by the configuration)
# hidden by the rules: NAME1, STCEG
# SELECT MANDT, KUNNR, LAND1, ORT01 FROM KNA1 INTO TABLE @DATA(LT_RESULT) UP TO 10 ROWS .
# 10 of 12 rows (db time 2 ms)
MANDT,KUNNR,LAND1,ORT01
100,0000100001,DE,Hamburg
100,0000100002,DE,München
100,0000100003,AT,Linz
100,0000100004,CH,Zürich
100,0000100005,DE,Bremen
100,0000100006,FR,Lyon
100,0000100007,NL,Utrecht
100,0000100008,DE,Köln
100,0000100009,IT,Torino
100,0000100010,DE,Leipzig
```

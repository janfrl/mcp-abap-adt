---
title: "A reviewed view over a denied table"
kind: "tool"
calls:
  - tool: "GetTableContents"
    system: "qas"
    subject: "ZI_CUSTOMER_COUNTRY"
    decision: "allowed"
    isError: false
requests:
  - "qas  GET /sap/bc/adt/datapreview/freestyle?rowNumber=50000  200  x-csrf-token: fetch"
  - "qas  POST /sap/bc/adt/datapreview/freestyle?rowNumber=50000  200  SELECT tabname, tabclass, contflag, viewref FROM dd02l WHERE tabname IN ('ZI_CUSTOMER_COUNTRY') AND as4local = 'A'"
  - "qas  POST /sap/bc/adt/datapreview/freestyle?rowNumber=50000  200  SELECT objectname, ddlname FROM ddldependency WHERE objectname IN ('ZI_CUSTOMER_COUNTRY') AND state = 'A'"
  - "qas  GET /sap/bc/adt/ddic/ddl/sources/zi_customer_country/source/main  200"
  - "qas  POST /sap/bc/adt/datapreview/freestyle?rowNumber=50000  200  SELECT parentname, ddlname FROM ddddlsrc WHERE parentname IN ('ZI_CUSTOMER_COUNTRY') AND as4local = 'A'"
  - "qas  POST /sap/bc/adt/datapreview/freestyle?rowNumber=50000  200  SELECT ddlname, objectname FROM ddldependency WHERE ddlname IN ('ZI_CUSTOMER_COUNTRY') AND state = 'A'"
  - "qas  POST /sap/bc/adt/datapreview/freestyle?rowNumber=5  200  SELECT * FROM ZI_CUSTOMER_COUNTRY"
---

```json [GetTableContents]
{
  "table_name": "ZI_CUSTOMER_COUNTRY",
  "max_rows": 5,
  "system": "qas"
}
```

```text [Result]
# SELECT * FROM ZI_CUSTOMER_COUNTRY INTO TABLE @DATA(LT_RESULT) UP TO 5 ROWS .
# 5 of 12 rows (db time 2 ms)
CUSTOMER,COUNTRY
0000100001,DE
0000100002,DE
0000100003,AT
0000100004,CH
0000100005,DE
```

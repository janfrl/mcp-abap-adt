---
title: "Explaining a view over a denied table"
kind: "cli"
commands:
  - command: "mcp-abap-adt policy explain qas ZI_SALESORDER"
    exitCode: 1
requests:
  - "qas  GET /sap/bc/adt/datapreview/freestyle?rowNumber=50000  200  x-csrf-token: fetch"
  - "qas  POST /sap/bc/adt/datapreview/freestyle?rowNumber=50000  200  SELECT tabname, tabclass, contflag, viewref FROM dd02l WHERE tabname IN ('ZI_SALESORDER') AND as4local = 'A'"
  - "qas  POST /sap/bc/adt/datapreview/freestyle?rowNumber=50000  200  SELECT objectname, ddlname FROM ddldependency WHERE objectname IN ('ZI_SALESORDER') AND state = 'A'"
  - "qas  GET /sap/bc/adt/ddic/ddl/sources/zi_salesorder/source/main  200"
  - "qas  POST /sap/bc/adt/datapreview/freestyle?rowNumber=50000  200  SELECT parentname, ddlname FROM ddddlsrc WHERE parentname IN ('ZI_SALESORDER') AND as4local = 'A'"
  - "qas  POST /sap/bc/adt/datapreview/freestyle?rowNumber=50000  200  SELECT ddlname, objectname FROM ddldependency WHERE ddlname IN ('ZI_SALESORDER') AND state = 'A'"
  - "qas  POST /sap/bc/adt/datapreview/freestyle?rowNumber=50000  200  SELECT tabname, tabclass, contflag, viewref FROM dd02l WHERE tabname IN ('VBAK') AND as4local = 'A'"
  - "qas  POST /sap/bc/adt/datapreview/freestyle?rowNumber=50000  200  SELECT object, obj_name, devclass FROM tadir WHERE pgmid = 'R3TR' AND object IN ('TABL', 'VIEW', 'DDLS') AND obj_name IN ('ZI_SALESORDER')"
  - "qas  POST /sap/bc/adt/datapreview/freestyle?rowNumber=50000  200  SELECT devclass, component FROM tdevc WHERE devclass IN ('ZSALES')"
  - "qas  POST /sap/bc/adt/datapreview/freestyle?rowNumber=50000  200  SELECT object, obj_name, devclass FROM tadir WHERE pgmid = 'R3TR' AND object IN ('TABL', 'VIEW', 'DDLS') AND obj_name IN ('VBAK')"
  - "qas  POST /sap/bc/adt/datapreview/freestyle?rowNumber=50000  200  SELECT devclass, component FROM tdevc WHERE devclass IN ('VA')"
  - "qas  POST /sap/bc/adt/datapreview/freestyle?rowNumber=50000  200  SELECT fctr_id, ps_posid FROM df14l WHERE fctr_id IN ('DEMO000002') AND as4local = 'A'"
---

```ansi
$ mcp-abap-adt policy explain qas ZI_SALESORDER
ZI_SALESORDER on qas: may not be read
  ZI_SALESORDER may not be read on system "qas": it reads VBAK (ZI_SALESORDER -> VBAK), and team file "sap-systems" denies tables of delivery class A; excepted from its deny rules: ZI_CUSTOMER_COUNTRY.

What it reads:
  ZI_SALESORDER  CDS entity, package ZSALES
    VBAK  table, class A, package VA, component SD-SLS
        deny class:A (team file "sap-systems")
```

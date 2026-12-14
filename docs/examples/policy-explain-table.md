---
title: "Explaining a table with hidden fields"
kind: "cli"
commands:
  - command: "mcp-abap-adt policy explain dev KNA1"
    exitCode: 0
requests:
  - "dev  GET /sap/bc/adt/datapreview/freestyle?rowNumber=50000  200  x-csrf-token: fetch"
  - "dev  POST /sap/bc/adt/datapreview/freestyle?rowNumber=50000  200  SELECT tabname, tabclass, contflag, viewref FROM dd02l WHERE tabname IN ('KNA1') AND as4local = 'A'"
  - "dev  POST /sap/bc/adt/datapreview/freestyle?rowNumber=50000  200  SELECT tabname, fieldname, rollname, position FROM dd03l WHERE tabname IN ('KNA1') AND as4local = 'A'"
  - "dev  POST /sap/bc/adt/datapreview/freestyle?rowNumber=50000  200  SELECT object, obj_name, devclass FROM tadir WHERE pgmid = 'R3TR' AND object IN ('TABL', 'VIEW', 'DDLS') AND obj_name IN ('KNA1')"
  - "dev  POST /sap/bc/adt/datapreview/freestyle?rowNumber=50000  200  SELECT devclass, component FROM tdevc WHERE devclass IN ('VS')"
  - "dev  POST /sap/bc/adt/datapreview/freestyle?rowNumber=50000  200  SELECT fctr_id, ps_posid FROM df14l WHERE fctr_id IN ('DEMO000001') AND as4local = 'A'"
---

```ansi
$ mcp-abap-adt policy explain dev KNA1
KNA1 on dev: may be read
  left out of KNA1: NAME1, STCEG
  at most 10 rows per call (set by the configuration)

What it reads:
  KNA1  table, class A, package VS, component SD-MD-CM
      hidden fields NAME1, STCEG
```

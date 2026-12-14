---
title: "ATC findings with the system default variant"
kind: "tool"
requests:
  - "qas  GET /sap/bc/adt/atc/customizing  200"
  - "qas  GET /sap/bc/adt/atc/variants?name=ZTEAM_DEFAULT  200"
  - "qas  GET /sap/bc/adt/atc/worklists?checkVariant=ZTEAM_DEFAULT  200  x-csrf-token: fetch"
  - "qas  POST /sap/bc/adt/atc/worklists?checkVariant=ZTEAM_DEFAULT  200"
  - "qas  POST /sap/bc/adt/atc/runs?worklistId=DEMO0000000000000000000000000001  200"
  - "qas  GET /sap/bc/adt/atc/worklists/DEMO0000000000000000000000000001  200"
---

```json [GetAtcFindings]
{
  "object_type": "class",
  "object_name": "ZCL_SALES_ORDER",
  "system": "qas"
}
```

```text [Result]
Check variant: ZTEAM_DEFAULT (system default)
Findings by priority (1/2/3), as counted by ATC: 0/2/0

CLAS ZCL_SALES_ORDER (ZSALES), 2 findings:
[prio 2] line 3 in CREATE_ORDER - Database access in loops [0001]: SELECT SINGLE inside LOOP AT items
[prio 2] line 1 in CREATE_ORDER - Authorization checks [0002]: No AUTHORITY-CHECK before an order is created
```

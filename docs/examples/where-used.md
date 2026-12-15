---
title: "The where-used list of a class"
kind: "tool"
requests:
  - "qas  GET /sap/bc/adt/repository/informationsystem/usageReferences?uri=/sap/bc/adt/oo/classes/ZCL_SALES_ORDER  200  x-csrf-token: fetch"
  - "qas  POST /sap/bc/adt/repository/informationsystem/usageReferences?uri=/sap/bc/adt/oo/classes/ZCL_SALES_ORDER  200"
---

```json [GetWhereUsed]
{
  "object_type": "class",
  "object_name": "ZCL_SALES_ORDER",
  "system": "qas"
}
```

```text [Result]
3 usages, not counting 3 grouping nodes such as packages (paths below /sap/bc/adt/):
CLAS/OM SUBMIT (ZSALES): oo/classes/zcl_order_api/source/main#type=CLAS/OM;name=SUBMIT;start=21
CLAS/OM RUN (ZSALES): oo/classes/zcl_order_import/source/main#type=CLAS/OM;name=RUN;start=14
PROG/P ZSALES_ORDER_REPORT (ZSALES): programs/programs/zsales_order_report
```

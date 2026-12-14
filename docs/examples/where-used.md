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
3 usages, 3 grouping nodes omitted:
CLAS/OM SUBMIT (ZSALES) [gradeDirect,includeProductive]: /sap/bc/adt/oo/classes/zcl_order_api/source/main#type=CLAS%2FOM;name=SUBMIT;start=21
CLAS/OM RUN (ZSALES) [gradeDirect,includeProductive]: /sap/bc/adt/oo/classes/zcl_order_import/source/main#type=CLAS%2FOM;name=RUN;start=14
PROG/P ZSALES_ORDER_REPORT (ZSALES) [gradeDirect,includeProductive]: /sap/bc/adt/programs/programs/zsales_order_report
```

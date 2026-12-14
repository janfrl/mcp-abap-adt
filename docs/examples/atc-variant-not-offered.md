---
title: "A check variant the system does not offer"
kind: "tool"
calls:
  - tool: "GetAtcFindings"
    system: "dev"
    subject: "ZCL_SALES_ORDER"
    decision: "allowed"
    isError: true
requests:
  - "dev  GET /sap/bc/adt/atc/variants?name=ZTEAM_STRICT  200"
  - "dev  GET /sap/bc/adt/atc/variants?name=ZTEA*  200"
---

```json [GetAtcFindings]
{
  "object_type": "class",
  "object_name": "ZCL_SALES_ORDER",
  "check_variant": "ZTEAM_STRICT"
}
```

```text [Result, isError: true]
Error: "ZTEAM_STRICT" is not a check variant this system offers - it may not exist, be inactive, or not be released for general use. SAP would answer such a request by silently running its own default instead, and the findings would read as if they came from "ZTEAM_STRICT". Variants on this system starting with "ZTEA": ZTEAM_DEFAULT, ZTEAM_SECURITY.
```

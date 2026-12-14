---
title: "A blocked production system"
kind: "tool"
---

```json [GetProgram]
{
  "program_name": "ZSALES_ORDER_REPORT",
  "system": "prd"
}
```

```text [Result, isError: true]
Error: System "prd" is blocked: team file "sap-systems" blocks systems with role production.
```

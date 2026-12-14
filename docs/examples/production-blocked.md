---
title: "A blocked production system"
kind: "tool"
calls:
  - tool: "GetProgram"
    system: "prd"
    subject: "ZSALES_ORDER_REPORT"
    decision: "refused"
    isError: true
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

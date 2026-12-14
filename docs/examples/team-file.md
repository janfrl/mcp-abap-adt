---
title: "The team file of the examples"
kind: "file"
---

```jsonc [sap-systems.jsonc]
// The systems of the team and the rules that bind everyone.
// Passwords are not part of it: each colleague keeps theirs in the OS keychain.
{
  "defaultSystem": "dev",
  "systems": {
    "dev": { "url": "https://dev.example.com:44300", "client": "100", "role": "development" },
    "qas": { "url": "https://qas.example.com:44300", "client": "200", "role": "qa" },
    "prd": { "url": "https://prd.example.com:44300", "client": "300", "role": "production" }
  },
  "policy": {
    "roles": {
      // Test data, but names and VAT numbers stay out of every answer.
      "development": { "fields": { "hide": ["KNA1-NAME1", "element:STCEG"] } },
      // A copy of production: no master and transaction data,
      // except through a reviewed view.
      "qa": {
        "tables": { "deny": ["class:A", "USR*"], "except": ["ZI_CUSTOMER_COUNTRY"] }
      },
      "production": { "blocked": true }
    },
    "blockUnlistedSystems": true,
    "audit": true
  }
}
```

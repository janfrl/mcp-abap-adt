---
title: "The systems and their restrictions"
kind: "tool"
calls:
  - tool: "ListSystems"
    isError: false
---

```json [ListSystems]
{}
```

```text [Result]
{
  "defaultSystem": "dev",
  "systems": [
    {
      "name": "dev",
      "url": "https://dev.example.com:44300",
      "client": "100",
      "authType": "basic",
      "credentialSource": "keychain",
      "allowSelfSigned": false,
      "allowFreeSql": true,
      "isDefault": true,
      "origin": "team-file",
      "teamFile": "sap-systems",
      "role": "development",
      "hiddenFields": [
        "KNA1-NAME1",
        "element:STCEG"
      ],
      "maxRows": 10
    },
    {
      "name": "qas",
      "url": "https://qas.example.com:44300",
      "client": "200",
      "authType": "basic",
      "credentialSource": "keychain",
      "allowSelfSigned": false,
      "allowFreeSql": true,
      "isDefault": false,
      "origin": "team-file",
      "teamFile": "sap-systems",
      "role": "qa",
      "tables": {
        "deny": [
          "class:A",
          "USR*"
        ],
        "except": [
          "ZI_CUSTOMER_COUNTRY"
        ]
      },
      "maxRows": 10
    },
    {
      "name": "prd",
      "url": "https://prd.example.com:44300",
      "client": "300",
      "authType": "basic",
      "credentialSource": "keychain",
      "allowSelfSigned": false,
      "allowFreeSql": true,
      "isDefault": false,
      "origin": "team-file",
      "teamFile": "sap-systems",
      "role": "production",
      "blocked": "team file \"sap-systems\" blocks systems with role production",
      "maxRows": 10
    }
  ],
  "teamFiles": [
    {
      "name": "sap-systems",
      "source": "https://raw.githubusercontent.com/your-org/sap-mcp-setup/main/sap-systems.jsonc"
    }
  ],
  "auditLog": {
    "dir": "~/.mcp-abap-adt/audit",
    "required": true
  },
  "configErrors": []
}
```

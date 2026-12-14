---
title: "The configuration in effect"
kind: "cli"
commands:
  - command: "mcp-abap-adt config"
    exitCode: 0
---

```text
$ mcp-abap-adt config
defaultSystem       dev
importFioriSystems  false
Team files          sap-systems
                    in ~/.mcp-abap-adt/sources; mcp-abap-adt sources lists them
Audit log           on, in ~/.mcp-abap-adt/audit (required by a team file)

system  url                            client  origin     credentials  settings  restrictions
------  -----------------------------  ------  ---------  -----------  --------  -----------------------------------------------------------------------------------------
dev *   https://dev.example.com:44300  100     team-file  keychain               role=development hide KNA1-NAME1,element:STCEG(sap-systems) max 10 rows
qas     https://qas.example.com:44300  200     team-file  keychain               role=qa not class:A,USR*(sap-systems) except ZI_CUSTOMER_COUNTRY(sap-systems) max 10 rows
prd     https://prd.example.com:44300  300     team-file  keychain               role=production BLOCKED
* = default system

Changes go to ~/.mcp-abap-adtrc. Change one with: mcp-abap-adt config <setting> <value>
```

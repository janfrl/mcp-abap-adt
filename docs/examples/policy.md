---
title: "The rules in effect"
kind: "cli"
commands:
  - command: "mcp-abap-adt policy"
    exitCode: 0
---

```ansi
$ mcp-abap-adt policy
Team files    sap-systems
              in ~/.mcp-abap-adt/sources; mcp-abap-adt sources lists them
Audit log     on, in ~/.mcp-abap-adt/audit (required by a team file)

system  role         status                                                                tools off  tables                                                                               atc variants
------  -----------  --------------------------------------------------------------------  ---------  -----------------------------------------------------------------------------------  ------------
dev     development  open                                                                             hide KNA1-NAME1,element:STCEG(sap-systems); max 10 rows
qas     qa           open                                                                             not class:A,USR*(sap-systems); except ZI_CUSTOMER_COUNTRY(sap-systems); max 10 rows
prd     production   BLOCKED: team file "sap-systems" blocks systems with role production             max 10 rows

(name) marks a restriction from that team file, which local settings cannot lift.
```

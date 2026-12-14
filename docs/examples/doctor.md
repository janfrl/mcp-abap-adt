---
title: "A setup with nothing to report"
kind: "cli"
commands:
  - command: "mcp-abap-adt doctor --login"
    exitCode: 0
requests:
  - "dev  GET /sap/bc/adt/discovery  401"
  - "qas  GET /sap/bc/adt/discovery  401"
  - "prd  GET /sap/bc/adt/discovery  401"
  - "dev  GET /sap/bc/adt/discovery  200"
  - "qas  GET /sap/bc/adt/discovery  200"
  - "prd  GET /sap/bc/adt/discovery  200"
---

```text
$ mcp-abap-adt doctor --login
system  url                            client  origin     credentials  reachability  login
------  -----------------------------  ------  ---------  -----------  ------------  -----
dev *   https://dev.example.com:44300  100     team-file  keychain ok  reachable     ok
qas     https://qas.example.com:44300  200     team-file  keychain ok  reachable     ok
prd     https://prd.example.com:44300  300     team-file  keychain ok  reachable     ok
* = default system

Blocked, so every tool call is refused (mcp-abap-adt policy shows all rules):
  prd: team file "sap-systems" blocks systems with role production

Everything checks out.
```

---
title: "A system that does not answer"
kind: "cli"
commands:
  - command: "mcp-abap-adt doctor"
    exitCode: 1
requests:
  - "dev  GET /sap/bc/adt/discovery  401"
  - "prd  GET /sap/bc/adt/discovery  401"
---

```text
$ mcp-abap-adt doctor
system  url                            client  origin     credentials  reachability
------  -----------------------------  ------  ---------  -----------  ----------------------------------------------------------
dev *   https://dev.example.com:44300  100     team-file  keychain ok  reachable
qas     https://qas.example.com:44300  200     team-file  keychain ok  unreachable - host down, VPN not connected, or DNS unknown
prd     https://prd.example.com:44300  300     team-file  keychain ok  reachable
* = default system

Blocked, so every tool call is refused (mcp-abap-adt policy shows all rules):
  prd: team file "sap-systems" blocks systems with role production

Credentials were not tested; add --login for exactly one logon attempt per system.

1 finding.
```

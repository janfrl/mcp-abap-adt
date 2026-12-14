---
title: "Setting up the team file"
kind: "cli"
commands:
  - command: "mcp-abap-adt setup --from https://raw.githubusercontent.com/your-org/sap-mcp-setup/main/sap-systems.jsonc"
    exitCode: 0
---

```text
$ mcp-abap-adt setup --from https://raw.githubusercontent.com/your-org/sap-mcp-setup/main/sap-systems.jsonc
Wrote team file "sap-systems" to ~/.mcp-abap-adt/sources/sap-systems.json.
  systems from:        https://raw.githubusercontent.com/your-org/sap-mcp-setup/main/sap-systems.jsonc
  systems:             dev, qas, prd
  rules:               rules for roles development, qa, production; rules for dev, qas, prd; other systems blocked; audit log required
  keychain enabled:    dev, qas, prd (no credential source named in the team file)
Username for dev, qas, prd: DEVELOPER
Password (stored for 3 systems):
About to write these keychain entries:
  dev  ->  DEVELOPER @ https://dev.example.com:44300/100
  qas  ->  DEVELOPER @ https://qas.example.com:44300/200
  prd  ->  DEVELOPER @ https://prd.example.com:44300/300
Write them? [Y/n]
Stored one password for 3 systems. Verify with: mcp-abap-adt doctor --login

Done. Point your MCP client at the command: mcp-abap-adt
Check the result with:                       mcp-abap-adt doctor
```

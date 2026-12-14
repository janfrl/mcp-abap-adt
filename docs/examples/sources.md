---
title: "The team files"
kind: "cli"
commands:
  - command: "mcp-abap-adt sources"
    exitCode: 0
---

```text
$ mcp-abap-adt sources
Team files in ~/.mcp-abap-adt/sources, oldest first; of two defining the same system, the older one wins:

name         source                                                                           added       systems        rules
-----------  -------------------------------------------------------------------------------  ----------  -------------  ---------------------------------------------------------------------------------------------------------------
sap-systems  https://raw.githubusercontent.com/your-org/sap-mcp-setup/main/sap-systems.jsonc  2026-10-05  dev, qas, prd  rules for roles development, qa, production; rules for dev, qas, prd; other systems blocked; audit log required

Fetch them again with mcp-abap-adt sources refresh; the rules in effect per system: mcp-abap-adt policy
```

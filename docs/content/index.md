---
seo:
  title: mcp-abap-adt - read-only SAP ABAP access for MCP clients
  description: An MCP server that lets Claude and other MCP clients read from SAP ABAP systems through ADT, across several systems, with credentials in the OS keychain and rules for what a model may read.
---

::u-page-hero
#title
Let your MCP client read your SAP ABAP systems

#description
An MCP server for ABAP Development Tools (ADT): sources, table structures and contents, CDS views, where-used lists, syntax and ATC checks. Nothing it does changes repository objects, Customizing or business data.

#links
  :::u-button
  ---
  color: neutral
  size: xl
  to: /getting-started/quick-start
  trailing-icon: i-lucide-arrow-right
  ---
  Quick start
  :::

  :::u-button
  ---
  color: neutral
  icon: simple-icons-github
  size: xl
  to: https://github.com/janfrl/mcp-abap-adt
  variant: outline
  ---
  GitHub
  :::
::

::u-page-section
#title
What it does

#features
  :::u-page-feature
  ---
  icon: i-lucide-server
  to: /configuration/systems
  ---
  #title
  Several systems at once

  #description
  Name your systems once and pick one per tool call. One configuration serves every MCP client on the machine.
  :::

  :::u-page-feature
  ---
  icon: i-lucide-key-round
  to: /configuration/credentials
  ---
  #title
  No passwords in files

  #description
  Credentials come from the OS keychain, shared with the SAP Fiori tools VS Code extension.
  :::

  :::u-page-feature
  ---
  icon: i-lucide-shield-check
  to: /configuration/rules
  ---
  #title
  Rules for what a model may read

  #description
  Switch tools off, deny tables even behind views, hide fields and cap rows, per system and role. Production systems are blocked by default.
  :::

  :::u-page-feature
  ---
  icon: i-lucide-users
  to: /configuration/systems#onboarding-a-whole-team
  ---
  #title
  One command per colleague

  #description
  A shared team file holds the systems and the rules that bind everyone. A new team member runs `setup --from` once.
  :::

  :::u-page-feature
  ---
  icon: i-lucide-search-check
  to: /reference/tools
  ---
  #title
  More than fetching sources

  #description
  Free ABAP SQL, non-activating syntax checks of text that is not saved anywhere, where-used lists and ATC findings.
  :::

  :::u-page-feature
  ---
  icon: i-lucide-stethoscope
  to: /operations/troubleshooting
  ---
  #title
  Says what is wrong

  #description
  `doctor` checks configuration, keychain and reachability without touching a logon counter, and an audit log records every tool call.
  :::
::

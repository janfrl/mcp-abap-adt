# mcp-abap-adt

An MCP server that lets tools like [Claude Desktop](https://claude.com/download), [Claude Code](https://claude.com/claude-code) or [Cline](https://marketplace.visualstudio.com/items?itemName=saoudrizwan.claude-dev) read from your SAP ABAP systems through ADT (ABAP Development Tools): program and class sources, table structures and contents, CDS views, packages, where-used lists, syntax and ATC checks, and more. Nothing it does changes repository objects, Customizing or business data.

What it adds on top of plain ADT access:

- **Several SAP systems at once.** Name them once and pick one per tool call.
- **No passwords in files.** Credentials come from the OS keychain, shared with the SAP Fiori tools VS Code extension.
- **Certificate verification on by default**, with the operating system's trust store loaded automatically.
- **Rules for what a model may do.** Switch tools off, deny tables even behind views, hide fields, cap rows and limit ATC variants, per system and role. Production systems are blocked by default.
- **Made for teams.** One shared file holds the systems and the rules that bind everyone, and a colleague is set up with one command.
- **A command line that says what is wrong.** `doctor` checks configuration, keychain and reachability, and an optional audit log records every tool call.

## Requirements

- **Node.js 22.19 or newer.** To check, run `node -v` in a terminal.
- **An SAP ABAP system reachable over HTTPS** with the ADT services active (`/sap/bc/adt` in transaction `SICF`), and a user with the authorizations to read the objects you ask for.

## Quick start

The common case: the password in the OS keychain, Claude Desktop as the client. [The quick start in the docs](docs/content/1.getting-started/1.quick-start.md) explains each step and its alternatives.

**1. Install the server.**

```bash
npm install -g @janfr/mcp-abap-adt
```

**2. Tell it about your systems and store the password.** Run `mcp-abap-adt setup` and paste your systems as JSON when asked, then press Enter:

```json
{
  "systems": {
    "dev": { "url": "https://dev.example.com:44300", "client": "100" }
  }
}
```

It asks once for username and password, which go into the OS keychain. If your team keeps the systems in a file, run `mcp-abap-adt setup --from <path or https URL>` instead.

**3. Connect Claude Desktop.** Settings → Developer → Edit Config, add the entry, save, restart:

```json
{
  "mcpServers": {
    "mcp-abap-adt": {
      "command": "mcp-abap-adt"
    }
  }
}
```

Claude Code and Cline are covered under [MCP clients](docs/content/1.getting-started/3.clients.md).

**4. Check.** `mcp-abap-adt doctor` shows every system with its credentials and whether the host answers. Then ask Claude "which SAP systems do you see?".

## Tools

Every tool except `ListSystems` takes an optional `system` argument naming a configured system. Arguments, limits and the details of the checking tools are in the [tool reference](docs/content/3.reference/1.tools.md).

| Tool | Returns |
| --- | --- |
| `ListSystems` | Configured systems, the default, the restrictions on each, configuration problems |
| `SearchObject` | Quick search across objects |
| `GetProgram`, `GetInclude` | Program and include source |
| `GetClass`, `GetInterface` | Class and interface source |
| `GetFunctionGroup`, `GetFunction` | Function group and function module source |
| `GetStructure`, `GetTable`, `GetTypeInfo` | DDIC structure, table structure, domain or data element |
| `GetCDSView` | CDS view (DDL source) |
| `GetBehaviorDefinition`, `GetServiceDefinition` | RAP behavior and service definitions |
| `GetPackage`, `GetTransaction` | Package contents, transaction details |
| `GetSystemInfo` | Release and installed software component versions |
| `GetTableContents` | All columns of a table, as CSV |
| `ExecuteQuery` | The rows of a read-only ABAP SQL SELECT, as CSV |
| `CheckSyntax` | Syntax messages for source text you supply, without saving or activating it |
| `GetWhereUsed` | Where-used list for a program, class, interface, table or CDS view |
| `GetAtcFindings` | ABAP Test Cockpit findings for one object |

Nothing here can write, and every call runs under the SAP authorizations of the configured user, which remains the real boundary on what can be read.

## Documentation

- **Getting started:** [Quick start](docs/content/1.getting-started/1.quick-start.md), [Installation](docs/content/1.getting-started/2.installation.md), [MCP clients](docs/content/1.getting-started/3.clients.md), [Migrating from mario-andreschak/mcp-abap-adt](docs/content/1.getting-started/4.migration.md)
- **Configuration:** [Configuring systems](docs/content/2.configuration/1.systems.md), [Credentials](docs/content/2.configuration/2.credentials.md), [Rules and roles](docs/content/2.configuration/3.rules.md), [Team files](docs/content/2.configuration/4.team-files.md)
- **Reference:** [Tools](docs/content/3.reference/1.tools.md), [Command line](docs/content/3.reference/2.cli.md), [Settings](docs/content/3.reference/3.settings.md)
- **Operations:** [Troubleshooting](docs/content/4.operations/1.troubleshooting.md), [Debugging](docs/content/4.operations/2.debugging.md), [Security model](docs/content/4.operations/3.security.md)
- **[Contributing](CONTRIBUTING.md):** the build, test and release commands, and how to preview the documentation site.

## License

MIT. Originally created by [mario-andreschak](https://github.com/mario-andreschak/mcp-abap-adt).

# Configuration in depth

The README covers the two routes most people need: the four `SAP_*` variables for one system, and a config file for several. This page holds the rest — every setting without a file, how the routes combine, the user-level rc file that serves every MCP client on a machine, and the `setup` command that adds a shared team file next to it.

## Any setting without a file

Every setting the config file accepts can also be given on the command line or through the environment:

| | Meaning |
| --- | --- |
| `SAP_IMPORT_FIORI_SYSTEMS` / `--import-fiori-systems` | Adopt the systems saved in SAP Fiori tools |
| `SAP_DEFAULT_SYSTEM` / `--default-system <name>` | Which system a tool call uses when it names none |
| `MCP_ABAP_ADT_CONFIG` / `--config <path>` | Path to a config file |
| `MCP_ABAP_ADT_CONFIG_JSON` / `--config-json '<json>'` | Any setting, including per-system ones |
| `MCP_ABAP_ADT_SOURCES` / `--sources <dir>` | Directory of the [team files](#onboarding-a-whole-team-setup---from), when it is not the one `setup --from` writes to |

`MCP_ABAP_ADT_CONFIG_JSON` takes the same object a config file holds, which is what makes nested settings reachable without a file. It is JSON rather than a set of flat variables on purpose: JSON carries its own types, so a `client` of `"100"` stays a string and nothing has to guess whether `010` means the client `010` or the number ten.

Adjusting one imported system, without repeating its url and client:

```json
"env": {
  "SAP_IMPORT_FIORI_SYSTEMS": "true",
  "MCP_ABAP_ADT_CONFIG_JSON": "{\"systems\":{\"PRD400\":{\"language\":\"EN\"}}}"
}
```

A file earns its place once the configuration grows past a line or two — it takes comments and does not need escaping.

## Where the config file is looked up, and which formats work

Point at a file explicitly with `--config <path>` or `MCP_ABAP_ADT_CONFIG`. Without an explicit path, the file is looked up as `mcp-abap-adt.config.*` in the working directory the server is started in — and MCP clients rarely start it where you expect, so an absolute path is the reliable choice. JSON, JSONC, YAML, TOML and `.ts` files all work; a `.ts` file is loaded with Node's built-in type stripping, which does not cover syntax such as `enum`.

## How the routes combine

Precedence runs command line → environment → config file → rc file → team files. Wherever they overlap, `systems` merges entry by entry rather than replacing the whole set, so one route can adjust a single system and leave the rest alone.

The `SAP_*` variables only ever build the system named `default`; they do not affect imported or config-file systems. An `.env` file is read from two places, the directory the server is started in and the package's own directory, and a variable already set in the real environment wins over any `.env` file.

Ask the model to call **`ListSystems`** at any time to see what the server actually resolved, including each system's `origin` (`config-file`, `team-file`, `fiori-tools` or `environment`) and any configuration problems. It returns no credentials.

## The user-level rc file: `.mcp-abap-adtrc`

Settings in a user-level `.mcp-abap-adtrc` apply to every client on the machine, which is otherwise not possible: a client spawns the server with a filtered environment, so a system-wide `MCP_ABAP_ADT_CONFIG` never reaches it and each client would need its own copy of the settings.

The file lives in `$XDG_CONFIG_HOME` if you have that variable set, otherwise in your home directory. Without the variable, a `.mcp-abap-adtrc` in `~/.config` is read as well and wins; the commands below never write there, so `config` and `doctor` report such a file. It holds flat `key=value` lines rather than JSON, nesting through dots:

```ini
defaultSystem=dev
importFioriSystems=true
systems.dev.url=https://dev.example.com:44300
systems.dev.client=100
systems.dev.keychain=true
```

Everything else — a config file in the working directory, the environment, the command line — takes precedence over it, in that order.

## Every setting from the command line: `config`

`mcp-abap-adt config` shows the configuration as the server sees it: the global settings, every system with its origin, credential source and the settings that differ from the defaults, and any problems. `config <setting>` prints one value from the rc file, `config <setting> <value>` sets it and `config <setting> --unset` removes it. Settings are `defaultSystem`, `importFioriSystems`, `audit.enabled`, `audit.dir`, the [rules](rules.md) as `rules.<rule>` and `roles.<role>.<rule>`, and, per system, `systems.<name>.<field>` for every field of a system except the password, which belongs in the keychain (`store-credentials`). Nested fields are spelt with dots (`systems.qas.tools.deny`), and a list is a comma-separated value.

Every change is written and then checked with the loader the server uses; one that would break the configuration is undone again. The rc file is the lowest layer, so a config file, the environment or a `.env` can still override a value; `config` then says which source keeps the old value in effect.

## One system at a time: `add` and `remove`

`mcp-abap-adt add` asks for name, URL, client and language (any of them can be given as `--name`, `--url`, `--client`, `--language`, or the name as the first argument), validates the entry, writes it into the rc file with `keychain: true`, and then asks once for username and password to fill the keychain entry; `--skip-credentials` leaves that step out. An existing system of the same name is only replaced after confirmation.

`mcp-abap-adt default <name>` sets `defaultSystem` in the rc file after checking that the name is a configured system, imported ones included; without a name it shows the current default and the candidates. `mcp-abap-adt remove <name>` takes the entry out of the rc file. The keychain entry stays, because the SAP Fiori tools extension may share it. Both commands keep the previous rc file as `.bak`. Systems that come from SAP Fiori tools are not in the rc file and are managed in the extension; systems from a team file change in the team file.

## Onboarding a whole team: `setup --from`

Because passwords live in the keychain, the system list itself contains no secrets — so it can be shared. Put a file like this in your team's repository or on a share:

```jsonc
// sap-systems.jsonc - no secrets in here
{
  "defaultSystem": "dev",
  "systems": {
    "dev": { "url": "https://dev.example.com:44300", "client": "100", "keychain": true },
    "qas": { "url": "https://qas.example.com:44300", "client": "200", "keychain": true }
  }
}
```

Then a new team member runs one command, with a local path or an https URL:

```bash
mcp-abap-adt setup --from ./sap-systems.jsonc
mcp-abap-adt setup --from https://raw.githubusercontent.com/your-org/sap-mcp-setup/main/sap-systems.jsonc
```

Without `--from`, `setup` reads the JSON from the terminal: paste it, press Enter, done — it recognises where the object ends, so no end marker is needed. The same works from a pipe (`curl … | mcp-abap-adt setup --skip-credentials`), where the password prompts cannot run, so credentials are stored afterwards with `store-credentials --all`. Pasted systems are your own: they go into the rc file and join what is already there, with local settings winning, and pasting again adds to them. A `policy` section is refused there, since binding rules need a team file that `sources refresh` can fetch again.

A URL is downloaded and then treated exactly like a local file; plain http is refused, since the systems in the file are where passwords get sent. For a file in a private GitHub repository, a token in `GITHUB_TOKEN` or `GH_TOKEN` (the variables the gh CLI uses) is sent along; without one, clone the repository and pass the path. The summary names where the systems came from, so a wrong URL is visible.

It keeps the file as a team file next to the rc file, in `.mcp-abap-adt/sources/<name>.json`, asks once for username and password, and stores a keychain entry per system — after which both this server and the SAP Fiori tools extension work. `--skip-credentials` writes only the team file; `--username <user>` skips the username question.

Details worth knowing when authoring the shared file:

- Only `.json`/`.jsonc` files are accepted and `extends` is refused: a shared file is edited by whoever can push to the team repository, so it must be data, never code.
- System names have to survive the rc file format: letters, digits, `_` or `-`, not digits only, no spaces or dots. `setup` rejects anything else before writing.
- A system that names no credential source gets `"keychain": true` automatically — a shared list exists for per-user credentials — and `setup` says which systems it enabled that way.
- The team file is kept whole and replaced whole: `mcp-abap-adt sources refresh` fetches it again, and a system the team deletes disappears on every machine that refreshes.
- Connection settings in it are defaults. A local setting in the rc file, such as `config systems.dev.language DE` or `allowSelfSigned`, overrides them, and survives every refresh.
- Rules are the exception. A `policy` section and the rule fields of each system (`role`, `blocked`, `tools`, `tables`, `fields`, `maxRows`, `atcVariants`, `allowFreeSql`) bind: local settings cannot loosen them. [docs/rules.md](rules.md#team-files) describes them.
- Earlier versions copied the systems into the rc file. `setup` drops what there only repeats the team file, so the copy no longer shadows later changes; anything that differs stays as a local setting, and the previous rc file is kept as `.bak`.

Who may edit the shared file is a security decision, not housekeeping: the URLs in it are where colleagues' SAP passwords get sent. Keep write access to the file reviewed and small.

### Several team files

A company-wide file and one per team or project can be set up side by side; each `setup --from` adds one, named after its file name, or `--name <name>`. Setting up the same source again replaces its team file instead of adding a second one.

```bash
mcp-abap-adt sources                  # the team files, where they came from, their systems and rules
mcp-abap-adt sources refresh          # fetch every team file again; or name one
mcp-abap-adt sources remove <name>    # drop a team file with its systems and rules
```

Their systems are combined. A system two team files define, under the same name or with the same URL and client, is taken from the one that was set up first, and `doctor`, `config` and `ListSystems` report the duplicate. The rules of all team files apply together: each can only add restrictions, so it does not matter which one says what first.

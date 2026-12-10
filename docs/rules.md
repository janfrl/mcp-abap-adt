# Rules, roles and team files

This server can be told what a model may do on which system: switch tools off, give each system a role, limit which tables can be read, directly or through views, hide fields or limit a table to some, cap the rows per call, limit which ATC check variants can run, and keep a local log of every tool call. Rules can come from your own configuration or from team files, whose rules local settings cannot loosen.

The rules are enforced by the server itself, so they apply to every MCP client in the same way. They are a guardrail on the machine of the person running the server, not a security boundary: whoever controls that machine can change its files. The hard boundary remains the SAP authorization of the user the server logs on with.

## What can be restricted

| Rule | Effect |
| --- | --- |
| `blocked` | Every tool call on the system is refused |
| `tools.allow` / `tools.deny` | Tool names; a tool no system may use is not offered to the model at all |
| `tables.allow` | The tables, views and CDS entities `GetTableContents` and `ExecuteQuery` may name ([details](#table-rules)) |
| `tables.deny` | What may not be read, neither directly nor through a view or CDS entity |
| `tables.except` | Reviewed objects that are read as they are, whatever `deny` and the field rules say |
| `fields.hide` | Fields left out of every result ([details](#field-rules)) |
| `fields.allow` | The only fields shown of the tables it names |
| `maxRows` | The most rows one call of `GetTableContents` or `ExecuteQuery` returns |
| `atcVariants.allow` / `atcVariants.deny` | The ATC check variants `GetAtcFindings` may run |

Each rule can be set at three levels: for all systems (`rules`), for every system of a role (`roles.<role>`), and for one system (`systems.<name>`). Lists add up across the levels: a deny anywhere denies, and a name has to pass every allow list that exists. `blocked` is the exception, since the most specific level that sets it decides, so one production system can be opened without opening all of them.

`ListSystems` is always offered and shows every system's restrictions, so a model, and a user, can find out why something is refused.

```jsonc
{
  "rules": { "tools": { "deny": ["CheckSyntax"] } },
  "roles": { "qa": { "tables": { "deny": ["USR*", "PA*"] } } },
  "systems": {
    "dev": { "url": "https://dev.example.com:44300", "client": "100", "role": "development", "atcVariants": { "allow": ["ZTEAM"] } },
    "qas": { "url": "https://qas.example.com:44300", "client": "200", "role": "qa" }
  }
}
```

In the rc file, which has no arrays worth writing by hand, a list is a comma-separated value:

```bash
mcp-abap-adt config systems.qas.tools.deny "GetTableContents,ExecuteQuery"
```

## Roles

Roles exist so rules can be written once per kind of system rather than per system. Four are standard: `sandbox`, `development`, `qa` and `production`. Any other name becomes a role by defining rules for it under `roles`, in the configuration or a team file:

```jsonc
{
  "roles": { "training": { "tools": { "deny": ["GetTableContents", "ExecuteQuery"] } } },
  "systems": { "trn": { "url": "https://trn.example.com:44300", "role": "training" } }
}
```

A system whose role is neither standard nor defined anywhere is blocked and reported: a misspelt `production` must not slip past the production block.

**Production systems are blocked by default.** Opening one is a deliberate local act, either for all of them or for one:

```bash
mcp-abap-adt config roles.production.blocked false
mcp-abap-adt config systems.prd.blocked false
```

A system without a role has no role rules and is not blocked; a team file with `blockUnlistedSystems` closes that gap.

## Table rules

`tables` decides what `GetTableContents` and `ExecuteQuery` may read. For `GetTableContents` the table is the argument. For `ExecuteQuery` the server reads the tables from the query text, every name after `FROM` and `JOIN`, subqueries included. When a system has table or field rules, a query whose tables cannot be told reliably is refused rather than guessed at: an association path (`\_assoc`), a comma-separated table list, or anything after `FROM` that is not a plain name.

### What an entry can be

Every entry of `allow`, `deny` and `except` is one of these, in any case:

| Entry | Matches |
| --- | --- |
| `KNA1`, `Z*`, `/ABC/*` | A table, view or CDS entity by name; `*` matches any run of characters |
| `class:A` | Tables of a delivery class: `A` master and transaction data, `C` customizing, `L` temporary data, and `G`, `E`, `S`, `W` for the kinds of system data |
| `package:ZHR*` | Tables, views and CDS entities in a package |
| `component:PA*` | Tables, views and CDS entities in a package of an application component, such as `PA-PA` or `SD-MD-CM` |

`package:` goes by the package an object is in itself, not by the packages above that one.

### The three lists

```jsonc
{
  "roles": {
    "qa": {
      "tables": {
        "deny": ["class:A", "component:PA*", "USR02"],
        "except": ["package:ZANON*", "ZI_CUSTOMER_COUNTRY"]
      }
    }
  }
}
```

- **`allow` is about what a call names.** With an allow list, a call may only name what is on it. What a view named there reads in turn is not compared with the list, which makes it a list of entry points: `"allow": ["package:ZAPP*"]` opens the views of one application and nothing else.
- **`deny` is about the data.** Nothing a call reads may be on it. The server follows every view and CDS entity a call names down to the tables it reads, however deeply nested, so a denied table cannot be reached through a view either. `"deny": ["class:A"]` keeps master and transaction data out on a system with production copies, own tables included, while customizing stays readable.
- **`except` names what was reviewed.** Some views read denied tables and are still fine, for example one that only exposes a customer's country, or a package of anonymising views. An object on this list is read as it is: neither `deny` nor the [field rules](#field-rules) apply to it or to anything it reads. Everywhere else the rules stay in force, including for the denied table itself.

An exception only lifts what its own source denies: a local exception does not lift the deny list of a team file, only the team file itself can. Within one source the levels count together, so a system can except from what its role denies.

### What the server looks up

A list of names in `allow` is settled by the name alone. Everything else is answered from the ABAP Dictionary of the system. What a classic view reads are its base tables; what a CDS entity reads are its data sources, the targets of the associations it follows with a path expression, and its extensions. An association a view only exposes reads nothing, so it is not held against the view; a path through it, in the view itself or in a query, is. A table with a replacement object reads the view that replaces it, as `MSEG` and `COEP` do on SAP S/4HANA. A name on a list covers a CDS entity under each of its names: the entity, its data definition and its SQL view.

Whatever the server cannot see into is refused while a deny list or a field rule is in force: a table function, a custom entity, an object it cannot find, an object whose package cannot be told while a list goes by package, or a lookup the system does not answer. The lookups need read access to the dictionary tables (DD02L, DD26S, DD03L, DDLDEPENDENCY, DDDDLSRC, TADIR, TDEVC, DF14L) and the CDS sources; answers are cached for ten minutes.

## Field rules

`fields.hide` leaves fields out of every result. An entry is `TABLE-FIELD`, with `*` allowed on either side, or `element:` and a data element, which covers one kind of data across all tables:

```jsonc
"fields": { "hide": ["KNA1-NAME1", "KNA1-NAME2", "*-IBAN", "element:AD_SMTPADR"] }
```

`fields.allow` is the other way round, per table: of a table it names, only the listed fields are shown, and a field added to that table later stays out until it is listed. A table no entry names keeps all its fields, so the list never has to cover the whole system:

```jsonc
"fields": { "allow": ["KNA1-KUNNR", "KNA1-LAND1", "KNA1-ORT01", "BUT000-PARTNER", "BUT000-BU_*"] }
```

Since an entry decides which table is limited, the table has to be spelt out; `*` is allowed in the field only. Where allow lists of several levels name the same table, a field has to be on each of them, and `fields.hide` still applies on top.

Whatever the two lists keep out of a table counts as hidden. `GetTableContents` selects the other fields and says which ones it left out. `ExecuteQuery` refuses a query that selects every column (`*`) of such a table or names a hidden field anywhere, since which table a column of a query comes from cannot always be told; a field of the same name in another table of the query is refused with it. A view over a table with hidden fields is refused, since its columns cannot be matched to the hidden ones; read the table directly, or list the view under `tables.except` once it was reviewed. A field rule that names a view or CDS entity instead of a table would restrict nothing, so reading that object is refused until the rule names the fields of the tables it reads.

## Row limit

`maxRows` caps the rows of every `GetTableContents` and `ExecuteQuery` call; the smallest limit of any level applies. A call asking for more gets the limit, with a note saying so. It caps one call, not what many calls can collect.

## Common setups

| Goal | Rule |
| --- | --- |
| No master and transaction data on a system with production copies | `"tables": { "deny": ["class:A"] }` |
| One area stays out, such as HR | `"tables": { "deny": ["component:PA*"] }` |
| Only the views of one application | `"tables": { "allow": ["package:ZAPP*"] }` |
| Reviewed views stay readable under a deny list | `"tables": { "except": ["package:ZANON*"] }` |
| Single details stay out, such as bank and mail addresses | `"fields": { "hide": ["*-IBAN", "element:AD_SMTPADR"] }` |
| Only a few fields of a sensitive table | `"fields": { "allow": ["KNA1-KUNNR", "KNA1-LAND1"] }` |
| A look at the data, but no bulk reads | `"maxRows": 20` |
| No table data at all | `"tools": { "deny": ["GetTableContents", "ExecuteQuery"] }` |

Free SQL has a switch of its own per system, `allowFreeSql`, which is older than the rules: `false` switches `ExecuteQuery` off, the same as denying the tool.

## ATC check variants

With `atcVariants.allow` set, `GetAtcFindings` runs only the variants on every applicable allow list; `atcVariants.deny` rules single variants out, with or without an allow list. Since anyone can create a check variant on a system, an allow list is the one to rely on, and a deny list suits a known variant that is too heavy. A variant that may not run is refused before any request reaches the system. When the call names no variant, the system's default is used as before, and refused with the allowed names if it may not run.

## Team files

A team file holds systems and rules for everyone, for example a company-wide one and one per team or project. `setup --from` keeps each next to the rc file, [configuration.md](configuration.md#onboarding-a-whole-team-setup---from) describes how. Its connection settings are defaults a user can override; its rules are binding:

```jsonc
// sap-systems.jsonc
{
  "defaultSystem": "dev",
  "systems": {
    "dev": { "url": "https://dev.example.com:44300", "client": "100", "role": "development" },
    "qas": { "url": "https://qas.example.com:44300", "client": "200", "role": "qa" },
    "prd": { "url": "https://prd.example.com:44300", "client": "300", "role": "production" }
  },
  "policy": {
    "roles": {
      "production": { "blocked": true },
      "qa": { "tools": { "deny": ["GetTableContents", "ExecuteQuery"] } }
    },
    "blockUnlistedSystems": true,
    "audit": true
  }
}
```

What binds:

- The `policy` section: `rules`, `roles`, `blockUnlistedSystems` (block every system the team file does not list) and `audit` (switch the audit log on for everyone).
- The rule fields of each of its systems: `role`, `blocked`, `tools`, `tables`, `fields`, `maxRows`, `atcVariants` and `allowFreeSql` (`false` switches `ExecuteQuery` off, the same as denying it). A local value for one of them adds to the team's rule but cannot override it.

Rules from a team file are matched to systems by URL and client, never by local name, so renaming a system does not escape them. A system with no client matches any client of that host. Where a team file names a role, that role is in effect whatever the local configuration says; an entry for the system's own client wins over one for the whole host, and entries that still disagree, in one team file or in two, block the system.

A team file only ever adds restrictions: `blocked: false` in it opens nothing. A production system the team leaves unblocked is still blocked by default until someone opens it locally.

With several team files, all their rules apply. Since each can only add restrictions, it does not matter which one says what first; but `blockUnlistedSystems` in one of them also blocks the systems only another one lists.

Team files are kept in `.mcp-abap-adt/sources` in the same directory as the rc file. `MCP_ABAP_ADT_SOURCES` or `--sources <dir>` points the server at a different directory, for example one an administrator manages. A team file that exists but cannot be read blocks every system until it is fixed: a broken team file must not quietly turn into none.

## Seeing and refreshing the rules

```bash
mcp-abap-adt policy                     # every system with its role, status and restrictions
mcp-abap-adt policy explain qas KNA1    # whether one read may run, and why not
mcp-abap-adt sources                    # the team files, their systems and rules
mcp-abap-adt sources refresh            # fetch the team files again from where setup got them
mcp-abap-adt config                     # the configuration, with a restrictions column
```

A restriction from a team file is marked with its name, `(firm)` for one called `firm`. There is deliberately no command to edit a team file; it changes where the team maintains it.

`policy explain <system> <table, view or "SELECT ...">` applies the same check as the server and shows everything the read passes through, each object with the delivery class, package and application component a rule can go by, and with the entries of the rules it matches. That makes it the way to try a rule before rolling it out, and to find out what to write into one:

```text
ZI_SALESORDER on qas: may not be read
  ZI_SALESORDER may not be read on system "qas": it reads VBAK (ZI_SALESORDER -> VBAK), and the configuration denies tables of delivery class A.

What it reads:
  ZI_SALESORDER  CDS entity, package ZSALES
    VBAK  table, class A, package VA, component SD-SLS
        deny class:A (the configuration)
```

It logs on to the system and reads its ABAP Dictionary, nothing else.

## The audit log

The audit log records every tool call, allowed or refused, before it runs: time, tool, system, decision with its reason, and what the call is about (object names, table names, check variant). It never records results, source text sent to `CheckSyntax`, or the text of an `ExecuteQuery`, whose literals can hold personal data. A query is logged as the tables it reads.

```bash
mcp-abap-adt config audit.enabled true
mcp-abap-adt config audit.dir /path/to/logs   # optional
```

Entries are JSON lines in one file per month (`2026-10.jsonl`) under `.mcp-abap-adt/audit` next to the rc file. When a team file requires the log, a call that cannot be logged is refused.

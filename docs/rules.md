# Rules, roles and team files

This server can be told what a model may do on which system: switch tools off, give each system a role, limit which tables can be read and which ATC check variants can run, and keep a local log of every tool call. Rules can come from your own configuration or from team files, whose rules local settings cannot loosen.

The rules are enforced by the server itself, so they apply to every MCP client in the same way. They are a guardrail on the machine of the person running the server, not a security boundary: whoever controls that machine can change its files. The hard boundary remains the SAP authorization of the user the server logs on with.

## What can be restricted

| Rule | Effect |
| --- | --- |
| `blocked` | Every tool call on the system is refused |
| `tools.allow` / `tools.deny` | Tool names; a tool no system may use is not offered to the model at all |
| `tables.allow` / `tables.deny` | Tables and views `GetTableContents` and `ExecuteQuery` may read; `*` matches any run of characters (`Z*`, `/ABC/*`) |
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

## Table rules and free SQL

For `GetTableContents` the table is the argument. For `ExecuteQuery` the server reads the tables from the query text, every name after `FROM` and `JOIN`, subqueries included. When a system has table rules, a query whose tables cannot be told reliably is refused rather than guessed at: an association path (`\_assoc`), a comma-separated table list, or anything after `FROM` that is not a plain name.

A rule names a table or view, not the tables behind a view. A deny list can therefore be bypassed by a view that reads the denied table; an allow list cannot, which makes it the stronger form.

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
- The rule fields of each of its systems: `role`, `blocked`, `tools`, `tables`, `atcVariants` and `allowFreeSql` (`false` switches `ExecuteQuery` off, the same as denying it). A local value for one of them adds to the team's rule but cannot override it.

Rules from a team file are matched to systems by URL and client, never by local name, so renaming a system does not escape them. A system with no client matches any client of that host. Where a team file names a role, that role is in effect whatever the local configuration says; an entry for the system's own client wins over one for the whole host, and entries that still disagree, in one team file or in two, block the system.

A team file only ever adds restrictions: `blocked: false` in it opens nothing. A production system the team leaves unblocked is still blocked by default until someone opens it locally.

With several team files, all their rules apply. Since each can only add restrictions, it does not matter which one says what first; but `blockUnlistedSystems` in one of them also blocks the systems only another one lists.

Team files are kept in `.mcp-abap-adt/sources` in the same directory as the rc file. `MCP_ABAP_ADT_SOURCES` or `--sources <dir>` points the server at a different directory, for example one an administrator manages. A team file that exists but cannot be read blocks every system until it is fixed: a broken team file must not quietly turn into none.

## Seeing and refreshing the rules

```bash
mcp-abap-adt policy            # every system with its role, status and restrictions
mcp-abap-adt sources           # the team files, their systems and rules
mcp-abap-adt sources refresh   # fetch the team files again from where setup got them
mcp-abap-adt config            # the configuration, with a restrictions column
```

A restriction from a team file is marked with its name, `(firm)` for one called `firm`. There is deliberately no command to edit a team file; it changes where the team maintains it.

## The audit log

The audit log records every tool call, allowed or refused, before it runs: time, tool, system, decision with its reason, and what the call is about (object names, table names, check variant). It never records results, source text sent to `CheckSyntax`, or the text of an `ExecuteQuery`, whose literals can hold personal data. A query is logged as the tables it reads.

```bash
mcp-abap-adt config audit.enabled true
mcp-abap-adt config audit.dir /path/to/logs   # optional
```

Entries are JSON lines in one file per month (`2026-10.jsonl`) under `.mcp-abap-adt/audit` next to the rc file. When a team file requires the log, a call that cannot be logged is refused.

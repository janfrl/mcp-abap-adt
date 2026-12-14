> 2.9.0 is the next minor release.

### 👀 Highlights

2.9 puts reading under rules: you decide per system, per role and for a whole team which tools an assistant may use and which data it may read.

- **Rules** switch tools off and limit tables and ATC check variants, for all systems, per role and per system. A system with the role `production` stays blocked until the configuration opens it.
- **Data rules** hold wherever data is read from: a denied table stays denied behind views and CDS entities. Tables can be named by delivery class, package or application component, fields can be hidden, and `maxRows` caps the rows of one call. `policy explain` shows what a read passes through and which rule matches.
- **Team files** are kept whole by `setup --from` and can be refreshed with `sources refresh`. Their rules bind: local settings can tighten them, not loosen them.
- **An audit log**, optional, notes every call on a system with tool, decision and the objects concerned, never results or query text.
- **`timeoutMs`** on `GetTableContents`, `GetWhereUsed` and `GetAtcFindings`.
- **`GetWhereUsed`** no longer returns raw XML of any size on systems that write the namespace prefix of the answer in lower case.
- **The documentation** is rewritten as one page per topic.

The rules are a guardrail on the machine the server runs on, not a security boundary. The SAP authorizations of the user remain the limit that holds.

### ⚠️ Heads-up

Nothing is renamed, and no default or format changes. These points can still change what an existing setup does:

- **Config files are parsed strictly.** A `.json` or `.jsonc` config file with a slip that 2.8 read past, such as a missing comma or a single-quoted key, is refused as a whole and reported by name.
- **A `.ts` config file** is loaded with Node's own type stripping. Type annotations work; an `enum` or an import without a file extension needs the package `jiti` installed. This format was never documented.
- **`extends` from a Git repository** needs the package `giget` installed. Extending a local file works as before. This was never documented either.
- **An rc file in `~/.config`** is now read when `XDG_CONFIG_HOME` is not set, and wins over the one in the home directory. The server reports such a file.
- **The `.env` of the working directory** now takes effect for the `SAP_*` variables, `MCP_ABAP_ADT_CONFIG` and the server options, as documented. 2.8 read it too late for those. A variable set in the environment still wins.
- **`MCP_ABAP_ADT_DEBUG`** set to `0`, `false`, `off`, `no` or nothing now switches tracing off. In 2.8 any value switched it on.
- **A token for a team file** goes to GitHub's own hosts only when it comes from `GITHUB_TOKEN` or `GH_TOKEN`. For any other host, such as GitLab or GitHub Enterprise Server, set `MCP_ABAP_ADT_SOURCES_TOKEN`.
- **`setup --from`** no longer copies a team's systems into the rc file. It removes rc entries that only repeat the team file; entries you changed stay.
- **Tool descriptions** are reworded. No tool and no argument is renamed.
- **The Dockerfile** is gone from the repository; it had stopped building.
- **The configuration loader**, c12, ships as a release candidate pinned to an exact version, since its line has no stable release yet.

### ✅ Upgrading

Run the install command again:

```bash
npm install -g @janfr/mcp-abap-adt
```

On Windows, quit your MCP clients first: a running server keeps a file open that the update has to replace.

### 👉 Changelog

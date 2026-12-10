# Roadmap

This is the plan for the next releases, written on 10 December 2026.
It records what goes into which version and why, so that later decisions can be checked against it.
Items marked _open_ are not decided yet.

## Principles

1. **A release ships closed units.**
   No capability without its safeguard, and no concept that nobody can use yet.
   Writing to a system, for example, only appears together with the journal and the revert that make it safe.
2. **Breaks are bundled.**
   Whatever would be a breaking change later is decided in 3.0, even when the feature itself comes later.
   The 3.x line only adds.
3. **Reading is the normal case.**
   Anything beyond reading source code is switched on deliberately, per system, and never by an update alone.
4. **The rules are a guardrail, not a security boundary.**
   The SAP authorizations of the user remain the real limit, and the documentation says so.

## 2.9: reading under rules

The last feature release of the 2.x line.
It ships what is already on `main` and nothing that changes a name, a default or a format.

**Contains**

- Rules per system, role and team file: restrict tools, tables and ATC variants.
- Data rules: deny tables also behind views, hide or allow fields, cap rows per call.
- A timeout argument on three more tools.
- Fixes, among them one that sends a GitHub token to GitHub hosts only when a team file is fetched.
- The documentation site.

**Known at release**

- The configuration loader ships on a release candidate of its library, since no stable version exists yet.
- With it, a `.ts` config file is loaded with Node's built-in type stripping, and a config file that extends a remote source needs the package `giget` installed.
  Neither was documented for 2.8, and every documented format loads as before.
- A JSONC config file is parsed strictly.
  A slip such as a missing comma or a single-quoted key, which 2.8 read past, is refused and reported with the name of the file.
- Without `XDG_CONFIG_HOME`, an rc file in `~/.config` is read as well and wins over the one in the home directory.
  The server reports such a file.

**Not in 2.9**

- Renamed commands, settings, variables or arguments.
- Changed defaults.
- Anything about writing or single sign-on.

A later 2.x release may announce the names of 3.0 once they are fixed. _Open._

## 3.0: clean-up and foundations

The same capabilities as 2.9, with names, commands and settings that hold for the whole 3.x line.
A user of 2.9 can do nothing new in 3.0; everything is easier to find, to explain and to extend.

**Name**

- A new project name, with package, command, variables and settings folder. _Open: "ABAP Agent Tools", short `aat`, is the candidate._
- The name has to be decided before 3.0 is built, otherwise everything moves twice.

**Commands**

- One command per task: `add` for a system of your own, `team add` for a team file, `login`, `settings`, `rules`, `migrate`.
- A colleague still needs exactly one command to get started.
- The same help and the same options on every command.
- `login` checks the logon with a single attempt. _Open._

**Settings**

- One folder in the home directory for user settings, team files and the audit log.
- One file format for user settings, config file and team file.
- No configuration is read from the working directory any more; a config file counts only when it is named explicitly.

**Names and spelling**

- One spelling for tool arguments, with the old ones accepted as aliases.
- One prefix scheme for environment variables.
- Tool names stay as they are.

**Rules**

- Written down as a principle: rules without a prefix restrict reading, and everything about changing a system will live under its own block `write`.
- That block is reserved in 3.0 and reported as not supported yet.
- Table contents and free SQL are switched on per system; setting up a system asks once. _Open._
- An older version that meets an unknown rule in a team file locks the systems of that file and asks for an update.

**Traceability**

- The audit log is on by default, local and without contents. _Open._
- Its entries carry a format version, an id per call and the effect of the tool, so that the log can grow into a change journal without a format break.
- Every tool declares its effect: read, leaves a trace, and later execute and write.

**Errors and output**

- Refusals and errors have one fixed shape: what happened, why, what to do, and who can fix it.
- Commands get a new look in the terminal, and plain output without questions when no terminal is attached or an agent calls them.
- One rule for timeouts across all tools.

**Logon**

- The settings reserve a logon method per system; password is the only method in 3.0.

**Transition**

- Old command names, options, variables and arguments keep working through all of 3.x with a notice, and are removed in 4.0.
- `migrate` moves the tool's own files, with a dry run, a backup and a report.
- The documentation gets one page "Migration" with a path from 1.x and a path from 2.x, and a prompt that lets an assistant do the rest.

**Not in 3.0**

- Writing, single sign-on, new tools.
- Any mention of the writing concept in the user documentation.

## 3.x: additions, in this order

Each item is a closed unit and can ship on its own.

1. **Logon without a stored password.**
   First a logon through the browser, which works with whatever single sign-on the browser has; it needs a person again after the session has idled out.
   Then Kerberos, which needs no browser and renews itself, for landscapes that have it set up for HTTP.
   A certificate from a file on demand.
   _Open: the browser logon has to be tried against a real system first._
2. **Help for agents.**
   A section for `AGENTS.md`, first skills, and a pointer to what the documentation site already serves for agents.
3. **More to read.**
   Versions of an object and their differences, transports, runtime errors.
4. **Executing.**
   Running unit tests is its own class, because it runs code in the system; off by default.
5. **A local mirror, read-only.**
   A package as files in a folder under git, so that an agent searches and reads with its own tools.
6. **Reversible writing.**
   Saving without activating, in one release with everything that makes it safe:
   a package allowlist, a dry run that the real call has to match, the change journal with the state before, an overview per session and a revert.
   Each kind of change belongs to a class (reversible, partly reversible, not reversible), and each class has a level (off, propose, ask, allow) with a ceiling that no setting can exceed.
   Only what the revert is tested for counts as reversible.
7. **Activating and transports.**
   Behind a gate of syntax check, ATC and unit tests, and with a confirmation by a person.

Alongside, in no fixed order: evals that measure whether agents choose the right tool, machine-readable output of the commands, structured tool results, the current revision of the MCP specification, the BTP ABAP Environment.

## 4.0: only what needs a large break

- The aliases from 1.x and 2.x are removed.
- A new cut of the tools, if the evals of 3.x show that fewer and broader tools work better.
- A server for a whole team over HTTP as the main way of running it, because several users on one server change the rules model.
- Changed defaults that the experience of 3.x suggests.

## Still to verify

- Whether the ADT interface offers inactive versions, version history and locks in the way reversible writing needs them.
- Whether the browser logon works on the releases in use.
- Which revision of the MCP specification the SDK in use supports when the questions to a person are built.

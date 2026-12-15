# Changelog

All notable changes to this project will be documented in this file.

This project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

Entries up to and including 2.0.0 were written by hand in the
[Keep a Changelog](https://keepachangelog.com/en/1.0.0/) style. From 2.0.0
onwards they are generated from conventional commits by
[changelogen](https://github.com/unjs/changelogen) via `npm run release`, which
is why the style changes further up the file.

## v2.10.0

### 👀 Highlights

2.10 makes the server cheaper for a model to use: the tool list and the answers are shorter, and what a model needs is still there.

- **The tool list costs over a third fewer tokens.** A client sends the list along with every turn of a conversation, whether SAP is asked or not. Measured with Claude models it now takes 3,100 to 3,700 tokens instead of 4,900 to 6,000.
- **Answers are shorter.** `GetPackage` and `SearchObject` list one object per line, `GetTypeInfo` and `GetTransaction` answer in lines of text, and an error is SAP's message, all instead of XML. A package with 1,400 objects used to answer with 257,000 characters; it now takes 3,600.
- **`GetPackage` takes `max_results`**, and its first line names the total and the count per object type however many objects are listed.
- **A refused table names its exceptions.** Where the rules deny a table and except a view over it, the refusal names that view, so a model takes the permitted way instead of giving up.
- **`GetTypeInfo` finds domains.** It asked ADT for a path that does not exist and never returned one. It now describes the domain and the data element where one name is both, and says so where only one of them exists.
- **`GetFunction` no longer needs the function group.** It looks the group up when it is left out, and `SearchObject` names the group of every function module it finds, and the DDL source of a CDS entity that is called differently.
- **An unknown object is an error, never an empty answer.** `GetPackage` answered "no objects" for a package that does not exist, and `GetWhereUsed` "no usages" for an object that does not exist, which reads as leave to delete it. Both now say that the object is not there.
- **`CheckSyntax` checks a class that does not exist yet.** SAP checks a class or interface only where one of that name exists, and answered a new one with an empty report, which the tool read as "no syntax errors". The tool now checks a new one as a local class or interface of a program, which is the same text but for the word `PUBLIC`, and says that it did. Lines and columns stay those of the text passed.
- **A logon page is no longer passed on as a result.** Some systems answer a session they have dropped with a web page and status 200. The server handed that page to the model as source code, or read it as a list without entries. It now logs on again once, and reports the page where that does not help.
- **`GetTransaction`** takes a code in lower case and says that a transaction does not exist, where SAP only spoke of semantic errors.
- **Names are taken as they are meant.** A system may be named in another case, and blanks around the name of an object no longer make it unknown. The rules of a system apply to the name as it is read.
- **The systems are named when a client connects**, so a model does not have to call `ListSystems` before its first read.
- **The documentation shows real calls and answers**, generated from the code against a demo landscape.

### 📊 Measurements

The changes were measured, not guessed.
Three Claude models (Haiku 4.5, Haiku 5.5 and Sonnet 5.5) solved 19 tasks three times each, with 2.9 and with 2.10: 171 runs per version, in Claude Code with no other tool, against a demo system with made-up data.

| | 2.9 | 2.10 |
| --- | --- | --- |
| Runs solved | 165 of 171 | 169 of 171 |
| Tool calls in all runs | 283 | 267 |
| Input tokens per task | 35,000 | 27,600 |
| Seconds per task | 8.9 | 8.3 |

Input tokens count every turn of a task, and with them the client's own prompt of 6,100 to 8,200 tokens, which is the same before and after.
By model the saving is 18 % for Haiku 4.5, 20 % for Haiku 5.5 and 24 % for Sonnet 5.5.

- **Where a model used to need several attempts**, the gain is largest: comparing a class on two systems went from 41,700 to 23,000 tokens and from 27 to 18 calls, and a question about the rows of a table from 41,300 to 23,700 tokens and from 19 to 10 calls.
- **Asked whether an unused class can be deleted, for a class that does not exist**, 4 of 9 runs answered rightly with 2.9 and 8 of 9 with 2.10. With 2.9, three runs called it safe to delete.
- **The two runs 2.10 did not solve**: one model guessed the field names of a table and gave up, and one searched four more times before it said that the class does not exist.

**What an answer costs.** The characters are measured, on objects every SAP system has; the tokens are estimated from them.
The lower figure is for Haiku 4.5, the higher for the Claude 5.5 models, which count more tokens for the same text.

| Answer | Characters, 2.9 → 2.10 | Tokens with 2.9, about | Tokens with 2.10, about |
| --- | --- | --- | --- |
| The tool list, in every turn (measured) | 14,200 → 7,400 | 4,900 to 6,000 | 3,100 to 3,700 |
| `GetPackage`, 1,400 objects | 257,000 → 3,900 | 100,000 to 130,000 | 1,700 to 2,300 |
| `SearchObject`, 16 objects | 4,400 → 1,800 | 1,700 to 2,300 | 750 to 1,050 |
| `GetTypeInfo`, domain and data element | 3,000 → 800 | 1,150 to 1,550 | 350 to 450 |
| `GetTransaction` | 2,000 → 360 | 750 to 1,050 | 150 to 200 |
| `GetWhereUsed`, 100 of 206 usages | 18,100 → 13,600 | 7,700 to 10,500 | 5,800 to 7,900 |
| An object that does not exist | 380 to 590 → 90 | 150 to 300 | 35 to 50 |
| `GetClass`, a small class | 7,500, unchanged | 2,250 to 3,900 | 2,250 to 3,900 |
| `GetTableContents`, 20 rows of a text table | 1,300, unchanged | 650 to 800 | 650 to 800 |

A token is shorter than the usual rule of four characters suggests.
Counted on answers of the demo system, one token is 3.3 characters of ABAP source, 2.4 of a list of objects and 2.0 of table rows for Haiku 4.5, and 1.9, 1.7 and 1.6 for the Claude 5.5 models.
Source text and table rows are passed on as SAP returns them, so what they cost is decided by what is asked for: `max_rows`, `max_results` and a query that names its fields.

### ⚠️ Heads-up

No tool and no argument is renamed. What changes is the text some tools return, which matters to anything that reads it by program rather than by model:

- **`GetPackage`** returns lines of text instead of JSON, without the ADT address of each object, and stops at 100 objects unless `max_results` asks for more, up to 1000.
- **`SearchObject`** returns lines of text instead of XML.
- **Errors from SAP** are one line with the message and its type instead of the exception XML.
- **`GetTypeInfo` and `GetTransaction`** return lines of text instead of XML. The lines hold every field SAP returns that is filled, who is responsible for the object and who changed it last; the navigation links are left out.
- **`GetTypeInfo`** describes both for a name that is both a domain and a data element. It used to return the data element alone.
- **`GetWhereUsed`** shows the place of a usage as a path below `/sap/bc/adt/` with names decoded, and names the kind of a usage only where it is not a direct one in productive code. Its first line no longer says how many grouping nodes were left out.
- **`GetPackage` and `GetWhereUsed`** answer with an error for an object that does not exist, where they answered with an empty result. Each asks SAP once more for that, and only where the result is empty.
- **`CheckSyntax`** answers a class or interface that does not exist with a line saying how it was checked, followed by what the check found. It used to answer "No syntax errors or warnings found." without a check.
- **`GetTableContents` and `ExecuteQuery`** say "1 row" for a single aggregate, where they said "1 of 253 rows".
- **`SearchObject`** refuses an empty query, which used to list arbitrary objects.
- **An answer of SAP without content** is an error for every tool but those that return source text, which say that the source is empty. It used to come back as an empty text.
- **Tool descriptions** are shorter, and the explanations they held are in the documentation.
- **The names of the configured systems** are sent to the client when it connects, where there are at most 20. A model therefore sees them in every conversation, not only after `ListSystems`.

### ✅ Upgrading

Run the install command again:

```bash
npm install -g @janfr/mcp-abap-adt
```

On Windows, quit your MCP clients first: a running server keeps a file open that the update has to replace.

### 👉 Changelog

[compare changes](https://github.com/janfrl/mcp-abap-adt/compare/v2.9.0...v2.10.0)

### 🚀 Features

- **rules:** Name the exceptions when a table is refused ([dd075b0](https://github.com/janfrl/mcp-abap-adt/commit/dd075b0))
- **tools:** Describe types in text and find a module's function group ([9af8614](https://github.com/janfrl/mcp-abap-adt/commit/9af8614))
- **tools:** Name the DDL source in a search, who answers for a type, and how to limit rows ([27940d7](https://github.com/janfrl/mcp-abap-adt/commit/27940d7))
- **tools:** Check a class that does not exist yet ([2e64b64](https://github.com/janfrl/mcp-abap-adt/commit/2e64b64))

### ⚡ Performance

- Shorten the tool definitions and name the systems once ([e24a114](https://github.com/janfrl/mcp-abap-adt/commit/e24a114))
- Drop from the tool list what tells a model nothing ([9ce5b42](https://github.com/janfrl/mcp-abap-adt/commit/9ce5b42))
- Shorten what the tools answer ([4f88fd4](https://github.com/janfrl/mcp-abap-adt/commit/4f88fd4))

### 🩹 Fixes

- **tools:** Let GetTypeInfo find domains ([30951f6](https://github.com/janfrl/mcp-abap-adt/commit/30951f6))
- **tools:** Keep a model from asking for a whole list to count it ([5aaecd5](https://github.com/janfrl/mcp-abap-adt/commit/5aaecd5))
- **tools:** Leave the grouping nodes out of a where-used answer that has usages ([8289808](https://github.com/janfrl/mcp-abap-adt/commit/8289808))
- **tools:** Tell an unknown object from an empty answer ([32da1c2](https://github.com/janfrl/mcp-abap-adt/commit/32da1c2))
- Never word a failure as a result ([8354062](https://github.com/janfrl/mcp-abap-adt/commit/8354062))
- Take a system name in another case, and trim names before the rules see them ([7be56b4](https://github.com/janfrl/mcp-abap-adt/commit/7be56b4))
- **tools:** Say "1 row" for a single aggregate, and count every type of a package ([d4f54ef](https://github.com/janfrl/mcp-abap-adt/commit/d4f54ef))
- **tools:** Word what the check of a new class leaves out without calling the text unchanged ([171e53f](https://github.com/janfrl/mcp-abap-adt/commit/171e53f))

### 📖 Documentation

- Show the generated examples on the pages ([4542c9b](https://github.com/janfrl/mcp-abap-adt/commit/4542c9b))
- Say what the answers of the tools look like ([53b4cca](https://github.com/janfrl/mcp-abap-adt/commit/53b4cca))
- Write the notes of the next release ([34ff978](https://github.com/janfrl/mcp-abap-adt/commit/34ff978))
- Add what the systematic test found to the release notes ([93448fc](https://github.com/janfrl/mcp-abap-adt/commit/93448fc))
- Say which tests keep a tool from going untested, and add to the release notes ([d329e3b](https://github.com/janfrl/mcp-abap-adt/commit/d329e3b))
- Add the syntax check of new classes to the release notes ([811365c](https://github.com/janfrl/mcp-abap-adt/commit/811365c))
- Add measurements to the release notes ([0ccf6bb](https://github.com/janfrl/mcp-abap-adt/commit/0ccf6bb))

### ❤️ Contributors

- Jan Fröhlich ([@janfrl](https://github.com/janfrl))

## v2.9.0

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

[compare changes](https://github.com/janfrl/mcp-abap-adt/compare/v2.8.0...v2.9.0)

### 🚀 Features

- Add timeoutMs to GetTableContents, GetWhereUsed and GetAtcFindings ([47b17cb](https://github.com/janfrl/mcp-abap-adt/commit/47b17cb))
- Restrict tools, tables and ATC variants per system, role and team file ([746b655](https://github.com/janfrl/mcp-abap-adt/commit/746b655))
- Deny tables behind views, hide or allow fields and cap rows per call ([7d79960](https://github.com/janfrl/mcp-abap-adt/commit/7d79960))

### 🩹 Fixes

- Close the gaps a review found in the data rules ([b6afd09](https://github.com/janfrl/mcp-abap-adt/commit/b6afd09))
- **cli:** Send a GitHub token to GitHub hosts only when fetching a team file ([f79e9a3](https://github.com/janfrl/mcp-abap-adt/commit/f79e9a3))
- Name every tool that takes timeoutMs in the timeout message ([c882a1b](https://github.com/janfrl/mcp-abap-adt/commit/c882a1b))
- **config:** Read the .env of the working directory before the environment ([046c868](https://github.com/janfrl/mcp-abap-adt/commit/046c868))
- Switch tracing off for MCP_ABAP_ADT_DEBUG=0 or false ([f8f204b](https://github.com/janfrl/mcp-abap-adt/commit/f8f204b))
- Describe every tool with a short first sentence of what it returns ([a520334](https://github.com/janfrl/mcp-abap-adt/commit/a520334))
- **cli:** Name both ways of setup in the command list ([b24bf2c](https://github.com/janfrl/mcp-abap-adt/commit/b24bf2c))
- **cli:** Word the team files and the audit log alike in config and policy ([3e7d91a](https://github.com/janfrl/mcp-abap-adt/commit/3e7d91a))
- **config:** Name the config file that could not be read ([ad2b5b7](https://github.com/janfrl/mcp-abap-adt/commit/ad2b5b7))
- Read a where-used answer whatever prefix its namespace has ([6ad792a](https://github.com/janfrl/mcp-abap-adt/commit/6ad792a))

### 📖 Documentation

- Say to quit the MCP clients before updating on Windows ([dbaa771](https://github.com/janfrl/mcp-abap-adt/commit/dbaa771))
- Add our copyright line and credit the original author in one place ([7aa7eab](https://github.com/janfrl/mcp-abap-adt/commit/7aa7eab))
- Shorten the README and split the documentation into one page per topic ([807b1a8](https://github.com/janfrl/mcp-abap-adt/commit/807b1a8))
- Rebuild the landing page of the documentation site ([b19a5f2](https://github.com/janfrl/mcp-abap-adt/commit/b19a5f2))
- Give the site a grey light page and readable accent and code colours ([48ec200](https://github.com/janfrl/mcp-abap-adt/commit/48ec200))
- Fix small errors found in a review of the documentation ([2e63aee](https://github.com/janfrl/mcp-abap-adt/commit/2e63aee))
- Give team files a page of their own ([184c02e](https://github.com/janfrl/mcp-abap-adt/commit/184c02e))
- Generate the table of tools from the server ([4c176df](https://github.com/janfrl/mcp-abap-adt/commit/4c176df))
- Fold the debugging page into troubleshooting and contributing ([05cba4f](https://github.com/janfrl/mcp-abap-adt/commit/05cba4f))
- Rework the getting started pages ([f0a10c2](https://github.com/janfrl/mcp-abap-adt/commit/f0a10c2))
- Rework the configuration pages ([3a7981e](https://github.com/janfrl/mcp-abap-adt/commit/3a7981e))
- Rework the reference pages ([728442f](https://github.com/janfrl/mcp-abap-adt/commit/728442f))
- Describe what the tools change instead of calling the server read-only ([9b0eeed](https://github.com/janfrl/mcp-abap-adt/commit/9b0eeed))
- Move the security model into getting started ([beafeb8](https://github.com/janfrl/mcp-abap-adt/commit/beafeb8))
- Add a roadmap for 2.9, 3.0 and 3.x ([1837bea](https://github.com/janfrl/mcp-abap-adt/commit/1837bea))
- Say that the audit log leaves ListSystems out ([073d881](https://github.com/janfrl/mcp-abap-adt/commit/073d881))

### 📦 Build

- Switch from npm to pnpm 12 ([d1816be](https://github.com/janfrl/mcp-abap-adt/commit/d1816be))
- Update dependencies and pnpm ([a025376](https://github.com/janfrl/mcp-abap-adt/commit/a025376))
- **deps:** Update c12 to 4.0.0-rc.4 ([4c9e22f](https://github.com/janfrl/mcp-abap-adt/commit/4c9e22f))
- Add a Docus site for the documentation ([e3a749b](https://github.com/janfrl/mcp-abap-adt/commit/e3a749b))
- Add docs scripts to the root package.json and give the site a local URL ([598c051](https://github.com/janfrl/mcp-abap-adt/commit/598c051))
- Start the documentation site with pnpm run docs ([1fc71ab](https://github.com/janfrl/mcp-abap-adt/commit/1fc71ab))
- Open a release's changelog section with hand-written notes ([2edc623](https://github.com/janfrl/mcp-abap-adt/commit/2edc623))

### 🏡 Chore

- Remove the Dockerfile ([8d557f8](https://github.com/janfrl/mcp-abap-adt/commit/8d557f8))
- List MCP_ABAP_ADT_SOURCES in the registry manifest ([3d43811](https://github.com/janfrl/mcp-abap-adt/commit/3d43811))

### ❤️ Contributors

- Jan Fröhlich ([@janfrl](https://github.com/janfrl))

## v2.8.0

[compare changes](https://github.com/janfrl/mcp-abap-adt/compare/v2.7.0...v2.8.0)

### 🚀 Features

- **cli:** Show and change the whole configuration with `config` ([fb4c1c7](https://github.com/janfrl/mcp-abap-adt/commit/fb4c1c7))
- **cli:** Accept -v and -h as short forms of --version and --help ([d9226a8](https://github.com/janfrl/mcp-abap-adt/commit/d9226a8))

### 🩹 Fixes

- **build:** Sync the lockfile's version in the release commit too ([b0c3662](https://github.com/janfrl/mcp-abap-adt/commit/b0c3662))
- **cli:** Say when remove only dropped an override of an imported system ([c759d47](https://github.com/janfrl/mcp-abap-adt/commit/c759d47))
- **cli:** Name the layer that overrides a setting, and suggest a mistyped one ([c6d6ff5](https://github.com/janfrl/mcp-abap-adt/commit/c6d6ff5))
- **cli:** Point messages at the commands, and drop the dead old-Node advice ([5b5af7b](https://github.com/janfrl/mcp-abap-adt/commit/5b5af7b))
- **cli:** Let remove point at the config command to stop the Fiori import ([e36005b](https://github.com/janfrl/mcp-abap-adt/commit/e36005b))

### 📖 Documentation

- Update with the install command, which always takes the newest version ([291b29e](https://github.com/janfrl/mcp-abap-adt/commit/291b29e))
- Trim the example config to the settings people copy ([90cd6bd](https://github.com/janfrl/mcp-abap-adt/commit/90cd6bd))
- Bring the documentation up to the current commands and versions ([6df7c8c](https://github.com/janfrl/mcp-abap-adt/commit/6df7c8c))

### 📦 Build

- Run every CI gate locally with npm run check ([e69b1b2](https://github.com/janfrl/mcp-abap-adt/commit/e69b1b2))

### ❤️ Contributors

- Jan Fröhlich ([@janfrl](https://github.com/janfrl))

## v2.7.0

[compare changes](https://github.com/janfrl/mcp-abap-adt/compare/v2.6.0...v2.7.0)

### 🚀 Features

- **cli:** Add and remove one system without touching JSON or the rc file ([45b085e](https://github.com/janfrl/mcp-abap-adt/commit/45b085e))
- **cli:** Set the default system, and print the version, from the command line ([2b23ccc](https://github.com/janfrl/mcp-abap-adt/commit/2b23ccc))

### 🩹 Fixes

- **cli:** Refuse an unknown command instead of silently starting the server ([1fe7c75](https://github.com/janfrl/mcp-abap-adt/commit/1fe7c75))
- **cli:** Show the help for a bare command in a terminal instead of waiting ([d0e49fd](https://github.com/janfrl/mcp-abap-adt/commit/d0e49fd))
- **cli:** Report Ctrl+C in a prompt as a cancel, not a fatal error ([8ce9dba](https://github.com/janfrl/mcp-abap-adt/commit/8ce9dba))

### 📖 Documentation

- **cli:** Cut the help down to the commands and a few words each ([c12d472](https://github.com/janfrl/mcp-abap-adt/commit/c12d472))

### 📦 Build

- Inspect the package before it is published ([466a53c](https://github.com/janfrl/mcp-abap-adt/commit/466a53c))
- **deps:** Update the dependencies, and state the Node version undici needs ([fa4a0ce](https://github.com/janfrl/mcp-abap-adt/commit/fa4a0ce))

### ❤️ Contributors

- Jan Fröhlich ([@janfrl](https://github.com/janfrl))

## v2.6.0

[compare changes](https://github.com/janfrl/mcp-abap-adt/compare/v2.5.0...v2.6.0)

### 🚀 Features

- **cli:** Let setup --from read the team list from an https URL ([9e53f3d](https://github.com/janfrl/mcp-abap-adt/commit/9e53f3d))
- **cli:** Let setup read the systems JSON pasted into the terminal ([7345d4f](https://github.com/janfrl/mcp-abap-adt/commit/7345d4f))

### ❤️ Contributors

- Jan Fröhlich ([@janfrl](https://github.com/janfrl))

## v2.5.0

[compare changes](https://github.com/janfrl/mcp-abap-adt/compare/v2.4.0...v2.5.0)

### 🚀 Features

- **connection:** Log ADT calls and session replacements ([d1dfcaf](https://github.com/janfrl/mcp-abap-adt/commit/d1dfcaf))
- **server:** Send diagnostics to the client, not only to stderr ([8ecb4b6](https://github.com/janfrl/mcp-abap-adt/commit/8ecb4b6))
- **cli:** Store one password for many systems ([dceb1f7](https://github.com/janfrl/mcp-abap-adt/commit/dceb1f7))
- **cli:** Add a doctor command ([e00db0e](https://github.com/janfrl/mcp-abap-adt/commit/e00db0e))
- **cli:** Add setup --from for shared team configuration ([5eb497f](https://github.com/janfrl/mcp-abap-adt/commit/5eb497f))
- Trust what the operating system trusts, without an env-block entry ([2483fc1](https://github.com/janfrl/mcp-abap-adt/commit/2483fc1))
- **config:** Give every request a minute rather than thirty seconds ([ae49502](https://github.com/janfrl/mcp-abap-adt/commit/ae49502))
- Add GetWhereUsed for usage references (UC2) ([a3639f4](https://github.com/janfrl/mcp-abap-adt/commit/a3639f4))
- Add GetSystemInfo for release and component versions ([45eab46](https://github.com/janfrl/mcp-abap-adt/commit/45eab46))
- Add CheckSyntax for non-activating syntax checks (UC9) ([3ef9dea](https://github.com/janfrl/mcp-abap-adt/commit/3ef9dea))
- Add GetAtcFindings for ATC findings (UC7) ([85bcf5a](https://github.com/janfrl/mcp-abap-adt/commit/85bcf5a))
- **server:** Annotate every tool's effect, and bound SearchObject ([38fce29](https://github.com/janfrl/mcp-abap-adt/commit/38fce29))

### 🩹 Fixes

- **cli:** Tell doctor's TLS failures apart, and name the one setting that fixes them ([97a3cf9](https://github.com/janfrl/mcp-abap-adt/commit/97a3cf9))
- **cli:** Stop decorating healthy systems with a status that reads like an error ([a752bb5](https://github.com/janfrl/mcp-abap-adt/commit/a752bb5))
- **cli:** Default the bulk write confirmation to yes ([1fcd8e9](https://github.com/janfrl/mcp-abap-adt/commit/1fcd8e9))
- **connection:** Load the OS trust store where connections are born ([7167113](https://github.com/janfrl/mcp-abap-adt/commit/7167113))
- **lib:** Keep NODE_EXTRA_CA_CERTS when loading the OS trust store ([626ed94](https://github.com/janfrl/mcp-abap-adt/commit/626ed94))
- **cli:** Rebuild doctor's TLS diagnosis on structure instead of display text ([7d7d37e](https://github.com/janfrl/mcp-abap-adt/commit/7d7d37e))
- **cli:** Make the credential prompts safe for pipes and mixed landscapes ([2c7753f](https://github.com/janfrl/mcp-abap-adt/commit/2c7753f))
- **cli:** Stop setup from writing what the rc file cannot carry ([3c99be5](https://github.com/janfrl/mcp-abap-adt/commit/3c99be5))
- **lib:** Load the trust store after the configuration, and read the skip strictly ([139e290](https://github.com/janfrl/mcp-abap-adt/commit/139e290))
- **cli:** Write the team file's own words into the rc file, not the schema's ([8a1e3f4](https://github.com/janfrl/mcp-abap-adt/commit/8a1e3f4))
- **connection:** Tell a timed-out user how long the budget was and where to raise it ([fa2df92](https://github.com/janfrl/mcp-abap-adt/commit/fa2df92))
- Raise the CVERS row limit so a system with many add-ons is not cut ([36e9377](https://github.com/janfrl/mcp-abap-adt/commit/36e9377))
- List only real usages in GetWhereUsed, and cap the list ([59acaa2](https://github.com/janfrl/mcp-abap-adt/commit/59acaa2))
- **atc:** Refuse check variants the system does not offer ([860c7a8](https://github.com/janfrl/mcp-abap-adt/commit/860c7a8))
- **atc:** Use the configured timeout instead of a floor of its own ([8ab6ffb](https://github.com/janfrl/mcp-abap-adt/commit/8ab6ffb))
- **cli:** Run main() when started through the bin symlink npm installs ([2517cba](https://github.com/janfrl/mcp-abap-adt/commit/2517cba))
- **handlers:** Let CheckSyntax refuse an answer it cannot read ([9bcf241](https://github.com/janfrl/mcp-abap-adt/commit/9bcf241))
- **cli:** Let setup store credentials for the connection that is really used ([2d11071](https://github.com/janfrl/mcp-abap-adt/commit/2d11071))
- **cli:** Make doctor count a missing credential source as a finding ([d1346e4](https://github.com/janfrl/mcp-abap-adt/commit/d1346e4))
- **config:** Refuse credentials inside a url, and warn about plain http ([acdcd73](https://github.com/janfrl/mcp-abap-adt/commit/acdcd73))
- **config:** Warn about plain http on every configuration route ([bae5167](https://github.com/janfrl/mcp-abap-adt/commit/bae5167))
- **server:** Annotate ListSystems like the other read-only tools ([f33c945](https://github.com/janfrl/mcp-abap-adt/commit/f33c945))

### 💅 Refactors

- Share asArray and the URI-fragment parser ([806f729](https://github.com/janfrl/mcp-abap-adt/commit/806f729))
- **server:** Name the two annotation sets instead of passing a boolean ([e137b25](https://github.com/janfrl/mcp-abap-adt/commit/e137b25))

### 📖 Documentation

- Document store-credentials --all, doctor, and setup --from ([b10f9e0](https://github.com/janfrl/mcp-abap-adt/commit/b10f9e0))
- Teach allowSelfSigned as the last resort it is ([2c5d057](https://github.com/janfrl/mcp-abap-adt/commit/2c5d057))
- Bring server.json back in step, and document --username ([a15dc83](https://github.com/janfrl/mcp-abap-adt/commit/a15dc83))
- Align README and server.json with the reviewed behaviour ([abedf8e](https://github.com/janfrl/mcp-abap-adt/commit/abedf8e))
- Explain the timeout knobs where the error lands, and the npx pinning trade-off ([847845d](https://github.com/janfrl/mcp-abap-adt/commit/847845d))
- Recommend the global install for permanent setups ([e00403d](https://github.com/janfrl/mcp-abap-adt/commit/e00403d))
- Present both install routes as an update-policy choice ([d9ab053](https://github.com/janfrl/mcp-abap-adt/commit/d9ab053))
- Move the deep dives to docs/, keep the README at user altitude ([1488093](https://github.com/janfrl/mcp-abap-adt/commit/1488093))
- Move the migration guide into docs/ ([61b29e4](https://github.com/janfrl/mcp-abap-adt/commit/61b29e4))
- Name the read-only POST tools in the security model ([f41c4be](https://github.com/janfrl/mcp-abap-adt/commit/f41c4be))
- Describe CheckSyntax by what it actually does ([0e7e0d5](https://github.com/janfrl/mcp-abap-adt/commit/0e7e0d5))
- Document the three tools from the first cycle ([eda75d4](https://github.com/janfrl/mcp-abap-adt/commit/eda75d4))
- **atc:** Give the worklist its real lifetime, trim the README ([263cc30](https://github.com/janfrl/mcp-abap-adt/commit/263cc30))
- **atc:** Give the worklist its real lifetime in the README too ([4ab1774](https://github.com/janfrl/mcp-abap-adt/commit/4ab1774))
- Use neutral example names instead of internal system ids ([ca80ddd](https://github.com/janfrl/mcp-abap-adt/commit/ca80ddd))
- Lead the README with a quick start, and move the deep dives to docs/ ([65a141e](https://github.com/janfrl/mcp-abap-adt/commit/65a141e))
- Onboard through setup --from alone, and drop the absolute claims ([91a7a09](https://github.com/janfrl/mcp-abap-adt/commit/91a7a09))
- **security:** Say verification is on by default, not always on ([d7aad08](https://github.com/janfrl/mcp-abap-adt/commit/d7aad08))
- Say where the systems file may live, and show a real path ([64b8124](https://github.com/janfrl/mcp-abap-adt/commit/64b8124))

### 📦 Build

- Sync server.json into the release commit automatically ([e11af4b](https://github.com/janfrl/mcp-abap-adt/commit/e11af4b))
- **deps:** Take the non-breaking audit fixes ([7d8ba85](https://github.com/janfrl/mcp-abap-adt/commit/7d8ba85))

### 🏡 Chore

- Bump server.json for the 2.5.0 release ([301200a](https://github.com/janfrl/mcp-abap-adt/commit/301200a))
- Bump server.json for the 2.5.0 release" ([2e1bef2](https://github.com/janfrl/mcp-abap-adt/commit/2e1bef2))

### ❤️ Contributors

- Jan Fröhlich ([@janfrl](https://github.com/janfrl))
- Elias-Bechtle <elias.moegerle@bechtle.com>

## v2.4.0

[compare changes](https://github.com/janfrl/mcp-abap-adt/compare/v2.3.0...v2.4.0)

### 🚀 Features

- **build:** Ship type declarations ([bddac82](https://github.com/janfrl/mcp-abap-adt/commit/bddac82))
- **server:** Give ExecuteQuery a per-call time budget ([d7558ab](https://github.com/janfrl/mcp-abap-adt/commit/d7558ab))
- **lib:** Report the database execution time with each query result ([6d0fe0c](https://github.com/janfrl/mcp-abap-adt/commit/6d0fe0c))

### 🩹 Fixes

- **connection:** Recover when SAP invalidates the security session ([5a47d59](https://github.com/janfrl/mcp-abap-adt/commit/5a47d59))
- **connection:** Reduce SAP's HTML answer pages to one line ([6ecdea9](https://github.com/janfrl/mcp-abap-adt/commit/6ecdea9))
- **connection:** Name the real cause when the CSRF prime fails ([8576afc](https://github.com/janfrl/mcp-abap-adt/commit/8576afc))
- **connection:** Re-read credentials after a 401, so a rotated password heals ([2fdc5d7](https://github.com/janfrl/mcp-abap-adt/commit/2fdc5d7))

### 📖 Documentation

- Split migration and contributing out, lead section 3 with a chooser ([988cf98](https://github.com/janfrl/mcp-abap-adt/commit/988cf98))
- Describe the session recovery and the ExecuteQuery time budget ([2520cf3](https://github.com/janfrl/mcp-abap-adt/commit/2520cf3))
- **connection:** Record that the 401 session path is system-dependent ([227d515](https://github.com/janfrl/mcp-abap-adt/commit/227d515))

### ❤️ Contributors

- Jan Fröhlich ([@janfrl](https://github.com/janfrl))

## v2.3.0

[compare changes](https://github.com/janfrl/mcp-abap-adt/compare/v2.2.0...v2.3.0)

### 🚀 Features

- **config:** Name the unused Fiori systems when nothing is configured ([4810cb4](https://github.com/janfrl/mcp-abap-adt/commit/4810cb4))

### 📖 Documentation

- Tell readers to use --scope user, and point at the rc file ([8bd7ffe](https://github.com/janfrl/mcp-abap-adt/commit/8bd7ffe))
- Trim the note on Claude Code's server scopes ([04d06fc](https://github.com/janfrl/mcp-abap-adt/commit/04d06fc))
- Lead the client examples with the keychain, not a plaintext password ([07977fb](https://github.com/janfrl/mcp-abap-adt/commit/07977fb))

### ❤️ Contributors

- Jan Fröhlich ([@janfrl](https://github.com/janfrl))

## v2.2.0

[compare changes](https://github.com/janfrl/mcp-abap-adt/compare/v2.1.0...v2.2.0)

### 🚀 Features

- **config:** Configure everything without a file ([71118bf](https://github.com/janfrl/mcp-abap-adt/commit/71118bf))
- **config:** Accept a client that an rc file coerced into a number ([324674f](https://github.com/janfrl/mcp-abap-adt/commit/324674f))

### 🩹 Fixes

- **cli:** Report a malformed --config-json through ListSystems ([643325a](https://github.com/janfrl/mcp-abap-adt/commit/643325a))

### 💅 Refactors

- **config:** Let c12 apply the command line and environment layer ([3aff262](https://github.com/janfrl/mcp-abap-adt/commit/3aff262))

### 📖 Documentation

- Fix three stale or misplaced passages ([34ce1c4](https://github.com/janfrl/mcp-abap-adt/commit/34ce1c4))

### ❤️ Contributors

- Jan Fröhlich ([@janfrl](https://github.com/janfrl))

## v2.1.0

[compare changes](https://github.com/janfrl/mcp-abap-adt/compare/v2.0.0...v2.1.0)

### 🚀 Features

- **lib:** Parse and compact the ADT data preview payload ([59adda2](https://github.com/janfrl/mcp-abap-adt/commit/59adda2))
- **config:** Add allowFreeSql, on by default ([2742e01](https://github.com/janfrl/mcp-abap-adt/commit/2742e01))
- **server:** Add ExecuteQuery and return table data as CSV ([db1e1af](https://github.com/janfrl/mcp-abap-adt/commit/db1e1af))

### 🩹 Fixes

- **lib:** Treat a missing totalRows as unknown rather than zero ([975aca4](https://github.com/janfrl/mcp-abap-adt/commit/975aca4))
- **lib:** State the row total only when rows were actually withheld ([3019946](https://github.com/janfrl/mcp-abap-adt/commit/3019946))

### 📖 Documentation

- Correct where the config file is looked up ([737cb46](https://github.com/janfrl/mcp-abap-adt/commit/737cb46))
- Document ExecuteQuery, the CSV output and allowFreeSql ([ffdc1a0](https://github.com/janfrl/mcp-abap-adt/commit/ffdc1a0))

### ❤️ Contributors

- Jan Fröhlich ([@janfrl](https://github.com/janfrl))

## [2.0.0] - 2026-08-06

First release of the [janfrl](https://github.com/janfrl/mcp-abap-adt) fork,
published as `@janfr/mcp-abap-adt`.

### Added
- Support for several SAP systems at once. Systems are named in a config file
  (`mcp-abap-adt.config.{jsonc,yaml,ts,...}`) found in the working directory or
  given explicitly via `--config` or `MCP_ABAP_ADT_CONFIG`, and every tool takes
  an optional `system` argument.
- `ListSystems` tool reporting the configured systems, the default one and any
  configuration problems, without exposing credentials.
- Credentials from the OS keychain, using the same entries as the SAP Fiori
  tools VS Code extension, plus `passwordEnv` for environment references.
- `importFioriSystems` adopts systems already saved in SAP Fiori tools,
  including their stored passwords. A config entry with the same name overrides
  individual settings on an imported system instead of replacing it, so
  allowing a certificate does not mean repeating its url and client.
- `ListSystems` reports each system's `origin` (`config-file`, `fiori-tools` or
  `environment`), which is where a change has to be made.
- `SAP_ALLOW_SELF_SIGNED` mirrors the `allowSelfSigned` config key in name and
  polarity. `TLS_REJECT_UNAUTHORIZED` still works as a deprecated alias and
  warns; it was inverted and looked like Node's own variable without being it.
- `store-credentials` subcommand for writing a password to the OS keychain
  without VS Code.
- Per-system `allowSelfSigned`, `timeoutMs` and `language` settings.
- GitHub Actions CI building and testing on Node 22 and 24, on Linux and
  Windows, with oxlint (including type-aware rules) and an oxfmt format check.
- `npm run typecheck` covers the tests as well, which the build config excludes
  and vitest only transpiles.

### Changed
- Tools are registered through `McpServer.registerTool` with zod schemas,
  replacing the hand-maintained JSON schemas and dispatch switch.
- HTTP goes through ofetch on undici instead of axios; configuration loading
  uses c12 instead of dotenv; tests run on vitest instead of jest.
- Connection state (CSRF token, cookies, credentials, TLS policy) is per
  system rather than module-global, so two systems cannot corrupt each other's
  session.
- The server starts even when the configuration is broken and explains the
  problem through `ListSystems`, instead of exiting before the MCP handshake.
- The advertised server version comes from package.json instead of a hardcoded
  `0.1.0`.

### Fixed
- `SAP_LANGUAGE` and `TLS_REJECT_UNAUTHORIZED` are honoured. Both were
  documented but read nowhere.
- `GetPackage` no longer encodes the package name twice, which broke
  namespaced packages such as `/DMO/FLIGHT`.
- Cookies are echoed as `name=value` pairs instead of whole `Set-Cookie`
  strings including their attributes.

### Removed
- axios, dotenv, jest and ts-jest. Build tooling moved out of `dependencies`,
  where it was being installed at runtime.

### Breaking
- Requires Node.js 22 or newer, and the package is ESM-only.
- TLS certificates are verified. Earlier versions disabled verification
  unconditionally; systems with self-signed certificates now need
  `allowSelfSigned` or `TLS_REJECT_UNAUTHORIZED=0`.
- Handler functions take a connection as their first argument.

## [1.1.0] - 2025-02-19

### Added
- New `GetTransaction` tool to retrieve ABAP transaction details.
  - Allows fetching transaction details using the ADT endpoint `/sap/bc/adt/repository/informationsystem/objectproperties/values`.
  - Added documentation in README.md.

## [0.1.2] - 2025-02-18

### Changed
- Added Jest Test Script `index.test.ts` available through `npm test`
- Enhanced `makeAdtRequest` method to support:
  - Custom headers through an optional parameter
  - Query parameters through an optional `params` parameter
- Improved `handleGetPackage` method to use ADT's nodeContent API
  - Now uses POST request with proper XML payload
  - Added specific content type headers for nodeContent endpoint
  - Added filtering to return only objects with URI 
- Improved CSRF token handling in utils.ts
  - Added automatic CSRF token fetching for POST/PUT requests
  - Enhanced token extraction to work with error responses
  - Added cookie management for better session handling
  - Implemented singleton axios instance for consistent state
  - Added proper cleanup for test environments

## [0.1.1] - 2025-02-13

### Added
- New `GetInterface` tool to retrieve ABAP interface source code
  - Allows fetching source code of ABAP interfaces using the ADT endpoint `/sap/bc/adt/oo/interfaces/`
  - Similar functionality to GetClass but for interfaces
  - Added documentation in README.md

## [0.1.0] - Initial Release

### Added
- Initial release of the MCP ABAP ADT server
- Basic ABAP object retrieval functionality
- Support for programs, classes, function modules, and more
- Documentation and setup instructions

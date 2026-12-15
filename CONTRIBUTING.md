# Contributing

The repository uses pnpm (the version is pinned in `packageManager`); people who install the server keep using npm. pnpm refuses packages published less than a day ago, so a dependency update installs the day after it is made.

```bash
pnpm install
pnpm run check        # everything CI runs: build, tests, typecheck, lint, format, package check
pnpm run build        # compile to dist/
pnpm test             # unit tests, no SAP system needed
pnpm run typecheck
pnpm run lint         # oxlint, including type-aware rules
pnpm run lint:fix
pnpm run fmt          # oxfmt; fmt:check verifies without writing
pnpm run inspect      # build, then the MCP Inspector web UI
pnpm run inspect:cli  # same without a browser
```

## Driving the server with the MCP Inspector

`pnpm run inspect` builds and opens the web UI of the [MCP Inspector](https://github.com/modelcontextprotocol/inspector) against the built server; its log pane shows the trace lines of `MCP_ABAP_ADT_DEBUG`. `pnpm run inspect:cli` does the same without a browser:

```bash
pnpm run inspect:cli -- --method tools/list
pnpm run inspect:cli -- --method tools/call --tool-name ListSystems
pnpm run inspect:cli -- --method tools/call --tool-name GetProgram --tool-arg program_name=RSABAPPROGRAM
```

Both read the config file from the working directory, so run them from the repository root. The Inspector starts the server the way an MCP client does, with the same reduced set of environment variables, so what fails in a client fails here too. Variables are passed the way a client passes them:

```bash
pnpm run inspect:cli -- -e SAP_DEFAULT_SYSTEM=dev --method tools/call --tool-name GetProgram --tool-arg program_name=RSABAPPROGRAM
```

## Documentation

The pages live in `docs/content` as Markdown for the site, which can use its components. The folders and their numeric prefixes give the order, a page carries `title` and `description` in its front matter instead of a first-level heading, and pages link to each other by relative path.

The table of tools on the tools page is generated: `tests/unit/docs.test.ts` writes `docs/app/data/tools.json` from the tools the server offers, and fails when the file no longer matches them. After changing a tool, `pnpm test -u` writes it again. The same test file compares the settings and command line references and the Node.js version in the docs with the code, so a change there fails the tests until the page follows.

### Examples

What the pages show of the server's answers and of the terminal output is generated too. `tests/demo/generate.ts` runs the commands and the tools against a demo landscape of three systems, with the rules, the configuration loader and the audit log that ship. Only what a machine and a network would supply is stood in for: the SAP systems, the OS keychain, the terminal, the home directory and the clock. `tests/unit/examples.test.ts` compares the result with the files in `docs/examples` and with `docs/app/data/examples.json`, and fails with the difference when a file no longer matches. So a change in an answer or in the wording of a command shows up as a diff of those files:

```bash
pnpm run examples   # write the examples again, then commit them with the change
```

- **The demo landscape** is `tests/demo/system`: the team file `sap-systems.jsonc`, and what the systems answer as one file per ADT resource, under `all` or under the name of one system. Tables under `datapreview` are JSON, and a small SELECT reader in `tests/demo/sql.ts` answers the queries of the tools and of the rules from them. All of it is invented; nothing in it comes from a real system.
- **The scenarios** are `tests/demo/scenarios.ts`: the commands and the tool calls, in the order they run. A new one needs an entry there and, where a system is asked something new, a file with the answer. A request the landscape has no answer to fails the test.
- **A page shows an example** by a link to its file, alone on a line: `[Example: the rules in effect](../../examples/policy.md)`. GitHub renders the link, and the site puts the code blocks of the file in its place when it is built; `#2` after the file name takes the second block only. Not every example is on a page: all of them are the record of what the server does.
- **The landing page** takes the tool calls in its chat and the lines of its audit log from `docs/app/data/examples.json`; `index.md` names the examples and picks the lines.

The dev server of the site reads the examples when it starts, so start it again after writing them.

`docs/` is also a [Docus](https://docus.dev) site built from the same files; `docs/nuxt.config.ts` turns the relative links into the site's routes and puts the examples into the pages. It is a project of its own with its own lockfile, so installing the server never installs Nuxt, nothing of it is part of the npm package, and `pnpm run check` reads its pages without building it.

```bash
pnpm run docs         # install what the site needs, then the dev server at http://localhost:3000
pnpm run docs:build   # the production build, as a host runs it
```

Both run from the repository root. Inside `docs/` the scripts are `dev`, `build` and `generate`, the last one for a fully static site in `docs/.output/public`.

The landing page is `docs/content/index.md`, the one page that only the site renders. It is built from Nuxt UI's page components, and the pictures on it that are not code blocks are the components in `docs/app/components/content`, which take their text from that file, and the calls and log lines they show from the [examples](#examples). Every card links to the page that covers its subject, so a claim made there has to hold on that page. Of the other components in `docs/app/components`, three replace parts of the Docus layout: the links to the sections in the middle of the header, the search button on its right and the left side of the footer. `StateBadge` is the badge for an allowed or refused call that the landing page shows.

The site is not published anywhere yet. Once it is, set `NUXT_SITE_URL` for the build: the sitemap and the social images carry that address, and without it they carry the local one.

## Releasing

Commits follow [Conventional Commits](https://www.conventionalcommits.org/), because the release is derived from them:

```bash
pnpm run release         # changelogen: bump, update CHANGELOG.md, commit, tag
git push --follow-tags
npm publish
```

`changelogen --release --clean` refuses to run on a dirty working tree, works out the semver bump from the commits since the last tag, and writes the new section into `CHANGELOG.md`. It does not push, so there is a moment to review the commit and tag before anything leaves the machine.

Publishing happens manually from the maintainer's machine with npm 2FA - deliberately: no long-lived automation token exists whose theft could publish in this package's name. Keep it that way, and keep 2FA on.

`prepublishOnly` runs `pnpm run check` before npm uploads anything, so a publish passes the same gates as CI. The package check inspects what `npm pack` would ship: only `dist/`, README, LICENSE and package.json may be in it, and none of them may contain credential-looking tokens, private keys, local paths or real e-mail addresses. Patterns that must not appear in this public repository themselves - a company's system ids or hostnames - go into a local file, one regular expression per line, named by `PACKAGE_CHECK_PATTERNS`. CI runs the same check.

changelogen bumps only package.json. `server.json`, the MCP registry manifest, carries the version twice; scripts/release.mjs syncs it into the same release commit and re-points the tag, because it went stale for several releases while this was left to hand.

A release can open with a hand-written part, laid out like the release notes of Nuxt: `### 👀 Highlights`, `### ⚠️ Heads-up` for changes in behaviour, `### ✅ Upgrading`, and `### 👉 Changelog` as the last line, under which the generated lists follow. Write it into `RELEASE_NOTES.md` in the repository root and commit it before the release. scripts/release.mjs puts its text right under the heading of the new section of `CHANGELOG.md` and removes the file in the release commit. Without the file, the section holds the generated lists alone. A heading in the notes must not contain a version number, since changelogen would take it for the start of another release; the script refuses such a file before it changes anything.

The GitHub release takes the same text from that section, after the tag is pushed:

```bash
pnpm exec changelogen gh release   # needs a GitHub token in GITHUB_TOKEN; without one it opens a prefilled page in the browser
```

The `changelog.types` map in `package.json` hides `test`, `style` and `ci` commits: they cannot change anything for someone installing the package, so they do not belong in its changelog. Breaking changes are collected into their own section regardless of type, from either a `!` marker or a `BREAKING CHANGE:` footer.

Two dependencies are deliberately held back, so a routine "everything to latest" pass does not undo them. `@types/node` tracks the oldest supported Node (the `engines` floor of 22.19) rather than the newest that exists: typing against a newer major would let the compiler accept APIs that are missing at runtime on that floor. `c12` is pinned to one exact 4.0 release candidate rather than a range: its 4.x line is still a prerelease, so the next candidate arrives as a deliberate update.

The inspector is run through `pnpm dlx` rather than installed: it pulls in React, Vite and around twenty other packages that CI would otherwise download on every matrix job for a tool CI never uses. The major version is pinned in the script, because the argument order changed between its 1.x and 2.x lines.

The unit tests mock HTTP and the keychain, so they run anywhere. The integration suite talks to a real system and is opt-in:

```bash
RUN_INTEGRATION=1 pnpm test               # bash
$env:RUN_INTEGRATION='1'; pnpm test       # PowerShell
```

Set `INTEGRATION_SYSTEM` to target a specific configured system.

Three tests are there so that a tool or an argument cannot be added without being tested:

- `tests/unit/faults.test.ts` calls every tool against every way a system can fail: a refused logon, a missing authorization, a web page instead of an answer, an answer without content, a connection that breaks. A new tool needs a sample call in `tests/helpers/toolCalls.ts`, or the test fails.
- `tests/integration/matrix.test.ts` calls every tool on a real system the ways a model does: the name in lower case, in a namespace, unknown, of another kind, and every limit at its edges. Its last test fails if a tool or an argument was never passed.
- `evals/` lets models solve tasks against the demo system, among them tasks in which one answer has to hold what the next call needs.

Run the integration suite before a release, on every kind of system at hand: what SAP answers differs between releases, and only a real system shows it.


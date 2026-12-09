---
seo:
  title: mcp-abap-adt - read-only SAP ABAP access for MCP clients
  description: An MCP server that lets Claude and other MCP clients read from SAP ABAP systems through ADT, across several systems, with credentials in the OS keychain and rules for what a model may read.
---

::u-page-hero
---
orientation: horizontal
ui:
  description: max-w-xl text-pretty
---
#top
  :::div{.landing-hero-field.landing-hero-glow}
  :::

  :::div{.landing-hero-field.hatch.hatch-primary.landing-hero-hatch.hatch-fade-middle}
  :::

  :::div{.landing-hero-line}
  :::

#headline
  :::u-button
  ---
  class: rounded-full
  color: neutral
  icon: i-lucide-shield-check
  size: sm
  to: /operations/security#read-only-by-design
  trailing-icon: i-lucide-arrow-right
  variant: outline
  ---
  Read-only by design
  :::

#title
Let your AI assistant read your [SAP ABAP systems]{.text-primary}

#description
An MCP server for ABAP Development Tools. Claude and other MCP clients read sources, table data and check results from your systems. None of the current tools changes code, Customizing or business data.

#links
  :::u-button
  ---
  color: neutral
  size: xl
  to: /getting-started/quick-start
  trailing-icon: i-lucide-arrow-right
  ---
  Get started
  :::

  :::u-button
  ---
  color: neutral
  icon: i-simple-icons-github
  size: xl
  target: _blank
  to: https://github.com/janfrl/mcp-abap-adt
  variant: outline
  ---
  View on GitHub
  :::

#default
  :::hero-chat
  ---
  examples:
    - label: Where-used
      question: "Where is ZCL_SALES_ORDER used on QAS, and what does ATC say about it?"
      calls:
        - tool: GetWhereUsed
          subject: qas · ZCL_SALES_ORDER
        - tool: GetAtcFindings
          subject: qas · ZCL_SALES_ORDER
      answer: "Two classes and one program use it. ATC reports two findings of priority 2, both in CREATE_ORDER: a database read inside a loop and a missing authority check."
    - label: Two systems
      question: "Is ZCL_PRICING the same on DEV and QAS?"
      calls:
        - tool: GetClass
          subject: dev · ZCL_PRICING
        - tool: GetClass
          subject: qas · ZCL_PRICING
      answer: "No. DEV has a new method ROUND_NET, which CALCULATE calls before it returns. QAS still has the version without rounding."
    - label: Denied table
      question: "Show me ten rows of the user table USR02 on QAS."
      calls:
        - tool: GetTableContents
          subject: qas · USR02
          refused: true
      answer: "I cannot read that table. The rules for QAS deny every table named USR*, so the server refused the call."
  ---
  :::
::

::u-page-section
---
headline: Features
---
#title
Your SAP systems, read from your client

#description
Sources, dictionary, data and checks from every system you name, with the password in the OS keychain.

#default
  :::u-page-grid
  ---
  class: lg:grid-cols-2 xl:grid-cols-3
  ---
    ::::u-page-card
    ---
    class: landing-card col-span-2 xl:col-span-3
    description: None of the current tools changes repository objects, Customizing or business data.
    spotlight: true
    title: Reads what a developer reads
    to: /reference/tools
    ---
      :::::div{.landing-visual}
        ::::::div
        ---
        class: grid gap-x-8 gap-y-8 sm:grid-cols-2 xl:grid-cols-3
        ---
          :::::::u-page-feature
          ---
          description: Programs, classes, interfaces, function modules
          icon: i-lucide-code-xml
          title: Sources
          ---
          :::::::

          :::::::u-page-feature
          ---
          description: Tables, structures, data elements, domains
          icon: i-lucide-table-2
          title: Dictionary
          ---
          :::::::

          :::::::u-page-feature
          ---
          description: CDS views, behavior and service definitions
          icon: i-lucide-layers
          title: CDS and RAP
          ---
          :::::::

          :::::::u-page-feature
          ---
          description: Table contents and read-only ABAP SQL
          icon: i-lucide-database
          title: Data
          ---
          :::::::

          :::::::u-page-feature
          ---
          description: Syntax check, ATC findings, where-used list
          icon: i-lucide-list-checks
          title: Checks
          ---
          :::::::

          :::::::u-page-feature
          ---
          description: Objects, packages, transactions, system info
          icon: i-lucide-search
          title: Search
          ---
          :::::::
        ::::::
      :::::
    ::::

    ::::u-page-card
    ---
    class: landing-card col-span-2
    description: Name your systems once and pick one per tool call.
    spotlight: true
    title: Several systems at once
    to: /configuration/systems
    ---
      :::::div{.landing-visual}
      ```jsonc [sap-systems.jsonc]
      {
        "defaultSystem": "dev",
        "systems": {
          "dev": { "url": "https://dev.example.com:44300", "client": "100" },
          "qas": { "url": "https://qas.example.com:44300", "client": "200" },
          "prd": { "url": "https://prd.example.com:44300", "client": "300" }
        }
      }
      ```
      :::::
    ::::

    ::::u-page-card
    ---
    class: landing-card col-span-2 xl:col-span-1
    description: "Credentials live in the OS keychain: Windows Credential Manager, macOS Keychain or libsecret."
    spotlight: true
    title: No passwords in files
    to: /configuration/credentials
    ---
      :::::div{.landing-visual}
        ::::::landing-panel
        ---
        caption: OS keychain
        icon: i-lucide-key-round
        inline: true
        rows:
          - title: dev
            mono: true
            detail: DEVELOPER
            trailing: ••••••••
          - title: qas
            mono: true
            detail: DEVELOPER
            trailing: ••••••••
          - title: prd
            mono: true
            detail: DEVELOPER
            trailing: ••••••••
        ---
        ::::::
      :::::
    ::::
  :::
::

::u-page-section
---
headline: Control
---
#title
Reading is the easy part

#description
What it takes before you point a model at more than a sandbox.

#default
  :::u-page-grid
  ---
  class: lg:grid-cols-2 xl:grid-cols-3
  ---
    ::::u-page-card
    ---
    class: landing-card col-span-2 md:col-span-1
    description: Deny tables, hide fields, cap rows. A denied table stays denied behind a view.
    spotlight: true
    title: Rules for what a model may read
    to: /configuration/rules
    ---
      :::::div{.landing-visual}
        ::::::rule-trace
        ---
        steps:
          - name: ZI_SALESORDER
            kind: CDS entity
            icon: i-lucide-layers
          - name: VBAK
            kind: Table it reads, delivery class A
            icon: i-lucide-table-2
          - name: deny class:A
            kind: Rule in the configuration
            icon: i-lucide-shield
            state: refused
        ---
        ::::::
      :::::
    ::::

    ::::u-page-card
    ---
    class: landing-card col-span-2 md:col-span-1 xl:col-span-2
    description: The optional audit log notes each call, allowed or refused. It never holds results.
    spotlight: true
    title: Every call on record
    to: /configuration/rules#the-audit-log
    ---
      :::::div{.landing-visual}
        ::::::landing-panel
        ---
        rows:
          - title: GetClass
            mono: true
            detail: 09:12:41 · dev
            state: allowed
          - title: GetTableContents
            mono: true
            detail: 09:12:44 · qas
            state: refused
          - title: ExecuteQuery
            mono: true
            detail: 09:13:02 · qas
            state: allowed
          - title: GetAtcFindings
            mono: true
            detail: 09:13:27 · dev
            state: allowed
        ---
        ::::::
      :::::
    ::::

    ::::u-page-card
    ---
    class: landing-card col-span-2 xl:col-span-3
    description: A team file in your repository holds the systems and the rules, and no secrets.
    spotlight: true
    title: One command per colleague
    to: /configuration/systems#onboarding-a-whole-team
    ---
      :::::div{.landing-visual}
        ::::::landing-panel
        ---
        across: true
        command: mcp-abap-adt setup --from ./sap-systems.jsonc
        rows:
          - title: Team file "sap-systems" written
            detail: Systems dev and qas, with their rules
            icon: i-lucide-check
          - title: One password for 2 systems
            detail: Asked once and stored in the OS keychain
            icon: i-lucide-check
          - title: Done
            detail: Point your MCP client at the command mcp-abap-adt
            icon: i-lucide-check
        ---
        ::::::
      :::::
    ::::
  :::
::

::u-page-section
---
headline: Quick start
orientation: horizontal
---
#title
From install to the first answer

#description
You need Node.js and an SAP ABAP system with the ADT services active that you log on to with user and password. The BTP ABAP Environment is not supported.

#features
  :::u-page-feature
  ---
  description: One npm package, installed once and updated with the same command.
  icon: i-lucide-download
  title: Install the server
  ---
  :::

  :::u-page-feature
  ---
  icon: i-lucide-server
  title: Name your systems
  ---
  #description
  The password is asked for once and goes into the OS keychain. A [team file](/configuration/team-files) takes one command instead.
  :::

  :::u-page-feature
  ---
  icon: i-lucide-plug
  title: Connect your client
  ---
  #description
  Claude, Codex, GitHub Copilot or [another MCP client](/getting-started/clients): the entry is a bare command, with no path and no secret.
  :::

#links
  :::u-button
  ---
  color: neutral
  size: lg
  to: /getting-started/quick-start
  trailing-icon: i-lucide-arrow-right
  ---
  Open the quick start
  :::

#default
  :::div{.landing-visual}
    ::::landing-panel
    ---
    caption: Terminal
    icon: i-lucide-terminal
    rows:
      - title: npm install -g @janfr/mcp-abap-adt
        mono: true
        detail: Installs the server, and later updates it
      - title: mcp-abap-adt setup
        mono: true
        detail: Takes your systems, then the password once
      - title: mcp-abap-adt doctor
        mono: true
        detail: Checks credentials and reachability per system
    ---
    ::::
  :::
::

::u-page-section
---
class: border-b
ui:
  container: py-24 sm:py-32 lg:py-40
---
  :::u-page-c-t-a
  ---
  description: The security model says what the current tools change, what the rules protect against, and where your SAP authorizations remain the real boundary.
  title: Know what it can do before it does it
  variant: naked
  ui:
    container: py-0 sm:py-0 lg:py-0
  ---
  #links
    ::::u-button
    ---
    color: neutral
    size: lg
    to: /getting-started/quick-start
    trailing-icon: i-lucide-arrow-right
    ---
    Get started
    ::::

    ::::u-button
    ---
    color: neutral
    size: lg
    to: /operations/security
    variant: outline
    ---
    Read the security model
    ::::
  :::

#top
  :::div
  ---
  class: absolute inset-0 -z-10 pointer-events-none hidden dark:block bg-radial-[at_50%_100%] from-(--ui-primary-bright)/15 to-transparent to-70%
  ---
  :::

  :::div{.hatch-layer.hatch.hatch-primary.hatch-strong.hatch-fade-bottom}
  :::

  :::pointer-hatch{.hatch-layer.hatch-bright.hatch-fade-bottom.hatch-fade-pointer}
  :::
::

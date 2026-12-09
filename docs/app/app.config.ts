export default defineAppConfig({
  seo: {
    title: 'mcp-abap-adt',
    description: 'An MCP server that reads from SAP ABAP systems through ADT.',
  },
  header: {
    title: 'mcp-abap-adt',
  },
  github: {
    url: 'https://github.com/janfrl/mcp-abap-adt',
    branch: 'main',
    rootDir: 'docs',
  },
  ui: {
    // The landing page, content/index.md, is built from these components.
    pageHero: {
      slots: {
        container: 'py-16 sm:py-20 lg:pt-28 lg:pb-24 gap-12 sm:gap-y-16 lg:gap-x-16',
        title: 'text-4xl sm:text-5xl xl:text-6xl font-semibold text-balance',
        description: 'text-pretty',
      },
    },
    pageSection: {
      slots: {
        // Sections are ruled off by a hairline, and their eyebrow is a drawing's label.
        root: 'border-t border-default',
        container: 'py-12 sm:py-16 lg:py-20',
        headline: 'font-mono text-xs uppercase tracking-widest',
        title: 'font-semibold',
      },
    },
    pageCard: {
      slots: {
        // No glow shines through a card. Near the pointer the border lights up, and
        // inside the card under it hatching does, see .hatch-fade-pointer in app.css.
        root: 'group/card',
        spotlight: 'bg-default hatch-backdrop hatch-primary hatch-fade-pointer',
        // A card's picture fills what the text leaves, so cards of one row end level.
        container: 'lg:flex min-w-0',
        wrapper: 'flex-none',
        // One step above the default, so that the title stands over what the card shows.
        title: 'text-lg',
      },
    },
    pageCTA: {
      slots: {
        container: 'sm:py-16 lg:py-20',
        title: 'font-semibold',
        description: 'mx-auto max-w-2xl',
      },
    },
    prose: {
      codeIcon: {
        jsonc: 'i-vscode-icons-file-type-json',
      },
    },
  },
})

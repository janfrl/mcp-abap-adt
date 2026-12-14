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
    // The header is the page seen through glass, so it takes the tone of the page, app.css.
    header: {
      slots: {
        root: 'bg-(--page-bg)/75',
      },
    },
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
    // Documentation pages: the eyebrow in small monospace capitals, as on the landing page.
    pageHeader: {
      slots: {
        headline: 'font-mono text-xs uppercase tracking-widest',
      },
    },
    pageCTA: {
      slots: {
        container: 'sm:py-16 lg:py-20',
        title: 'font-semibold',
        description: 'mx-auto max-w-2xl',
      },
    },
    // A soft neutral button is a small sheet, like the Copy page button over a page:
    // the grey Nuxt UI gives it would be the tone of the light page itself.
    button: {
      compoundVariants: [
        {
          color: 'neutral',
          variant: 'soft',
          class: 'bg-(--sheet-bg) disabled:bg-(--sheet-bg) aria-disabled:bg-(--sheet-bg)',
        },
      ],
    },
    prose: {
      codeIcon: {
        jsonc: 'i-vscode-icons-file-type-json',
        jsonl: 'i-vscode-icons-file-type-json',
      },
      // What one reads from takes --sheet-bg, app.css: white on the grey page of the
      // light mode, the muted tone on the dark page.
      // The head of a block with a file name is the head of a panel, app.css: a
      // tint over the white sheet in light mode, the tone of the page in dark mode.
      // Terminal output (ansi) and a log of one entry per line (jsonl) keep their lines whole and scroll sideways: a table that wraps cannot be read.
      pre: {
        slots: {
          base: 'bg-(--sheet-bg) [&.language-ansi]:whitespace-pre [&.language-jsonl]:whitespace-pre',
          header: 'bg-(--panel-head-bg)',
        },
      },
      codeGroup: {
        slots: {
          list: 'bg-(--panel-head-bg)',
        },
      },
      // The anchor that shows beside a heading sits on the page like a sheet.
      h1: { slots: { leading: 'bg-(--sheet-bg)' } },
      h2: { slots: { leading: 'bg-(--sheet-bg)' } },
      h3: { slots: { leading: 'bg-(--sheet-bg)' } },
      h4: { slots: { leading: 'bg-(--sheet-bg)' } },
      code: {
        variants: {
          color: {
            neutral: 'bg-(--sheet-bg)',
          },
        },
      },
      thead: {
        base: 'bg-(--sheet-bg)',
      },
    },
  },
})

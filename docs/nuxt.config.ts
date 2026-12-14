import { createHash } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { posix } from 'node:path'
import { fileURLToPath } from 'node:url'

/**
 * The pages link to each other the way GitHub renders them, by relative path
 * to the Markdown file (`../2.configuration/3.rules.md#table-rules`). The site
 * serves the same page as `/configuration/rules`, so such a link is rewritten
 * before a page is parsed: resolved against the page's own folder, then
 * stripped of the ordering prefixes and the extension.
 */
function routeFor(fileId: string, target: string): string | undefined {
  // An id is the collection name followed by the path below content/.
  const folder = posix.dirname(fileId.split('/').slice(1).join('/'))
  const resolved = posix.normalize(posix.join(folder, target))
  if (resolved.startsWith('..')) return undefined
  const segments = resolved
    .replace(/\.md$/u, '')
    .split('/')
    .map(segment => segment.replace(/^\d+\./u, ''))
  if (segments.at(-1) === 'index') segments.pop()
  return `/${segments.join('/')}`
}

/**
 * The examples in examples/ are what the code answers and prints against a demo landscape.
 * A test writes them, see tests/demo/generate.ts, so they are never edited by hand.
 * Each file is a list of code blocks under a front matter.
 *
 * A page shows an example by a link to its file, alone on a line: `[Example: the rules in effect](../../examples/policy.md)`.
 * GitHub renders the link, and the site puts the code blocks in its place before the page is parsed.
 * That makes them part of the page: highlighted and rendered at build time, found by the search, and in the Markdown a reader copies.
 * `#2` after the file name takes the second block only.
 */
const EXAMPLES_DIR = fileURLToPath(new URL('./examples/', import.meta.url))

function codeBlocks(markdown: string): string[] {
  const blocks: string[] = []
  let open: { fence: string, lines: string[] } | undefined
  for (const line of markdown.replace(/\r\n/gu, '\n').replace(/^---\n[\s\S]*?\n---\n/u, '').split('\n')) {
    if (open) {
      open.lines.push(line)
      if (line === open.fence) {
        blocks.push(open.lines.join('\n'))
        open = undefined
      }
    }
    else if (line.startsWith('```')) {
      open = { fence: /^`+/u.exec(line)![0], lines: [line] }
    }
  }
  return blocks
}

const examples = new Map(
  readdirSync(EXAMPLES_DIR)
    .filter(file => file.endsWith('.md'))
    .sort()
    .map(file => [file.slice(0, -3), codeBlocks(readFileSync(EXAMPLES_DIR + file, 'utf8'))] as const),
)

const EXAMPLE_LINK = /^([ \t]*)\[[^\]\n]*\]\((?:\.\.\/)+examples\/([\w-]+)\.md(?:#(\d+))?\)[ \t]*$/gmu

/** Puts the code blocks of an example where a page links to it, indented like the link. */
function withExamples(fileId: string, body: string): string {
  return body.replace(EXAMPLE_LINK, (_link, indent: string, name: string, position?: string) => {
    const blocks = examples.get(name)
    const shown = position ? blocks?.slice(Number(position) - 1, Number(position)) : blocks
    if (!shown?.length) {
      throw new Error(`${fileId} shows the example "${name}${position ? `#${position}` : ''}", which examples/ does not hold.`)
    }
    return shown.join('\n\n').replace(/^(?=.)/gmu, indent)
  })
}

const RELATIVE_MARKDOWN_LINK = /\]\((?![a-z][a-z0-9+.-]*:|\/|#)([^)\s#]+\.md)(#[^)\s]*)?\)/giu

export default defineNuxtConfig({
  extends: ['docus'],
  // The sitemap and the social images hold absolute URLs, and the build fails
  // without one. Set NUXT_SITE_URL where the site is deployed; local builds
  // use the address of the dev server.
  site: {
    name: 'mcp-abap-adt',
    url: process.env.NUXT_SITE_URL || 'http://localhost:3000',
  },
  content: {
    build: {
      markdown: {
        // Not an option of the parser.
        // A parsed page is kept until its file or these options change, and its file does not change when an example it shows does.
        // With this among the options, every page is parsed again once the examples differ.
        ...({ examples: createHash('sha256').update(JSON.stringify([...examples])).digest('hex') } as object),
        highlight: {
          // Terminal output in the examples is ansi, which the highlighter reads without a grammar: escape codes for colours become colours.
          langs: ['jsonc', 'jsonl', 'ini', 'sql'],
          // One family for both colour modes, so the same code is coloured by the
          // same rules in each. Nuxt UI sets three Material themes under these
          // three keys, and its light one draws strings, punctuation and comments
          // at a contrast below 3:1. Of the GitHub themes, the default pair keeps
          // every token at 4.5:1 or more on the code blocks of the site, comments
          // in the dark one included. default is what shows before the colour
          // mode is known.
          theme: {
            default: 'github-light-default',
            light: 'github-light-default',
            dark: 'github-dark-default',
          },
        },
      },
    },
  },
  hooks: {
    'content:file:beforeParse'({ file }) {
      if (!file.id.endsWith('.md')) return
      file.body = withExamples(file.id, file.body).replace(RELATIVE_MARKDOWN_LINK, (link: string, target: string, hash = '') => {
        const route = routeFor(file.id, target)
        return route ? `](${route}${hash})` : link
      })
    },
  },
})

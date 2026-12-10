import { posix } from 'node:path'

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
        highlight: {
          langs: ['jsonc', 'ini', 'sql'],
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
      file.body = file.body.replace(RELATIVE_MARKDOWN_LINK, (link: string, target: string, hash = '') => {
        const route = routeFor(file.id, target)
        return route ? `](${route}${hash})` : link
      })
    },
  },
})

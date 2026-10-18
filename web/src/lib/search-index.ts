/**
 * The site search index.
 *
 * Built from the same modules the pages render (the docs, the FAQ, the feature
 * copy, releases, the legal pages), so it is fixed at build time and
 * bundled with the header: a search never waits on the network, and a doc
 * edited in lib/docs is searchable in the next build with nothing to
 * regenerate.
 *
 * One flat entry per result: a page, a doc (its title and lede), each doc
 * section (its heading and everything under it), each FAQ answer, and each
 * feature. Doc sections link to their heading's anchor on /docs.
 */
import { BIBLE_SOURCES, IMPORT_FORMATS, OFFICIAL_TRANSLATIONS, PUBLISHERS } from './bible-sources'
import { CONTACTS, DOC_GROUPS, DOWNLOADS, FAQ, FEATURES, FEATURE_ROWS, RELEASES, type DocSection } from './content'
import { LEGAL_DOCS } from './legal'
import { faqId, sectionIds, slug, type SearchEntry } from './search'

/** Joins text for the index, whitespace collapsed so snippets read as one line. */
const join = (parts: ReadonlyArray<string | undefined>): string =>
  parts
    .filter(Boolean)
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim()

/** Everything under a doc heading, in the order the page shows it. */
export const sectionText = (s: DocSection): string =>
  join([s.p, ...(s.steps ?? []), ...(s.list ?? []), s.note, s.code])

/** The site's own pages, with the words they are about. */
function pages(): SearchEntry[] {
  const page = (title: string, href: string, parts: ReadonlyArray<string | undefined>): SearchEntry => ({
    kind: 'page',
    title,
    crumb: 'Page',
    text: join(parts),
    href
  })
  const legal = (id: 'terms' | 'privacy'): ReadonlyArray<string> => {
    const doc = LEGAL_DOCS.find((d) => d.id === id)
    return doc ? [doc.intro, ...doc.sections.map((s) => s.heading)] : []
  }
  return [
    page('Docs', '/docs', DOC_GROUPS.map((g) => g.name)),
    page('Features', '/features', FEATURE_ROWS.map((r) => r.title)),
    /*
     * Fixed words, not the tiers themselves: the tiers live in the database
     * and the owner edits them, while this index is built into the page.
     */
    page('Pricing', '/pricing', [
      'Plans and prices. Free, and paid plans billed monthly or yearly.',
      'Signed-in devices, AI credits and cloud transcription on each plan.',
      'Web output, ProPresenter output, 4K slide image export and the service summary export.',
      'Plan and billing in the workspace.'
    ]),
    page('Download', '/download', DOWNLOADS.flatMap((d) => [d.os, d.req, d.firstOpen])),
    page(
      'Changelog',
      '/changelog',
      RELEASES.flatMap((r) => [r.v, r.title, ...r.items.map((i) => i.text)])
    ),
    page('Contact', '/contact', CONTACTS.map((c) => c.k)),
    page('Bible sources', '/bibles', [
      'Where to get Bible text for AutoSermon, and how to import it.',
      ...OFFICIAL_TRANSLATIONS.map((t) => t.name),
      ...BIBLE_SOURCES.flatMap((s) => [s.name, s.about, s.download]),
      ...IMPORT_FORMATS.map((f) => f.name),
      'Copyrighted translations',
      ...PUBLISHERS.flatMap((p) => [p.translations, p.name])
    ]),
    page('Translation catalogues', '/bibles/catalogs', [
      'A catalogue is a JSON file that lists translations and where to download each one.',
      'Third party',
      'Catalog source URL',
      'Catalogue format',
      'Translation files',
      'Hosting a catalogue'
    ]),
    page('Privacy', '/privacy', legal('privacy')),
    page('Terms', '/terms', legal('terms'))
  ]
}

export function buildSearchIndex(): SearchEntry[] {
  const out: SearchEntry[] = []

  for (const group of DOC_GROUPS) {
    for (const doc of group.items) {
      out.push({ kind: 'doc', title: doc.title, crumb: group.name, text: join([doc.lede]), href: `/docs?p=${doc.id}` })
      const ids = sectionIds(doc.sections)
      doc.sections.forEach((section, i) => {
        out.push({
          kind: 'section',
          title: section.h,
          crumb: doc.crumb,
          text: sectionText(section),
          href: `/docs?p=${doc.id}#${ids[i]}`
        })
      })
    }
  }

  // The FAQ is on the home page and on Pricing; Pricing is where it answers a question.
  for (const [question, answer] of FAQ) {
    out.push({ kind: 'faq', title: question, crumb: 'FAQ', text: join([answer]), href: `/pricing#${faqId(question)}` })
  }

  for (const row of FEATURE_ROWS) {
    out.push({
      kind: 'feature',
      title: row.title,
      crumb: 'Features',
      text: join([row.body, ...row.points]),
      href: `/features#${slug(row.title)}`
    })
  }

  // The feature cells are on the home page, which has no anchors of its own.
  for (const cell of FEATURES) {
    out.push({ kind: 'feature', title: cell.title, crumb: 'Home', text: join([cell.body]), href: '/' })
  }

  out.push(...pages())
  return out
}

export const SEARCH_INDEX: readonly SearchEntry[] = buildSearchIndex()

/** The pages, listed before anything is typed. */
export const SEARCH_PAGES: readonly SearchEntry[] = SEARCH_INDEX.filter((e) => e.kind === 'page')

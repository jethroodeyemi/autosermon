/**
 * Site search: the index built from the content modules, and the matcher.
 *
 * Pure: no server, no browser. The dialog itself is driven in
 * site-pages.test.ts.
 */
import { gzipSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import { ALL_DOCS, DOC_GROUPS, FAQ, FEATURES, FEATURE_ROWS } from '../src/lib/content'
import {
  faqId,
  fold,
  highlight,
  prepare,
  search,
  sectionIds,
  slug,
  snippet,
  tokenize,
  type SearchEntry,
  type Segment
} from '../src/lib/search'
import { SEARCH_INDEX, SEARCH_PAGES, buildSearchIndex, sectionText } from '../src/lib/search-index'

/** Segments as a string, with each hit in [brackets]. */
const show = (segs: Segment[]): string => segs.map((s) => (s.hit ? `[${s.text}]` : s.text)).join('')

const entry = (title: string, text = '', extra: Partial<SearchEntry> = {}): SearchEntry => ({
  kind: 'section',
  title,
  crumb: '',
  text,
  href: `/x#${slug(title)}`,
  ...extra
})

const titles = (entries: SearchEntry[], query: string): string[] =>
  search(prepare(entries), query).map((r) => r.entry.title)

describe('folding and words', () => {
  it('ignores case, accents and apostrophes', () => {
    expect(fold('Genèse ÉCOLE Ñandú')).toBe('genese ecole nandu')
    expect(fold('Webster’s')).toBe('websters')
    expect(fold("don't")).toBe('dont')
    expect(fold('ﬁnal')).toBe('final')
  })

  it('splits a query into distinct words, punctuation dropped', () => {
    expect(tokenize('  John 3:16 ')).toEqual(['john', '3', '16'])
    expect(tokenize('Props, props & MESSAGES')).toEqual(['props', 'messages'])
    expect(tokenize('Génesis')).toEqual(['genesis'])
    expect(tokenize('?!')).toEqual([])
  })

  it('slugs headings, and numbers a repeated one', () => {
    expect(slug('Props and messages')).toBe('props-and-messages')
    expect(slug('3. Put a verse on the screen')).toBe('3-put-a-verse-on-the-screen')
    expect(slug('Café & “quotes”')).toBe('cafe-quotes')
    expect(sectionIds([{ h: 'Setup' }, { h: 'Limits' }, { h: 'Setup' }, { h: '…' }])).toEqual([
      'setup',
      'limits',
      'setup-2',
      'section'
    ])
    expect(faqId('Does it need the internet?')).toBe('faq-does-it-need-the-internet')
  })
})

describe('matching and ranking', () => {
  const entries = [
    entry('Recording', 'Messages and props can be recorded with the service.'),
    entry('Props and messages', 'Lower thirds and notices over the slides.'),
    entry('Messages', 'Notices with fill-ins.'),
    entry('Genèse et Exode', 'Livres de Moïse.'),
    entry('Themes', 'A lower third or full screen layout for scripture.')
  ]

  it('ranks a title match above a body match, whatever the index order', () => {
    // "Recording" mentions props first in the index, but only in its body.
    expect(titles(entries, 'props')).toEqual(['Props and messages', 'Recording'])
  })

  it('ranks more title words above fewer', () => {
    const got = titles(entries, 'messages props')
    expect(got[0]).toBe('Props and messages')
    // One title word ("Messages") beats none ("Recording" has both in its body).
    expect(got.indexOf('Messages')).toBeLessThan(got.indexOf('Recording'))
  })

  it('matches every word, in any order', () => {
    expect(titles(entries, 'messages props')).toContain('Props and messages')
    expect(titles(entries, 'props messages')).toContain('Props and messages')
    // Every word has to match: one missing word drops the entry.
    expect(titles(entries, 'props zebra')).toEqual([])
  })

  it('matches words by their beginning, not from the middle', () => {
    expect(titles(entries, 'prop')).toContain('Props and messages')
    expect(titles(entries, 'rops')).toEqual([])
  })

  it('ignores case and accents on both sides', () => {
    expect(titles(entries, 'GENESE')).toEqual(['Genèse et Exode'])
    expect(titles(entries, 'moise')).toEqual(['Genèse et Exode'])
    expect(titles([entry('Genesis')], 'Génesis')).toEqual(['Genesis'])
  })

  it('counts the crumb, so a doc name narrows its sections', () => {
    const list = [
      entry('Setup', 'Plug the mic in.', { crumb: 'Getting started / Audio setup' }),
      entry('Setup', 'Pick a screen.', { crumb: 'Screens and outputs / Screens', href: '/y' })
    ]
    expect(search(prepare(list), 'setup screens').map((r) => r.entry.href)).toEqual(['/y'])
  })

  it('returns nothing for an empty query', () => {
    expect(search(prepare(entries), '   ')).toEqual([])
  })
})

describe('highlighting and snippets', () => {
  it('marks the matched start of each word, in the original text', () => {
    expect(show(highlight('Props and Messages', tokenize('mess prop')))).toBe('[Prop]s and [Mess]ages')
    // Accents folded for matching, kept for display.
    expect(show(highlight('La Genèse', tokenize('genese')))).toBe('La [Genèse]')
    expect(show(highlight('Webster’s Bible', tokenize('websters')))).toBe('[Webster’s] Bible')
  })

  it('cuts a window around the match with ellipses', () => {
    const filler = 'lorem ipsum dolor sit amet '.repeat(12)
    const text = `${filler}the Props tab holds lower thirds ${filler}`
    const out = snippet(text, tokenize('props'))
    const s = show(out)
    expect(s.startsWith('…')).toBe(true)
    expect(s.endsWith('…')).toBe(true)
    expect(s).toContain('the [Props] tab holds lower thirds')
    // About the requested width, cut on word boundaries.
    expect(s.length).toBeLessThanOrEqual(160 + 4)
    expect(out[1].text.startsWith(' ')).toBe(false)
  })

  it('centres on the densest cluster of query words', () => {
    const text = `Props once. ${'x '.repeat(200)}Here props and messages sit together. ${'y '.repeat(200)}`
    const s = show(snippet(text, tokenize('props messages')))
    expect(s).toContain('[props] and [messages]')
    expect(s).not.toContain('[Props] once')
  })

  it('opens at the start, unmarked, when only the title matched', () => {
    const s = show(snippet('Short body text.', tokenize('title')))
    expect(s).toBe('Short body text.')
  })
})

describe('the site index', () => {
  const index = buildSearchIndex()
  const byHref = new Map(index.map((e) => [e.href, e]))

  it('has every doc and every doc section, linked to its heading', () => {
    for (const group of DOC_GROUPS) {
      for (const doc of group.items) {
        const top = byHref.get(`/docs?p=${doc.id}`)
        expect(top, doc.id).toMatchObject({ kind: 'doc', title: doc.title, crumb: group.name })
        expect(top!.text).toBe(doc.lede.replace(/\s+/g, ' ').trim())

        const ids = sectionIds(doc.sections)
        expect(new Set(ids).size, `${doc.id} heading ids must be unique`).toBe(ids.length)
        doc.sections.forEach((section, i) => {
          const hit = byHref.get(`/docs?p=${doc.id}#${ids[i]}`)
          expect(hit, `${doc.id} / ${section.h}`).toMatchObject({ kind: 'section', title: section.h, crumb: doc.crumb })
          expect(hit!.text).toBe(sectionText(section))
        })
      }
    }
    const sections = ALL_DOCS.reduce((n, d) => n + d.sections.length, 0)
    expect(index.filter((e) => e.kind === 'section').length).toBe(sections)
    expect(index.filter((e) => e.kind === 'doc').length).toBe(ALL_DOCS.length)
  })

  it('indexes every part of a section: paragraph, steps, list, note and code', () => {
    const text = sectionText({ h: 'H', p: 'para', steps: ['one', 'two'], list: ['item'], note: 'careful', code: 'a\n  b' })
    expect(text).toBe('para one two item careful a b')
  })

  it('has the FAQ, the feature cells and rows, and the pages', () => {
    for (const [q, a] of FAQ) {
      expect(byHref.get(`/pricing#${faqId(q)}`), q).toMatchObject({ kind: 'faq', title: q, text: a.replace(/\s+/g, ' ') })
    }
    for (const row of FEATURE_ROWS) {
      expect(byHref.get(`/features#${slug(row.title)}`), row.title).toMatchObject({ kind: 'feature', title: row.title })
    }
    for (const cell of FEATURES) {
      expect(index.some((e) => e.kind === 'feature' && e.title === cell.title && e.href === '/'), cell.title).toBe(true)
    }
    expect(SEARCH_PAGES.map((p) => [p.title, p.href])).toEqual([
      ['Docs', '/docs'],
      ['Features', '/features'],
      ['Pricing', '/pricing'],
      ['Download', '/download'],
      ['Changelog', '/changelog'],
      ['Contact', '/contact'],
      ['Bible sources', '/bibles'],
      ['Translation catalogues', '/bibles/catalogs'],
      ['Privacy', '/privacy'],
      ['Terms', '/terms']
    ])
  })

  it('links nowhere twice, except the home page feature cells', () => {
    const hrefs = index.filter((e) => e.href !== '/').map((e) => e.href)
    expect(new Set(hrefs).size).toBe(hrefs.length)
    for (const e of index) {
      expect(e.title.trim(), e.href).not.toBe('')
      expect(e.href.startsWith('/'), e.href).toBe(true)
    }
  })

  it('stays small: one flat array of short strings', () => {
    const json = JSON.stringify(SEARCH_INDEX)
    // About 156 KB of text today, 46 KB compressed. A jump means something
    // other than page text got in.
    expect(gzipSync(json).length).toBeLessThan(80_000)
    for (const e of SEARCH_INDEX) expect(Object.keys(e).sort()).toEqual(['crumb', 'href', 'kind', 'text', 'title'])
  })

  it('finds every doc section by its heading, above any body-only match', () => {
    const prepared = prepare(index)
    for (const doc of ALL_DOCS) {
      const ids = sectionIds(doc.sections)
      doc.sections.forEach((section, i) => {
        const results = search(prepared, section.h)
        const at = results.findIndex((r) => r.entry.href === `/docs?p=${doc.id}#${ids[i]}`)
        expect(at, `"${section.h}" in ${doc.id}`).toBeGreaterThanOrEqual(0)
        // Everything above it matched in its title too (the 1000-point tier).
        for (const above of results.slice(0, at)) expect(above.score, above.entry.title).toBeGreaterThanOrEqual(1000)
      })
    }
  })

  it('finds the Props and messages doc for "props messages"', () => {
    const results = search(prepare(index), 'props messages')
    expect(results[0].entry.title).toBe('Props and messages')
    expect(results[0].entry.crumb).toBe('Screens and outputs')
    // And its sections, labelled with the doc they are in.
    expect(results.some((r) => r.entry.crumb === 'Screens and outputs / Props and messages')).toBe(true)
  })
})

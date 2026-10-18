/**
 * The whole scripture path, end to end.
 *
 * The existing Bible specs cover the happy middle: a KJV that loads, a handful
 * of reference forms, a word search that finds Genesis 1:1, and the two
 * regressions that came out of real services (clipped output, Cloud finding
 * less than Local). What none of them cover is the edge of those behaviours —
 * the forms an operator actually types under pressure, the limits the service
 * is supposed to enforce, and the destructive paths (uninstall, import,
 * replace) that can leave a church with no Bible ten minutes before a service.
 *
 * The bias throughout is towards assertions that would fail if the behaviour
 * regressed: the verse that comes back, the state that changed, the row that
 * disappeared — never "something was returned".
 */
import { expect, test, type Page } from '@playwright/test'
import { createServer, type Server } from 'node:http'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { goTo, invoke, launch, storeState, type Harness } from './helpers'
import type {
  BibleBook,
  BibleTranslation,
  Detection,
  ProgramState,
  SearchResult,
  Settings,
  Verse,
  VerseRef
} from '../../src/shared/types'

/**
 * Answers the "where does this go?" dialog that Add as slide now opens.
 *
 * Filing is a decision the operator makes — see overlays/DestinationDialog —
 * so every path to a slide goes through the picker, and these tests confirm
 * the destination as well as the content that reached it.
 */
async function confirmDestination(page: Page, itemName: string): Promise<void> {
  await page.waitForSelector('text=Library folder', { timeout: 5000 })
  // The dialog opens on whatever item is already being worked on; these tests
  // want a fresh one so the assertion names exactly where the slide landed.
  await page.selectOption('select[aria-label="Item"]', ' new')
  await page.fill('input[aria-label="New item name"]', itemName)
  await page.click('button:has-text("Add slide")')
  await expect(page.locator('text=Library folder')).toHaveCount(0, { timeout: 5000 })
}

let h: Harness

/** Everything this spec writes to disk lives here, and is removed at the end. */
const SCRATCH = join(tmpdir(), 'autosermon-e2e-34-bible')

test.beforeAll(async () => {
  mkdirSync(SCRATCH, { recursive: true })
  h = await launch()
  await goTo(h.page, 'bible')
})

test.afterAll(async () => {
  await h?.close()
  rmSync(SCRATCH, { recursive: true, force: true })
})

/* --------------------------------------------------------------- helpers */

const parse = (text: string): Promise<VerseRef[]> => invoke<VerseRef[]>(h.page, 'bible:parseRef', text)

const search = (
  text: string,
  mode: 'text' | 'ai' | 'auto',
  threshold = 80,
  limit = 40,
  translation = 'KJV'
): Promise<SearchResult[]> =>
  invoke<SearchResult[]>(h.page, 'bible:search', { text, translation, mode, threshold, limit })

const patch = (p: Record<string, unknown>): Promise<Settings> =>
  invoke<Settings>(h.page, 'settings:patch', p)

const settings = (): Promise<Settings> => invoke<Settings>(h.page, 'settings:get')

const translations = (): Promise<BibleTranslation[]> =>
  invoke<BibleTranslation[]>(h.page, 'bible:translations')

const ids = async (): Promise<string[]> => (await translations()).map((t) => t.id)

const programState = (): Promise<ProgramState> => invoke<ProgramState>(h.page, 'program:state')

/** What is on the output, narrowed to the scripture fields the tests read. */
const liveScripture = async (): Promise<{
  type: string
  ref: string
  translation: string
  verses: Verse[]
} | null> =>
  ((await programState()).content ?? null) as {
    type: string
    ref: string
    translation: string
    verses: Verse[]
  } | null

/** Every verse a reference resolves to, the way the detector carries them. */
async function versesOf(ref: string, translation = 'KJV'): Promise<Verse[]> {
  const refs = await parse(ref)
  expect(refs[0], `${ref} should parse`).toBeTruthy()
  return invoke<Verse[]>(h.page, 'bible:verses', translation, refs[0])
}

/* ======================================================================== */
/*  1. Reference parsing                                                     */
/* ======================================================================== */

test.describe('reference parsing', () => {
  test('every book in the canon parses by name and by abbreviation', async () => {
    // The alias table is what the whole detection path stands on. A book that
    // quietly stopped resolving would only show up as verses that never appear.
    const books = await invoke<BibleBook[]>(h.page, 'bible:books', 'KJV')
    expect(books).toHaveLength(66)

    const wrong: string[] = []
    for (const book of books) {
      for (const form of [book.name, book.abbr]) {
        // Ask for 1:1 so single-chapter books are unambiguous, and so the
        // aliases that are also English words clear the strictness gate.
        const refs = await parse(`${form} 1:1`)
        if (refs[0]?.bookIndex !== book.index) {
          wrong.push(`"${form} 1:1" -> ${refs[0] ? refs[0].book : 'nothing'}`)
        }
      }
    }
    // Any entry here is a book an operator can type and get someone else's
    // text for; the failure message names the form and where it landed.
    expect(wrong, 'these book forms did not resolve to their own book').toEqual([])
  })

  test('ranges, lists and groups all come back as the right shape', async () => {
    const cases: Array<[string, Array<Partial<VerseRef>>]> = [
      // A plain verse range stays one reference carrying an endVerse.
      ['Romans 8:1-4', [{ book: 'Romans', chapter: 8, verse: 1, endVerse: 4 }]],
      // A comma list is several references, not one long range.
      ['John 3:16,17', [{ chapter: 3, verse: 16 }, { chapter: 3, verse: 17 }]],
      // A comma followed by "chapter:verse" starts a new chapter.
      ['John 3:16, 4:2', [{ chapter: 3, verse: 16 }, { chapter: 4, verse: 2 }]],
      // A semicolon continues with another chapter of the same book.
      ['Matt 5:3-12; 6:9', [{ chapter: 5, verse: 3, endVerse: 12 }, { chapter: 6, verse: 9 }]],
      // Cross-chapter: one reference carrying endChapter AND endVerse.
      ['Matthew 5:1-7:29', [{ chapter: 5, verse: 1, endChapter: 7, endVerse: 29 }]],
      // A bare chapter range covers both chapters whole.
      ['John 3-4', [{ chapter: 3, verse: 1, endChapter: 4, endVerse: 54 }]],
      // Spoken range separators.
      ['Romans 8:1 through 4', [{ chapter: 8, verse: 1, endVerse: 4 }]],
      ['Romans 8:1 to 4', [{ chapter: 8, verse: 1, endVerse: 4 }]]
    ]

    for (const [text, expected] of cases) {
      const refs = await parse(text)
      expect(refs.length, `"${text}" should yield ${expected.length} reference(s)`).toBe(expected.length)
      expected.forEach((want, i) => expect(refs[i], `"${text}" reference ${i}`).toMatchObject(want))
    }
  })

  test('a single-chapter book names a verse, never a chapter', async () => {
    // "Jude 3" is verse 3 of the one chapter. Reading it as chapter 3 would put
    // the wrong text — or nothing at all — in front of the congregation.
    for (const [text, book, verse] of [
      ['Jude 3', 'Jude', 3],
      ['Philemon 6', 'Philemon', 6],
      ['Obadiah 5', 'Obadiah', 5],
      ['3 John 4', '3 John', 4],
      ['2 John 6', '2 John', 6]
    ] as Array<[string, string, number]>) {
      expect(await parse(text).then((r) => r[0]), `"${text}"`).toMatchObject({ book, chapter: 1, verse })
    }

    // And the label follows the same rule: "Jude 3", not "Jude 1:3".
    const verses = await versesOf('Jude 3')
    expect(verses).toHaveLength(1)
    expect(verses[0].ref).toBe('Jude 3')
  })

  test('a verse past the end clamps; a chapter past the end is dropped', async () => {
    // Psalm 23 has six verses. Clamping keeps the operator on the passage they
    // meant; inventing verse 99 would be the worst possible outcome.
    expect((await parse('Psalm 23:99'))[0]).toMatchObject({ chapter: 23, verse: 6 })
    expect((await parse('Ps 119:200'))[0]).toMatchObject({ chapter: 119, verse: 176 })
    // John has 21 chapters, so there is no honest answer for chapter 99.
    expect(await parse('John 99:1')).toHaveLength(0)
    expect(await parse('John 0:0')).toHaveLength(0)
    // Verse 0 does not exist either; it becomes the first verse of the chapter.
    expect((await parse('John 3:0'))[0]).toMatchObject({ chapter: 3, verse: 1 })
  })

  test('an alias that is also an English word needs an explicit reference', async () => {
    // "is" is Isaiah and "song" is Song of Solomon. Without the separator they
    // are ordinary speech, and a service full of invented verses is unusable.
    expect((await parse('is 40:31'))[0]).toMatchObject({ book: 'Isaiah', chapter: 40, verse: 31 })
    expect((await parse('Song 2:1'))[0]).toMatchObject({ book: 'Song of Solomon', chapter: 2, verse: 1 })

    for (const text of [
      'this is 3 of them',
      'I am 40 years old',
      'we sang song 2 this morning',
      'the answer is 3'
    ]) {
      expect(await parse(text), `false positive on "${text}"`).toHaveLength(0)
    }
  })

  test('exotic punctuation folds to the plain form', async () => {
    // Transcripts and pasted orders of service arrive with typographic dashes,
    // no-break spaces and full-width colons; all of them must parse identically.
    const plain = (await parse('John 3:16'))[0]
    // U+00A0 and U+202F are the spaces a paste out of a word processor carries.
    for (const text of ['John\u00a03:16', 'John 3\u202f:\u202f16', 'John 3\uff1a16', 'John 3.16', 'JOHN 3:16', 'john 3 : 16']) {
      expect((await parse(text))[0], `"${text}" should match the plain form`).toMatchObject({
        bookIndex: plain.bookIndex,
        chapter: plain.chapter,
        verse: plain.verse
      })
    }
    // An en dash, an em dash and a minus sign are all ranges.
    for (const dash of ['\u2013', '\u2014', '\u2212']) {
      expect(
        (await parse(`Romans 8:1${dash}4`))[0],
        `U+${dash.codePointAt(0)!.toString(16)} should read as a range`
      ).toMatchObject({ verse: 1, endVerse: 4 })
    }
  })

  test('repeats collapse and the order follows the text', async () => {
    const refs = await parse('Look at John 3:16, then Romans 8:28, and John 3:16 again.')
    expect(refs.map((r) => `${r.bookIndex}:${r.chapter}:${r.verse}`)).toEqual(['43:3:16', '45:8:28'])
  })

  test('a flood of references is capped rather than left unbounded', async () => {
    // 64 is the ceiling the parser documents. Without it a pasted reading plan
    // would hand the renderer hundreds of lookups to run during a service.
    const many = Array.from({ length: 90 }, (_, i) => `Psalm ${i + 1}:1`).join(' ')
    expect((await parse(many)).length).toBe(64)
  })

  test('malformed input is answered with nothing, never an error', async () => {
    const junk = [
      '',
      '   ',
      ':::',
      'John',
      'John :',
      '3:16',
      'chapter 3 verse 16',
      'Hezekiah 4:12',
      '\u0000\u0001\u0002',
      '{"book":"John"}',
      'a'.repeat(5000),
      '9'.repeat(400)
    ]
    for (const text of junk) {
      const refs = await parse(text)
      expect(Array.isArray(refs), `"${text.slice(0, 20)}" should still answer with a list`).toBe(true)
      expect(refs, `"${text.slice(0, 20)}" invented a reference`).toHaveLength(0)
    }
  })
})

/* ======================================================================== */
/*  2. Verse and chapter lookup                                              */
/* ======================================================================== */

test.describe('verse lookup', () => {
  test('a cross-chapter range returns every verse it spans', async () => {
    const verses = await versesOf('Matthew 5:1-7:29')
    // Matthew 5, 6 and 7 hold 48 + 34 + 29 verses.
    expect(verses).toHaveLength(111)
    expect(verses[0]).toMatchObject({ chapter: 5, verse: 1 })
    expect(verses.at(-1)).toMatchObject({ chapter: 7, verse: 29 })
    // The middle chapter must come through whole, not just its first verse.
    expect(verses.filter((v) => v.chapter === 6)).toHaveLength(34)
  })

  test('an absurd range is capped instead of returning a whole book', async () => {
    const verses = await invoke<Verse[]>(h.page, 'bible:verses', 'KJV', {
      book: 'Genesis',
      bookIndex: 1,
      chapter: 1,
      verse: 1,
      endChapter: 50
    })
    // Genesis holds 1,533 verses; the service stops at 500 so one bad reference
    // cannot hand the renderer a whole book to paint.
    expect(verses).toHaveLength(500)
    expect(verses[0]).toMatchObject({ chapter: 1, verse: 1 })
  })

  test('a chapter beyond the end of a book clamps to the last real chapter', async () => {
    const verses = await invoke<Verse[]>(h.page, 'bible:chapter', 'KJV', 'John', 99)
    expect(verses.length).toBeGreaterThan(0)
    expect(verses[0].chapter, 'John ends at 21').toBe(21)
  })

  test('a book nobody has heard of returns nothing', async () => {
    expect(await invoke<Verse[]>(h.page, 'bible:chapter', 'KJV', 'Hezekiah', 1)).toHaveLength(0)
    expect(
      await invoke<Verse[]>(h.page, 'bible:verses', 'KJV', {
        book: 'Hezekiah',
        bookIndex: 999,
        chapter: 1,
        verse: 1
      })
    ).toHaveLength(0)
  })

  test('a chapter can be asked for by book index as well as by name', async () => {
    // The browse popover and the detector pass book identity around both ways.
    const byName = await invoke<Verse[]>(h.page, 'bible:chapter', 'KJV', 'John', 3)
    const byIndex = await invoke<Verse[]>(h.page, 'bible:chapter', 'KJV', '43', 3)
    expect(byIndex).toEqual(byName)
  })

  test('every verse of a chapter carries consistent identity', async () => {
    const verses = await invoke<Verse[]>(h.page, 'bible:chapter', 'KJV', 'Psalms', 119)
    expect(verses).toHaveLength(176)
    verses.forEach((v, i) => {
      expect(v.verse, 'verses come back in order with no gaps').toBe(i + 1)
      expect(v.book).toBe('Psalms')
      expect(v.chapter).toBe(119)
      expect(v.translation).toBe('KJV')
      expect(v.ref).toBe(`Psalms 119:${i + 1}`)
      expect(v.text.trim().length, `Psalms 119:${i + 1} has no text`).toBeGreaterThan(0)
    })
  })
})

/* ======================================================================== */
/*  3. Text search                                                           */
/* ======================================================================== */

test.describe('text search', () => {
  test('a multi-word query requires every term, not any of them', async () => {
    const results = await search('Jethro Moses', 'text', 0, 40)
    expect(results.length).toBeGreaterThan(0)
    for (const r of results) {
      const text = r.verse.text.toLowerCase()
      expect(text, `${r.verse.ref} is missing "Jethro"`).toContain('jethro')
      expect(text, `${r.verse.ref} is missing "Moses"`).toContain('moses')
    }
  })

  test('an exact phrase outscores the same words scattered', async () => {
    const results = await search('in the beginning', 'text', 0, 40)
    expect(results.length).toBeGreaterThan(1)
    // Only a full phrase match scores 100, and the best match leads.
    expect(results[0].score).toBe(100)
    for (const r of results.filter((x) => x.score === 100)) {
      expect(
        /in\W+the\W+beginning/i.test(r.verse.text),
        `${r.verse.ref} scored 100 without the phrase`
      ).toBe(true)
    }
    expect(results.some((r) => r.verse.ref === 'Genesis 1:1')).toBe(true)
  })

  test('scores stay inside the band the settings are written against', async () => {
    for (const r of await search('faith', 'text', 0, 60)) {
      expect(Number.isInteger(r.score), `${r.verse.ref} score is not whole`).toBe(true)
      expect(r.score).toBeGreaterThanOrEqual(0)
      expect(r.score).toBeLessThanOrEqual(100)
    }
  })

  test('highlights point at words that matched, inside the verse', async () => {
    const results = await search('everlasting life', 'text', 0, 20)
    expect(results.length).toBeGreaterThan(0)
    for (const r of results) {
      expect(r.highlights.length, `${r.verse.ref} matched but highlighted nothing`).toBeGreaterThan(0)
      for (const [a, b] of r.highlights) {
        expect(b).toBeGreaterThan(a)
        expect(a).toBeGreaterThanOrEqual(0)
        expect(b).toBeLessThanOrEqual(r.verse.text.length)
        const marked = r.verse.text.slice(a, b)
        expect(
          /life|everlasting/i.test(marked),
          `${r.verse.ref} highlighted "${marked}", which holds no query term`
        ).toBe(true)
      }
    }
  })

  test('a query nothing matches comes back empty rather than approximate', async () => {
    expect(await search('zzqqxx', 'text', 0, 20)).toHaveLength(0)
    expect(await search('', 'text', 0, 20)).toHaveLength(0)
    expect(await search('    ', 'text', 0, 20)).toHaveLength(0)
  })

  test('the limit is honoured and clamped', async () => {
    expect((await search('God', 'text', 0, 3)).length).toBe(3)
    // 200 is the ceiling; a query asking for a thousand rows must not get them.
    expect((await search('God', 'text', 0, 1000)).length).toBeLessThanOrEqual(200)
    // A nonsense limit still answers with a row rather than with nothing.
    expect((await search('God', 'text', 0, -5)).length).toBe(1)
  })

  test('a translation that is not installed falls back rather than failing', async () => {
    // A stale translation id in a saved query still answers, from the default.
    const results = await search('in the beginning', 'text', 0, 10, 'ZZZZ')
    expect(results.length).toBeGreaterThan(0)
    expect(results[0].verse.translation).toBe('KJV')
  })

  test('a reference query is answered by the reference tier alone', async () => {
    const results = await search('Romans 8:1-4', 'text', 0, 40)
    expect(results).toHaveLength(4)
    for (const r of results) {
      expect(r.matchedBy).toBe('reference')
      expect(r.score).toBe(100)
      expect(r.highlights).toHaveLength(0)
    }
    expect(results.map((r) => r.verse.verse)).toEqual([1, 2, 3, 4])
  })

  test('several references in one query all come back', async () => {
    const results = await search('John 3:16 and Romans 8:28', 'text', 0, 40)
    const refs = results.map((r) => r.verse.ref)
    expect(refs).toContain('John 3:16')
    expect(refs).toContain('Romans 8:28')
    expect(results.every((r) => r.matchedBy === 'reference')).toBe(true)
  })
})

/* ======================================================================== */
/*  4. Ranking, thresholds, and Cloud against Local                          */
/* ======================================================================== */

test.describe('ranking and thresholds', () => {
  test.beforeAll(async () => {
    // Keep the meaning-matching tier local and deterministic: the online
    // re-rank is a model call, and this group is about the ranking rules.
    await patch({ bible: { paraphrase: { enabled: true, mode: 'offline' } } })
    // The semantic tier is only itself once its index exists; before that the
    // service deliberately widens searches, which would mask the thresholds.
    const built = await invoke<{ ok: boolean; vectors: number }>(h.page, 'bible:buildIndex', 'KJV')
    expect(built.ok, 'the semantic index must build for these to mean anything').toBe(true)
    expect(built.vectors).toBeGreaterThan(30_000)
  })

  test('results are ranked best first in every mode', async () => {
    for (const mode of ['text', 'auto', 'ai'] as const) {
      const results = await search('mercy and truth', mode, 0, 30)
      expect(results.length, `${mode} found nothing to rank`).toBeGreaterThan(1)
      const scores = results.map((r) => r.score)
      expect(scores, `${mode} results are out of order`).toEqual([...scores].sort((a, b) => b - a))
    }
  })

  test('equally good word matches are listed in canonical order', async () => {
    // Ties break by verse row, so two equally good matches read like a Bible
    // rather than in whatever order the index happened to hold them.
    const results = await search('shepherd', 'text', 0, 60)
    const order = (v: Verse): number => v.bookIndex * 1e6 + v.chapter * 1e3 + v.verse
    for (let i = 1; i < results.length; i++) {
      if (results[i].score !== results[i - 1].score) continue
      expect(
        order(results[i].verse),
        `${results[i - 1].verse.ref} and ${results[i].verse.ref} tie but are out of canonical order`
      ).toBeGreaterThan(order(results[i - 1].verse))
    }
  })

  test('a high threshold does not empty a perfectly good word search', async () => {
    // In word search the number means "how well the words match", so it is
    // capped: an operator who raised the bar for paraphrase detection must not
    // lose plain word search along with it.
    const loose = await search('mercy and truth', 'text', 0, 40)
    const strict = await search('mercy and truth', 'text', 100, 40)
    expect(loose.length).toBeGreaterThan(0)
    expect(strict.length, 'a 100% bar wiped out the word search').toBe(loose.length)
  })

  test('in Cloud the threshold really is a confidence bar', async () => {
    const loose = await search('mercy and truth', 'ai', 0, 40)
    const strict = await search('mercy and truth', 'ai', 100, 40)
    expect(loose.length).toBeGreaterThan(strict.length)
    for (const r of strict) expect(r.score, `${r.verse.ref} slipped past a 100% bar`).toBe(100)
  })

  test('every Cloud result clears the bar, and raising it never widens the set', async () => {
    const query = 'the lord is my shepherd'
    let previous = Number.MAX_SAFE_INTEGER
    for (const threshold of [0, 40, 60, 80, 95]) {
      const results = await search(query, 'ai', threshold, 60)
      for (const r of results) {
        expect(r.score, `${r.verse.ref} scored ${r.score} under a ${threshold}% bar`).toBeGreaterThanOrEqual(
          threshold
        )
      }
      expect(results.length, `${threshold}% returned more than the looser bar did`).toBeLessThanOrEqual(
        previous
      )
      previous = results.length
    }
  })

  test('Cloud never finds less than Local', async () => {
    // The rule the operator relies on: turning the smarter setting on cannot
    // take results away. Rare proper nouns are the case that broke before —
    // the vector tier blurs exactly the names a word index nails.
    for (const query of ['Jethro', 'Melchizedek', 'Onesimus', 'Nebuchadnezzar', 'leviathan']) {
      const local = await search(query, 'text', 0, 60)
      expect(local.length, `the word index should find "${query}"`).toBeGreaterThan(0)
      const cloud = await search(query, 'ai', 0, 60)
      const found = new Set(cloud.map((r) => r.verse.ref))
      for (const hit of local) {
        expect(found.has(hit.verse.ref), `${hit.verse.ref} is missing from Cloud for "${query}"`).toBe(true)
      }
    }
  })

  test('Cloud keeps the word hits even with the online re-rank in play', async () => {
    // With a provider configured the semantic tier is re-scored by a model.
    // Whatever the model decides, the literal matches must survive it.
    await patch({ bible: { paraphrase: { enabled: true, mode: 'online' } } })
    try {
      const local = await search('Jethro', 'text', 0, 60)
      const cloud = await search('Jethro', 'ai', 0, 60)
      const found = new Set(cloud.map((r) => r.verse.ref))
      for (const hit of local) {
        expect(found.has(hit.verse.ref), `${hit.verse.ref} was lost to the re-rank`).toBe(true)
      }
    } finally {
      await patch({ bible: { paraphrase: { mode: 'offline' } } })
    }
  })
})

/* ======================================================================== */
/*  5. Detection: direct quotes and paraphrase                               */
/* ======================================================================== */

test.describe('detection', () => {
  test.beforeAll(async () => {
    await patch({
      bible: { paraphrase: { enabled: true, mode: 'offline', strict: true, threshold: 60 } }
    })
  })

  const detect = (text: string): Promise<Detection[]> =>
    invoke<Detection[]>(h.page, 'transcribe:detect', text)

  test('a spoken reference is detected as a direct quote, with its text', async () => {
    const direct = (await detect('Turn with me to Romans chapter eight verse twenty eight this morning.')).filter(
      (d) => d.kind === 'direct'
    )
    expect(direct.length).toBeGreaterThan(0)
    expect(direct[0].ref).toContain('Romans 8:28')
    expect(direct[0].confidence).toBe(100)
    expect(direct[0].verses[0].text.toLowerCase()).toContain('all things work together')
    // The operator has to be able to see what was heard before trusting it.
    expect(direct[0].sourceText).toContain('Turn with me')
  })

  test('two references in one sentence are both detected, once each', async () => {
    const refs = (
      await detect('We read John 3:16 last week, and John 3:16 again, but today we are in Psalm 23:1.')
    )
      .filter((d) => d.kind === 'direct')
      .map((d) => d.ref)
    expect(refs).toContain('John 3:16')
    expect(refs.some((r) => r.startsWith('Psalms 23:1'))).toBe(true)
    expect(new Set(refs).size, 'the same reference must not be detected twice').toBe(refs.length)
  })

  test('ordinary speech is never read as a reference', async () => {
    // Tier one runs on every finalised line of the transcript, so a false
    // positive here is a verse on the audience screen for no reason at all.
    for (const line of [
      'Good morning church, it is wonderful to see you all today.',
      'We have three announcements and the offering will be taken shortly.',
      'I was twenty eight when I came to faith, and that was nineteen years ago.',
      'Turn to your neighbour and say hello, then take a seat.'
    ]) {
      const direct = (await detect(line)).filter((d) => d.kind === 'direct')
      expect(direct.map((d) => d.ref), `"${line}" was read as a reference`).toEqual([])
    }
  })

  test('a near-quotation is detected as a paraphrase, and only while the switch is on', async () => {
    const spoken = 'god loved the world so much that he gave his one and only son for us'

    const paraphrase = (await detect(spoken)).filter((d) => d.kind === 'paraphrase')
    expect(paraphrase.length, 'the paraphrase tier found nothing').toBeGreaterThan(0)
    expect(paraphrase.map((d) => d.ref)).toContain('John 3:16')
    expect(paraphrase[0].confidence).toBeGreaterThanOrEqual(60)

    await patch({ bible: { paraphrase: { enabled: false } } })
    try {
      expect(await detect(spoken), 'the switch is off, so nothing should be detected').toHaveLength(0)
    } finally {
      await patch({ bible: { paraphrase: { enabled: true } } })
    }
  })

  test('the paraphrase threshold is a real bar', async () => {
    const spoken = 'god loved the world so much that he gave his one and only son for us'
    await patch({ bible: { paraphrase: { threshold: 100 } } })
    try {
      const found = (await detect(spoken)).filter((d) => d.kind === 'paraphrase')
      expect(found, 'nothing is 100% certain').toHaveLength(0)
    } finally {
      await patch({ bible: { paraphrase: { threshold: 60 } } })
    }
  })

  test('a spoken hundreds number is one reference, not two', async () => {
    /*
     * "and" is not a numeral, so it ended the number run: "Psalm one hundred
     * and nineteen" normalised to "Psalm 100 and 19" and raised Psalms 100
     * alongside the right psalm. With Auto live on, the wrong one could reach
     * the congregation.
     *
     * The number words also survived into the paraphrase tier, where they
     * found a home in a genealogy — Genesis 11:25 at 72%. Naming a book is
     * announcement enough for the citation stripper.
     */
    await patch({ bible: { paraphrase: { enabled: true, strict: true, threshold: 60 } } })
    const refs = (await detect('Turn with me to Psalm one hundred and nineteen this morning.')).map(
      (d) => d.ref
    )
    // A chapter opens at its first verse; the whole of Psalm 119 is not a card.
    expect(refs, 'the psalm the preacher named must be found').toContain('Psalms 119:1')
    expect(refs, 'nothing else may be raised alongside it').toEqual(['Psalms 119:1'])
  })

  test('"and" between two numbers still separates them', async () => {
    const refs = (await detect('We will read Psalm one and Psalm two together.')).map((d) => d.ref)
    expect(refs).toContain('Psalms 1:1')
    expect(refs).toContain('Psalms 2:1')
  })

  test('a sentence that merely borrows biblical words is not a paraphrase', async () => {
    // The service's own note, in search.ts: a confidence number cannot tell a
    // paraphrase from a sentence that borrows biblical vocabulary ("please
    // stand as we sing the next song" scores in the seventies against Psalm
    // 96:1), and "the strict word-overlap gate in the detection service is
    // what that is for". This is the shipped configuration — strict on, the
    // default 60% bar — and with Auto live on these go straight to the
    // congregation, which the same file calls far worse than no verse at all.
    await patch({ bible: { paraphrase: { enabled: true, strict: true, threshold: 60 } } })
    for (const line of [
      'please stand as we sing the next song of praise to the lord together',
      'I was twenty eight when I came to faith, and that was nineteen years ago',
      'we are going to take up the offering now so please have your envelopes ready',
      'it is good to see so many new faces here with us this morning'
    ]) {
      const found = (await detect(line)).filter((d) => d.kind === 'paraphrase')
      expect(found.map((d) => d.ref), `"${line}" put a verse on screen`).toEqual([])
    }
  })
})

/* ======================================================================== */
/*  6. Translations: import, replace, install, uninstall                     */
/* ======================================================================== */

/** A small, well-formed translation whose text nothing else in the app has. */
const bibleFile = (id: string, marker: string, extra: Array<[number, number, number, string]> = []): string => {
  const file = join(SCRATCH, `${id}.json`)
  writeFileSync(
    file,
    JSON.stringify({
      translation: { id, name: `Spec 34 ${id}`, language: 'en', copyright: 'Test fixture.' },
      verses: [
        { b: 43, c: 3, v: 16, t: `${marker} for God so loved the world.` },
        { b: 43, c: 3, v: 17, t: `${marker} God sent not his Son to condemn the world.` },
        { b: 19, c: 23, v: 1, t: `${marker} the LORD is my shepherd.` },
        ...extra.map(([b, c, v, t]) => ({ b, c, v, t }))
      ]
    })
  )
  return file
}

test.describe('translations', () => {
  test('importing a translation makes its own text the one that is served', async () => {
    const imported = await invoke<BibleTranslation[]>(h.page, 'bible:importFile', [bibleFile('T34A', 'ALPHA')])
    expect(imported.map((t) => t.id)).toEqual(['T34A'])
    expect(await ids()).toContain('T34A')

    const verses = await invoke<Verse[]>(h.page, 'bible:chapter', 'T34A', 'John', 3)
    // Two verses, and the text is mine — not the KJV's.
    expect(verses).toHaveLength(2)
    expect(verses[0].text).toContain('ALPHA')
    expect(verses[0].translation).toBe('T34A')

    // And the KJV is untouched by the import.
    const kjv = await invoke<Verse[]>(h.page, 'bible:chapter', 'KJV', 'John', 3)
    expect(kjv.length).toBeGreaterThan(30)
    expect(kjv[15].text).not.toContain('ALPHA')
  })

  test('a partial translation only claims the books it actually holds', async () => {
    // The browse popover lists these, so claiming 66 books would offer the
    // operator chapters with nothing behind them.
    const books = await invoke<BibleBook[]>(h.page, 'bible:books', 'T34A')
    expect(books.map((b) => b.name).sort()).toEqual(['John', 'Psalms'])
  })

  test('re-importing the same id replaces the text rather than duplicating it', async () => {
    const before = (await ids()).filter((id) => id === 'T34A').length
    await invoke<BibleTranslation[]>(h.page, 'bible:importFile', [bibleFile('T34A', 'BETA')])

    expect((await ids()).filter((id) => id === 'T34A').length, 'no second copy').toBe(before)
    const verses = await invoke<Verse[]>(h.page, 'bible:chapter', 'T34A', 'John', 3)
    expect(verses[0].text).toContain('BETA')
    expect(verses[0].text, 'the old text must be gone, not shadowed').not.toContain('ALPHA')
  })

  test('an import cannot smuggle in a verse the canon does not have', async () => {
    // Clamping to the canon is what stops a bad feed painting "Genesis 51:9"
    // on the audience display mid-service.
    await invoke<BibleTranslation[]>(h.page, 'bible:importFile', [
      bibleFile('T34C', 'GAMMA', [
        [1, 51, 9, 'GAMMA a chapter Genesis does not have.'],
        [43, 3, 200, 'GAMMA a verse John 3 does not have.'],
        [43, 4, 1, 'GAMMA a verse that is real.']
      ])
    ])

    expect(await invoke<Verse[]>(h.page, 'bible:chapter', 'T34C', 'Genesis', 51)).toHaveLength(0)
    const john3 = await invoke<Verse[]>(h.page, 'bible:chapter', 'T34C', 'John', 3)
    expect(john3.map((v) => v.verse)).toEqual([16, 17])
    // The legitimate verse in the same file still landed.
    expect((await invoke<Verse[]>(h.page, 'bible:chapter', 'T34C', 'John', 4))[0].text).toContain('real')
  })

  test('a plain-text translation imports, written out or delimited', async () => {
    const file = join(SCRATCH, 'T34TXT.txt')
    writeFileSync(
      file,
      [
        '# a comment line the importer should skip',
        'John 1:1 DELTA In the beginning was the Word.',
        'John 1:2 DELTA The same was in the beginning with God.',
        'this line is prose and names no verse',
        'Gen\t1\t1\tDELTA tab delimited in the beginning.'
      ].join('\n')
    )

    const imported = await invoke<BibleTranslation[]>(h.page, 'bible:importFile', [file])
    expect(imported).toHaveLength(1)
    const id = imported[0].id

    const john = await invoke<Verse[]>(h.page, 'bible:chapter', id, 'John', 1)
    expect(john.map((v) => v.verse), 'the comment and the prose line contributed nothing').toEqual([1, 2])
    expect(john[0].text).toContain('DELTA In the beginning was the Word')
    expect((await invoke<Verse[]>(h.page, 'bible:chapter', id, 'Genesis', 1))[0].text).toContain('tab delimited')

    await invoke(h.page, 'bible:uninstall', id)
  })

  test('an id is derived from the file name, sanitised and bounded', async () => {
    const file = join(SCRATCH, 't34-weird_name!.json')
    writeFileSync(file, JSON.stringify({ verses: [{ b: 65, c: 1, v: 3, t: 'EPSILON beloved.' }] }))
    const imported = await invoke<BibleTranslation[]>(h.page, 'bible:importFile', [file])
    expect(imported).toHaveLength(1)
    // Upper case, alphanumeric, at most twelve characters — also a safe file name.
    expect(imported[0].id).toBe('T34WEIRDNAME')
    await invoke(h.page, 'bible:uninstall', imported[0].id)
  })

  test('a file with nothing readable in it is refused and changes nothing', async () => {
    const before = await ids()
    const garbage = join(SCRATCH, 't34-garbage.txt')
    writeFileSync(garbage, 'this file has no verses in it whatsoever\njust prose\n')
    const broken = join(SCRATCH, 't34-broken.json')
    writeFileSync(broken, '{ not valid json ')

    expect(await invoke<BibleTranslation[]>(h.page, 'bible:importFile', [garbage])).toHaveLength(0)
    expect(await invoke<BibleTranslation[]>(h.page, 'bible:importFile', [broken])).toHaveLength(0)
    expect(await ids()).toEqual(before)
  })

  test('installing something already installed is a no-op, not a download', async () => {
    const started = Date.now()
    const done = await invoke<BibleTranslation>(h.page, 'bible:install', 'KJV')
    expect(done.id).toBe('KJV')
    expect(done.installed).toBe(true)
    // A download could not finish this fast; the manifest answered.
    expect(Date.now() - started).toBeLessThan(3000)
  })

  test('the built-in catalog describes real, installable translations', async () => {
    const catalog = await invoke<BibleTranslation[]>(h.page, 'bible:catalog')
    expect(catalog.length).toBeGreaterThan(3)
    expect(catalog.map((t) => t.id)).toContain('KJV')
    const installed = new Set(await ids())
    for (const t of catalog) {
      expect(t.id, 'a catalog id has to be a usable translation id').toMatch(/^[A-Z0-9]{1,12}$/)
      expect(t.name.length).toBeGreaterThan(0)
      expect(t.language.length).toBeGreaterThan(0)
      expect(t.installed, `${t.id} installed flag disagrees with the store`).toBe(installed.has(t.id))
    }
  })

  test('a third-party catalog is filtered before it reaches the operator', async () => {
    // Everything a stranger's JSON says becomes a download URL, so only the
    // entries the app could safely fetch over https are kept.
    const server: Server = createServer((_req, res) => {
      res.setHeader('content-type', 'application/json')
      res.end(
        JSON.stringify({
          translations: [
            { id: 'T34OK', name: 'Spec 34 remote', language: 'en', url: 'https://example.invalid/ok.json' },
            { id: 'T34HTTP', name: 'Plain http', language: 'en', url: 'http://example.invalid/t34.json' },
            { id: 'T34FILE', name: 'Local file', language: 'en', url: 'file:///etc/passwd' },
            { id: 'T34NOURL', name: 'No url at all', language: 'en' },
            { id: '', name: 'No id', language: 'en', url: 'https://example.invalid/x.json' },
            { id: 'KJV', name: 'Impostor KJV', language: 'en', url: 'https://example.invalid/kjv.json' }
          ]
        })
      )
    })
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
    const { port } = server.address() as { port: number }

    try {
      const found = await invoke<BibleTranslation[]>(
        h.page,
        'bible:catalog',
        `http://127.0.0.1:${port}/catalog.json`
      )
      expect(found.map((t) => t.id)).toEqual(['T34OK'])
      expect(found[0].source).toBe('thirdparty')
    } finally {
      await new Promise<void>((done) => server.close(() => done()))
    }
  })

  test('removing a translation removes it, its star, and moves the default off it', async () => {
    // T34A is installed alongside the KJV, so this removal is allowed.
    await patch({ bible: { defaultTranslation: 'T34A', starred: ['T34A', 'KJV'] } })
    expect((await settings()).bible.defaultTranslation).toBe('T34A')

    await invoke(h.page, 'bible:uninstall', 'T34A')

    const after = await ids()
    expect(after).not.toContain('T34A')
    expect(after).toContain('KJV')
    // Leaving the default pointing at something that is gone would make every
    // later lookup fall back silently to whatever happened to be first.
    expect(after).toContain((await settings()).bible.defaultTranslation)
    // A star left behind showed on the store's catalog, and came back with the translation.
    expect((await settings()).bible.starred).toEqual(['KJV'])
  })

  test('a star left on a translation removed before is gone at the next start', async () => {
    const first = await launch()
    await invoke(first.page, 'settings:patch', { bible: { starred: ['KJV', 'GONE34'] } })
    await first.app.close()
    const again = await launch({ userData: first.userData })
    try {
      expect((await invoke<Settings>(again.page, 'settings:get')).bible.starred).toEqual(['KJV'])
    } finally {
      await again.close()
    }
  })

  test('the last translation cannot be removed, whichever one it is', async () => {
    // A second app with its own library, so tearing it down affects nothing.
    const solo = await launch()
    try {
      await invoke<BibleTranslation[]>(solo.page, 'bible:importFile', [bibleFile('T34SOLO', 'SOLO')])
      const both = await invoke<BibleTranslation[]>(solo.page, 'bible:translations')
      expect(both.map((t) => t.id).sort()).toEqual(['KJV', 'T34SOLO'])

      // Two installed: removing one is allowed, even the bundled one.
      await invoke(solo.page, 'bible:uninstall', 'KJV')
      const left = await invoke<BibleTranslation[]>(solo.page, 'bible:translations')
      expect(left.map((t) => t.id)).toEqual(['T34SOLO'])

      // One left: the rule is about the count, not about the KJV being special.
      await invoke(solo.page, 'bible:uninstall', 'T34SOLO')
      const still = await invoke<BibleTranslation[]>(solo.page, 'bible:translations')
      expect(still.map((t) => t.id), 'the app must never be left with no Bible').toEqual(['T34SOLO'])
      // And it still answers lookups afterwards.
      expect((await invoke<Verse[]>(solo.page, 'bible:chapter', 'T34SOLO', 'John', 3))[0].text).toContain('SOLO')

      // Installed again, the bundled one comes back from the copy the app ships with, and says so as a download does.
      const back = await invoke<BibleTranslation>(solo.page, 'bible:install', 'KJV')
      expect(back.installed).toBe(true)
      await expect(solo.page.locator('[role="status"]').filter({ hasText: 'King James Version installed.' })).toHaveCount(1)
    } finally {
      await solo.close()
    }
  })
})

/* ======================================================================== */
/*  7. Compare                                                               */
/* ======================================================================== */

test.describe('compare', () => {
  test('every requested translation gets an answer, installed or not', async () => {
    const result = await invoke<Record<string, Verse[]>>(h.page, 'bible:compare', 'John 3:16', [
      'KJV',
      'T34C',
      'NOTINSTALLED'
    ])
    expect(Object.keys(result).sort()).toEqual(['KJV', 'NOTINSTALLED', 'T34C'])
    expect(result.KJV[0].text).toContain('God so loved')
    expect(result.T34C[0].text).toContain('GAMMA')
    // A translation we do not hold is an empty column, never someone else's text.
    expect(result.NOTINSTALLED).toHaveLength(0)
  })

  test('translation ids are normalised and duplicates collapse', async () => {
    const result = await invoke<Record<string, Verse[]>>(h.page, 'bible:compare', 'John 3:16', [
      'kjv',
      'K.J.V',
      'KJV'
    ])
    expect(Object.keys(result)).toEqual(['KJV'])
    expect(result.KJV).toHaveLength(1)
  })

  test('only the first reference is compared', async () => {
    // Two passages side by side would put unrelated text in the same column.
    const result = await invoke<Record<string, Verse[]>>(
      h.page,
      'bible:compare',
      'John 3:16 and Romans 8:28',
      ['KJV']
    )
    expect(result.KJV).toHaveLength(1)
    expect(result.KJV[0].ref).toBe('John 3:16')
  })

  test('an unparseable reference produces empty columns, not invented ones', async () => {
    const result = await invoke<Record<string, Verse[]>>(h.page, 'bible:compare', 'Hesitations 4:1', [
      'KJV',
      'T34C'
    ])
    expect(Object.keys(result).sort()).toEqual(['KJV', 'T34C'])
    expect(Object.values(result).flat()).toHaveLength(0)
  })

  test('the compare view shows each translation and sends the one that was picked', async () => {
    await goTo(h.page, 'bible')
    await invoke(h.page, 'program:clear')
    await h.page.evaluate(() => window.__STORE__.getState().setOverlay({ compareOpen: { ref: 'John 3:16' } }))

    const dialog = h.page.getByRole('dialog')
    await expect(dialog).toBeVisible()
    // Add the imported translation to the comparison.
    await dialog.getByRole('button', { name: 'T34C', exact: true }).click()
    await expect(dialog.getByText(/GAMMA for God so loved/)).toBeVisible()
    await expect(dialog.getByText(/For God so loved the world/)).toBeVisible()

    // "Go live" on a card sends THAT card's translation, not the current one.
    await dialog
      .locator('[class*="cmpCard"]')
      .filter({ hasText: 'GAMMA' })
      .getByRole('button', { name: /Go live/i })
      .click()

    await expect.poll(async () => (await liveScripture())?.translation).toBe('T34C')
    const live = await liveScripture()
    expect(live?.type).toBe('scripture')
    expect(live?.verses[0].text).toContain('GAMMA')

    await h.page.keyboard.press('Escape')
    await expect(dialog).toBeHidden()
    await invoke(h.page, 'program:clear')
  })
})

/* ======================================================================== */
/*  8. The chapter browser                                                   */
/* ======================================================================== */

test.describe('the chapter browser', () => {
  test.beforeEach(async () => {
    await goTo(h.page, 'bible')
    await h.page.evaluate(() => window.__STORE__.getState().setVerseTab('bible'))
    await invoke(h.page, 'program:clear')
    await h.page.waitForTimeout(150)
  })

  test('a reference loads its chapter and lands on the verse asked for', async () => {
    await h.page.getByLabel('Bible reference').fill('Psalm 23:4')
    await h.page.getByRole('button', { name: 'Load' }).click()

    await expect
      .poll(async () => (await storeState<Verse[]>(h.page, 'chapterVerses')).length)
      .toBe(6)
    const verses = await storeState<Verse[]>(h.page, 'chapterVerses')
    expect(verses[0].ref).toBe('Psalms 23:1')
    // The whole chapter is loaded, and the cursor sits on the verse named.
    expect(await storeState<number>(h.page, 'currentVerseIndex')).toBe(3)
  })

  test('a reference we do not recognise says so and leaves the chapter alone', async () => {
    const before = await storeState<Verse[]>(h.page, 'chapterVerses')
    await h.page.getByLabel('Bible reference').fill('Hezekiah 4:12')
    await h.page.getByRole('button', { name: 'Load' }).click()

    await expect(h.page.getByText(/is not a valid reference/i)).toBeVisible()
    // Silently wiping the passage the operator was reading would be worse than
    // the error message.
    expect(await storeState<Verse[]>(h.page, 'chapterVerses')).toEqual(before)
  })

  test('the arrow keys walk the chapter, Home and End jump to its ends', async () => {
    await h.page.getByLabel('Bible reference').fill('Psalm 23:1')
    await h.page.getByRole('button', { name: 'Load' }).click()
    await expect.poll(async () => (await storeState<Verse[]>(h.page, 'chapterVerses')).length).toBe(6)

    const list = h.page.getByRole('group', { name: /arrow keys move/i })
    await list.focus()
    await list.press('ArrowDown')
    await list.press('ArrowDown')
    expect(await storeState<number>(h.page, 'currentVerseIndex')).toBe(2)
    await list.press('ArrowUp')
    expect(await storeState<number>(h.page, 'currentVerseIndex')).toBe(1)
    await list.press('End')
    expect(await storeState<number>(h.page, 'currentVerseIndex')).toBe(5)
    await list.press('Home')
    expect(await storeState<number>(h.page, 'currentVerseIndex')).toBe(0)
    // Walking a chapter is navigation; nothing has been sent to the audience.
    expect((await programState()).content).toBeNull()
  })

  test('Enter sends a verse only when the operator asked it to', async () => {
    await patch({ bible: { general: { goLiveOnEnter: false } } })
    await h.page.getByLabel('Bible reference').fill('Psalm 23:1')
    await h.page.getByRole('button', { name: 'Load' }).click()
    await expect.poll(async () => (await storeState<Verse[]>(h.page, 'chapterVerses')).length).toBe(6)

    const list = h.page.getByRole('group', { name: /arrow keys move/i })
    await list.focus()
    await list.press('Enter')
    await h.page.waitForTimeout(400)
    expect((await programState()).content, 'the setting is off, so Enter must not go live').toBeNull()
    await expect(h.page.getByRole('status').filter({ hasText: /Go live on Enter key/i })).toBeVisible()

    // Shift+Enter is the documented way through, whatever the setting says.
    await list.press('Shift+Enter')
    await expect.poll(async () => (await liveScripture())?.type).toBe('scripture')
    expect((await programState()).content).toMatchObject({ ref: 'Psalms 23:1' })

    await invoke(h.page, 'program:clear')
    await patch({ bible: { general: { goLiveOnEnter: true } } })
  })

  test('Browse Bible drills books to chapters to verses and loads the result', async () => {
    await h.page.getByRole('button', { name: /Browse Bible/i }).click()
    await h.page.getByLabel('Filter books').fill('Habakkuk')
    await h.page.getByRole('button', { name: /^Habakkuk/ }).click()

    // The columns are books, chapters, verses. Habakkuk has three chapters,
    // and its third holds nineteen verses.
    const columns = h.page.locator('[class*="browseColBody"]')
    await columns.nth(1).getByRole('button').nth(2).click()
    await columns.nth(2).getByRole('button').nth(1).click()

    await expect.poll(async () => (await storeState<Verse[]>(h.page, 'chapterVerses')).length).toBe(19)
    const verses = await storeState<Verse[]>(h.page, 'chapterVerses')
    expect(verses[0].ref).toBe('Habakkuk 3:1')
    expect(await storeState<number>(h.page, 'currentVerseIndex')).toBe(1)
    expect(await storeState<string>(h.page, 'bibleRef')).toBe('Habakkuk 3:2')
  })

  test('the Bible tab follows the live verse when it is asked to', async () => {
    await patch({ bible: { general: { followLiveInBibleTab: true } } })
    await h.page.getByLabel('Bible reference').fill('Psalm 23:1')
    await h.page.getByRole('button', { name: 'Load' }).click()
    await expect.poll(async () => (await storeState<Verse[]>(h.page, 'chapterVerses')).length).toBe(6)
    expect(await storeState<number>(h.page, 'currentVerseIndex')).toBe(0)

    // Something else — a detection, another operator, the web remote — puts a
    // verse of this chapter on the screen. The browser should chase it.
    const verses = await versesOf('Psalm 23:5')
    await invoke(h.page, 'program:show', {
      type: 'scripture',
      verses,
      ref: 'Psalms 23:5',
      translation: 'KJV'
    })
    await expect.poll(async () => storeState<number>(h.page, 'currentVerseIndex')).toBe(4)
    await invoke(h.page, 'program:clear')
  })

  test('the Bible tab opens the chapter a live verse is in, not just its own', async () => {
    /*
     * The half of following that was missing, and the half that matters.
     *
     * Following only moved the cursor when the live verse was already in the
     * chapter on screen, and gave up otherwise — so it worked inside a chapter
     * and never between them, which is where a sermon spends its time. Watched
     * on a recorded service: the browser sat on Genesis 1, where it opens, for
     * the whole sermon while Matthew 19:26 was detected at full confidence and
     * live on every screen in the building.
     */
    await patch({ bible: { general: { followLiveInBibleTab: true } } })
    await h.page.getByLabel('Bible reference').fill('Genesis 1')
    await h.page.getByRole('button', { name: 'Load' }).click()
    await expect.poll(async () => storeState<string>(h.page, 'bibleRef')).toBe('Genesis 1')

    const verses = await versesOf('Matthew 19:26')
    await invoke(h.page, 'program:show', {
      type: 'scripture',
      verses,
      ref: 'Matthew 19:26',
      translation: 'KJV'
    })

    await expect
      .poll(async () => storeState<string>(h.page, 'bibleRef'), {
        message: 'the browser stayed in Genesis while another book was live'
      })
      .toBe('Matthew 19:26')
    // Matthew 19 holds thirty verses, and the cursor sits on the twenty-sixth.
    await expect.poll(async () => (await storeState<Verse[]>(h.page, 'chapterVerses')).length).toBe(30)
    expect(await storeState<number>(h.page, 'currentVerseIndex')).toBe(25)
    await invoke(h.page, 'program:clear')
  })

  test('but not while the operator is part way through typing a reference', async () => {
    // Loading a chapter rewrites the reference box, so chasing a verse that
    // goes live mid-keystroke would throw away what was being typed.
    await patch({ bible: { general: { followLiveInBibleTab: true } } })
    await h.page.getByLabel('Bible reference').fill('Genesis 1')
    await h.page.getByRole('button', { name: 'Load' }).click()
    await expect.poll(async () => storeState<string>(h.page, 'bibleRef')).toBe('Genesis 1')

    await h.page.getByLabel('Bible reference').fill('Habakk')
    const verses = await versesOf('Matthew 19:26')
    await invoke(h.page, 'program:show', {
      type: 'scripture',
      verses,
      ref: 'Matthew 19:26',
      translation: 'KJV'
    })
    await expect(h.page.getByLabel('Bible reference')).toHaveValue('Habakk')
    expect(await storeState<string>(h.page, 'bibleRef')).toBe('Genesis 1')
    await invoke(h.page, 'program:clear')
  })
})

/* ======================================================================== */
/*  9. Starring, the Detected rail and AI notes                              */
/* ======================================================================== */

/** A detection shaped exactly as the transcription service emits one. */
async function seedDetection(ref: string, over: Partial<Detection> = {}): Promise<Detection> {
  const verses = await versesOf(ref)
  expect(verses.length, `${ref} needs real verse text to seed`).toBeGreaterThan(0)
  return {
    id: `t34-${ref.replace(/\W+/g, '-')}`,
    kind: 'direct',
    ref: verses[0].ref,
    verses,
    confidence: 99,
    sourceText: `heard: ${ref}`,
    at: Date.now(),
    starred: false,
    read: false,
    wentLive: false,
    ...over
  }
}

const clearFeed = async (): Promise<void> => {
  await h.page.evaluate(() => window.__STORE__.setState({ detections: [], aiNotes: [] }))
  await h.page.evaluate(() => window.__STORE__.getState().setDetFilter('All'))
}

test.describe('starring and the Detected rail', () => {
  test.beforeEach(async () => {
    await goTo(h.page, 'bible')
    await invoke(h.page, 'program:clear')
    await clearFeed()
    await h.page.waitForTimeout(150)
  })

  test('starring a search result keeps it in the rail, and unstarring lets it go', async () => {
    await h.page.evaluate(() => window.__STORE__.getState().setVerseTab('chat'))
    await h.page.evaluate(() => window.__STORE__.getState().runSearch('Melchizedek'))
    await expect
      .poll(async () => (await storeState<Array<{ results: unknown[] }>>(h.page, 'chatEntries')).at(-1)?.results.length ?? 0)
      .toBeGreaterThan(0)

    const chat = h.page.locator('[class*="chatBody"]')
    const star = chat.getByRole('button', { name: /^Star / }).first()
    const ref = (await star.getAttribute('aria-label'))!.replace(/^Star /, '')
    await star.click()

    const starred = await storeState<Detection[]>(h.page, 'detections')
    expect(starred.some((d) => d.ref === ref && d.starred), `${ref} was not starred`).toBe(true)
    // Starring is not sending: the star swallows the click that would go live.
    expect((await programState()).content).toBeNull()

    // The star filter is the point of starring: it survives the rest of the service.
    await h.page.getByRole('tab', { name: '★' }).click()
    await expect(h.page.locator('[class*="detRow"]')).toHaveCount(1)
    await expect(h.page.locator('[class*="detRow"]')).toContainText(ref)

    await chat.getByRole('button', { name: `Unstar ${ref}` }).first().click()
    await expect
      .poll(async () => (await storeState<Detection[]>(h.page, 'detections')).filter((d) => d.starred).length)
      .toBe(0)
    await expect(h.page.locator('[class*="detRow"]')).toHaveCount(0)
    await h.page.getByRole('tab', { name: 'All' }).click()
  })

  test('the filters split verses, notes and starred rows apart', async () => {
    const john = await seedDetection('John 3:16')
    const psalm = await seedDetection('Psalm 23:1', { id: 't34-psalm', starred: true })
    await h.page.evaluate(
      ([a, b]) =>
        window.__STORE__.setState({
          detections: [a, b],
          aiNotes: [
            { id: 't34-note', text: 'Grace is not earned.', type: 'point', at: Date.now(), starred: false, shared: false }
          ]
        }),
      [john, psalm] as const
    )

    const rows = h.page.locator('[class*="detRow"]')
    await expect(rows).toHaveCount(3)
    await h.page.getByRole('tab', { name: 'Verses' }).click()
    await expect(rows).toHaveCount(2)
    await h.page.getByRole('tab', { name: 'Notes' }).click()
    await expect(rows).toHaveCount(1)
    await expect(rows).toContainText('Grace is not earned.')
    await h.page.getByRole('tab', { name: '★' }).click()
    await expect(rows).toHaveCount(1)
    await expect(rows).toContainText('Psalms 23:1')
    await h.page.getByRole('tab', { name: 'All' }).click()
    await expect(rows).toHaveCount(3)
  })

  test('clicking a detected verse sends it and marks it seen', async () => {
    const john = await seedDetection('John 3:16')
    await h.page.evaluate((d) => window.__STORE__.setState({ detections: [d] }), john)

    const row = h.page.locator('[class*="detRow"]').first()
    await expect(row).toContainText('John 3:16')
    await row.click()

    await expect.poll(async () => (await liveScripture())?.ref).toBe('John 3:16')
    const after = await storeState<Detection[]>(h.page, 'detections')
    expect(after[0].wentLive, 'the row has to show it has already been used').toBe(true)
    expect(after[0].read).toBe(true)
    await expect(row).toContainText('live')
  })

  test('Shift+Enter on a selected detection sends that detection', async () => {
    /*
     * The card menu says "Go live  Shift+Enter". The panel had no handler of
     * its own, so the key reached the chapter browser's and sent the verse
     * selected over there instead — Genesis 1:1 here, not John 3:16.
     */
    await h.page.evaluate(() => window.__STORE__.getState().setVerseTab('bible'))
    await h.page.evaluate(() => window.__STORE__.getState().loadChapter('Genesis 1'))
    await expect.poll(async () => (await storeState<Verse[]>(h.page, 'chapterVerses')).length).toBeGreaterThan(0)

    const john = await seedDetection('John 3:16')
    await h.page.evaluate((d) => window.__STORE__.setState({ detections: [d] }), john)
    const row = h.page.locator('[class*="detRow"]').first()
    // Shift-click selects a card without sending it.
    await row.click({ modifiers: ['Shift'] })
    expect((await programState()).content, 'selecting is not sending').toBeNull()

    await h.page.keyboard.press('Shift+Enter')
    await expect.poll(async () => (await liveScripture())?.ref).toBe('John 3:16')
    expect((await storeState<Detection[]>(h.page, 'detections'))[0].wentLive).toBe(true)

    // Back in the chapter browser, the key is the browser's again. Sending
    // John 3:16 moved the browser to John 3, as it follows what goes live, so
    // put it back on Genesis first.
    await invoke(h.page, 'program:clear')
    await h.page.evaluate(() => window.__STORE__.getState().loadChapter('Genesis 1'))
    await expect.poll(async () => (await storeState<Verse[]>(h.page, 'chapterVerses'))[0]?.ref ?? '').toMatch(/^Genesis 1:/)
    await h.page.locator('[class*="verseList"]').first().click()
    await h.page.keyboard.press('Shift+Enter')
    await expect.poll(async () => (await liveScripture())?.ref).toMatch(/^Genesis 1:/)
  })

  test('an AI note goes live as a note, not as scripture', async () => {
    await h.page.evaluate(() =>
      window.__STORE__.setState({
        aiNotes: [
          { id: 't34-note-2', text: 'The cross is the centre of the sermon.', type: 'quote', at: Date.now(), starred: false, shared: false }
        ]
      })
    )
    await h.page.locator('[class*="detRow"]').first().click()

    await expect.poll(async () => (await programState()).content?.type).toBe('note')
    const content = (await programState()).content as unknown as { note: { text: string } }
    expect(content.note.text).toBe('The cross is the centre of the sermon.')
  })

  test('a note can be kept as a slide', async () => {
    await h.page.evaluate(() =>
      window.__STORE__.setState({
        aiNotes: [
          { id: 't34-note-3', text: 'Spec 34 note worth keeping.', type: 'point', at: Date.now(), starred: false, shared: false }
        ]
      })
    )
    await h.page.locator('[class*="detRow"]').first().getByRole('button', { name: 'Add as slide' }).click()
    await confirmDestination(h.page, 'Spec 34 kept notes')

    await expect
      .poll(async () => {
        const items = await storeState<Array<{ slides: Array<{ layers: Array<{ text?: string }> }> }>>(h.page, 'items')
        return items.some((i) => i.slides.some((s) => s.layers.some((l) => l.text?.includes('Spec 34 note worth keeping.'))))
      })
      .toBe(true)
  })

  test('the panel can mark everything read and then clear the feed', async () => {
    const john = await seedDetection('John 3:16')
    const psalm = await seedDetection('Psalm 23:1', { id: 't34-psalm-2' })
    await h.page.evaluate(([a, b]) => window.__STORE__.setState({ detections: [a, b] }), [john, psalm] as const)
    expect((await storeState<Detection[]>(h.page, 'detections')).filter((d) => !d.read)).toHaveLength(2)

    await h.page.getByRole('button', { name: 'Detected options' }).click()
    await h.page.getByRole('menuitem', { name: 'Mark all as read' }).click()
    await expect
      .poll(async () => (await storeState<Detection[]>(h.page, 'detections')).filter((d) => !d.read).length)
      .toBe(0)

    await h.page.getByRole('button', { name: 'Detected options' }).click()
    await h.page.getByRole('menuitem', { name: 'Clear detected' }).click()
    const confirm = h.page.getByRole('dialog')
    await expect(confirm).toBeVisible()
    await confirm.getByRole('button', { name: 'Clear' }).click()

    await expect.poll(async () => (await storeState<Detection[]>(h.page, 'detections')).length).toBe(0)
    expect(await storeState<unknown[]>(h.page, 'aiNotes')).toHaveLength(0)
  })
})

/* ======================================================================== */
/* 10. The verse actions every surface shares                                */
/* ======================================================================== */

test.describe('verse actions', () => {
  /** Right-clicks the first chat result and returns its reference and text. */
  async function openVerseMenu(): Promise<{ ref: string; text: string }> {
    const entries = await storeState<Array<{ results: Array<{ verse: Verse }> }>>(h.page, 'chatEntries')
    const verse = entries.at(-1)!.results[0].verse
    await h.page.locator('[class*="chatBody"] [class*="card"]').first().click({ button: 'right' })
    await expect(h.page.getByRole('menu')).toBeVisible()
    return { ref: verse.ref, text: verse.text }
  }

  test.beforeAll(async () => {
    await goTo(h.page, 'bible')
    await h.page.evaluate(() => window.__STORE__.getState().setVerseTab('chat'))
    await h.page.evaluate(() => window.__STORE__.getState().clearHistory())
    await h.page.evaluate(() => window.__STORE__.getState().runSearch('Onesimus'))
    await expect
      .poll(async () => (await storeState<Array<{ results: unknown[] }>>(h.page, 'chatEntries')).at(-1)?.results.length ?? 0)
      .toBeGreaterThan(0)
  })

  test('Copy text puts the verse and its reference on the clipboard', async () => {
    await invoke(h.page, 'system:clipboardWrite', 'spec-34-placeholder')
    const { ref, text } = await openVerseMenu()
    await h.page.getByRole('menuitem', { name: 'Copy text' }).click()

    await expect.poll(async () => invoke<string>(h.page, 'system:clipboardRead')).toBe(`${text}\n${ref}`)
  })

  test('Compare translations opens the compare view on that verse', async () => {
    const { ref } = await openVerseMenu()
    await h.page.getByRole('menuitem', { name: 'Compare translations' }).click()

    expect(await storeState<{ ref: string } | null>(h.page, 'compareOpen')).toEqual({ ref })
    await h.page.keyboard.press('Escape')
    await expect.poll(async () => storeState<unknown>(h.page, 'compareOpen')).toBeNull()
  })

  test('Add as slide keeps the verse with its reference and translation', async () => {
    const { ref, text } = await openVerseMenu()
    await h.page.getByRole('menuitem', { name: 'Add as slide' }).click()
    await confirmDestination(h.page, `Spec 34 ${ref}`)

    await expect
      .poll(async () => {
        const items = await storeState<
          Array<{ slides: Array<{ scripture?: { ref: string; translation: string }; layers: Array<{ text?: string }> }> }>
        >(h.page, 'items')
        const slide = items.flatMap((i) => i.slides).find((s) => s.scripture?.ref === ref)
        if (!slide) return 'no slide carries the reference'
        if (!slide.layers.some((l) => l.text?.includes(text.slice(0, 30)))) return 'the slide lost the verse text'
        // The reference and translation have to travel with the text, or the
        // slide is unattributed the moment it leaves this screen.
        if (!slide.layers.some((l) => l.text?.includes(`${ref} (KJV)`))) return 'the slide lost its attribution'
        return 'ok'
      })
      .toBe('ok')
  })

  test('Open in Bible tab moves to the chapter the verse is in', async () => {
    const { ref } = await openVerseMenu()
    await h.page.getByRole('menuitem', { name: 'Open in Bible tab' }).click()

    await expect.poll(async () => storeState<string>(h.page, 'verseTab')).toBe('bible')
    expect(await storeState<string>(h.page, 'screen')).toBe('verses')
    const verses = await storeState<Verse[]>(h.page, 'chapterVerses')
    expect(verses.length).toBeGreaterThan(0)
    expect(verses.some((v) => v.ref === ref), `${ref} is not in the chapter that loaded`).toBe(true)
  })
})

/* ======================================================================== */
/* 11. The translation picker                                                */
/* ======================================================================== */

test('starring a translation adds a quick button that switches to it', async () => {
  await invoke<BibleTranslation[]>(h.page, 'bible:importFile', [bibleFile('T34P', 'PICK')])
  await goTo(h.page, 'bible')
  await h.page.getByTitle('Change Bible translation').click()

  const picker = h.page.locator('[class*="transPop"]')
  await picker.getByRole('button', { name: 'Star T34P' }).click()
  await expect.poll(async () => (await settings()).bible.starred.includes('T34P')).toBe(true)
  await h.page.keyboard.press('Escape')

  // The star earns a one-click button on the tab row, and it really switches:
  // the translation in use and the saved default both move with it.
  await h.page.getByTitle('Switch to T34P').click()
  await expect.poll(async () => storeState<string>(h.page, 'translation')).toBe('T34P')
  expect((await settings()).bible.defaultTranslation).toBe('T34P')

  // Put the app back the way the rest of the suite expects it.
  await h.page.evaluate(() => window.__STORE__.getState().setTranslation('KJV'))
  await patch({ bible: { starred: ['KJV'] } })
  await invoke(h.page, 'bible:uninstall', 'T34P')
  await expect.poll(async () => storeState<string>(h.page, 'translation')).toBe('KJV')
})

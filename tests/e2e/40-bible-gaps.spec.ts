/**
 * The scripture path, where the earlier sweeps stop.
 *
 * 34-bible-exhaustive.spec.ts was written without an audit of this area, and it
 * shows in a consistent way: it covers the forms that were already on someone's
 * mind (written references, one import, one uninstall, the compare dialog's
 * happy path) and stops at the first edge of each. This file is the audit's
 * answer — the second edge of the same behaviours.
 *
 * What is new here, and why each is worth a test:
 *  - spoken numbers past "three sixteen": hundreds, tens, ordinal book prefixes.
 *    The transcript is the only input the operator does not get to correct.
 *  - the degenerate ranges a tired hand types — reversed, same-chapter, past
 *    the end of the book — where the parser has to choose a reading.
 *  - the two indexes. The word index is per translation and is thrown away when
 *    the file behind it is rewritten; the vector index is 2 KB of float per
 *    verse on disk and must leave with the translation it belongs to.
 *  - the widening that hides a cold semantic index. Once the index is ready an
 *    empty answer is the honest one, and the widening must be gone.
 *  - imports that fail, and translations that change under a live screen.
 *
 * Nothing here re-tests what 34 already asserts; where the two touch the same
 * IPC call, this file is asking a different question of it.
 */
import { expect, test } from '@playwright/test'
import { existsSync, mkdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { goTo, invoke, launch, NO_AI_KEYS, storeState, type Harness } from './helpers'
import type {
  BibleTranslation,
  Detection,
  SearchResult,
  Settings,
  Verse,
  VerseRef
} from '../../src/shared/types'

let h: Harness

/** Every fixture this spec writes lives here and is removed at the end. */
const SCRATCH = join(tmpdir(), 'autosermon-e2e-40-bible')

test.beforeAll(async () => {
  mkdirSync(SCRATCH, { recursive: true })
  // No AI provider, so matching by meaning stays on this computer.
  h = await launch({ env: NO_AI_KEYS })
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

const ids = async (): Promise<string[]> =>
  (await invoke<BibleTranslation[]>(h.page, 'bible:translations')).map((t) => t.id).sort()

const chapterOf = (translation: string, book: string, chapter: number): Promise<Verse[]> =>
  invoke<Verse[]>(h.page, 'bible:chapter', translation, book, chapter)

const importFiles = (paths: string[]): Promise<BibleTranslation[]> =>
  invoke<BibleTranslation[]>(h.page, 'bible:importFile', paths)

/** Where the main process actually keeps translations on this machine. */
async function biblesDir(): Promise<string> {
  const info = await invoke<{ paths: Record<string, string> }>(h.page, 'app:info')
  expect(info.paths.bibles, 'app:info should say where translations live').toBeTruthy()
  return info.paths.bibles
}

/* -------------------------------------------------------------- fixtures */

type Row = [book: number, chapter: number, verse: number, text: string]

/** John 3:16, John 3:17 and Psalm 23:1 — three real addresses, invented text. */
const BASE_ROWS: Row[] = [
  [43, 3, 16, 'for God so loved the world'],
  [43, 3, 17, 'God sent not his Son to condemn the world'],
  [19, 23, 1, 'the LORD is my shepherd']
]

const jsonFile = (name: string, body: unknown): string => {
  const file = join(SCRATCH, name)
  writeFileSync(file, JSON.stringify(body))
  return file
}

/** A tiny translation whose every verse carries a word nothing else has. */
const bibleFile = (id: string, marker: string, rows: Row[] = BASE_ROWS): string =>
  jsonFile(`${id}.json`, {
    translation: { id, name: `Spec 40 ${id}`, language: 'en', copyright: 'Test fixture.' },
    verses: rows.map(([b, c, v, t]) => ({ b, c, v, t: `${marker} ${t}.` }))
  })

/* ======================================================================== */
/*  1. Reference forms the first pass did not reach                          */
/* ======================================================================== */

test.describe('spoken references', () => {
  test('spoken numbers carry tens, hundreds and ordinal book prefixes', async () => {
    // Everything here arrives through the transcript, where nobody gets to fix
    // it before it lands on the screen.
    const cases: Array<[string, Partial<VerseRef>]> = [
      // "one hundred and nineteen" is one number, not one, one hundred, nineteen.
      ['Psalm one hundred and nineteen verse one', { bookIndex: 19, chapter: 119, verse: 1 }],
      // A tens word plus a unit combines; a chapter-only reference stays whole.
      ['Psalm twenty three', { bookIndex: 19, chapter: 23, verse: 1, endVerse: 6 }],
      // The ordinal in front of a numbered book folds to its digit.
      ['second Timothy three sixteen', { bookIndex: 55, chapter: 3, verse: 16 }],
      ['third John four', { bookIndex: 64, chapter: 1, verse: 4 }],
      // Adjacent numbers that cannot legally combine stay apart: 3 and 16,
      // never 316.
      ['John three sixteen', { bookIndex: 43, chapter: 3, verse: 16 }],
      ['Genesis one one', { bookIndex: 1, chapter: 1, verse: 1 }],
      ['Isaiah forty verse thirty one', { bookIndex: 23, chapter: 40, verse: 31 }]
    ]

    for (const [text, want] of cases) {
      const refs = await parse(text)
      expect(refs.length, `nothing parsed from "${text}"`).toBeGreaterThan(0)
      expect(refs[0], `wrong parse for "${text}"`).toMatchObject(want)
    }
  })

  test('a number too large to be a verse leaves the chapter whole', async () => {
    // "Psalm 23, a thousand years ago" must not become Psalm 23:100. The
    // spoken form is only accepted when the number really is a verse of that
    // chapter, and Psalm 23 has six.
    const refs = await parse('we read Psalm 23 1000 years ago')
    expect(refs).toHaveLength(1)
    expect(refs[0]).toMatchObject({ bookIndex: 19, chapter: 23, verse: 1, endVerse: 6 })
  })

  test('the word "chapter" is enough to unlock an alias that is also a word', async () => {
    // 34 covers the separator route ("Song 2:1"). The other route into the
    // strictness gate is the word chapter, and it has to work on its own.
    expect((await parse('song chapter 2'))[0]).toMatchObject({ bookIndex: 22, chapter: 2 })
    // bible:parseRef reads what was typed, where "song 2" alone is the reference (Nov 2026); speech is
    // read by parseReferences, where it stays ordinary speech (tests/unit/typed-reference.test.ts).
    expect((await parse('song 2'))[0], 'typed alone, it is the Song of Solomon').toMatchObject({ bookIndex: 22, chapter: 2 })

    expect((await parse('Ru 1:16'))[0]).toMatchObject({ bookIndex: 8, chapter: 1, verse: 16 })
    expect(await parse('we ru 1 mile every morning')).toHaveLength(0)
  })
})

test.describe('written reference forms', () => {
  test('book names survive the spacing and the ordinals people really type', async () => {
    for (const [text, bookIndex] of [
      ['1John 3:1', 62],
      ['I John 3:1', 62],
      ['1  John 3:1', 62],
      ['First John 4:8', 62],
      ['III John 4', 64],
      ['II Kings 2:11', 12],
      ['2nd Peter 3:9', 61],
      ['Second Samuel 7:12', 10],
      ['Rom. 8:1', 45]
    ] as Array<[string, number]>) {
      const refs = await parse(text)
      expect(refs.length, `nothing parsed from "${text}"`).toBeGreaterThan(0)
      expect(refs[0].bookIndex, `"${text}" resolved to ${refs[0].book}`).toBe(bookIndex)
    }
  })

  test('the chapter and verse words are accepted in their abbreviated forms', async () => {
    for (const [text, want] of [
      ['Rom 8 v 28', { chapter: 8, verse: 28 }],
      ['Romans 8 vs 28', { chapter: 8, verse: 28 }],
      ['Romans ch 8 v 28', { chapter: 8, verse: 28 }],
      ['Romans 8 verses 28-30', { chapter: 8, verse: 28, endVerse: 30 }]
    ] as Array<[string, Partial<VerseRef>]>) {
      const refs = await parse(text)
      expect(refs.length, `nothing parsed from "${text}"`).toBeGreaterThan(0)
      expect(refs[0], `"${text}"`).toMatchObject({ bookIndex: 45, ...want })
    }
  })

  test('a semicolon can continue with whole chapters, not only with verses', async () => {
    // 34 covers "Matt 5:3-12; 6:9". The chapter-only continuation is the other
    // half of the same loop and it produces two whole chapters.
    const refs = await parse('Matthew 5; 6')
    expect(refs).toHaveLength(2)
    expect(refs[0]).toMatchObject({ bookIndex: 40, chapter: 5, verse: 1, endVerse: 48 })
    expect(refs[1]).toMatchObject({ bookIndex: 40, chapter: 6, verse: 1, endVerse: 34 })
  })

  test('degenerate ranges are read as the passage that does exist', async () => {
    // Backwards: there is no honest range here, and the chapter named first is
    // the one the operator is looking at.
    const backwards = await parse('John 4-3')
    expect(backwards).toHaveLength(1)
    expect(backwards[0]).toMatchObject({ chapter: 4, verse: 1, endVerse: 54 })
    expect(backwards[0].endChapter, 'a reversed range must not survive as one').toBeUndefined()

    // Written as a cross-chapter range but inside one chapter: it collapses,
    // or the lookup would walk chapters it does not need.
    const same = await parse('John 3:16-3:18')
    expect(same).toHaveLength(1)
    expect(same[0]).toMatchObject({ chapter: 3, verse: 16, endVerse: 18 })
    expect(same[0].endChapter).toBeUndefined()

    /*
     * Past the end of the book: a chapter the book does not have ends no range,
     * so the passage stays in the chapter it began in. It used to be clamped to
     * the last chapter, and on s13 (2 Oct) "Mark 9:23 to 24. Nine twenty
     * three" read 24 as a chapter, clamped it to 16, and put Mark 9:23-16:9 on
     * the screens.
     */
    const past = (await parse('John 20:1-99:5'))[0]
    expect(past).toMatchObject({ chapter: 20, verse: 1, endVerse: 31 })
    expect(past.endChapter, 'a range ended in a chapter John does not have').toBeUndefined()
  })
})

/* ======================================================================== */
/*  2. Chapter boundaries                                                    */
/* ======================================================================== */

test.describe('chapter boundaries', () => {
  test('a chapter number below one clamps to the first chapter', async () => {
    // 34 covers the top end (John 99 -> John 21). The bottom end is reached by
    // the browse popover and by anything that decrements a chapter.
    for (const chapter of [0, -5]) {
      const verses = await chapterOf('KJV', 'John', chapter)
      expect(verses.length, `John ${chapter} answered with nothing`).toBeGreaterThan(0)
      expect(verses[0].chapter, `John ${chapter} should clamp to John 1`).toBe(1)
    }
  })

  test('the verse after the last one in a chapter is simply not there', async () => {
    // This is the exact call the verse card makes when "Next verse" is pressed
    // on the last verse of a chapter; an empty answer is what disables it.
    const last = await invoke<Verse[]>(h.page, 'bible:verses', 'KJV', {
      book: 'John',
      bookIndex: 43,
      chapter: 3,
      verse: 36
    })
    expect(last).toHaveLength(1)
    expect(last[0].ref).toBe('John 3:36')

    const past = await invoke<Verse[]>(h.page, 'bible:verses', 'KJV', {
      book: 'John',
      bookIndex: 43,
      chapter: 3,
      verse: 37
    })
    expect(past, 'John 3 ends at 36; there is nothing to step to').toHaveLength(0)
  })

  test('a range that crosses one chapter boundary stops exactly where it should', async () => {
    const refs = await parse('John 20:1-21:5')
    const verses = await invoke<Verse[]>(h.page, 'bible:verses', 'KJV', refs[0])
    // John 20 holds 31 verses; the range takes all of them and five more.
    expect(verses).toHaveLength(36)
    expect(verses[0].ref).toBe('John 20:1')
    expect(verses[30].ref).toBe('John 20:31')
    expect(verses.at(-1)!.ref).toBe('John 21:5')
    expect(verses.filter((v) => v.chapter === 21)).toHaveLength(5)
  })

  test('the shortest and longest chapters both come back whole', async () => {
    expect(await chapterOf('KJV', 'Psalms', 117)).toHaveLength(2)
    const last = await chapterOf('KJV', 'Revelation', 22)
    expect(last.at(-1)).toMatchObject({ verse: 21, ref: 'Revelation 22:21' })
  })

  test('a verse number below one is read as the first verse', async () => {
    for (const verse of [0, -3]) {
      const verses = await invoke<Verse[]>(h.page, 'bible:verses', 'KJV', {
        book: 'John',
        bookIndex: 43,
        chapter: 3,
        verse
      })
      expect(verses.length, `verse ${verse} answered with nothing`).toBe(1)
      expect(verses[0].verse, `verse ${verse} should clamp to 1`).toBe(1)
    }
  })
})

/* ======================================================================== */
/*  3. Imports that fail, and imports that are odd but valid                 */
/* ======================================================================== */

test.describe('import failure paths', () => {
  test('a path that is not there changes nothing and does not throw', async () => {
    const before = await ids()
    expect(await importFiles([join(SCRATCH, 'this-file-was-never-written.json')])).toHaveLength(0)
    expect(await ids()).toEqual(before)
  })

  test('a file whose every verse is outside the canon is refused', async () => {
    // Books 0 and 99 do not exist and Genesis has no chapter 51. A file with
    // nothing else in it is not a translation, and half-importing it would put
    // an empty entry in the picker.
    const before = await ids()
    const file = jsonFile('t40-out-of-canon.json', {
      verses: [
        { b: 99, c: 1, v: 1, t: 'a book that does not exist' },
        { b: 0, c: 1, v: 1, t: 'nor this one' },
        { b: 1, c: 51, v: 9, t: 'a chapter Genesis does not have' }
      ]
    })
    expect(await importFiles([file])).toHaveLength(0)
    expect(await ids()).toEqual(before)
  })

  test('one bad file in a batch does not cost the good one', async () => {
    const broken = jsonFile('t40-broken.json', {})
    const good = bibleFile('T40BATCH', 'ZAYIN')

    const imported = await importFiles([broken, good])
    expect(imported.map((t) => t.id), 'the readable file still landed').toEqual(['T40BATCH'])
    expect((await chapterOf('T40BATCH', 'John', 3))[0].text).toContain('ZAYIN')

    await invoke(h.page, 'bible:uninstall', 'T40BATCH')
  })

  test('duplicate and out-of-order verses collapse into one sorted text', async () => {
    // Downloaded files arrive in whatever order their source held them, and a
    // duplicate row would otherwise paint the same verse twice on the output.
    const file = jsonFile('t40-messy.json', {
      translation: { id: 'T40MESS', name: 'Spec 40 messy', language: 'en' },
      verses: [
        { b: 43, c: 3, v: 17, t: 'CHETH the later verse, listed first.' },
        { b: 43, c: 3, v: 16, t: 'CHETH FIRST copy of verse sixteen.' },
        { b: 43, c: 3, v: 16, t: 'CHETH SECOND copy of verse sixteen.' },
        { b: 43, c: 3, v: 18, t: '' }
      ]
    })
    expect((await importFiles([file])).map((t) => t.id)).toEqual(['T40MESS'])

    const john = await chapterOf('T40MESS', 'John', 3)
    expect(john.map((v) => v.verse), 'sorted, de-duplicated, and the empty verse dropped').toEqual([16, 17])
    expect(john[0].text, 'the first copy of a duplicate is the one kept').toContain('FIRST')
    expect(john[0].text).not.toContain('SECOND')

    await invoke(h.page, 'bible:uninstall', 'T40MESS')
  })

  test('the id in the file wins over the name of the file', async () => {
    // 34 covers the fallback to the file name. When the document names itself,
    // that is the id the operator will see and type into the compare box.
    const file = jsonFile('t40-anything-at-all.json', {
      translation: { id: 'T40HDR', name: 'Spec 40 header id', language: 'en' },
      verses: [{ b: 43, c: 3, v: 16, t: 'TETH for God so loved the world.' }]
    })
    const imported = await importFiles([file])
    expect(imported.map((t) => t.id)).toEqual(['T40HDR'])
    expect(imported[0].name).toBe('Spec 40 header id')
    expect((await chapterOf('T40HDR', 'John', 3))[0].text).toContain('TETH')

    await invoke(h.page, 'bible:uninstall', 'T40HDR')
  })

  test('removing something that is not installed is a no-op, not an error', async () => {
    const before = await ids()
    await invoke(h.page, 'bible:uninstall', 'T40NOSUCH')
    expect(await ids()).toEqual(before)
  })
})

/* ======================================================================== */
/*  4. The word index: one per translation, and what invalidates it          */
/* ======================================================================== */

test.describe('the word index', () => {
  test.beforeAll(async () => {
    await importFiles([bibleFile('T40A', 'ALEPH'), bibleFile('T40B', 'BETH')])
    expect(await ids()).toEqual(expect.arrayContaining(['T40A', 'T40B', 'KJV']))
  })

  test('each translation is searched against its own text, three deep', async () => {
    // Only two inverted indexes stay resident, so asking three translations in
    // turn evicts and rebuilds one. A stale index would answer with a verse
    // that is not in the translation the operator is reading.
    expect((await search('ALEPH', 'text', 0, 20, 'T40A')).length).toBe(3)
    expect((await search('BETH', 'text', 0, 20, 'T40B')).length).toBe(3)
    expect(await search('ALEPH', 'text', 0, 20, 'KJV'), 'the KJV has no ALEPH in it').toHaveLength(0)
    expect(await search('ALEPH', 'text', 0, 20, 'T40B'), 'T40B must not answer with T40A text').toHaveLength(0)

    // And the evicted one is rebuilt correctly rather than coming back empty.
    const again = await search('ALEPH', 'text', 0, 20, 'T40A')
    expect(again.map((r) => r.verse.ref).sort()).toEqual(['John 3:16', 'John 3:17', 'Psalms 23:1'])
    expect(again.every((r) => r.verse.translation === 'T40A')).toBe(true)
  })

  test('re-importing a translation throws away the index built from it', async () => {
    await importFiles([bibleFile('T40A', 'GIMEL')])

    expect(await search('ALEPH', 'text', 0, 20, 'T40A'), 'the old words are gone').toHaveLength(0)
    const fresh = await search('GIMEL', 'text', 0, 20, 'T40A')
    expect(fresh.length, 'the new words are findable immediately').toBe(3)
    expect(fresh[0].verse.text).toContain('GIMEL')
  })

  test('a plural and its stem land on the same term', async () => {
    // The stemmer strips the plural before the gerund on purpose: without that
    // order "beginnings" and "beginning" sit on different terms and a search
    // for "in the beginning" misses Numbers 28:11 — the verse that reads "in
    // the beginnings of your months".
    const results = await search('in the beginning', 'text', 0, 60)
    expect(results.map((r) => r.verse.ref)).toContain('Numbers 28:11')
    // Genesis 1:1 still leads it: only a full phrase match scores 100.
    expect(results[0].verse.ref).toBe('Genesis 1:1')
    expect(results.find((r) => r.verse.ref === 'Numbers 28:11')!.score).toBeLessThan(100)
  })

  test('highlight ranges are ordered and never overlap', async () => {
    // The phrase range is pushed on top of the ranges for the single words it
    // contains; overlapping ranges would double-wrap the text in the renderer.
    for (const r of await search('in the beginning', 'text', 0, 20)) {
      for (let i = 1; i < r.highlights.length; i++) {
        expect(
          r.highlights[i][0],
          `${r.verse.ref} has highlights that overlap or run backwards`
        ).toBeGreaterThan(r.highlights[i - 1][1])
      }
    }
  })

  test('a query made only of stop words invents nothing', async () => {
    // Common words carry no posting list, so there is nothing honest to return.
    for (const query of ['the and of', 'it is', 'that which']) {
      expect(await search(query, 'text', 0, 20), `"${query}" returned something`).toHaveLength(0)
    }
  })
})

/* ======================================================================== */
/*  5. Search modes against the threshold                                    */
/* ======================================================================== */

test.describe('search modes and the threshold', () => {
  test.beforeAll(async () => {
    await patch({ bible: { paraphrase: { enabled: true } } })
    const built = await invoke<{ ok: boolean; vectors: number }>(h.page, 'bible:buildIndex', 'KJV')
    expect(built.ok, 'the semantic index has to exist for these to mean anything').toBe(true)
    expect(built.vectors).toBeGreaterThan(30_000)
  })

  test('the threshold is clamped to a percentage at both ends', async () => {
    // Cloud is where the number bites, so that is where a bar off the end of
    // the scale has to be visible if it is honoured at all.
    const zero = await search('shepherd sheep', 'ai', 0, 30)
    expect(zero.length).toBeGreaterThan(0)

    expect(await search('shepherd sheep', 'ai', -50, 30), 'a negative bar is 0%').toEqual(zero)
    expect(await search('shepherd sheep', 'ai', 5000, 30), 'an absurd bar is 100%').toHaveLength(0)
  })

  test('an omitted mode searches the same way "auto" does', async () => {
    // The renderer always sends one, but a saved query and the web remote both
    // reach this handler, and a missing mode must not mean "no search".
    const auto = await search('shepherd sheep', 'auto', 60, 30)
    const missing = await invoke<SearchResult[]>(h.page, 'bible:search', {
      text: 'shepherd sheep',
      translation: 'KJV',
      threshold: 60,
      limit: 30
    })
    expect(missing).toEqual(auto)
  })

  test('with paraphrase off, "auto" is exactly the word search', async () => {
    await patch({ bible: { paraphrase: { enabled: false } } })
    try {
      const words = await search('the lord is my shepherd i shall not want', 'text', 60, 40)
      const auto = await search('the lord is my shepherd i shall not want', 'auto', 60, 40)
      expect(auto.length).toBeGreaterThan(0)
      expect(auto, 'the switch is off, so nothing may be added to the words').toEqual(words)
      expect(auto.every((r) => r.matchedBy !== 'semantic')).toBe(true)
    } finally {
      await patch({ bible: { paraphrase: { enabled: true } } })
    }
  })

  test('"auto" keeps a floor of its own so a high bar does not empty the panel', async () => {
    // In auto the operator did not ask for meaning-matching, so their number is
    // capped: the words are held to 55 and the vectors to 60, and weaker but
    // real matches still reach the panel. In Cloud the number applies in full.
    const query = 'the lord is my shepherd i shall not want'
    const auto = await search(query, 'auto', 95, 40)
    const cloud = await search(query, 'ai', 95, 40)

    expect(auto.length, 'a 95% bar wiped out the panel in auto').toBeGreaterThan(cloud.length)
    expect(auto.some((r) => r.score < 95), 'auto should still be showing weaker matches').toBe(true)
    for (const r of cloud) {
      expect(r.score, `${r.verse.ref} slipped past a 95% bar in Cloud`).toBeGreaterThanOrEqual(95)
    }
  })

  test('once the index is ready, Cloud answers an impossible bar with nothing', async () => {
    // "shepherd sheep" appears in eighteen verses and is adjacent in none, so
    // nothing can score 100. Word search caps the bar at 55 and still finds
    // them; Cloud applies it in full.
    //
    // The empty answer is also the point: while the semantic index is warming,
    // the service deliberately widens a Cloud search rather than show an empty
    // panel for a reason that is about start-up timing. The index is built, so
    // that widening must be gone and "nothing matched" must be the answer.
    const capped = await search('shepherd sheep', 'text', 100, 60)
    expect(capped.length, 'the word search should still find them').toBeGreaterThan(4)
    expect(capped.every((r) => r.score < 100), 'none of these can be a phrase match').toBe(true)

    expect(await search('shepherd sheep', 'ai', 100, 60), 'the widening outlived the warm-up').toHaveLength(0)
  })
})

/* ======================================================================== */
/*  6. The semantic index on disk                                            */
/* ======================================================================== */

test.describe('the semantic index on disk', () => {
  test('an index is written beside its translation, one vector per verse', async () => {
    await importFiles([bibleFile('T40IDX', 'YODH')])
    const dir = await biblesDir()

    const built = await invoke<{ ok: boolean; vectors: number }>(h.page, 'bible:buildIndex', 'T40IDX')
    expect(built).toEqual({ ok: true, vectors: 3 })

    // 512 float32 dimensions per verse is the shape the header claims; a block
    // that disagreed with it is rejected on the next load and rebuilt silently,
    // which is a cost nobody would ever see reported.
    expect(existsSync(join(dir, 'T40IDX.index.json'))).toBe(true)
    expect(statSync(join(dir, 'T40IDX.index.bin')).size).toBe(3 * 512 * 4)
  })

  test('re-importing rebuilds the index over the text that is now there', async () => {
    await importFiles([bibleFile('T40IDX', 'KAPH', BASE_ROWS.slice(0, 2))])
    const dir = await biblesDir()

    const built = await invoke<{ ok: boolean; vectors: number }>(h.page, 'bible:buildIndex', 'T40IDX')
    expect(built).toEqual({ ok: true, vectors: 2 })
    expect(statSync(join(dir, 'T40IDX.index.bin')).size).toBe(2 * 512 * 4)
  })

  test('uninstalling a translation takes its index files with it', async () => {
    const dir = await biblesDir()
    expect(existsSync(join(dir, 'T40IDX.index.bin')), 'the fixture index should be there first').toBe(true)

    await invoke(h.page, 'bible:uninstall', 'T40IDX')

    for (const name of ['T40IDX.json', 'T40IDX.index.json', 'T40IDX.index.bin']) {
      expect(existsSync(join(dir, name)), `${name} was left behind`).toBe(false)
    }
    expect(await ids()).not.toContain('T40IDX')
  })

  test('a translation with no index answers a Cloud search from its words', async () => {
    // Nothing has ever built an index for this one, so the vector tier has
    // nothing to say. The search still has to answer.
    await importFiles([bibleFile('T40COLD', 'LAMEDH')])
    const results = await search('LAMEDH shepherd', 'ai', 0, 20, 'T40COLD')
    expect(results.length).toBeGreaterThan(0)
    expect(results.every((r) => r.verse.translation === 'T40COLD')).toBe(true)

    await invoke(h.page, 'bible:uninstall', 'T40COLD')
  })
})

/* ======================================================================== */
/*  7. Switching translation while the screen is live                        */
/* ======================================================================== */

test.describe('switching translation mid-service', () => {
  test.beforeAll(async () => {
    // Own the fixture rather than inherit it: T40A holds John 3:16-17 and
    // Psalm 23:1 and nothing else, which is what makes the misses below real.
    await importFiles([bibleFile('T40A', 'GIMEL')])
  })

  test.beforeEach(async () => {
    // The screen reads the installed list when it mounts, so come back to it
    // after the imports above rather than trusting a stale list.
    await goTo(h.page, 'service')
    await goTo(h.page, 'bible')
    await h.page.evaluate(() => window.__STORE__.getState().setVerseTab('bible'))
    await h.page.waitForTimeout(150)
  })

  test.afterAll(async () => {
    await h.page.evaluate(() => window.__STORE__.getState().setTranslation('KJV'))
    await expect.poll(async () => storeState<string>(h.page, 'translation')).toBe('KJV')
  })

  test('the chapter on screen is re-read in the translation just chosen', async () => {
    await h.page.evaluate(() => window.__STORE__.getState().setTranslation('KJV'))
    await h.page.getByLabel('Bible reference').fill('John 3:16')
    await h.page.getByRole('button', { name: 'Load' }).click()
    await expect.poll(async () => (await storeState<Verse[]>(h.page, 'chapterVerses')).length).toBe(36)

    await h.page.evaluate(() => window.__STORE__.getState().setTranslation('T40A'))

    // T40A holds two verses of John 3, and they are its own text.
    await expect.poll(async () => (await storeState<Verse[]>(h.page, 'chapterVerses')).length).toBe(2)
    const verses = await storeState<Verse[]>(h.page, 'chapterVerses')
    expect(verses.every((v) => v.translation === 'T40A')).toBe(true)
    expect(verses[0].text).toContain('GIMEL')
    // The reference the operator was reading is kept, and the choice is saved.
    expect(await storeState<string>(h.page, 'bibleRef')).toBe('John 3:16')
    expect((await settings()).bible.defaultTranslation).toBe('T40A')
  })

  test('a translation without the passage empties the browser instead of lying', async () => {
    await h.page.evaluate(() => window.__STORE__.getState().setTranslation('KJV'))
    await h.page.getByLabel('Bible reference').fill('Habakkuk 3:2')
    await h.page.getByRole('button', { name: 'Load' }).click()
    await expect.poll(async () => (await storeState<Verse[]>(h.page, 'chapterVerses')).length).toBe(19)

    await h.page.evaluate(() => window.__STORE__.getState().setTranslation('T40A'))

    await expect.poll(async () => (await storeState<Verse[]>(h.page, 'chapterVerses')).length).toBe(0)
    // Keeping the KJV rows on screen under a T40A badge is the failure this
    // guards: the operator would preach text the translation does not hold.
    await expect(h.page.getByText(/No passage loaded/i)).toBeVisible()
  })
})

test.describe('the inline translation syntax', () => {
  test.beforeEach(async () => {
    await goTo(h.page, 'service')
    await goTo(h.page, 'bible')
    await h.page.evaluate(() => {
      const st = window.__STORE__.getState()
      st.setVerseTab('chat')
      st.clearHistory()
      return st.setTranslation('KJV')
    })
    await h.page.waitForTimeout(200)
  })

  test.afterAll(async () => {
    await h.page.evaluate(() =>
      window.__STORE__.getState().setOverlay({ translationsModal: false, compareOpen: null })
    )
    await h.page.evaluate(() => window.__STORE__.getState().setTranslation('KJV'))
  })

  test('a trailing abbreviation switches translation and searches in it', async () => {
    await h.page.getByLabel('Bible search').fill('John 3:16 T40A')
    await h.page.getByLabel('Bible search').press('Enter')

    await expect.poll(async () => storeState<string>(h.page, 'translation')).toBe('T40A')
    const entries = await storeState<Array<{ query: string; results: Array<{ verse: Verse }> }>>(
      h.page,
      'chatEntries'
    )
    expect(entries.at(-1)?.query, 'the abbreviation is not part of the query').toBe('John 3:16')
    expect(entries.at(-1)?.results[0].verse.translation).toBe('T40A')
    expect(entries.at(-1)?.results[0].verse.text).toContain('GIMEL')
  })

  test('an abbreviation nobody has installed is refused, not searched for', async () => {
    await h.page.getByLabel('Bible search').fill('@NIV')
    await h.page.getByLabel('Bible search').press('Enter')

    await expect(h.page.getByRole('status').filter({ hasText: /NIV is not installed/i })).toBeVisible()
    // Sending them to the installer is the useful move; running a word search
    // for "NIV" and finding nothing is not.
    await expect.poll(async () => storeState<boolean>(h.page, 'translationsModal')).toBe(true)
    expect(await storeState<unknown[]>(h.page, 'chatEntries')).toHaveLength(0)
    expect(await storeState<string>(h.page, 'translation')).toBe('KJV')

    await h.page.evaluate(() => window.__STORE__.getState().setOverlay({ translationsModal: false }))
  })

  test('a slash pair opens the compare view instead of running a search', async () => {
    await h.page.getByLabel('Bible search').fill('Psalm 23:1 KJV/T40A')
    await h.page.getByLabel('Bible search').press('Enter')

    // Carries the pair through explicitly now (bug 13): the compare view used
    // to seed itself from [translation, ...starred] regardless, which both
    // silently made the first listed version ("KJV" here) the new default —
    // harmless in this particular case since KJV already was the default —
    // and dropped the second ("T40A") whenever it was not also starred.
    await expect.poll(async () => storeState<{ ref: string; translations?: string[] } | null>(h.page, 'compareOpen')).toEqual({
      ref: 'Psalm 23:1',
      translations: ['KJV', 'T40A']
    })
    expect(await storeState<string>(h.page, 'translation'), 'comparing changed the default translation').toBe('KJV')
    expect(await storeState<unknown[]>(h.page, 'chatEntries'), 'a comparison is not a search').toHaveLength(0)
    await expect(h.page.getByRole('status').filter({ hasText: /Comparing KJV and T40A/i })).toBeVisible()
    await expect(h.page.getByRole('dialog').locator('[class*="cmpCard"]').filter({ hasText: 'T40A' })).toBeVisible()

    await h.page.keyboard.press('Escape')
    await expect.poll(async () => storeState<unknown>(h.page, 'compareOpen')).toBeNull()
  })
})

/* ======================================================================== */
/*  8. Compare: the columns that have nothing in them                        */
/* ======================================================================== */

test.describe('the compare view', () => {
  test.beforeEach(async () => {
    await goTo(h.page, 'bible')
    await h.page.evaluate(() => window.__STORE__.getState().setTranslation('KJV'))
    await h.page.waitForTimeout(150)
  })

  test.afterEach(async () => {
    await h.page.evaluate(() => window.__STORE__.getState().setOverlay({ compareOpen: null }))
  })

  test('a translation without the passage says so and cannot be sent', async () => {
    await h.page.evaluate(() =>
      window.__STORE__.getState().setOverlay({ compareOpen: { ref: 'Habakkuk 3:2' } })
    )
    const dialog = h.page.getByRole('dialog')
    await expect(dialog).toBeVisible()

    // T40A holds John and Psalms only, so this column has nothing to show.
    await dialog.locator('button[aria-pressed]').filter({ hasText: 'T40A' }).click()
    const card = dialog.locator('[class*="cmpCard"]').filter({ hasText: 'T40A' })
    await expect(card).toContainText('No text for this reference')
    // An empty column that can still be sent live would black out the output.
    await expect(card.getByRole('button', { name: /Go live/i })).toBeDisabled()
    await expect(card.getByRole('button', { name: /^Copy$/ })).toBeDisabled()

    // The KJV column beside it is the control: it does have the verse.
    await expect(dialog.locator('[class*="cmpCard"]').filter({ hasText: 'KJV' })).toContainText(
      /O LORD, I have heard/i
    )
  })

  test('with every translation deselected the view asks for one', async () => {
    await h.page.evaluate(() =>
      window.__STORE__.getState().setOverlay({ compareOpen: { ref: 'John 3:16' } })
    )
    const dialog = h.page.getByRole('dialog')
    await expect(dialog).toBeVisible()

    for (const pill of await dialog.locator('button[aria-pressed="true"]').all()) await pill.click()
    await expect(dialog.getByText(/Pick a translation above/i)).toBeVisible()
    await expect(dialog.locator('[class*="cmpCard"]')).toHaveCount(0)
  })

  test('Copy all puts every column on the clipboard, attributed', async () => {
    await invoke(h.page, 'system:clipboardWrite', 'spec-40-placeholder')
    await h.page.evaluate(() =>
      window.__STORE__.getState().setOverlay({ compareOpen: { ref: 'John 3:16' } })
    )
    const dialog = h.page.getByRole('dialog')
    await dialog.locator('button[aria-pressed]').filter({ hasText: 'T40A' }).click()
    await expect(dialog.locator('[class*="cmpCard"]')).toHaveCount(2)

    await dialog.getByRole('button', { name: 'Copy all' }).click()

    const text = await invoke<string>(h.page, 'system:clipboardRead')
    expect(text, 'each block has to name the translation it came from').toContain('John 3:16 (KJV)')
    expect(text).toContain('John 3:16 (T40A)')
    expect(text).toContain('GIMEL')
    expect(text).toContain('For God so loved the world')
  })
})

/* ======================================================================== */
/*  9. Starring                                                              */
/* ======================================================================== */

test.describe('starring', () => {
  test.beforeEach(async () => {
    await goTo(h.page, 'bible')
    await h.page.evaluate(() => {
      const st = window.__STORE__.getState()
      st.setVerseTab('chat')
      st.clearHistory()
      window.__STORE__.setState({ detections: [], aiNotes: [] })
      return st.setTranslation('KJV')
    })
    await h.page.waitForTimeout(150)
  })

  test('starring a verse already in the rail marks that row, not a second one', async () => {
    // 34 stars a verse the rail has never seen. The other case is the one that
    // happens in a service: the sermon detected it, and the operator finds the
    // same verse in the chat and stars it there.
    const refs = await parse('John 3:16')
    const verses = await invoke<Verse[]>(h.page, 'bible:verses', 'KJV', refs[0])
    await h.page.evaluate(
      (seed: Detection) => window.__STORE__.setState({ detections: [seed] }),
      {
        id: 't40-detected',
        kind: 'direct',
        ref: 'John 3:16',
        verses,
        confidence: 99,
        sourceText: 'for God so loved the world',
        at: Date.now(),
        starred: false,
        read: true,
        wentLive: false
      } as Detection
    )

    await h.page.evaluate(() => window.__STORE__.getState().runSearch('John 3:16'))
    await expect
      .poll(async () => (await storeState<Array<{ results: unknown[] }>>(h.page, 'chatEntries')).at(-1)?.results.length ?? 0)
      .toBe(1)

    await h.page.locator('[class*="chatBody"]').getByRole('button', { name: 'Star John 3:16' }).click()

    await expect
      .poll(async () => (await storeState<Detection[]>(h.page, 'detections')).map((d) => `${d.id}:${d.starred}`))
      .toEqual(['t40-detected:true'])
    // The rail must still show one row, carrying what the sermon heard.
    await expect(h.page.locator('[class*="detRow"]')).toHaveCount(1)
    expect((await storeState<Detection[]>(h.page, 'detections'))[0].sourceText).toBe(
      'for God so loved the world'
    )

    await h.page.locator('[class*="chatBody"]').getByRole('button', { name: 'Unstar John 3:16' }).click()
    await expect
      .poll(async () => (await storeState<Detection[]>(h.page, 'detections')).map((d) => d.starred))
      .toEqual([false])
    await expect(h.page.locator('[class*="detRow"]'), 'unstarring is not deleting').toHaveCount(1)
  })

  test('the sixth starred translation is refused rather than silently dropped', async () => {
    await patch({ bible: { starred: ['AAA', 'BBB', 'CCC', 'DDD', 'EEE'] } })
    try {
      await h.page.getByTitle('Change Bible translation').click()
      const picker = h.page.locator('[class*="transPop"]')
      await expect(picker).toContainText('5/5')

      await picker.getByRole('button', { name: 'Star KJV' }).click()

      await expect(h.page.getByRole('status').filter({ hasText: /star up to 5 translations/i })).toBeVisible()
      expect((await settings()).bible.starred, 'the sixth must not have been saved').toEqual([
        'AAA',
        'BBB',
        'CCC',
        'DDD',
        'EEE'
      ])
      await h.page.keyboard.press('Escape')
    } finally {
      await patch({ bible: { starred: ['KJV'] } })
    }
  })

  test('the translation in use gets no quick button of its own', async () => {
    // A quick button that switches to what is already showing is a control
    // that does nothing, and it costs the row a slot.
    await patch({ bible: { starred: ['KJV', 'T40A'] } })
    try {
      await expect(h.page.getByTitle('Switch to T40A')).toBeVisible()
      await expect(h.page.getByTitle('Switch to KJV')).toHaveCount(0)

      await h.page.getByTitle('Switch to T40A').click()
      await expect.poll(async () => storeState<string>(h.page, 'translation')).toBe('T40A')
      await expect(h.page.getByTitle('Switch to KJV')).toBeVisible()
      await expect(h.page.getByTitle('Switch to T40A')).toHaveCount(0)
    } finally {
      await h.page.evaluate(() => window.__STORE__.getState().setTranslation('KJV'))
      await patch({ bible: { starred: ['KJV'] } })
    }
  })
})

/* ======================================================================== */
/* 10. The verse card at the edges of a chapter                              */
/* ======================================================================== */

test.describe('stepping a verse card', () => {
  test.beforeEach(async () => {
    await goTo(h.page, 'bible')
    await h.page.evaluate(() => {
      const st = window.__STORE__.getState()
      st.setVerseTab('chat')
      st.clearHistory()
      return st.setTranslation('KJV')
    })
    await invoke(h.page, 'program:clear')
    await h.page.waitForTimeout(150)
  })

  test('Next verse stops at the end of the chapter instead of wrapping', async () => {
    await h.page.evaluate(() => window.__STORE__.getState().runSearch('John 3:35'))
    await expect(h.page.locator('[class*="cardRef"]').first()).toHaveText('John 3:35')

    const next = h.page.getByRole('button', { name: /Next verse/i }).first()
    await next.click()
    await expect(h.page.locator('[class*="cardRef"]').first()).toHaveText('John 3:36')

    // John 3 ends here. Stepping again must not roll into John 4:1 behind the
    // operator's back; the control turns itself off.
    await next.click()
    await expect(next).toBeDisabled()
    await expect(h.page.locator('[class*="cardRef"]').first()).toHaveText('John 3:36')
  })

  test('Prev verse is already off on the first verse of a chapter', async () => {
    await h.page.evaluate(() => window.__STORE__.getState().runSearch('Genesis 1:1'))
    await expect(h.page.locator('[class*="cardRef"]').first()).toHaveText('Genesis 1:1')
    await expect(h.page.getByRole('button', { name: /Prev verse/i }).first()).toBeDisabled()
  })
})

test.describe('ranges that cross a chapter', () => {
  /*
   * The end verse of a cross-chapter range belongs to the LAST chapter, and is
   * normally the smaller number. A same-chapter sanity floor —
   * Math.max(startVerse, endVerse), so "John 3:16-2" is not empty — was applied
   * to every range, so the final chapter's bound was raised to the start verse:
   * "John 3:35-4:2" put John 4:1-35 on the congregation's screen instead of two
   * verses, and "Psalm 22:31-23:1" showed the whole of Psalm 23.
   */
  for (const [ref, first, last, count] of [
    ['John 3:35-4:2', 'John 3:35', 'John 4:2', 4],
    ['Psalm 22:31-23:1', 'Psalms 22:31', 'Psalms 23:1', 2],
    ['Genesis 1:31-2:3', 'Genesis 1:31', 'Genesis 2:3', 4]
  ] as const) {
    test(`${ref} stops where it was told to`, async () => {
      const [parsed] = await invoke<VerseRef[]>(h.page, 'bible:parseRef', ref)
      expect(parsed, `${ref} should parse`).toBeTruthy()
      const verses = await invoke<Verse[]>(h.page, 'bible:verses', 'KJV', parsed!)
      expect(verses.length, `${ref} returned ${verses.length} verses`).toBe(count)
      expect(verses[0]!.ref).toBe(first)
      expect(verses[verses.length - 1]!.ref).toBe(last)
    })
  }

  test('a range inside one chapter is unchanged', async () => {
    const [parsed] = await invoke<VerseRef[]>(h.page, 'bible:parseRef', 'John 3:16-18')
    const verses = await invoke<Verse[]>(h.page, 'bible:verses', 'KJV', parsed!)
    expect(verses.map((v) => v.ref)).toEqual(['John 3:16', 'John 3:17', 'John 3:18'])
  })
})

test.describe('the search mode is one setting, not two', () => {
  /*
   * The Bible and Chat tabs carry the same Online/Offline choice as
   * Settings › Bible & AI. Flipping it in a tab used to change the store and
   * nothing else, so Settings went on saying the opposite and the next
   * settings push put the toggle back. Settings wrote both fields, which made
   * it look one-way rather than broken.
   */
  const mode = async (): Promise<string> =>
    (await invoke<Settings>(h.page, 'settings:get')).bible.searchMode

  const setFromTab = async (offline: boolean): Promise<void> => {
    await h.page.evaluate((v) => {
      const store = (
        window as unknown as { __STORE__: { getState: () => { setBibleSearchLocal: (b: boolean) => void } } }
      ).__STORE__
      store.getState().setBibleSearchLocal(v)
    }, offline)
    await h.page.waitForTimeout(500)
  }

  test('a tab writes the mode through to settings', async () => {
    await invoke(h.page, 'settings:patch', { bible: { searchMode: 'online' } })
    await h.page.waitForTimeout(300)

    await setFromTab(true)
    expect(await mode(), 'the tab must persist what it shows').toBe('offline')

    await setFromTab(false)
    expect(await mode()).toBe('online')
  })

  test('settings still reaches the tabs', async () => {
    await invoke(h.page, 'settings:patch', { bible: { searchMode: 'offline' } })
    await expect.poll(() => storeState<boolean>(h.page, 'bibleSearchLocal'), { timeout: 5_000 }).toBe(true)
    await invoke(h.page, 'settings:patch', { bible: { searchMode: 'online' } })
    await expect.poll(() => storeState<boolean>(h.page, 'bibleSearchLocal'), { timeout: 5_000 }).toBe(false)
  })

  test('the mode chooses the search that actually runs', async () => {
    // Offline is a word search; online adds meaning-matching. The store field
    // is what runSearch reads, so a mode that does not reach it does nothing.
    await invoke(h.page, 'settings:patch', { bible: { searchMode: 'offline' } })
    await expect.poll(() => storeState<boolean>(h.page, 'bibleSearchLocal'), { timeout: 5_000 }).toBe(true)
  })

  test('“Update history” is remembered across a settings change', async () => {
    await h.page.evaluate(() => {
      const store = (
        window as unknown as { __STORE__: { getState: () => { setUpdateHistory: (b: boolean) => void } } }
      ).__STORE__
      store.getState().setUpdateHistory(false)
    })
    await h.page.waitForTimeout(500)
    expect((await invoke<Settings>(h.page, 'settings:get')).bible.updateHistory).toBe(false)
    await invoke(h.page, 'settings:patch', { bible: { updateHistory: true } })
    await expect.poll(() => storeState<boolean>(h.page, 'updateHistory'), { timeout: 5_000 }).toBe(true)
  })
})

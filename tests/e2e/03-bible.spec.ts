import { expect, test } from '@playwright/test'
import { goTo, invoke, launch, storeState, type Harness } from './helpers'
import type { BibleBook, BibleTranslation, SearchResult, Verse, VerseRef } from '../../src/shared/types'

let h: Harness

test.beforeAll(async () => {
  h = await launch()
  await goTo(h.page, 'bible')
})

test.afterAll(async () => {
  await h?.close()
})

test('ships an installed translation with the full canon', async () => {
  const { page } = h

  const translations = await invoke<BibleTranslation[]>(page, 'bible:translations')
  expect(translations.length).toBeGreaterThan(0)
  const kjv = translations.find((t) => t.id === 'KJV')
  expect(kjv?.installed).toBe(true)

  const books = await invoke<BibleBook[]>(page, 'bible:books', 'KJV')
  expect(books).toHaveLength(66)
  expect(books[0].name).toBe('Genesis')
  expect(books[0].chapters).toBe(50)
  expect(books.find((b) => b.name === 'Psalms')?.chapters).toBe(150)
  expect(books.at(-1)?.name).toBe('Revelation')
})

test('parses references deterministically, including spoken forms', async () => {
  const { page } = h

  const cases: Array<[string, Partial<VerseRef>]> = [
    ['John 3:16', { book: 'John', chapter: 3, verse: 16 }],
    ['Jn 3:16', { book: 'John', chapter: 3, verse: 16 }],
    ['Romans 8:1-4', { book: 'Romans', chapter: 8, verse: 1, endVerse: 4 }],
    ['1 Cor 13:4-7', { book: '1 Corinthians', chapter: 13, verse: 4, endVerse: 7 }],
    ['Psalm 23', { book: 'Psalms', chapter: 23 }],
    ['Romans chapter 8 verse 28', { book: 'Romans', chapter: 8, verse: 28 }],
    ['John chapter three verse sixteen', { book: 'John', chapter: 3, verse: 16 }],
    ['first John four eight', { book: '1 John', chapter: 4, verse: 8 }]
  ]

  for (const [text, expected] of cases) {
    const refs = await invoke<VerseRef[]>(page, 'bible:parseRef', text)
    expect(refs.length, `no reference parsed from "${text}"`).toBeGreaterThan(0)
    expect(refs[0], `wrong parse for "${text}"`).toMatchObject(expected)
  }
})

test('rejects text that is not a reference', async () => {
  const { page } = h

  for (const text of ['let us pray together', 'the offering will be taken', 'good morning church']) {
    const refs = await invoke<VerseRef[]>(page, 'bible:parseRef', text)
    expect(refs, `false positive on "${text}"`).toHaveLength(0)
  }
})

test('loads a chapter and returns real verse text', async () => {
  const { page } = h

  const verses = await invoke<Verse[]>(page, 'bible:chapter', 'KJV', 'John', 3)
  expect(verses.length).toBeGreaterThan(10)

  const v16 = verses.find((v) => v.verse === 16)
  expect(v16?.text.toLowerCase()).toContain('for god so loved the world')
})

test('text search finds verses by phrase and reports highlights', async () => {
  const { page } = h

  const results = await invoke<SearchResult[]>(page, 'bible:search', {
    text: 'in the beginning',
    translation: 'KJV',
    mode: 'text',
    threshold: 50,
    limit: 20
  })

  expect(results.length).toBeGreaterThan(0)
  expect(results[0].verse.text.toLowerCase()).toContain('beginning')
  expect(results[0].highlights.length).toBeGreaterThan(0)
})

test('a reference query short-circuits to the reference tier', async () => {
  const { page } = h

  const results = await invoke<SearchResult[]>(page, 'bible:search', {
    text: 'John 3:16',
    translation: 'KJV',
    mode: 'text',
    threshold: 50
  })

  expect(results[0].matchedBy).toBe('reference')
  expect(results[0].score).toBe(100)
  expect(results[0].verse.ref).toContain('John 3:16')
})

test('search is fast enough for a live service', async () => {
  const { page } = h

  const ms = await page.evaluate(async () => {
    const t0 = performance.now()
    await (window as unknown as { autosermon: Record<string, (...a: unknown[]) => Promise<unknown>> }).autosermon[
      'bible:search'
    ]({ text: 'love one another', translation: 'KJV', mode: 'text', threshold: 50, limit: 40 })
    return performance.now() - t0
  })

  // Includes the IPC round trip; a linear regex scan would blow well past this.
  expect(ms).toBeLessThan(1500)
})

test('searching from the UI appends to the chat history', async () => {
  const { page } = h

  await page.evaluate(() => {
    const s = (window as unknown as { __STORE__: { getState: () => Record<string, never> } }).__STORE__.getState() as unknown as {
      setVerseTab: (t: string) => void
    }
    s.setVerseTab('chat')
  })
  await page.waitForTimeout(150)

  const input = page.getByPlaceholder(/Bible reference or phrase/i)
  await expect(input).toBeVisible()
  await input.fill('in the beginning')
  await input.press('Enter')

  await page.waitForFunction(() => {
    const s = (window as unknown as { __STORE__: { getState: () => { chatEntries: Array<{ loading?: boolean }> } } }).__STORE__
    const e = s.getState().chatEntries
    return e.length > 0 && !e[e.length - 1].loading
  }, undefined, { timeout: 20_000 })

  const entries = await storeState<Array<{ query: string; results: unknown[] }>>(page, 'chatEntries')
  expect(entries.at(-1)?.query).toBe('in the beginning')
  expect(entries.at(-1)?.results.length).toBeGreaterThan(0)
})

test('detection pipeline finds a reference spoken in a sentence', async () => {
  const { page } = h

  const detections = await invoke<Array<{ kind: string; ref: string; verses: Verse[] }>>(
    page,
    'transcribe:detect',
    'Turn with me to Romans chapter eight verse twenty eight this morning.'
  )

  expect(detections.length).toBeGreaterThan(0)
  expect(detections[0].kind).toBe('direct')
  expect(detections[0].ref).toContain('Romans 8:28')
  expect(detections[0].verses[0].text.toLowerCase()).toContain('all things work together')
})

test('sends a verse to the program output', async () => {
  const { page } = h

  const refs = await invoke<VerseRef[]>(page, 'bible:parseRef', 'John 3:16')
  const verses = await invoke<Verse[]>(page, 'bible:verses', 'KJV', refs[0])

  await invoke(page, 'program:show', {
    type: 'scripture',
    verses,
    ref: 'John 3:16',
    translation: 'KJV'
  })

  const state = await invoke<{ content: { type: string; ref: string } | null }>(page, 'program:state')
  expect(state.content?.type).toBe('scripture')
  expect(state.content?.ref).toBe('John 3:16')
})

/*
 * The chapter browser would not open a book unless its name was typed in full
 * (user, Nov 2026): "Songs" was not the Song of Solomon, "ez" not Ezra.
 */
test('the chapter browser opens a book from its short name or the start of it', async () => {
  const { page } = h
  await goTo(page, 'bible')
  await page.evaluate(() =>
    (window as unknown as { __STORE__: { getState: () => { setVerseTab: (t: string) => void } } }).__STORE__
      .getState()
      .setVerseTab('bible')
  )
  const box = page.getByLabel('Bible reference')
  const opened = (): Promise<string> =>
    page.evaluate(() => {
      const st = (window as unknown as { __STORE__: { getState: () => { chapterVerses: Array<{ ref: string }> } } }).__STORE__.getState()
      return st.chapterVerses[0]?.ref ?? ''
    })
  for (const [typed, first, shown] of [
    ['ez 3', 'Ezra 3:1', 'Ezra 3'],
    ['Songs 2', 'Song of Solomon 2:1', 'Song of Solomon 2'],
    ['phili 4', 'Philippians 4:1', 'Philippians 4'],
    ['Lamentations', 'Lamentations 1:1', 'Lamentations 1']
  ] as const) {
    await box.fill(typed)
    await page.getByRole('button', { name: 'Load' }).click()
    await expect.poll(opened, `"${typed}" did not open ${first}`).toBe(first)
    await expect(box, 'the box does not write the book out').toHaveValue(shown)
  }
  // Still refused: a word that starts no book.
  await box.fill('hello 3')
  await page.getByRole('button', { name: 'Load' }).click()
  await expect(page.getByText('is not a valid reference')).toBeVisible()
})

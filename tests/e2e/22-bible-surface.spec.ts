/**
 * The Bible surfaces: what the operator clicks, and what the output paints.
 *
 * These cover the reports that came out of real use: scripture clipped on the
 * output, the chat jumping to the worst result, a "Cloud" search that found
 * less than "Local", and a click in Chat throwing the operator onto the Bible
 * tab mid-search.
 */
import { expect, test, type Page } from '@playwright/test'
import { goTo, invoke, launch, storeState, type Harness } from './helpers'
import type { Detection, ProgramState, SearchResult, Verse, VerseRef } from '../../src/shared/types'

let h: Harness

test.beforeAll(async () => {
  h = await launch()
})

test.afterAll(async () => {
  await h?.close()
})

const search = (text: string, mode: 'text' | 'ai' | 'auto', threshold = 80): Promise<SearchResult[]> =>
  invoke<SearchResult[]>(h.page, 'bible:search', {
    text,
    translation: 'KJV',
    mode,
    threshold,
    limit: 40
  })

/* ------------------------------------------------------------- output */

test.describe('scripture always fits the output', () => {
  /** Puts a reference on the program, resolved from the real Bible index. */
  async function show(ref: string): Promise<void> {
    const refs = await invoke<Array<{ book: string; chapter: number; verse: number; endVerse?: number }>>(
      h.page,
      'bible:parseRef',
      ref
    )
    const p = refs[0]
    expect(p, `${ref} should parse`).toBeTruthy()
    const chapter = await invoke<Array<{ verse: number }>>(h.page, 'bible:chapter', 'KJV', p.book, p.chapter)
    const wanted = chapter.filter((v) => v.verse >= p.verse && v.verse <= (p.endVerse ?? p.verse))
    expect(wanted.length, `${ref} should resolve to verse text`).toBeGreaterThan(0)
    await invoke(h.page, 'program:show', { type: 'scripture', verses: wanted, ref, translation: 'KJV' })
    // A passage goes up a verse at a time (Settings › Bible & AI › Follow the reading), under that verse's reference.
    const up = (await invoke<ProgramState>(h.page, 'program:state')).content
    expect(up?.type, `${ref} should be up`).toBe('scripture')
    shown = up?.type === 'scripture' ? up.ref : ref
    await upOn(h.page)
  }
  /** The reference up now, whose boxes are the ones measured. */
  let shown = ''

  /**
   * Waits for a window to draw the verse up now, and two frames more.
   *
   * A verse is a slide set in its theme (shared/verse-slide.ts), and each of
   * its boxes is fitted in a layout effect as it is drawn, so two frames
   * after it is there its words are at their size. Waited for rather than
   * guessed at: a fixed 700ms was enough alone but not with two other
   * Electron apps in the same worker, which made these tests fail for load,
   * not for clipping.
   */
  async function upOn(page: Page): Promise<void> {
    await page.waitForFunction(
      (id) =>
        Array.from(document.querySelectorAll<HTMLElement>('[data-slide-layer]')).some(
          (el) => el.dataset.slideLayer === id && el.getBoundingClientRect().height > 2
        ),
      `scripture:text:${shown}|KJV`,
      { timeout: 10_000 }
    )
    await page.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))))
  }

  /**
   * How far the painted text escapes the box that clips it, on every edge:
   * each of the verse's boxes, its words' and its reference's.
   *
   * Height alone is not the test, and that is why this file used to pass while
   * the audience output was clipped. The old check compared the painted height
   * against the region height: Haggai 2:16 was shrunk to 418px inside a 424px
   * region — 6px to spare — and then painted 31px too low, so its last line was
   * sliced in half. A transform does not reflow, the unscaled box overflowed,
   * and CSS box alignment pins an overflowing item to the start edge instead of
   * centring it, which put the transform's origin 31px below the box's centre.
   * Only the edges catch that, and only the ink does: a raised verse number and
   * a descender both paint outside the line boxes scrollHeight counts.
   */
  async function fitBoxes(page: Page): Promise<Array<{ box: 'words' | 'reference'; text: string; fontSize: number; over: number }>> {
    await upOn(page)
    return page.evaluate(
      (ids) =>
        Array.from(document.querySelectorAll<HTMLElement>('[data-slide-layer]')).flatMap((box) => {
          if (!ids.includes(box.dataset.slideLayer ?? '') || box.closest('[data-program-leaving]')) return []
          // The words' own element, which autofit sizes.
          const inner = Array.from(box.querySelectorAll<HTMLElement>('div')).find((d) => d.style.whiteSpace === 'pre-wrap')
          const clip = box.getBoundingClientRect()
          if (!inner || clip.height < 2) return []
          // Words: the space a pre-wrap line breaks at hangs past it and paints nothing.
          const range = document.createRange()
          const rects: DOMRect[] = []
          const walk = document.createTreeWalker(inner, NodeFilter.SHOW_TEXT)
          for (let n = walk.nextNode(); n; n = walk.nextNode()) {
            for (const word of (n.nodeValue ?? '').matchAll(/\S+/g)) {
              range.setStart(n, word.index ?? 0)
              range.setEnd(n, (word.index ?? 0) + word[0].length)
              rects.push(...Array.from(range.getClientRects()).filter((r) => r.width || r.height))
            }
          }
          if (!rects.length) return []
          const over = Math.max(
            clip.top - Math.min(...rects.map((r) => r.top)),
            Math.max(...rects.map((r) => r.bottom)) - clip.bottom,
            clip.left - Math.min(...rects.map((r) => r.left)),
            Math.max(...rects.map((r) => r.right)) - clip.right
          )
          return [
            {
              box: (box.dataset.slideLayer ?? '').startsWith('scripture:text:') ? ('words' as const) : ('reference' as const),
              text: (inner.textContent ?? '').slice(0, 40),
              fontSize: parseFloat(getComputedStyle(inner).fontSize),
              over
            }
          ]
        }),
      // The words first, then the reference.
      [`scripture:text:${shown}|KJV`, `scripture:reference:${shown}|KJV`]
    )
  }

  async function worstOverflow(page: Page): Promise<number> {
    const boxes = await fitBoxes(page)
    // An empty result would make Math.max return -Infinity and pass for ever.
    expect(boxes.length, 'no fitted text was found on the page').toBeGreaterThan(0)
    return Math.max(...boxes.map((b) => b.over))
  }

  test('a short verse is not clipped', async () => {
    await goTo(h.page, 'service')
    await show('John 11:35')
    expect(await worstOverflow(h.page)).toBeLessThanOrEqual(0)
  })

  test('a long verse shrinks instead of running off the bottom', async () => {
    await goTo(h.page, 'service')
    await show('John 11:35')
    const unshrunk = (await fitBoxes(h.page)).find((b) => b.box === 'words')!.fontSize

    // Esther 8:9 is the longest verse in the Bible; if anything overflows, it does.
    await show('Esther 8:9')
    const long = (await fitBoxes(h.page)).find((b) => b.box === 'words')!
    expect(long.over, 'the painted text must stay inside its region').toBeLessThanOrEqual(0)
    expect(long.fontSize, 'a very long verse should have been sized down').toBeLessThan(unshrunk)
  })

  test('a multi-verse passage still fits', async () => {
    await goTo(h.page, 'service')
    await show('Matthew 6:25-30')
    expect(await worstOverflow(h.page)).toBeLessThanOrEqual(0)
  })

  test('the verse that was sliced through its last line fits', async () => {
    // The reported case. It fit by height and still lost half a line of glyphs.
    await goTo(h.page, 'service')
    await show('Haggai 2:16')
    expect(await worstOverflow(h.page)).toBeLessThanOrEqual(0)
  })

  test('the audience output itself is not clipped', async () => {
    // Every other check here reads the operator's preview. The congregation
    // sees a different window at a different size, and that is the one the
    // report was about, so measure the pixels it actually paints.
    await invoke(h.page, 'program:setDisplay', null)
    await invoke(h.page, 'program:setLive', true)
    await h.page.waitForTimeout(1200)
    const output = h.app.windows().find((w) => w.url().includes('projection.html'))
    expect(output, 'the audience output window should have opened').toBeTruthy()

    try {
      for (const ref of ['Haggai 2:16', 'Esther 8:9', 'Psalm 119:1-8', '1 Kings 8:22-30']) {
        await show(ref)
        expect(await worstOverflow(output as Page), `${ref} is clipped on the audience output`).toBeLessThanOrEqual(0)
      }
    } finally {
      await invoke(h.page, 'program:setLive', false)
    }
  })
})

/* ------------------------------------------------------------- search */

test.describe('Cloud search is never worse than Local', () => {
  test('a proper noun found locally is also found in ai mode', async () => {
    const local = await search('Jethro', 'text')
    expect(local.length, 'the word index should find Jethro').toBeGreaterThan(0)

    // The ai path used to skip the word search entirely, so a plain name came
    // back empty on Cloud while Local found nine verses.
    const cloud = await search('Jethro', 'ai')
    const refs = new Set(cloud.map((r) => r.verse.ref))
    for (const hit of local) expect(refs.has(hit.verse.ref), `${hit.verse.ref} missing from ai mode`).toBe(true)
  })

  test('an exact phrase is found in both modes', async () => {
    const phrase = 'In the beginning God created'
    const local = await search(phrase, 'text')
    const cloud = await search(phrase, 'ai')
    expect(local[0]?.verse.ref).toBe('Genesis 1:1')
    expect(cloud.some((r) => r.verse.ref === 'Genesis 1:1')).toBe(true)
  })

  test('results come back ranked, best first', async () => {
    const results = await search('faith', 'text', 0)
    expect(results.length).toBeGreaterThan(1)
    const scores = results.map((r) => r.score)
    expect(scores).toEqual([...scores].sort((a, b) => b - a))
  })
})

/* ---------------------------------------------------------- chat tab */

test.describe('chat tab', () => {
  test.beforeEach(async () => {
    await goTo(h.page, 'bible')
    await h.page.evaluate(() => window.__STORE__.getState().setVerseTab('chat'))
    await h.page.waitForTimeout(200)
  })

  test('the inert "Bible search" checkbox is gone', async () => {
    // It only ever forced the mode Local already used, so it did nothing at
    // all unless Cloud was selected — a control that lies about having an off.
    await expect(h.page.getByRole('checkbox', { name: /bible search/i })).toHaveCount(0)
  })

  test('Offline and Online are the search choice, in Settings words', async () => {
    // The tabs said "Local" and "Cloud" for the same setting Settings calls
    // "Offline" and "Online", so the two pages read as different controls.
    await expect(h.page.getByRole('tab', { name: 'Offline' })).toBeVisible()
    await expect(h.page.getByRole('tab', { name: 'Online' })).toBeVisible()
  })

  test('going live from chat leaves the operator on the chat tab', async () => {
    // The behaviour only matters when the "open Bible on go live" setting is on.
    await invoke(h.page, 'settings:patch', { bible: { general: { openBibleOnGoLive: true } } })
    await h.page.evaluate(() => window.__STORE__.getState().runSearch('faith'))
    await h.page.waitForTimeout(1500)

    const card = h.page.locator('[class*="card"]').filter({ hasText: /faith/i }).first()
    await card.click()
    await h.page.waitForTimeout(600)

    expect(await storeState<string>(h.page, 'verseTab'), 'chat must not be yanked away').toBe('chat')
    const state = await invoke<ProgramState>(h.page, 'program:state')
    expect(state.content?.type, 'the click should still go live').toBe('scripture')
  })

  test('clicking a result does not append a second copy of it', async () => {
    // "Add detected verses to chat on go live" is for verses that arrive on
    // their own during a sermon. Echoing back one the operator clicked in the
    // list adds a duplicate "Found 1 verses" section and scrolls them to the
    // bottom, away from the results they were reading.
    await invoke(h.page, 'settings:patch', {
      bible: { general: { addDetectedToChatOnGoLive: true, openBibleOnGoLive: true } }
    })
    await h.page.evaluate(() => window.__STORE__.getState().runSearch('Jethro'))
    await h.page.waitForTimeout(1500)

    const before = await storeState<unknown[]>(h.page, 'chatEntries')
    await h.page.locator('[class*="card"]').filter({ hasText: /Jethro/i }).first().click()
    await h.page.waitForTimeout(800)

    const after = await storeState<unknown[]>(h.page, 'chatEntries')
    expect(after.length, 'a click is not a new search').toBe(before.length)
    expect(await storeState<string>(h.page, 'verseTab')).toBe('chat')
  })

  test('Full chapter is the control that does move to the Bible tab', async () => {
    await h.page.evaluate(() => window.__STORE__.getState().runSearch('faith'))
    await h.page.waitForTimeout(1500)
    await h.page.getByRole('button', { name: /Full chapter/i }).first().click()
    await h.page.waitForTimeout(600)

    expect(await storeState<string>(h.page, 'verseTab')).toBe('bible')
  })

  test('Prev verse steps the card without sending anything live', async () => {
    await h.page.evaluate(() => window.__STORE__.getState().setVerseTab('chat'))
    await h.page.evaluate(() => window.__STORE__.getState().runSearch('Jethro'))
    await h.page.waitForTimeout(1500)
    await invoke(h.page, 'program:clear')

    const before = await h.page.locator('[class*="cardRef"]').first().textContent()
    await h.page.getByRole('button', { name: /Prev verse/i }).first().click()
    await h.page.waitForTimeout(600)

    const after = await h.page.locator('[class*="cardRef"]').first().textContent()
    expect(after, 'the card should now show the previous verse').not.toBe(before)

    const state = await invoke<ProgramState>(h.page, 'program:state')
    expect(state.content, 'stepping is navigation, not a go-live').toBeNull()
  })
})

/* --------------------------------------- what earns a "Found N verses" */

/**
 * "Add detections to the search history" is named for verses the sermon
 * surfaces on its own. Every other surface is the operator already holding
 * the verse: appending a section there duplicates a card that is on screen
 * and scrolls the list to the bottom, away from what they were reading.
 *
 * The regression these cover is the source discriminator going missing on a
 * call site — the chapter browser and the right-click menu both used to omit
 * it and got the detection behaviour by default.
 */
test.describe('only a search or a detection adds to the search history', () => {
  const entryCount = (): Promise<number> =>
    storeState<unknown[]>(h.page, 'chatEntries').then((e) => e.length)

  /** Real verse text for a reference, as the detector would carry it. */
  async function versesOf(ref: string): Promise<Verse[]> {
    const refs = await invoke<VerseRef[]>(h.page, 'bible:parseRef', ref)
    expect(refs[0], `${ref} should parse`).toBeTruthy()
    return invoke<Verse[]>(h.page, 'bible:verses', 'KJV', refs[0])
  }

  test.beforeEach(async () => {
    // On-go-live on, on-arrival off: this is about which surface sent the
    // verse, so the arrival path must not be able to append behind our back.
    await invoke(h.page, 'settings:patch', {
      bible: {
        general: { addDetectedToChatOnGoLive: true, addDetectedToHistory: false, openBibleOnGoLive: true }
      }
    })
    await goTo(h.page, 'bible')
    await h.page.evaluate(() => {
      window.__STORE__.getState().clearHistory()
      window.__STORE__.setState({ detections: [] })
    })
    await h.page.waitForTimeout(150)
  })

  test('clicking a verse in the chapter browser adds no section', async () => {
    await h.page.evaluate(() => {
      const st = window.__STORE__.getState()
      st.setVerseTab('bible')
      return st.loadChapter('John 3')
    })
    await expect.poll(async () => (await storeState<unknown[]>(h.page, 'chapterVerses')).length).toBeGreaterThan(0)

    const before = await entryCount()
    await h.page.locator('[class*="cardChapter"]').nth(2).click()
    await h.page.waitForTimeout(700)

    expect(await entryCount(), 'a click in the chapter browser is not a search').toBe(before)
    const state = await invoke<ProgramState>(h.page, 'program:state')
    expect(state.content?.type, 'the click should still go live').toBe('scripture')
    expect(await storeState<string>(h.page, 'verseTab')).toBe('bible')
  })

  test('the right-click Go live adds no section either', async () => {
    // The menu builds its own "Go live", so it is a second call site that has
    // to carry the surface it was opened on.
    await h.page.evaluate(() => window.__STORE__.getState().setVerseTab('chat'))
    await h.page.evaluate(() => window.__STORE__.getState().runSearch('Jethro'))
    await expect.poll(entryCount).toBe(1)
    await h.page.waitForTimeout(500)

    const before = await entryCount()
    await h.page.locator('[class*="card"]').filter({ hasText: /Jethro/i }).first().click({ button: 'right' })
    await h.page.getByRole('menuitem', { name: /^Go live/ }).click()
    await h.page.waitForTimeout(700)

    expect(await entryCount(), 'the menu route must not echo the verse back').toBe(before)
    expect(await storeState<string>(h.page, 'verseTab'), 'nor throw the operator off their results').toBe('chat')
  })

  test('sending a detected verse still adds one', async () => {
    const verses = await versesOf('Romans 8:28')
    expect(verses.length, 'the seed needs real verse text').toBeGreaterThan(0)
    await h.page.evaluate((seed: Detection) => window.__STORE__.setState({ detections: [seed] }), {
      id: 'e2e-detection',
      kind: 'direct',
      ref: 'Romans 8:28',
      verses,
      confidence: 99,
      sourceText: 'and we know that all things work together for good',
      at: Date.now(),
      starred: false,
      read: true,
      wentLive: false
    } as Detection)
    await h.page.waitForTimeout(250)

    const before = await entryCount()
    await h.page.locator('[class*="detRow"]').first().click()
    await h.page.waitForTimeout(800)

    const after = await storeState<Array<{ query: string }>>(h.page, 'chatEntries')
    expect(after.length, 'a detection going live is what the setting is for').toBe(before + 1)
    expect(after[after.length - 1]?.query).toBe('Romans 8:28')
  })

  test('the toggle still switches the detection behaviour off', async () => {
    await invoke(h.page, 'settings:patch', { bible: { general: { addDetectedToChatOnGoLive: false } } })
    const verses = await versesOf('Psalm 23:1')
    await h.page.evaluate((seed: Detection) => window.__STORE__.setState({ detections: [seed] }), {
      id: 'e2e-detection-off',
      kind: 'direct',
      ref: 'Psalm 23:1',
      verses,
      confidence: 99,
      sourceText: '',
      at: Date.now(),
      starred: false,
      read: true,
      wentLive: false
    } as Detection)
    await h.page.waitForTimeout(250)

    const before = await entryCount()
    await h.page.locator('[class*="detRow"]').first().click()
    await h.page.waitForTimeout(800)

    expect(await entryCount(), 'the setting is off, so nothing is appended').toBe(before)
  })
})

/* ------------------------------------------------------------- header */

test('Bible comes before Presentation in the header', async () => {
  const labels = await h.page.locator('header nav button').allTextContents()
  const bible = labels.findIndex((l) => l.trim() === 'Bible')
  const service = labels.findIndex((l) => l.trim() === 'Presentation')
  expect(bible).toBeGreaterThanOrEqual(0)
  expect(bible).toBeLessThan(service)
})

/* ------------------------------------------------------- transcription */

test.describe('transcription modes', () => {
  test('the dead browser mode is gone from settings', async () => {
    // Chromium exposes webkitSpeechRecognition, but Electron ships no Google
    // API keys, so it fails with `error: 'network'` on every machine. It used
    // to be the DEFAULT and the last-resort fallback, which meant a fresh
    // install could not transcribe at all and blamed the network for it.
    await goTo(h.page, 'service')
    await h.page.evaluate(() => window.__STORE__.getState().setScreen('settings'))
    await h.page.waitForTimeout(400)
    await expect(h.page.getByRole('tab', { name: 'Browser' })).toHaveCount(0)
  })

  test('the default mode is one that can actually run', async () => {
    const fresh = await invoke<{ transcription: { mode: string } }>(h.page, 'settings:reset')
    expect(['cloud', 'local', 'remote']).toContain(fresh.transcription.mode)
    expect(fresh.transcription.mode).not.toBe('browser')
  })

  test('a settings file holding the removed mode is migrated, not obeyed', async () => {
    // sanitize() now runs on load as well as on patch, so a file from an
    // older build cannot start the app in a state no control can produce.
    const after = await invoke<{ transcription: { mode: string } }>(h.page, 'settings:patch', {
      transcription: { mode: 'browser' }
    })
    expect(after.transcription.mode).not.toBe('browser')
    expect(['cloud', 'local', 'remote']).toContain(after.transcription.mode)
  })
})

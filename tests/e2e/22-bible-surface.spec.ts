/**
 * The Bible surfaces: what the operator clicks, and what the output paints.
 *
 * These cover the reports that came out of real use: scripture clipped on the
 * output, the chat jumping to the worst result, a "Cloud" search that found
 * less than "Local", and a click in Chat throwing the operator onto the Bible
 * tab mid-search.
 */
import { expect, test } from '@playwright/test'
import { goTo, invoke, launch, storeState, type Harness } from './helpers'
import type { ProgramState, SearchResult } from '../../src/shared/types'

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
  /**
   * Renders a passage and asks the DOM whether it overflowed.
   *
   * FitText shrinks with a transform, so the honest check is the painted
   * rectangle against the region that contains it — not the layout box.
   */
  async function overflowOf(ref: string): Promise<{ over: number; scaled: boolean }> {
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
    await invoke(h.page, 'program:show', {
      type: 'scripture',
      verses: wanted,
      ref,
      translation: 'KJV'
    })
    await h.page.waitForTimeout(700)

    return h.page.evaluate(() => {
      // The program preview paints through the same component as the output.
      const fits = Array.from(document.querySelectorAll('div')).filter(
        (d) => d.style.overflow === 'hidden' && d.style.display === 'grid' && d.style.placeItems === 'center'
      )
      let over = 0
      let scaled = false
      for (const box of fits) {
        const inner = box.firstElementChild as HTMLElement | null
        if (!inner) continue
        if (/scale\(0\./.test(inner.style.transform)) scaled = true
        const outerRect = box.getBoundingClientRect()
        const innerRect = inner.getBoundingClientRect()
        if (outerRect.height < 2 || innerRect.height < 2) continue
        over = Math.max(over, innerRect.height - outerRect.height, innerRect.width - outerRect.width)
      }
      return { over, scaled }
    })
  }

  test('a short verse is not clipped', async () => {
    await goTo(h.page, 'service')
    const { over } = await overflowOf('John 11:35')
    expect(over).toBeLessThanOrEqual(1)
  })

  test('a long verse shrinks instead of running off the bottom', async () => {
    await goTo(h.page, 'service')
    // Esther 8:9 is the longest verse in the Bible; if anything overflows, it does.
    const { over, scaled } = await overflowOf('Esther 8:9')
    expect(over, 'the painted text must stay inside its region').toBeLessThanOrEqual(1)
    expect(scaled, 'a very long verse should have been scaled down').toBe(true)
  })

  test('a multi-verse passage still fits', async () => {
    await goTo(h.page, 'service')
    const { over } = await overflowOf('Matthew 6:25-30')
    expect(over).toBeLessThanOrEqual(1)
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

  test('Local and Cloud are the search choice', async () => {
    await expect(h.page.getByRole('tab', { name: 'Local' })).toBeVisible()
    await expect(h.page.getByRole('tab', { name: 'Cloud' })).toBeVisible()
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

/* ------------------------------------------------------------- header */

test('Bible comes before Service in the header', async () => {
  const labels = await h.page.locator('header nav button').allTextContents()
  const bible = labels.findIndex((l) => l.trim() === 'Bible')
  const service = labels.findIndex((l) => l.trim() === 'Service')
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

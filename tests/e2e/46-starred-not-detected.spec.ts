/**
 * A verse the operator starred is not a verse the sermon reached.
 *
 * Starring a search result put a fabricated Detection in the feed — direct
 * quote, 100% confidence, no heard text — so it appeared under Verses as
 * though the transcript had found it. Verses is a record of what the speaker
 * said; a starred verse belongs under the star.
 */
import { expect, test } from '@playwright/test'
import { goTo, launch, storeState, type Harness } from './helpers'
import type { Detection } from '../../src/shared/types'

let h: Harness

test.beforeAll(async () => {
  h = await launch()
  await goTo(h.page, 'bible')
})
test.afterAll(async () => {
  await h?.close()
})

const detections = (): Promise<Detection[]> => storeState<Detection[]>(h.page, 'detections')

/** Loads a chapter and stars its first verse through the card's own button. */
async function starFirstVerse(): Promise<void> {
  await h.page.evaluate(async () => {
    const store = (window as unknown as {
      __STORE__: { getState: () => { setVerseTab: (t: string) => void; loadChapter: (r: string) => Promise<void> } }
    }).__STORE__
    store.getState().setVerseTab('bible')
    await store.getState().loadChapter('Genesis 1')
  })
  await h.page.waitForSelector('text=In the beginning God created', { timeout: 10_000 })
  await h.page.click('text=In the beginning God created', { button: 'right' })
  await h.page.click('[role="menu"], [role="menuitemcheckbox"] >> text="Star"')
  await h.page.waitForTimeout(300)
}

test('a starred verse is marked as starred, not as a detection', async () => {
  await starFirstVerse()
  const [starred] = await detections()

  expect(starred, 'starring a verse put nothing in the feed').toBeDefined()
  expect(starred.starred).toBe(true)
  expect(starred.manual, 'a starred search result was recorded as something the sermon reached').toBe(true)
  expect(starred.confidence, 'nothing was matched, so there is no confidence to report').toBe(0)
  expect(starred.sourceText, 'nothing was heard, so there is nothing it was heard in').toBe('')
})

test('it appears under All and under the star, but never under Verses', async () => {
  const setFilter = async (value: string): Promise<void> => {
    await h.page.evaluate((v) => {
      const store = (window as unknown as {
        __STORE__: { getState: () => { setDetFilter: (f: string) => void } }
      }).__STORE__
      store.getState().setDetFilter(v)
    }, value)
    await h.page.waitForTimeout(250)
  }

  const card = h.page.locator('aside [class*="detRow"]', { hasText: 'Genesis 1:1' })

  await setFilter('All')
  await expect(card, 'All should hold everything in the panel').toHaveCount(1)

  await setFilter('Starred')
  await expect(card, 'the star filter is where a starred verse belongs').toHaveCount(1)

  await setFilter('Verses')
  await expect(card, 'Verses is a record of what the speaker said, and nobody said this').toHaveCount(0)

  // And the empty state says which filter would show it.
  await expect(h.page.locator('text=verses you star from a search are under')).toBeVisible()

  await setFilter('All')
})

test('the card reads "starred" instead of claiming a match percentage', async () => {
  const card = h.page.locator('aside [class*="detRow"]', { hasText: 'Genesis 1:1' })
  await expect(card.locator('text=starred')).toBeVisible()
  await expect(card.locator('text=100%'), 'a starred verse has no match to be confident about').toHaveCount(0)
})

test('unstarring it removes it, because it only ever existed to be starred', async () => {
  const card = h.page.locator('aside [class*="detRow"]', { hasText: 'Genesis 1:1' })
  await card.locator('button[aria-label^="Unstar"]').click()
  await h.page.waitForTimeout(300)

  expect(
    (await detections()).filter((d) => d.ref === 'Genesis 1:1'),
    'an unstarred manual entry stayed in the feed with no confidence and no heard text'
  ).toEqual([])
})

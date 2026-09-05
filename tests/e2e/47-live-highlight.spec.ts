/**
 * Green means "the congregation is reading this".
 *
 * Every panel used to decide that from something nearby but not the same. The
 * chapter browser highlighted the row the cursor was on; the slide grid
 * highlighted whatever this window last sent. Both kept their green after
 * Clear, after the output was switched off and after a blackout — so the
 * operator was told something was up while the wall was empty.
 */
import { expect, test } from '@playwright/test'
import { goTo, invoke, launch, storeState, type Harness } from './helpers'
import type { ServiceItem } from '../../src/shared/types'

let h: Harness

test.beforeAll(async () => {
  h = await launch()
})
test.afterAll(async () => {
  await h?.close()
})

/** Rows the chapter browser is painting green right now. */
const liveVerseRows = () => h.page.locator('[class*="cardLive"]')
/** Slides the grid is outlining as live. */
const liveSlides = () => h.page.locator('[data-slide-live="true"]')

test.describe('the chapter browser', () => {
  test.beforeAll(async () => {
    await goTo(h.page, 'bible')
    await h.page.evaluate(async () => {
      const store = (window as unknown as {
        __STORE__: { getState: () => { setVerseTab: (t: string) => void; loadChapter: (r: string) => Promise<void> } }
      }).__STORE__
      store.getState().setVerseTab('bible')
      await store.getState().loadChapter('Genesis 1')
    })
    await h.page.waitForSelector('text=In the beginning God created', { timeout: 10_000 })
  })

  test('moving the cursor without sending anything lights nothing up', async () => {
    await invoke(h.page, 'program:clear')
    await h.page.waitForTimeout(250)
    await h.page.click('text=And God said, Let there be light')
    await h.page.waitForTimeout(300)
    // The click sends it, so take it straight back down and check the green
    // goes with it rather than following the cursor that is still there.
    await invoke(h.page, 'program:clear')
    await h.page.waitForTimeout(300)

    await expect(liveVerseRows(), 'a cleared output still had a verse painted green').toHaveCount(0)
  })

  test('the verse on screen is the one painted green, and clearing takes it back', async () => {
    await invoke(h.page, 'program:setLive', true)
    await h.page.click('text=In the beginning God created')
    await h.page.waitForTimeout(400)

    const live = liveVerseRows()
    await expect(live, 'the verse that went out is not marked as live').toHaveCount(1)
    await expect(live.first()).toContainText('Genesis 1:1')

    await invoke(h.page, 'program:clear')
    await h.page.waitForTimeout(350)
    await expect(live, 'Clear emptied the wall and left the green behind').toHaveCount(0)
  })

  test('switching the output off takes the green with it', async () => {
    await invoke(h.page, 'program:setLive', true)
    await h.page.click('text=In the beginning God created')
    await h.page.waitForTimeout(400)
    await expect(liveVerseRows()).toHaveCount(1)

    await invoke(h.page, 'program:setLive', false)
    await h.page.waitForTimeout(350)
    await expect(liveVerseRows(), 'off air is not live, whatever is still loaded').toHaveCount(0)
  })

  test('a blackout is not live either', async () => {
    await invoke(h.page, 'program:setLive', true)
    await h.page.click('text=In the beginning God created')
    await h.page.waitForTimeout(400)
    await expect(liveVerseRows()).toHaveCount(1)

    await invoke(h.page, 'program:blackout', true)
    await h.page.waitForTimeout(350)
    await expect(liveVerseRows(), 'a blacked-out screen shows nothing, so nothing is live').toHaveCount(0)

    await invoke(h.page, 'program:blackout', false)
    await h.page.waitForTimeout(350)
    await expect(liveVerseRows(), 'coming back from black should light the verse again').toHaveCount(1)

    await invoke(h.page, 'program:clear')
    await invoke(h.page, 'program:setLive', false)
  })
})

test.describe('the slide grid', () => {
  test('a slide is outlined while it is on the wall and not after Clear', async () => {
    await goTo(h.page, 'service')
    await h.page.waitForTimeout(300)
    const items = await storeState<ServiceItem[]>(h.page, 'items')
    const item = items.find((i) => i.slides.length > 1)
    expect(item, 'the sample library has no multi-slide item to drive').toBeDefined()

    await h.page.evaluate((id) => {
      const store = (window as unknown as {
        __STORE__: { getState: () => { setActiveItem: (i: string) => void } }
      }).__STORE__
      store.getState().setActiveItem(id)
    }, item!.id)
    await h.page.waitForTimeout(300)

    await invoke(h.page, 'program:setLive', true)
    await h.page.evaluate(
      ([id, index]) => {
        const store = (window as unknown as {
          __STORE__: { getState: () => { goLiveSlide: (i: string, n: number) => Promise<void> } }
        }).__STORE__
        return store.getState().goLiveSlide(id as string, index as number)
      },
      [item!.id, 1] as const
    )
    await h.page.waitForTimeout(450)
    await expect(liveSlides(), 'the slide that went out is not outlined').toHaveCount(1)

    await invoke(h.page, 'program:clear')
    await h.page.waitForTimeout(400)
    await expect(liveSlides(), 'Clear left a slide outlined that nobody can see').toHaveCount(0)

    await invoke(h.page, 'program:setLive', false)
  })
})

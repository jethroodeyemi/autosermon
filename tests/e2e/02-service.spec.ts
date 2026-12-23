import { expect, test } from '@playwright/test'
import { goTo, invoke, launch, storeState, type Harness } from './helpers'
import type { ServiceItem } from '../../src/shared/types'

let h: Harness

test.beforeAll(async () => {
  h = await launch()
  await goTo(h.page, 'service')
})

test.afterAll(async () => {
  await h?.close()
})

test('creates an item, adds slides, and persists them', async () => {
  const { page } = h

  const created = await page.evaluate(async () => {
    const s = (window as unknown as { __STORE__: { getState: () => Record<string, never> } }).__STORE__.getState() as unknown as {
      createItem: (p: Record<string, unknown>) => Promise<{ id: string }>
    }
    return s.createItem({ name: 'E2E Deck', kind: 'presentation' })
  })
  expect(created.id).toBeTruthy()

  await page.evaluate(async (id) => {
    const mod = (window as unknown as { __STORE__: { getState: () => Record<string, never> } }).__STORE__.getState() as unknown as {
      addSlides: (itemId: string, slides: unknown[]) => Promise<void>
    }
    // Build slides through the shared factory shape the app itself uses.
    const slides = ['First slide', 'Second slide', 'Third slide'].map((text, i) => ({
      id: `e2e-${i}`,
      kind: 'text',
      background: { type: 'gradient', value: 'radial-gradient(ellipse at 30% 30%,#0b2a52,#020617 70%)' },
      transition: { kind: 'fade', duration: 220 },
      layers: [
        {
          id: `e2e-l-${i}`,
          kind: 'text',
          name: text,
          rect: { x: 96, y: 108, w: 1728, h: 864 },
          rotation: 0,
          opacity: 1,
          visible: true,
          locked: false,
          text,
          style: {
            fontFamily: 'Geist', fontSize: null, fontWeight: 600, italic: false, underline: false,
            strikethrough: false, color: '#ffffff', align: 'center', verticalAlign: 'middle',
            lineHeight: 1.2, letterSpacing: 0, textTransform: 'none', list: 'none', autofit: 'shrink',
            padding: 4, boxBackground: null, boxOpacity: 72, stroke: null, shadow: null,
            highlightColor: '#8b9cf5'
          },
          highlights: [],
          linkedKey: null
        }
      ]
    }))
    await mod.addSlides(id, slides)
  }, created.id)

  const items = await storeState<ServiceItem[]>(page, 'items')
  const item = items.find((i) => i.id === created.id)
  expect(item?.slides).toHaveLength(3)

  // And it survived the trip to disk.
  const snapshot = await invoke<{ items: ServiceItem[] }>(page, 'library:snapshot')
  expect(snapshot.items.find((i) => i.id === created.id)?.slides).toHaveLength(3)
})

test('renders the slide grid and selects a slide by clicking', async () => {
  const { page } = h

  await page.waitForTimeout(300)
  const cards = page.locator('[data-slide-index]')
  const count = await cards.count()
  expect(count).toBeGreaterThan(0)

  await cards.nth(1).click()
  expect(await storeState<number>(page, 'selectedSlideIndex')).toBe(1)
})

test('sends a slide live and clears it again', async () => {
  const { page } = h

  await page.evaluate(async () => {
    const s = (window as unknown as { __STORE__: { getState: () => Record<string, never> } }).__STORE__.getState() as unknown as {
      activeItemId: string
      goLiveSlide: (id: string, i: number) => Promise<void>
    }
    await s.goLiveSlide(s.activeItemId, 0)
  })

  const program = await invoke<{ content: { type: string } | null }>(page, 'program:state')
  expect(program.content?.type).toBe('slide')
  expect(await storeState<string | null>(page, 'liveKey')).not.toBeNull()

  await page.evaluate(async () => {
    const s = (window as unknown as { __STORE__: { getState: () => Record<string, never> } }).__STORE__.getState() as unknown as {
      clearLive: () => Promise<void>
    }
    await s.clearLive()
  })

  const cleared = await invoke<{ content: unknown }>(page, 'program:state')
  expect(cleared.content).toBeNull()
})

/*
 * On 27 Sep the output switch was off and the grid marked nothing, so the
 * operator could not find the slide being projected. Green still means the
 * wall; the program's slide gets a mark of its own while nobody can see it.
 */
test('marks the program slide while the audience screens are off', async () => {
  const { page } = h
  const wasLive = (await invoke<{ live: boolean }>(page, 'program:state')).live

  await page.evaluate(async () => {
    const s = (window as unknown as { __STORE__: { getState: () => Record<string, never> } }).__STORE__.getState() as unknown as {
      activeItemId: string
      goLiveSlide: (id: string, i: number) => Promise<void>
    }
    await s.goLiveSlide(s.activeItemId, 1)
  })
  await invoke(page, 'program:setLive', true)
  await expect(page.locator('[data-slide-index="1"][data-slide-live]')).toHaveCount(1)
  await expect(page.locator('[data-slide-held]')).toHaveCount(0)

  await invoke(page, 'program:setLive', false)
  await expect(page.locator('[data-slide-live]')).toHaveCount(0)
  await expect(page.locator('[data-slide-index="1"][data-slide-held]')).toHaveCount(1)
  await expect(page.locator('[data-slide-index="1"]')).toHaveAttribute('title', /hidden while the audience screens are off/)

  await invoke(page, 'program:setLive', true)
  await expect(page.locator('[data-slide-held]')).toHaveCount(0)
  await invoke(page, 'program:setLive', wasLive)
})

test('advances through slides with the keyboard', async () => {
  const { page } = h

  await page.evaluate(async () => {
    const s = (window as unknown as { __STORE__: { getState: () => Record<string, never> } }).__STORE__.getState() as unknown as {
      activeItemId: string
      goLiveSlide: (id: string, i: number) => Promise<void>
    }
    await s.goLiveSlide(s.activeItemId, 0)
  })

  await page.locator('body').click({ position: { x: 5, y: 300 } })
  await page.keyboard.press('ArrowRight')
  await page.waitForTimeout(200)

  const key = await storeState<string>(page, 'liveKey')
  expect(key.endsWith(':1')).toBe(true)

  await page.keyboard.press('ArrowLeft')
  await page.waitForTimeout(200)
  expect((await storeState<string>(page, 'liveKey')).endsWith(':0')).toBe(true)

  // PageDown and PageUp are the same two keys under a different name (useHotkeys.ts).
  await page.keyboard.press('PageDown')
  await page.waitForTimeout(200)
  expect((await storeState<string>(page, 'liveKey')).endsWith(':1')).toBe(true)

  await page.keyboard.press('PageUp')
  await page.waitForTimeout(200)
  expect((await storeState<string>(page, 'liveKey')).endsWith(':0')).toBe(true)
})

test('thumbnail size control resizes the grid', async () => {
  const { page } = h

  const range = page.locator('input[type="range"]').first()
  await expect(range).toBeVisible()
  await range.fill('400')
  await page.waitForTimeout(250)

  expect(await storeState<number>(page, 'thumbWidth')).toBe(400)
})

test('right-clicking a slide opens the slide menu with real actions', async () => {
  const { page } = h

  const card = page.locator('[data-slide-index]').first()
  await card.click({ button: 'right' })

  const menu = page.locator('[role="menu"]')
  await expect(menu).toBeVisible()
  await expect(menu).toContainText('Quick edit')
  // A click on the slide sends it live; the menu holds what a click does not do.
  await expect(menu).not.toContainText('Go live')
  await expect(menu).toContainText('Duplicate')
  await expect(menu).toContainText('Delete')

  await page.keyboard.press('Escape')
  await expect(menu).toBeHidden()
})

test('duplicating a slide through the menu really adds one', async () => {
  const { page } = h

  const before = (await storeState<ServiceItem[]>(page, 'items')).find(
    (i) => i.id === (globalThis as never)
  )
  void before

  const activeId = await storeState<string>(page, 'activeItemId')
  const countBefore = (await storeState<ServiceItem[]>(page, 'items')).find((i) => i.id === activeId)?.slides.length ?? 0

  await page.locator('[data-slide-index]').first().click({ button: 'right' })
  await page.locator('[role="menu"] button', { hasText: /^Duplicate/ }).first().click()
  await page.waitForTimeout(300)

  const countAfter = (await storeState<ServiceItem[]>(page, 'items')).find((i) => i.id === activeId)?.slides.length ?? 0
  expect(countAfter).toBe(countBefore + 1)
})

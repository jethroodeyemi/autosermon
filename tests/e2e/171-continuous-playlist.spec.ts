/**
 * A playlist's items in one scroll, as ProPresenter shows a playlist (19 Oct).
 *
 * "Playlists should be continuous scroll through the entire items of the
 * playlist. Currently you have to click each playlist item one after the
 * other to go to the next, instead of simply scrolling." The deck showed the
 * open item alone. It now shows every entry of the open running order, one
 * after another: an item as a bar with its name over its slides, a heading as
 * a line. What is checked here, as the operator does it:
 *
 *  - every item of the order is there, in order, a heading between them;
 *  - scrolling on from an item's last slide reaches the next item's bar and
 *    slides, and the item scrolled into is highlighted in the library, and
 *    nothing else: the item open, the toolbar and its cards stay as they were;
 *  - a row clicked opens its item, highlighted, its bar at the top of the deck;
 *  - a slide clicked in an item further down goes live as that item's;
 *  - Next from an item's last slide goes live on the next item's first, and
 *    the deck follows it;
 *  - an item the order holds twice is there twice, each copy its own;
 *  - scrolling to read another song changes nothing that goes up: Next steps
 *    on from the copy on the screens, and a slide cued by a row and the
 *    section keys stay with the song the row chose;
 *  - the live song's row clicked from further down scrolls to its bar once,
 *    not to its live slide as well;
 *  - a song put up from elsewhere is followed when the operator had only
 *    scrolled on from the one up; the voice moving on in the song up is not,
 *    while the operator reads another, and is again once they are back;
 *  - Ctrl+A on a card of another item selects all of that item, and an
 *    item's bar adds a slide to it;
 *  - an item opened from a library folder is shown on its own, as before;
 *  - a long playlist opens in under a second, drawing the items near the
 *    view and not all of them.
 *
 * Only the open item's cards carry data-slide-index; another item's carry
 * data-section-slide-index, so the specs written for the deck of one item
 * still find the open item's cards.
 */
import { expect, test, type Locator, type Page } from '@playwright/test'
import { makeId, textSlide } from '../../src/shared/defaults'
import { goTo, invoke, launch, type Harness } from './helpers'
import type { Playlist, ProgramState, ServiceItem } from '../../src/shared/types'

let h: Harness
let page: Page

const P = 'e171'
const FOLDER = `${P}-folder`
const PL = `${P}-order`
const HEADING = `${P}-heading`
type Win = { __STORE__: { getState: () => Record<string, unknown> } }

const store = (fn: string, ...args: unknown[]): Promise<unknown> =>
  page.evaluate(
    ([name, rest]) => ((window as unknown as Win).__STORE__.getState()[name as string] as (...a: unknown[]) => unknown)(...(rest as unknown[])),
    [fn, args] as const
  )
const state = <T>(key: string): Promise<T> => page.evaluate((k) => (window as unknown as Win).__STORE__.getState()[k] as T, key)
const program = (): Promise<ProgramState> => invoke<ProgramState>(page, 'program:state')
const live = async (): Promise<string | null> => {
  const content = (await program()).content
  return content?.type === 'slide' ? `${content.itemId}:${content.slideIndex}` : null
}

const deck = (): Locator => page.locator('[data-tour="slides"]:visible')
const section = (entry: number): Locator => deck().locator(`[data-section-entry="${entry}"]`)

/*
 * Only the items near the view are drawn. These scroll the deck the way the
 * app scrolls it, which highlights nothing: through it, to read the whole
 * order, and down to an entry, to draw it before a test works on it.
 */
const orderShown = (): Promise<string[]> =>
  deck().evaluate(async (el) => {
    const seen = new Map<number, string>()
    const frames = (): Promise<void> => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done())))
    const read = (): void =>
      el.querySelectorAll('[data-section-entry]').forEach((s) => {
        seen.set(Number(s.getAttribute('data-section-entry')), s.getAttribute('data-item-id') ?? 'heading')
      })
    const start = el.scrollTop
    el.scrollTop = 0
    await frames()
    read()
    while (el.scrollTop < el.scrollHeight - el.clientHeight - 1) {
      el.scrollTop += Math.max(40, el.clientHeight / 2)
      await frames()
      read()
    }
    el.scrollTop = start
    await frames()
    return [...seen].sort((a, b) => a[0] - b[0]).map(([at, id]) => `${at}:${id}`)
  })
const reach = async (entry: number): Promise<void> => {
  // Not while the deck is still gliding to the live slide: that scroll would carry the item away again.
  await settled()
  await deck().evaluate(async (el, at) => {
    const frames = (): Promise<void> => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done())))
    const drawn = (): boolean => el.querySelector(`[data-section-entry="${at}"]`) !== null
    if (drawn()) return
    el.scrollTop = 0
    await frames()
    while (!drawn() && el.scrollTop < el.scrollHeight - el.clientHeight - 1) {
      el.scrollTop += Math.max(40, el.clientHeight / 2)
      await frames()
    }
  }, entry)
  await settled()
}
const bar = (entry: number): Locator => section(entry).locator('[data-section-bar]')
/** A card of entry `entry`, whether or not it is the open one. */
const cardOf = (entry: number, index: number): Locator =>
  section(entry).locator(`[data-slide-index="${index}"], [data-section-slide-index="${index}"]`)
const row = (id: string): Locator => page.locator(`[data-library-region="bottom"] [data-lib-item="${id}"]:visible`)

/** Where a box is in the deck's view: its top and bottom from the deck's top, and the view's height. */
const placeInDeck = async (target: Locator): Promise<{ top: number; bottom: number; height: number }> => {
  const view = (await deck().boundingBox())!
  const box = (await target.boundingBox())!
  return { top: box.y - view.y, bottom: box.y + box.height - view.y, height: view.height }
}
const inView = async (target: Locator): Promise<boolean> => {
  const at = await placeInDeck(target)
  return at.top >= -1 && at.bottom <= at.height + 1
}
/** Turns the wheel over the deck, as the operator scrolls it. */
const wheel = async (dy: number): Promise<void> => {
  const view = (await deck().boundingBox())!
  await page.mouse.move(view.x + view.width / 2, view.y + view.height / 2)
  await page.mouse.wheel(0, dy)
}
/** The entry the deck has been scrolled to, highlighted in the library; null while the operator is in the open item. */
const reading = (): Promise<number | null> => state<number | null>('deckReading')
/**
 * Turns the wheel a notch at a time, down (1) or up (-1), until entry `entry`
 * is highlighted, as an operator reads on to it; null, until they are back in
 * the open item.
 */
const wheelTo = async (entry: number | null, dir: 1 | -1): Promise<void> => {
  for (let n = 0; n < 60; n++) {
    if ((await reading()) === entry) return
    await wheel(dir * 120)
    await page.waitForTimeout(60)
  }
  throw new Error(`the wheel never reached entry ${entry ?? 'open'}`)
}
/** The deck's stage, which has the keys when no card does. */
const stage = (): Locator => page.locator('section[aria-label="Slide deck"]:visible')
/** The open item's name over the deck, where the toolbar's buttons act on it. */
const toolbarItem = (): Locator => stage().locator('[class*="itemName"]')

/** Made-up words, a line a slide; `chorus` is the slide the Chorus starts on, which the section key C puts up. */
const song = (name: string, slides: number, chorus?: number): ServiceItem => ({
  id: `${P}-${name.toLowerCase().replace(/\W+/g, '-')}`,
  kind: 'song',
  name: `${P} ${name}`,
  color: '#e0407a',
  slides: Array.from({ length: slides }, (_, i) => ({
    ...textSlide(`${name} zib zab line ${i + 1}`),
    id: makeId(),
    ...(i === chorus ? { group: 'Chorus' } : {})
  })),
  arrangement: null,
  folderId: FOLDER,
  themeId: null,
  tags: [],
  createdAt: Date.now(),
  updatedAt: Date.now()
})

// Long enough that the deck can scroll any of them but the last to the top.
const ALPHA = song('Alpha Glorp', 8)
const BRAVO = song('Bravo Fwip', 12, 5)
const CHARLIE = song('Charlie Snorb', 8)
const DELTA = song('Delta Quib', 24, 9)
/** heading, Alpha, Bravo, Charlie, Alpha again, Delta. */
const ORDER = [HEADING, ALPHA.id, BRAVO.id, CHARLIE.id, ALPHA.id, DELTA.id]

const setOrder = async (id: string, itemIds: string[], separators: Playlist['separators'] = []): Promise<void> => {
  const pl = { id, name: `${P} ${id}`, itemIds, separators, createdAt: Date.now(), updatedAt: Date.now() } as Playlist
  await invoke(page, 'library:savePlaylist', pl)
  await store('refreshLibrary', ['playlists'])
  await expect.poll(async () => (await state<Playlist[]>('playlists')).find((p) => p.id === id)?.itemIds).toEqual(itemIds)
}

/** Until the deck's own scroll has stopped: five frames running at the same place. */
const settled = (): Promise<void> =>
  page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        const el = document.querySelector('[data-tour="slides"]') as HTMLElement
        let last = -1
        let same = 0
        const tick = (): void => {
          if (el.scrollTop === last) same += 1
          else {
            same = 0
            last = el.scrollTop
          }
          if (same >= 5) resolve()
          else requestAnimationFrame(tick)
        }
        requestAnimationFrame(tick)
      })
  )

/** Opens the order at entry `entry`, as a click on its row does, and waits for the deck to get there. */
const openEntry = async (id: string, entry: number): Promise<void> => {
  await store('setActiveItem', id, entry)
  await expect(section(entry)).toHaveAttribute('data-section-open', 'true')
  await settled()
}

test.describe.configure({ mode: 'serial' })

test.beforeAll(async () => {
  h = await launch()
  page = h.page
  await invoke(page, 'settings:patch', { songs: { hotkeysEnabled: true, onlyWhenLyricDeck: true } })
  await invoke(page, 'library:saveFolder', { id: FOLDER, name: `${P} Songs`, parentId: null })
  for (const item of [ALPHA, BRAVO, CHARLIE, DELTA]) await invoke(page, 'library:saveItem', item)
  await store('refreshLibrary')
  await setOrder(PL, ORDER, [{ id: HEADING, name: `${P} Opening songs` }])
  await goTo(page, 'service')
  await store('setActivePlaylist', PL)
  await store('setLibraryView', { kind: 'playlist' })
  await expect(deck()).toHaveAttribute('data-deck', 'playlist')
})

test.afterAll(async () => {
  await h?.close()
})

test('every item of the running order is in the deck, in order, with its heading', async () => {
  // The order opens on its first song, past the heading at its top.
  expect(await state<string>('activeItemId')).toBe(ALPHA.id)
  expect(await state<number>('activeEntry')).toBe(1)

  await expect(section(0)).toHaveAttribute('data-section-heading', '')
  await expect(section(0)).toHaveText(`${P} Opening songs`)
  // Only the items near the view are drawn: the order is read as the deck is scrolled through it.
  const shown = await orderShown()
  expect(shown).toEqual(ORDER.map((id, at) => `${at}:${id === HEADING ? 'heading' : id}`))

  // Each item under its bar, with its slides in the deck's grid.
  await expect(bar(2)).toContainText(BRAVO.name)
  await expect(section(2).locator('[data-section-slide-index]')).toHaveCount(BRAVO.slides.length)
  // The open item's cards, and only those, answer to data-slide-index.
  await expect(deck().locator('[data-slide-index]')).toHaveCount(ALPHA.slides.length)
  await expect(section(1).locator('[data-slide-index]')).toHaveCount(ALPHA.slides.length)
})

test('scrolling on from an item’s last slide reaches the next item’s bar and slides, and only highlights it', async () => {
  await openEntry(ALPHA.id, 1)
  const before = await live()

  // Bravo's bar comes straight after Alpha's last slide.
  const last = await placeInDeck(cardOf(1, ALPHA.slides.length - 1))
  const next = await placeInDeck(bar(2))
  expect(next.top).toBeGreaterThan(last.bottom)
  expect(next.top - last.bottom, 'a gap between one item and the next').toBeLessThan(40)

  // The wheel, until Bravo's bar has reached the top of the deck.
  await wheel(next.top + 4)
  await expect.poll(async () => (await placeInDeck(bar(2))).top, { timeout: 5000 }).toBeLessThanOrEqual(1)
  await expect(cardOf(2, 0)).toBeVisible()
  expect(await inView(cardOf(2, 0)), 'the next item’s first slide is in view').toBe(true)

  // Scrolled into, Bravo is highlighted in the library, and that is all.
  await expect.poll(reading).toBe(2)
  await expect(row(BRAVO.id)).toHaveAttribute('aria-selected', 'true')
  await expect(row(ALPHA.id).nth(0)).toHaveAttribute('aria-selected', 'false')
  // Alpha is still the open item: the toolbar's, the one its cards answer to data-slide-index for.
  expect(await state<string>('activeItemId')).toBe(ALPHA.id)
  expect(await state<number>('activeEntry')).toBe(1)
  await expect(toolbarItem()).toHaveText(ALPHA.name)
  await expect(section(1)).toHaveAttribute('data-section-open', 'true')
  await expect(section(2)).not.toHaveAttribute('data-section-open', 'true')
  await expect(section(1).locator('[data-slide-index]')).toHaveCount(ALPHA.slides.length)
  await expect(section(2).locator('[data-slide-index]')).toHaveCount(0)
  expect(await live(), 'scrolling moved the screens').toBe(before)
})

test('a row clicked opens its item, highlighted, and brings its bar to the top of the deck', async () => {
  await settled()
  // The row highlighted by the scroll, clicked: Bravo is open now, and highlighted as the open item.
  await row(BRAVO.id).click()
  await expect.poll(() => state<string>('activeItemId')).toBe(BRAVO.id)
  expect(await state<number>('activeEntry')).toBe(2)
  expect(await reading()).toBeNull()
  await expect(section(2)).toHaveAttribute('data-section-open', 'true')
  await expect(toolbarItem()).toHaveText(BRAVO.name)
  await expect(row(BRAVO.id)).toHaveAttribute('aria-selected', 'true')
  await settled()

  await row(DELTA.id).click()
  await expect.poll(() => state<string>('activeItemId')).toBe(DELTA.id)
  expect(await state<number>('activeEntry')).toBe(5)
  await expect(row(DELTA.id)).toHaveAttribute('aria-selected', 'true')
  await expect(row(BRAVO.id)).toHaveAttribute('aria-selected', 'false')
  // The last item of the order: as near the top as the deck can scroll it.
  await expect
    .poll(async () => {
      const at = await placeInDeck(bar(5))
      const max = await deck().evaluate((el) => el.scrollTop >= el.scrollHeight - el.clientHeight - 1)
      return at.top <= 1 || (max && at.bottom <= at.height)
    }, { timeout: 5000 })
    .toBe(true)

  await row(CHARLIE.id).click()
  await expect.poll(async () => Math.abs((await placeInDeck(bar(3))).top), { timeout: 5000 }).toBeLessThanOrEqual(2)
  await expect(section(3)).toHaveAttribute('data-section-open', 'true')
})

test('a slide clicked in an item further down goes live as that item’s', async () => {
  await openEntry(ALPHA.id, 1)
  await invoke(page, 'program:setLive', true)
  await reach(3)
  await cardOf(3, 2).click()
  await expect.poll(live).toBe(`${CHARLIE.id}:2`)
  expect(await state<string>('activeItemId')).toBe(CHARLIE.id)
  expect(await state<number>('activeEntry')).toBe(3)
  // Its cards are the open item's now, and the slide clicked is the live one.
  await expect(section(3).locator('[data-slide-index="2"]')).toHaveAttribute('data-slide-live', 'true')
  await expect(deck().locator('[data-slide-live]')).toHaveCount(1)
})

test('Next from an item’s last slide goes live on the next item’s first, and the deck follows', async () => {
  await reach(3)
  await cardOf(3, CHARLIE.slides.length - 1).click()
  await expect.poll(live).toBe(`${CHARLIE.id}:${CHARLIE.slides.length - 1}`)
  await settled()
  // The window's Next key. The entry after Charlie is the second copy of Alpha, at 4.
  await page.keyboard.press('ArrowRight')
  await expect.poll(live).toBe(`${ALPHA.id}:0`)
  expect(await state<number>('activeEntry')).toBe(4)
  await expect(section(4)).toHaveAttribute('data-section-open', 'true')
  await expect.poll(() => inView(section(4).locator('[data-slide-index="0"]')), { timeout: 5000 }).toBe(true)
  await expect(section(4).locator('[data-slide-index="0"]')).toHaveAttribute('data-slide-live', 'true')
  // The first copy of Alpha is not marked: the copy open is the one on the screens.
  await expect(section(1).locator('[data-slide-live]')).toHaveCount(0)
})

test('an item the order holds twice is there twice, and each copy goes live as its own', async () => {
  expect((await orderShown()).filter((one) => one.endsWith(`:${ALPHA.id}`))).toHaveLength(2)

  // The first copy, clicked: entry 1, and Next goes on to Bravo.
  await reach(1)
  await cardOf(1, ALPHA.slides.length - 1).click()
  await expect.poll(live).toBe(`${ALPHA.id}:${ALPHA.slides.length - 1}`)
  expect(await state<number>('activeEntry')).toBe(1)
  await expect(section(1)).toHaveAttribute('data-section-open', 'true')
  await reach(4)
  await expect(section(4)).not.toHaveAttribute('data-section-open', 'true')
  await store('nextSlide')
  await expect.poll(live).toBe(`${BRAVO.id}:0`)

  // The second copy, clicked: entry 4, and Next goes on to Delta.
  await reach(4)
  await cardOf(4, ALPHA.slides.length - 1).click()
  await expect.poll(live).toBe(`${ALPHA.id}:${ALPHA.slides.length - 1}`)
  expect(await state<number>('activeEntry')).toBe(4)
  await expect(row(ALPHA.id).nth(1)).toHaveAttribute('aria-selected', 'true')
  await expect(row(ALPHA.id).nth(0)).toHaveAttribute('aria-selected', 'false')
  await store('nextSlide')
  await expect.poll(live).toBe(`${DELTA.id}:0`)
  await invoke(page, 'program:clear')
})

test('reading another song leaves Next on the copy that is up, and that copy alone marked', async () => {
  // The second copy of Alpha's last slide up.
  await openEntry(ALPHA.id, 4)
  await reach(4)
  await cardOf(4, ALPHA.slides.length - 1).click()
  await expect.poll(live).toBe(`${ALPHA.id}:${ALPHA.slides.length - 1}`)
  await settled()

  // The wheel, up into Bravo: highlighted in the library; the item open, the screens and their copy as they were.
  await wheelTo(2, -1)
  expect(await state<string>('activeItemId')).toBe(ALPHA.id)
  expect(await state<number>('activeEntry')).toBe(4)
  await expect(row(BRAVO.id)).toHaveAttribute('aria-selected', 'true')
  await expect(row(ALPHA.id).nth(1)).toHaveClass(/libRowLive/)
  await expect(row(ALPHA.id).nth(0)).not.toHaveClass(/libRowLive/)
  await expect(section(1).locator('[data-slide-live]')).toHaveCount(0)

  // Next, past the time the wheel counts as the operator's: on from the second copy, to Delta, not from Bravo or the first copy.
  await page.waitForTimeout(1200)
  await page.keyboard.press('ArrowRight')
  await expect.poll(live).toBe(`${DELTA.id}:0`)
  expect(await state<number>('activeEntry')).toBe(5)
  // A slide put up is a choice: the highlight is the open item's again, and the deck follows the slide.
  expect(await reading()).toBeNull()
  await expect(row(DELTA.id)).toHaveAttribute('aria-selected', 'true')
  await expect.poll(() => inView(section(5).locator('[data-slide-index="0"]')), { timeout: 5000 }).toBe(true)
})

test('reading ahead leaves the first slide cued, and the section keys, on the song chosen', async () => {
  await invoke(page, 'program:clear')
  await row(BRAVO.id).click()
  await expect(section(2)).toHaveAttribute('data-section-open', 'true')
  await settled()
  await wheelTo(5, 1)
  // Read on to Delta: Bravo is still the open item, in the toolbar and in its own cards.
  expect(await state<string>('activeItemId')).toBe(BRAVO.id)
  await expect(toolbarItem()).toHaveText(BRAVO.name)
  await expect(section(2).locator('[data-slide-index]')).toHaveCount(BRAVO.slides.length)
  await expect(section(5).locator('[data-slide-index]')).toHaveCount(0)
  // Next with nothing up puts up the song the row chose, from its first slide, not Delta's.
  await stage().focus()
  await page.keyboard.press('ArrowRight')
  await expect.poll(live).toBe(`${BRAVO.id}:0`)
  expect(await state<string>('activeItemId')).toBe(BRAVO.id)

  // Read on to Delta again: C is Bravo's chorus, the song the band is in, not Delta's.
  await row(BRAVO.id).click()
  await settled()
  await wheelTo(5, 1)
  await stage().focus()
  await page.keyboard.press('c')
  await expect.poll(live).toBe(`${BRAVO.id}:5`)
  expect(await state<string>('activeItemId')).toBe(BRAVO.id)
})

test('the live song’s row, clicked from further down, brings its bar to the top in one scroll', async () => {
  await openEntry(BRAVO.id, 2)
  await reach(2)
  await cardOf(2, BRAVO.slides.length - 1).click()
  await expect.poll(live).toBe(`${BRAVO.id}:${BRAVO.slides.length - 1}`)
  await openEntry(DELTA.id, 5)

  // Every scroll the deck asks for from here, by where it goes.
  await deck().evaluate((el) => {
    const calls: number[] = []
    Object.assign(window, { __deckScrolls: calls })
    const real = el.scrollTo.bind(el)
    el.scrollTo = ((options: ScrollToOptions) => {
      calls.push(Math.round(options.top ?? -1))
      real(options)
    }) as typeof el.scrollTo
  })
  await row(BRAVO.id).click()
  await expect.poll(async () => Math.abs((await placeInDeck(bar(2))).top), { timeout: 5000 }).toBeLessThanOrEqual(2)
  await settled()
  const calls = await deck().evaluate((el) => {
    // Back to the element's own.
    delete (el as unknown as { scrollTo?: unknown }).scrollTo
    return (window as unknown as { __deckScrolls: number[] }).__deckScrolls
  })
  expect(calls, 'the deck went to the live slide as well as to the bar').toHaveLength(1)
  expect(Math.abs((await placeInDeck(bar(2))).top)).toBeLessThanOrEqual(2)
})

test('a song put up from elsewhere is followed when the operator had only scrolled on from the one up', async () => {
  // Bravo is up and chosen (its row, above); the operator reads on into Charlie.
  await settled()
  await wheelTo(3, 1)
  // Past the time the wheel counts as the operator's, Delta's fourth slide goes up from elsewhere: the director, the voice.
  await page.waitForTimeout(1200)
  await invoke(page, 'program:show', { type: 'slide', itemId: DELTA.id, slideIndex: 3, slide: DELTA.slides[3] })
  await expect.poll(() => state<string>('activeItemId')).toBe(DELTA.id)
  await expect(section(5)).toHaveAttribute('data-section-open', 'true')
  await expect(section(5).locator('[data-slide-index="3"]')).toHaveAttribute('data-slide-live', 'true')
  await expect.poll(() => inView(section(5).locator('[data-slide-index="3"]')), { timeout: 5000 }).toBe(true)
  // Charlie, only read, is no longer highlighted: Delta is.
  expect(await reading()).toBeNull()
  await expect(row(DELTA.id)).toHaveAttribute('aria-selected', 'true')
})

test('the voice moving on in the song up leaves the operator reading another where they are', async () => {
  // Bravo's first slide up and chosen; the operator reads on into Charlie.
  await openEntry(BRAVO.id, 2)
  await cardOf(2, 0).click()
  await expect.poll(live).toBe(`${BRAVO.id}:0`)
  await settled()
  await wheelTo(3, 1)
  // Past the time the wheel counts as the operator's, the voice moves Bravo on to its last slide.
  await page.waitForTimeout(1200)
  const last = BRAVO.slides.length - 1
  const at = await deck().evaluate((el) => el.scrollTop)
  // Out of view, so the deck would have had to go back for it.
  expect(await inView(cardOf(2, last))).toBe(false)
  await invoke(page, 'program:show', { type: 'slide', itemId: BRAVO.id, slideIndex: last, slide: BRAVO.slides[last] })
  await expect(section(2).locator(`[data-slide-index="${last}"]`)).toHaveAttribute('data-slide-live', 'true')
  await page.waitForTimeout(600)
  const now = await deck().evaluate((el) => el.scrollTop)
  expect(Math.abs(now - at), 'the deck went back to the live slide from the song being read').toBeLessThanOrEqual(1)
  expect(await reading()).toBe(3)
  await expect(row(CHARLIE.id)).toHaveAttribute('aria-selected', 'true')

  // Back in Bravo, the deck follows its live slide again as it moves.
  await wheelTo(null, -1)
  await page.waitForTimeout(1200)
  expect(await inView(cardOf(2, 0)), 'Bravo’s first slide already showed: nothing to follow').toBe(false)
  await invoke(page, 'program:show', { type: 'slide', itemId: BRAVO.id, slideIndex: 0, slide: BRAVO.slides[0] })
  await expect.poll(() => inView(cardOf(2, 0)), { timeout: 5000 }).toBe(true)
})

test('Ctrl+A on a card of another item opens it with every slide of it selected', async () => {
  await openEntry(ALPHA.id, 1)
  await reach(3)
  const card = cardOf(3, 1)
  await card.scrollIntoViewIfNeeded()
  await card.focus()
  await page.keyboard.press('ControlOrMeta+a')
  await expect.poll(() => state<string>('activeItemId')).toBe(CHARLIE.id)
  await expect(section(3).locator('[class*="thumbSelected"]')).toHaveCount(CHARLIE.slides.length)
  // Given a moment to be put back on the one card, it is not.
  await page.waitForTimeout(200)
  await expect(section(3).locator('[class*="thumbSelected"]')).toHaveCount(CHARLIE.slides.length)
})

test('an item’s bar adds a slide to it, and opens it', async () => {
  await openEntry(ALPHA.id, 1)
  // On the bar, where ProPresenter keeps an item's tools: no tile between one item's slides and the next bar.
  await reach(3)
  await bar(3).getByRole('button', { name: 'New slide', exact: true }).click()
  await expect
    .poll(async () => (await state<ServiceItem[]>('items')).find((i) => i.id === CHARLIE.id)?.slides.length)
    .toBe(CHARLIE.slides.length + 1)
  expect(await state<string>('activeItemId')).toBe(CHARLIE.id)
  expect(await state<number>('activeEntry')).toBe(3)
  // Put back as it was, for the tests after.
  await invoke(page, 'library:saveItem', CHARLIE)
  await store('refreshLibrary', ['items'], [CHARLIE.id])
  await expect
    .poll(async () => (await state<ServiceItem[]>('items')).find((i) => i.id === CHARLIE.id)?.slides.length)
    .toBe(CHARLIE.slides.length)
})

test('an item opened from a library folder is shown on its own', async () => {
  await store('setLibraryView', { kind: 'folder', id: FOLDER })
  await row(BRAVO.id).click()
  await expect.poll(() => state<string>('activeItemId')).toBe(BRAVO.id)
  expect(await state<string | null>('shownAlone')).toBe(BRAVO.id)
  await expect(deck()).not.toHaveAttribute('data-deck', 'playlist')
  await expect(deck().locator('[data-section-entry]')).toHaveCount(0)
  await expect(deck().locator('[data-slide-index]')).toHaveCount(BRAVO.slides.length)

  // Its row in the running order puts it back among the rest, on the slide it was on.
  await store('selectSlide', 3)
  await store('setLibraryView', { kind: 'playlist' })
  await row(BRAVO.id).click()
  await expect(deck()).toHaveAttribute('data-deck', 'playlist')
  await expect(section(2)).toHaveAttribute('data-section-open', 'true')
  expect(await state<number>('selectedSlideIndex')).toBe(3)
})

test('a long playlist opens in under a second, drawing the items near the view', async () => {
  // Fifteen songs of ten to forty slides, and a sermon of three hundred among them.
  const songs = Array.from({ length: 15 }, (_, n) => song(`Long song ${n + 1}`, 10 + ((n * 7) % 31)))
  const sermon = song('Long sermon', 300)
  const all = [...songs.slice(0, 7), sermon, ...songs.slice(7)]
  for (const item of all) await invoke(page, 'library:saveItem', item)
  await store('refreshLibrary', ['items'], all.map((i) => i.id))
  await setOrder(`${PL}-long`, all.map((i) => i.id))
  const total = all.reduce((n, i) => n + i.slides.length, 0)

  // Opened from the playlist: the time to its first item's cards on screen.
  const opened = await page.evaluate(
    ({ id, first }) =>
      new Promise<number>((resolve) => {
        const t0 = performance.now()
        ;((window as unknown as Win).__STORE__.getState().setActivePlaylist as (x: string) => void)(id)
        const check = (): void => {
          const card = document.querySelector(`[data-tour="slides"] [data-item-id="${first}"] [data-slide-index="0"]`)
          if (card && card.getBoundingClientRect().height > 0) resolve(performance.now() - t0)
          else requestAnimationFrame(check)
        }
        requestAnimationFrame(check)
      }),
    { id: `${PL}-long`, first: all[0]!.id }
  )
  // As drawn once the items either side of the view are in, a frame or so after it opened.
  await page.waitForTimeout(300)
  const drawn = await deck().evaluate((el) => ({
    sections: el.querySelectorAll('[data-section-entry]').length,
    cards: el.querySelectorAll('[data-slide-index], [data-section-slide-index]').length
  }))
  console.info(`[171] ${all.length} items, ${total} slides: opened in ${Math.round(opened)} ms, ${drawn.sections} items and ${drawn.cards} cards drawn`)
  expect(opened, 'the playlist took a second or more to open').toBeLessThan(1000)
  expect(drawn.sections, 'every item of the playlist was drawn').toBeLessThan(all.length)
  expect(drawn.cards, 'most of the playlist’s cards were drawn').toBeLessThan(total / 3)

  // The sermon's row: its bar at the top, its cards there, the deck still not drawing the whole Sunday.
  const sermonAt = all.indexOf(sermon)
  const toSermon = await page.evaluate(
    ({ id, at }) =>
      new Promise<number>((resolve) => {
        const t0 = performance.now()
        ;((window as unknown as Win).__STORE__.getState().setActiveItem as (x: string, e: number) => void)(id, at)
        const check = (): void => {
          const card = document.querySelector(`[data-tour="slides"] [data-section-entry="${at}"] [data-slide-index="299"]`)
          if (card) resolve(performance.now() - t0)
          else requestAnimationFrame(check)
        }
        requestAnimationFrame(check)
      }),
    { id: sermon.id, at: sermonAt }
  )
  console.info(`[171] the sermon of 300 opened from its row in ${Math.round(toSermon)} ms`)
  expect(toSermon).toBeLessThan(1000)
  await expect.poll(async () => Math.abs((await placeInDeck(bar(sermonAt))).top), { timeout: 5000 }).toBeLessThanOrEqual(2)

  // Away and back: Presentation is kept, and comes back as it was left, at once.
  await goTo(page, 'bible')
  const back = await page.evaluate(
    (at) =>
      new Promise<number>((resolve) => {
        const t0 = performance.now()
        ;((window as unknown as Win).__STORE__.getState().setScreen as (x: string) => void)('service')
        const check = (): void => {
          const bar = document.querySelector(`[data-tour="slides"] [data-section-entry="${at}"]`)
          if (bar && bar.getBoundingClientRect().height > 0) resolve(performance.now() - t0)
          else requestAnimationFrame(check)
        }
        requestAnimationFrame(check)
      }),
    sermonAt
  )
  console.info(`[171] back on Presentation in ${Math.round(back)} ms`)
  expect(back).toBeLessThan(1000)
  await expect.poll(async () => Math.abs((await placeInDeck(bar(sermonAt))).top), { timeout: 5000 }).toBeLessThanOrEqual(2)
})

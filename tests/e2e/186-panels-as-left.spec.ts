/**
 * The bottom panels are as they were left: between the tabs of the right
 * column, and between the Presentation and Bible screens (24 Dec).
 *
 * A timer opened in the Timer tab was closed again after a look at another
 * tab. Presentation, which stays built behind the other screens, took the
 * saved sizes once, as it was built: on a computer that had sizes saved, a
 * column or the media dock resized on the Bible screen was still its old size
 * on Presentation. And the dock was two docks, each in a folder of its own.
 */
import { expect, test, type Locator } from '@playwright/test'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { goTo, invoke, launch, libraryReady, menuEntry, nav, storeState, type Harness } from './helpers'
import { newAppTimer } from '../../src/shared/timers'
import type { MediaAsset, ServiceItem } from '../../src/shared/types'

test.describe.configure({ mode: 'serial' })

const P = '186'
let h: Harness

const tab = (name: string): Locator => h.page.getByRole('tab', { name, exact: true })
const scrolled = (list: Locator): Promise<number> => list.evaluate((el) => Math.round(el.scrollTop))
/** Scrolls a list as a wheel does, and waits for the page to have heard of it. */
const scrollTo = (list: Locator, top: number): Promise<void> =>
  list.evaluate(
    (el, to) =>
      new Promise<void>((resolve) => {
        el.scrollTop = to
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
      }),
    top
  )

test.beforeAll(async () => {
  h = await launch()
  await goTo(h.page, 'service')
})

test.afterAll(async () => {
  await h?.close()
})

test('a timer left open is open when its tab is come back to, with the list where it was', async () => {
  const { page } = h
  for (let i = 1; i <= 12; i++) await invoke(page, 'timers:save', newAppTimer(`${P} timer ${i}`))
  await tab('Timer').click()
  const list = page.locator('[data-app-timers]')
  const open = list.locator('[aria-expanded="true"]')
  await list.getByRole('button', { name: `Show the settings of ${P} timer 6`, exact: true }).click()
  await scrollTo(list, 180)
  const asLeft = async (): Promise<void> => {
    await expect(open).toHaveCount(1)
    await expect(open).toHaveAttribute('aria-label', `Hide the settings of ${P} timer 6`)
    expect(await scrolled(list)).toBe(180)
  }
  await asLeft()

  await tab('Stage').click()
  await expect(list).toHaveCount(0)
  await tab('Timer').click()
  await asLeft()

  // The Bible screen has the same pane, and the Schedule screen has none.
  await goTo(page, 'bible')
  await asLeft()
  await goTo(page, 'timer')
  await expect(list).toHaveCount(0)
  await goTo(page, 'service')
  await asLeft()

  // The next time the app opens, too; and once closed it stays closed.
  await page.reload()
  await page.waitForSelector('header', { timeout: 20_000 })
  await libraryReady(page)
  // The page open at the last close is saved a moment after it opens: too soon after that, the app opens on Bible.
  await goTo(page, 'service')
  await expect(open).toHaveAttribute('aria-label', `Hide the settings of ${P} timer 6`)
  await open.click()
  await tab('Stage').click()
  await tab('Timer').click()
  await expect(list.locator('[data-app-timer]').first()).toBeVisible()
  await expect(open).toHaveCount(0)
})

test('a message left open is open when its tab is come back to, with what was typed in it', async () => {
  const { page } = h
  await tab('Messages').click()
  const pencil = page.locator('[data-message-row="msg-nursery"] button[aria-label^="Edit"]')
  const detail = page.locator('[data-message-detail="msg-nursery"]')
  const child = detail.locator('input[aria-label="Child"]')
  await pencil.click()
  await child.fill('Sam')
  await tab('Timer').click()
  await expect(detail).toHaveCount(0)
  await tab('Messages').click()
  await expect(child).toHaveValue('Sam')
  await pencil.click()
  await tab('Timer').click()
  await tab('Messages').click()
  await expect(pencil).toBeVisible()
  await expect(detail).toHaveCount(0)
})

interface Sizes {
  right: number
  left: number
  dock: number
}

/** The columns' widths and the dock's height, of the screen showing. */
const sizes = (): Promise<Sizes> =>
  h.page.evaluate(() => {
    const box = (sel: string): DOMRect => document.querySelector(sel)!.getBoundingClientRect()
    return {
      right: Math.round(box('[data-panel="rail"]').width),
      left: Math.round(box('[data-panel="sidebar"], [data-panel="detected"]').width),
      dock: Math.round(box('[data-panel="mediaDock"]').height)
    }
  })

/** Opens a screen and reads the sizes in each of its first frames. */
const sizesOpening = (screen: 'service' | 'bible'): Promise<Sizes[]> =>
  h.page.evaluate(
    (text) =>
      new Promise<Sizes[]>((resolve) => {
        const button = [...document.querySelectorAll<HTMLElement>('header nav button')].find((b) => b.textContent?.trim().startsWith(text))!
        const frames: Sizes[] = []
        const read = (): void => {
          const box = (sel: string): DOMRect => document.querySelector(sel)!.getBoundingClientRect()
          frames.push({
            right: Math.round(box('[data-panel="rail"]').width),
            left: Math.round(box('[data-panel="sidebar"], [data-panel="detected"]').width),
            dock: Math.round(box('[data-panel="mediaDock"]').height)
          })
          if (frames.length < 20) requestAnimationFrame(read)
          else resolve(frames)
        }
        button.click()
        requestAnimationFrame(read)
      }),
    /"(.*)"/.exec(nav[screen])![1]
  )

/** Resizes with a panel's handle, from the keyboard. */
const nudge = async (group: string, panel: string, key: string, times: number): Promise<void> => {
  await h.page.locator(`[data-panel-group="${group}"] > [role="separator"][aria-label="Resize ${panel} panel"]`).focus()
  for (let i = 0; i < times; i++) await h.page.keyboard.press(key)
}

test('a size set on either screen is the other’s, from its first frame', async () => {
  const { page } = h
  // Sizes saved before any of this, as on a computer in use.
  await nudge('service', 'rail', 'ArrowLeft', 1)
  await nudge('service', 'sidebar', 'ArrowRight', 1)
  await nudge('serviceStage', 'mediaDock', 'ArrowUp', 1)
  const before = await sizes()
  expect(new Set((await sizesOpening('bible')).map((s) => JSON.stringify(s)))).toEqual(new Set([JSON.stringify(before)]))

  // The right column's edge dragged with the mouse; the other two from the keyboard.
  const edge = (await page.locator('[data-panel-group="bible"] > [role="separator"][aria-label="Resize rail panel"]').boundingBox())!
  await page.mouse.move(edge.x + edge.width / 2, edge.y + 200)
  await page.mouse.down()
  await page.mouse.move(edge.x + edge.width / 2 - 60, edge.y + 200, { steps: 6 })
  await page.mouse.up()
  await nudge('bible', 'detected', 'ArrowRight', 5)
  await nudge('bibleCentre', 'mediaDock', 'ArrowUp', 7)
  const onBible = await sizes()
  expect(onBible).toEqual({ right: before.right + 60, left: before.left + 50, dock: before.dock + 70 })
  expect(new Set((await sizesOpening('service')).map((s) => JSON.stringify(s)))).toEqual(new Set([JSON.stringify(onBible)]))

  // One of them changed here leaves the other two as they were set there.
  await nudge('service', 'sidebar', 'ArrowLeft', 2)
  const after = { ...onBible, left: onBible.left - 20 }
  expect(await sizes()).toEqual(after)
  expect(new Set((await sizesOpening('bible')).map((s) => JSON.stringify(s)))).toEqual(new Set([JSON.stringify(after)]))
  await goTo(page, 'service')
})

test('the media dock is one dock: the same folder, filter and place on both screens', async () => {
  const { page } = h
  const folder = mkdtempSync(join(tmpdir(), `autosermon-${P}-`))
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64')
  const paths = Array.from({ length: 60 }, (_, i) => {
    const file = join(folder, `${P}-picture-${String(i).padStart(2, '0')}.png`)
    writeFileSync(file, Buffer.concat([png, Buffer.alloc(i + 1, i + 1)]))
    return file
  })
  const pictures = await invoke<MediaAsset[]>(page, 'media:import', paths)
  await invoke(page, 'media:saveFolder', { id: `${P}-shelf`, name: `${P} shelf`, parentId: null })
  await invoke(page, 'media:move', pictures.map((a) => a.id), `${P}-shelf`)

  const dock = page.locator('[data-media-dock]')
  const shelf = dock.locator(`[data-shelf-id="${P}-shelf"]`)
  const filter = dock.getByPlaceholder('Filter')
  const grid = dock.locator('[data-dock-grid]')
  await shelf.click()
  await filter.fill('picture')
  await expect(grid.locator('[data-asset-id]').first()).toBeVisible()
  await scrollTo(grid, 170)
  const asLeft = async (): Promise<void> => {
    await expect(dock).toHaveCount(1)
    await expect(dock).toBeVisible()
    await expect(shelf).toHaveAttribute('aria-current', 'true')
    await expect(filter).toHaveValue('picture')
    expect(await scrolled(grid)).toBe(170)
  }
  await asLeft()
  await goTo(page, 'bible')
  await asLeft()

  // Another folder there is the folder here; and it is kept while neither screen shows.
  await filter.fill('')
  await dock.getByRole('button', { name: /^All media/ }).click()
  await goTo(page, 'service')
  await expect(dock.locator('[aria-current="true"]')).toContainText('All media')
  await shelf.click()
  await filter.fill('picture')
  await scrollTo(grid, 170)
  await goTo(page, 'timer')
  await expect(dock).toBeHidden()
  await goTo(page, 'bible')
  await asLeft()

  // Add as slide goes to the open presentation from either screen.
  const count = async (): Promise<number> => {
    const id = await storeState<string>(page, 'activeItemId')
    return (await storeState<ServiceItem[]>(page, 'items')).find((i) => i.id === id)!.slides.length
  }
  await page.evaluate(() => {
    const st = (window as unknown as { __STORE__: { getState: () => { items: ServiceItem[]; setActiveItem: (id: string) => void } } }).__STORE__.getState()
    st.setActiveItem(st.items.find((i) => i.slides.length > 0)!.id)
  })
  let slides = await count()
  for (const screen of ['bible', 'service'] as const) {
    await goTo(page, screen)
    await grid.locator('[data-asset-id]:visible').nth(12).click({ button: 'right' })
    await menuEntry(page, 'Add as slide').click()
    await expect.poll(count, { message: screen }).toBe(++slides)
  }
})

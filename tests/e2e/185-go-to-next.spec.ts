/**
 * Go to next timer (21 Dec), as ProPresenter has it: slides that go on by
 * themselves once one is up.
 *
 * Set for a whole presentation in the toolbar, or for one slide on its
 * right-click menu. Driven there, and read back from the library and from
 * what the screens have, so a slide that moves on is one the room saw move.
 */
import { expect, test, type Locator } from '@playwright/test'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { goTo, invoke, launch, type Harness } from './helpers'
import { recordClip } from './media-clip'
import { textSlide } from '../../src/shared/defaults'
import type { LibrarySnapshot } from '../../src/shared/ipc'
import type { MediaAsset, MediaLayer, ProgramState, ServiceItem, Slide } from '../../src/shared/types'

test.describe.configure({ mode: 'serial' })

let h: Harness
const scratch = mkdtempSync(join(tmpdir(), 'autosermon-185-'))
const ITEM = '185-item'
const FILM = '185-film'

const card = (index: number): Locator => h.page.locator(`[data-slide-index="${index}"]:visible`).first()
const time = (index: number): Locator => card(index).locator('[data-go-to-next]')
const button = (): Locator => h.page.getByRole('button', { name: /^Go to next/ })
const menu = (): Locator => h.page.locator('[role="menu"]')
const entry = (name: RegExp): Locator => h.page.locator('[role="menuitem"], [role="menuitemcheckbox"]').filter({ hasText: name }).first()

const saved = async (id = ITEM): Promise<ServiceItem> => {
  const item = (await invoke<LibrarySnapshot>(h.page, 'library:snapshot')).items.find((i) => i.id === id)
  if (!item) throw new Error('the spec item is not in the library')
  return item
}
const program = (): Promise<ProgramState> => invoke<ProgramState>(h.page, 'program:state')
const live = async (): Promise<number | null> => {
  const { content } = await program()
  return content?.type === 'slide' ? content.slideIndex : null
}

/** The slides that were up over the next `ms`, in order, and how long after the start each went up. */
async function watch(ms: number, until = Infinity): Promise<Array<{ index: number | null; at: number }>> {
  const from = Date.now()
  const seen: Array<{ index: number | null; at: number }> = []
  while (Date.now() - from < ms && seen.length < until) {
    const index = await live()
    if (seen.at(-1)?.index !== index) seen.push({ index, at: Date.now() - from })
    await h.page.waitForTimeout(40)
  }
  return seen
}

/** Gives every slide the seconds typed, in the toolbar's menu. */
async function custom(seconds: string): Promise<void> {
  await entry(/^Custom…/).click()
  const dialog = h.page.getByRole('dialog', { name: 'Go to next timer' })
  await dialog.getByLabel('Seconds').fill(seconds)
  await dialog.getByLabel('Seconds').press('Enter')
  await expect(dialog).toHaveCount(0)
}

async function open(id: string): Promise<void> {
  await goTo(h.page, 'service')
  await h.page.evaluate(async (item) => {
    const store = (window as unknown as { __STORE__: { getState: () => { refreshLibrary: () => Promise<void>; setActiveItem: (i: string) => void } } }).__STORE__.getState()
    await store.refreshLibrary()
    store.setActiveItem(item)
  }, id)
  await expect(card(0)).toBeVisible()
}

const itemOf = (id: string, name: string, slides: Slide[]): ServiceItem => ({
  id,
  kind: 'presentation',
  name,
  color: '#8b9cf5',
  slides,
  tags: [],
  createdAt: Date.now(),
  updatedAt: Date.now()
})

test.beforeAll(async () => {
  h = await launch({ userData: mkdtempSync(join(tmpdir(), 'autosermon-185-app-')) })
  await invoke(h.page, 'library:saveItem', itemOf(ITEM, '185 Notices', ['One', 'Two', 'Three', 'Four'].map((t, i) => textSlide(t, { id: `185-${i}` }))))
  await open(ITEM)
})

test.afterAll(async () => {
  await h?.close()
})

test('the toolbar’s menu gives every slide a time, and each card says how long it stays', async () => {
  await expect(button()).toHaveAccessibleName('Go to next')
  await expect(h.page.locator('[data-go-to-next]:visible')).toHaveCount(0)
  await button().click()
  await expect(entry(/^None/)).toHaveAttribute('aria-checked', 'true')
  await expect(entry(/^Loop to first slide/)).toBeDisabled()
  await entry(/^10 seconds/).click()
  await expect.poll(async () => (await saved()).goToNext).toEqual({ seconds: 10, loop: true })
  await expect(button()).toHaveAccessibleName('Go to next: 10 s')
  for (const i of [0, 1, 2, 3]) await expect(time(i)).toHaveAttribute('data-go-to-next', '10')
  await expect(time(3), 'the last goes on to the first').toHaveAttribute('data-go-to-next-loops', 'true')
  await expect(time(2)).not.toHaveAttribute('data-go-to-next-loops', 'true')

  await button().click()
  await expect(entry(/^10 seconds/)).toHaveAttribute('aria-checked', 'true')
  await custom('2')
  await expect.poll(async () => (await saved()).goToNext).toEqual({ seconds: 2, loop: true })
  await expect(button()).toHaveAccessibleName('Go to next: 2 s')
})

test('one click on the first, and it runs by itself, round to the first again', async () => {
  test.setTimeout(60_000)
  await card(0).click()
  await expect.poll(live).toBe(0)
  await expect(time(0), 'the card that is up counts down').toHaveText(/^[12] s$/)
  const seen = await watch(12_000, 6)
  expect(seen.map((s) => s.index)).toEqual([0, 1, 2, 3, 0, 1])
  const gaps = seen.slice(2).map((s, i) => s.at - seen[i + 1]!.at)
  for (const gap of gaps) {
    expect(gap, `the slides went on after ${gaps.join(', ')} ms`).toBeGreaterThan(1700)
    expect(gap, `the slides went on after ${gaps.join(', ')} ms`).toBeLessThan(2600)
  }
  // The slide that is up is marked, and the Next key goes on from it. (The screens are off here, so it is held rather than live.)
  await expect(card(1)).toHaveAttribute('data-slide-held', 'true')
  await expect(card(0)).not.toHaveAttribute('data-slide-held', 'true')
  await h.page.keyboard.press('ArrowRight')
  await expect.poll(live).toBe(2)
})

test('a slide put up again starts its time again, and Clear ends it', async () => {
  await card(1).click()
  await expect.poll(live).toBe(1)
  await h.page.waitForTimeout(1300)
  await card(1).click()
  const seen = await watch(4000, 2)
  expect(seen.map((s) => s.index)).toEqual([1, 2])
  expect(seen[1]!.at, 'the second click did not start the wait again').toBeGreaterThan(1500)

  await invoke(h.page, 'program:clear')
  await expect.poll(live).toBeNull()
  expect((await program()).nextAt).toBeUndefined()
  expect(await watch(2600), 'a cleared slide went on').toHaveLength(1)
})

test('without Loop it stays on the last slide', async () => {
  await button().click()
  await entry(/^Loop to first slide/).click()
  await expect.poll(async () => (await saved()).goToNext).toEqual({ seconds: 2, loop: false })
  await expect(time(3), 'the last stays up').toHaveCount(0)
  await card(2).click()
  await expect.poll(live).toBe(2)
  expect((await watch(5200)).map((s) => s.index)).toEqual([2, 3])
  await button().click()
  await entry(/^Loop to first slide/).click()
  await expect.poll(async () => (await saved()).goToNext).toEqual({ seconds: 2, loop: true })
})

test('a slide has a time of its own on its menu, or None; a disabled one is passed over', async () => {
  test.setTimeout(60_000)
  const onSlide = async (index: number, name: RegExp): Promise<void> => {
    await card(index).click({ button: 'right' })
    await entry(/^Go to next timer/).hover()
    await entry(name).click()
    await expect(menu()).toHaveCount(0)
  }
  await onSlide(3, /^None/)
  await expect.poll(async () => (await saved()).slides.map((s) => s.goToNext)).toEqual([undefined, undefined, undefined, null])
  await expect(time(3)).toHaveCount(0)
  await onSlide(1, /^5 seconds/)
  await expect(time(1)).toHaveAttribute('data-go-to-next', '5')
  await expect(button(), 'no one time for all of them').toHaveAccessibleName('Go to next')

  await card(1).click({ button: 'right' })
  await entry(/^Disable/).click()
  await expect(card(1)).toHaveAttribute('data-slide-disabled', 'true')
  await card(0).click()
  await expect.poll(live).toBe(0)
  // Past the disabled one, and there it stays, on the slide with None.
  expect((await watch(7500)).map((s) => s.index)).toEqual([0, 2, 3])

  // A click on the disabled one still puts it up, for its own time.
  await card(1).click()
  await expect.poll(live).toBe(1)
  const seen = await watch(7000, 2)
  expect(seen.map((s) => s.index)).toEqual([1, 2])
  expect(seen[1]!.at).toBeGreaterThan(4200)
  await invoke(h.page, 'program:clear')
})

test('a time set while its slide is up counts from then, and None keeps it up', async () => {
  await card(3).click()
  await expect.poll(live).toBe(3)
  expect((await program()).nextAt).toBeUndefined()
  await button().click()
  await custom('3')
  const from = Date.now()
  await expect.poll(async () => (await program()).nextAt ?? 0).toBeGreaterThan(from + 1500)
  // A time for all of them takes the place of the slides' own.
  await expect.poll(async () => (await saved()).slides.some((s) => s.goToNext !== undefined)).toBe(false)
  await button().click()
  await entry(/^None/).click()
  await expect.poll(async () => (await program()).nextAt).toBeUndefined()
  expect((await watch(3400)).map((s) => s.index)).toEqual([3])
  await expect(h.page.locator('[data-go-to-next]:visible')).toHaveCount(0)
  await invoke(h.page, 'program:clear')
})

test('a video that plays once finishes before its slide goes on', async () => {
  test.setTimeout(90_000)
  const file = join(scratch, '185-clip.webm')
  writeFileSync(file, await recordClip(h.page))
  const [clip] = await invoke<MediaAsset[]>(h.page, 'media:import', [file])
  const length = async (): Promise<number> =>
    (await invoke<LibrarySnapshot>(h.page, 'library:snapshot')).media.find((m) => m.id === clip!.id)?.duration ?? 0
  await expect.poll(length, { message: 'the clip’s length was never read', timeout: 30_000 }).toBeGreaterThan(1)
  const seconds = await length()

  const film: MediaLayer = {
    id: '185-video',
    kind: 'video',
    name: 'Video',
    rect: { x: 0, y: 0, w: 1920, h: 1080 },
    rotation: 0,
    opacity: 1,
    visible: true,
    locked: false,
    assetId: clip!.id,
    url: null,
    fit: 'cover',
    loop: false,
    autoplay: true,
    muted: true,
    radius: 0
  }
  const withFilm: Slide = { ...textSlide('Film', { id: '185-f0' }) }
  withFilm.layers = [...(withFilm.layers ?? []), film]
  await invoke(h.page, 'library:saveItem', { ...itemOf(FILM, '185 Film', [withFilm, textSlide('After', { id: '185-f1' })]), goToNext: { seconds: 0, loop: false } })
  await open(FILM)
  await card(0).click()
  await expect.poll(live).toBe(0)
  const seen = await watch(20_000, 2)
  expect(seen.map((s) => s.index)).toEqual([0, 1])
  expect(seen[1]!.at, `the video is ${seconds} s long`).toBeGreaterThan(seconds * 1000 - 300)
  expect(seen[1]!.at).toBeLessThan(seconds * 1000 + 2500)
  await invoke(h.page, 'program:clear')
})

test('the toolbar keeps its place at the smallest window', async () => {
  const size = await h.app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows().find((w) => w.isVisible())!
    const was = win.getSize()
    if (win.isMaximized()) win.unmaximize()
    win.setSize(1180, 700)
    return was
  })
  await open(ITEM)
  await button().click()
  await custom('3000')
  await expect(button()).toHaveAccessibleName('Go to next: 50:00')
  await h.page.waitForTimeout(400)
  // The time stays when the words go.
  await expect(button().getByText('Go to next:', { exact: true })).toBeHidden()
  expect(await button().evaluate((el) => (el as HTMLElement).innerText)).toContain('50:00')
  const crowded = await button().evaluate((el) => {
    const bar = el.parentElement!
    const box = bar.getBoundingClientRect()
    const parts = [...bar.children].map((c) => ({ text: (c.textContent ?? '').trim().slice(0, 30), r: c.getBoundingClientRect() })).filter((p) => p.r.width > 0)
    return parts.flatMap((p, i) => {
      const past = p.r.right > box.right + 1 || p.r.left < box.left - 1
      const next = parts[i + 1]
      const over = next !== undefined && next.r.top < p.r.bottom && next.r.left < p.r.right - 1
      return past || over ? [`${p.text || 'a control'} ${Math.round(p.r.left)}–${Math.round(p.r.right)} in ${Math.round(box.left)}–${Math.round(box.right)}`] : []
    })
  })
  expect(crowded, 'controls of the toolbar are cut off or on top of each other').toEqual([])
  await h.app.evaluate(({ BrowserWindow }, was) => {
    BrowserWindow.getAllWindows()
      .find((w) => w.isVisible())!
      .setSize(was[0]!, was[1]!)
  }, size)
})

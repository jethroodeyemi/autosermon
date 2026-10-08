/**
 * What a Wednesday Bible study on a MacBook turned up (8 Oct).
 *
 * - Presentation was built again on every visit: a folder of thousands of
 *   items, a deck's pictures and the media dock filled in piece by piece.
 *   It is kept, as it was left, while another page shows.
 * - A chapter heard without its verse goes up as its first verse only when
 *   the operator sends it: Auto live holds it.
 * - A detected verse names the version its words are in.
 * - A verse looked up in the chapter browser sits at the top of the list.
 * - A new timer length, type or target waits for Reset instead of reaching
 *   the screens as it is typed, on the Timer screen and in the Timer tab.
 */
import { expect, test, type Page } from '@playwright/test'
import { makeId, textSlide } from '../../src/shared/defaults'
import { goTo, invoke, launch, storeState, type Harness } from './helpers'
import type { Detection, ProgramState, ServiceItem, TimerState, Verse } from '../../src/shared/types'

let h: Harness
let page: Page

type Win = { __STORE__: { getState: () => Record<string, (...a: unknown[]) => unknown> } }
const store = (fn: string, ...args: unknown[]): Promise<unknown> =>
  page.evaluate(([name, rest]) => (window as unknown as Win).__STORE__.getState()[name as string]!(...(rest as unknown[])), [fn, args] as const)
const program = (): Promise<ProgramState> => invoke<ProgramState>(page, 'program:state')
const timer = (): Promise<TimerState> => invoke<TimerState>(page, 'timer:state')

test.describe.configure({ mode: 'serial' })

test.beforeAll(async () => {
  h = await launch()
  page = h.page
})

test.afterAll(async () => {
  await h?.close()
})

test('Presentation is kept as it was left while another page shows', async () => {
  const now = Date.now()
  const item: ServiceItem = {
    id: makeId(),
    kind: 'presentation',
    name: 'e151 Kept deck',
    color: '#888888',
    slides: ['One', 'Two', 'Three'].map((t) => textSlide(t)),
    tags: [],
    arrangement: null,
    folderId: null,
    themeId: null,
    createdAt: now,
    updatedAt: now
  }
  await invoke(page, 'library:saveItem', item)
  await goTo(page, 'service')
  await store('setActiveItem', item.id)
  const card = page.locator('[data-slide-index="0"]').first()
  await expect(card).toBeVisible()
  // A mark on the element itself: a page built again has new elements, without it.
  await card.evaluate((el) => ((el as unknown as { e151: boolean }).e151 = true))

  await goTo(page, 'bible')
  await expect(page.locator('section[aria-label="Slide deck"]')).toBeHidden()
  await goTo(page, 'service')
  await expect(card).toBeVisible()
  expect(await card.evaluate((el) => (el as unknown as { e151?: boolean }).e151 === true), 'Presentation was built again').toBe(true)
  // And the right column came back with it.
  await expect(page.locator('[data-rail-pane]')).toBeVisible()
})

const detection = (ref: string, verses: Verse[], over: Partial<Detection> = {}): Detection => ({
  id: makeId(),
  kind: 'direct',
  ref,
  verses,
  confidence: 100,
  at: Date.now(),
  sourceText: ref,
  starred: false,
  read: false,
  wentLive: false,
  ...over
})

test('a chapter heard without its verse waits for the operator, and each detected verse names its version', async () => {
  await goTo(page, 'bible')
  await invoke(page, 'program:clear')
  await invoke(page, 'program:setLive', true)
  await store('setAutoLive', true)
  const judges = await invoke<Verse[]>(page, 'bible:verses', 'KJV', { book: 'Judges', bookIndex: 7, chapter: 4, verse: 1 })
  const send = (d: Detection): Promise<unknown> => store('handleEvent', { type: 'transcription:detection', detection: d })

  await send(detection('Judges 4:1', judges, { chapterOpening: true }))
  const row = page.locator('[data-row-id]').filter({ hasText: 'Judges 4:1' }).first()
  await expect(row).toBeVisible()
  await expect(row).toContainText('Held back')
  await expect(row.locator('[data-det-version]')).toHaveText('KJV')
  await page.waitForTimeout(600)
  expect((await program()).content, 'Auto live sent the top of a chapter nobody asked for a verse of').toBeNull()

  // A verse said outright still goes up by itself.
  const john = await invoke<Verse[]>(page, 'bible:verses', 'KJV', { book: 'John', bookIndex: 43, chapter: 3, verse: 16 })
  await send(detection('John 3:16', john))
  await expect.poll(async () => (await program()).content?.type).toBe('scripture')
  await store('setAutoLive', false)
  await invoke(page, 'program:clear')
})

test('a verse looked up in the chapter browser sits at the top of the list', async () => {
  await goTo(page, 'bible')
  await store('setVerseTab', 'bible')
  await page.getByLabel('Bible reference').fill('Revelation 22:11')
  await page.getByRole('button', { name: 'Load' }).click()
  await expect.poll(() => storeState<number>(page, 'currentVerseIndex')).toBe(10)
  const list = page.locator('[role="group"][aria-label^="Revelation 22"]')
  const verse = list.locator(':scope > *').nth(10)
  await expect(verse).toBeVisible()
  // Its card's top at the list's top, give or take the list's padding; the smooth scroll settles first.
  const gap = (): Promise<number> =>
    verse.evaluate((el) => el.getBoundingClientRect().top - el.parentElement!.getBoundingClientRect().top)
  await expect.poll(async () => Math.abs(await gap()), { message: 'the verse is not at the top of the list' }).toBeLessThan(24)
})

test('on the Timer screen a new length waits for Reset, and a time to count to can be typed', async () => {
  await goTo(page, 'timer')
  await page.getByRole('tab', { name: 'Countdown', exact: true }).click()
  await page.getByLabel('Hours', { exact: true }).fill('0')
  await page.getByLabel('Minutes', { exact: true }).fill('2')
  await page.getByLabel('Seconds', { exact: true }).fill('0')
  await page.getByRole('button', { name: 'Reset', exact: true }).click()
  await expect.poll(async () => (await timer()).remaining).toBe(120)
  await page.getByRole('button', { name: 'Start', exact: true }).first().click()
  await expect.poll(async () => (await timer()).running).toBe(true)

  // Typed while it runs: nothing changes on the clock.
  await page.getByLabel('Minutes', { exact: true }).fill('5')
  await page.waitForTimeout(1200)
  const running = await timer()
  expect(running.duration, 'the new length reached the clock as it was typed').toBe(120)
  expect(running.running).toBe(true)
  expect(running.remaining).toBeLessThanOrEqual(120)
  await expect(page.getByText('Press Reset to use the new time.')).toBeVisible()

  // Reset puts it on the clock.
  await page.getByRole('button', { name: 'Reset', exact: true }).click()
  await expect.poll(async () => (await timer()).duration).toBe(300)
  await expect.poll(async () => (await timer()).remaining).toBe(300)
  await expect(page.getByText('Press Reset to use the new time.')).toHaveCount(0)

  // Countdown to time: the mode waits too, and the time typed is not taken back by the clock's ticks.
  await page.getByRole('tab', { name: 'Countdown to time' }).click()
  expect((await timer()).mode).toBe('countdown')
  const target = page.getByLabel('Target time')
  // Typed key by key, as the operator does: the hours cleared, and still clear after the clock ticks…
  await target.click({ position: { x: 12, y: 10 } })
  await page.keyboard.press('Backspace')
  await page.waitForTimeout(1500)
  expect(await target.inputValue(), 'the time was put back while it was being typed').toBe('')
  // …then hours, minutes and PM.
  for (const key of ['0', '9', '4', '5', 'P']) {
    await page.keyboard.press(key)
    await page.waitForTimeout(450)
  }
  await page.waitForTimeout(1200)
  await expect(target).toHaveValue('21:45')
  expect((await timer()).targetTime).not.toBe('21:45')
  await page.getByRole('button', { name: 'Reset', exact: true }).click()
  await expect.poll(async () => (await timer()).mode).toBe('countto')
  expect((await timer()).targetTime).toBe('21:45')
  await invoke(page, 'timer:pause').catch(() => undefined)
  await invoke(page, 'timer:set', { mode: 'countdown' })
})

test('in the Timer tab beside Props a new length waits for Reset as well', async () => {
  await goTo(page, 'service')
  await page.getByRole('tablist', { name: 'Rail' }).getByRole('tab', { name: 'Timer' }).click()
  const length = page.getByLabel('Timer length')
  await length.fill('7:00')
  await length.press('Enter')
  await page.waitForTimeout(400)
  expect((await timer()).duration, 'the Timer tab set the clock as it was typed').not.toBe(420)
  const reset = page.locator('[data-rail-timer] [data-timer-pending]')
  await expect(reset).toBeVisible()
  await reset.click()
  await expect.poll(async () => (await timer()).duration).toBe(420)
  await expect(page.locator('[data-rail-timer] [data-timer-pending]')).toHaveCount(0)
})

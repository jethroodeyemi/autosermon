/**
 * The Timer tab of the right column: the app's timer set and run from beside
 * the slides, as ProPresenter's Timers tab does, without going to the Timer
 * screen. Everything is read back from the timer itself (timer:state), so
 * the tab and the Timer screen are proven to drive the same clock.
 */
import { expect, test, type Locator } from '@playwright/test'
import { goTo, invoke, launch, nav, storeState, type Harness } from './helpers'
import type { Schedule, TimerState } from '../../src/shared/types'

let h: Harness
const timer = (): Promise<TimerState> => invoke<TimerState>(h.page, 'timer:state')
const tab = (): Locator => h.page.locator('[data-rail-pane="timer"]')
const card = (): Locator => tab().locator('[data-rail-timer]')
/** A new type, length or time reaches the clock with Reset (8 Oct). */
const reset = (): Promise<void> => card().getByRole('button', { name: 'Reset the timer' }).click()

test.describe.configure({ mode: 'serial' })

test.beforeAll(async () => {
  h = await launch()
  await goTo(h.page, 'service')
})

test.afterAll(async () => {
  await invoke(h.page, 'timer:reset').catch(() => undefined)
  await h?.close()
})

test('the Timer tab sits beside Props, Messages and Stage, and is remembered', async () => {
  const tabs = h.page.getByRole('tablist', { name: 'Rail' }).getByRole('tab')
  await expect(tabs).toHaveText(['Props', 'Messages', 'Stage', 'Timer', 'Audio'])
  await tabs.filter({ hasText: 'Timer' }).click()
  await expect(card()).toBeVisible()
  expect(await storeState<string>(h.page, 'railTab')).toBe('timer')
  // The same column on the Bible screen, on the same tab.
  await goTo(h.page, 'bible')
  await expect(card()).toBeVisible()
  await goTo(h.page, 'service')
  await expect(card()).toBeVisible()
})

test('a countdown: its length typed, put on the clock by Reset, started, paused and reset from the tab', async () => {
  await invoke(h.page, 'timer:reset')
  await card().getByLabel('Timer type').selectOption('countdown')
  const length = card().getByLabel('Timer length')
  await length.click()
  await length.fill('3:30')
  await length.press('Enter')
  await expect(length).toHaveValue('3:30')
  await expect(card()).toContainText('Press Reset to use the new time')
  expect((await timer()).duration).not.toBe(210)
  await reset()
  await expect.poll(async () => (await timer()).duration).toBe(210)
  await expect(card()).not.toContainText('Press Reset to use the new time')
  await expect(card()).toContainText('Countdown · 3:30')

  // Minutes alone, and h:mm:ss, are lengths too; words are not, and change nothing.
  await length.fill('5')
  await length.press('Enter')
  await reset()
  await expect.poll(async () => (await timer()).duration).toBe(300)
  await length.fill('soon')
  await length.press('Enter')
  await h.page.waitForTimeout(300) // an absence has to be waited for
  expect((await timer()).duration).toBe(300)
  await expect(length).toHaveValue('5:00')

  await card().getByRole('button', { name: 'Start the timer' }).click()
  await expect.poll(async () => (await timer()).running).toBe(true)
  // The readout ticks down on its own.
  const digits = card().locator('[data-rail-timer-time]')
  await expect(digits).not.toHaveText('5:00', { timeout: 5000 })
  await card().getByRole('button', { name: 'Pause the timer' }).click()
  await expect.poll(async () => (await timer()).running).toBe(false)
  await card().getByRole('button', { name: 'Reset the timer' }).click()
  await expect.poll(async () => (await timer()).remaining).toBe(300)
  await expect(digits).toHaveText('5:00')
})

test('countdown to a time, overrun and showing on the screens', async () => {
  await card().getByLabel('Timer type').selectOption('countto')
  const target = card().getByLabel('Target time')
  await target.fill('14:15')
  expect((await timer()).mode).toBe('countdown')
  await reset()
  await expect.poll(async () => (await timer()).mode).toBe('countto')
  expect((await timer()).targetTime).toBe('14:15')
  await expect(card()).toContainText('Countdown to')

  const overrun = card().getByLabel('Allows overrun')
  const before = (await timer()).allowOverrun
  await expect(overrun).toBeChecked({ checked: before })
  await overrun.click()
  await expect.poll(async () => (await timer()).allowOverrun).toBe(!before)
  await overrun.click()
  await expect.poll(async () => (await timer()).allowOverrun).toBe(before)

  const shown = card().getByLabel('Show on screens')
  await expect(shown).toBeChecked()
  await shown.uncheck()
  await expect.poll(async () => (await timer()).hidden).toBe(true)
  await expect(card()).toContainText('hidden')
  await shown.check()
  await expect.poll(async () => (await timer()).hidden).toBe(false)

  // Folded, the card keeps its name, readout and buttons.
  await card().getByRole('button', { name: 'Hide the timer’s settings' }).click()
  await expect(card().getByLabel('Timer type')).toHaveCount(0)
  await expect(card().getByRole('button', { name: 'Start the timer' })).toBeVisible()
  await card().getByRole('button', { name: 'Show the timer’s settings' }).click()
  await card().getByLabel('Timer type').selectOption('countdown')
  await reset()
  await expect.poll(async () => (await timer()).mode).toBe('countdown')
})

test('the loaded schedule’s sessions start from their rows, and Next moves on', async () => {
  const schedule = await storeState<Schedule | null>(h.page, 'schedule')
  expect(schedule?.sessions.length ?? 0, 'the new profile has its sample schedule').toBeGreaterThan(1)
  const [first, second] = schedule!.sessions
  const rows = tab().locator('[data-rail-session]')
  await expect(rows).toHaveCount(schedule!.sessions.length)
  await expect(tab()).toContainText(schedule!.name)

  await rows.first().getByRole('button', { name: `Start ${first.name}` }).click()
  await expect.poll(async () => (await timer()).currentSessionId).toBe(first.id)
  await expect.poll(async () => (await timer()).running).toBe(true)
  await expect(rows.first()).toHaveAttribute('data-current', 'true')
  await expect(card()).toContainText(first.name)

  await tab().getByRole('button', { name: 'Next', exact: true }).click()
  await expect.poll(async () => (await timer()).currentSessionId).toBe(second.id)
  await expect(rows.nth(1)).toHaveAttribute('data-current', 'true')
  await invoke(h.page, 'timer:pause')
})

test('with no schedule loaded, the tab says so and opens the Timer screen', async () => {
  await h.page.evaluate(() => (window as unknown as { __STORE__: { setState: (p: object) => void } }).__STORE__.setState({ schedule: null }))
  await expect(tab().locator('[data-rail-no-schedule]')).toContainText('No schedule loaded')
  await tab().getByRole('button', { name: 'Open Timer', exact: true }).click()
  await expect.poll(() => storeState<string>(h.page, 'screen')).toBe('timer')
  await h.page.click(nav.service)
})

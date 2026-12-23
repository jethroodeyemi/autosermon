/**
 * The Timer tab of the right column: the timers, set and run from beside the
 * slides, as ProPresenter's Timers tab does. This is the one a library starts
 * with, the Session timer, a timer like any other: it can be renamed and
 * deleted, and it has nothing of the schedule in it (21 Dec). Timers of the
 * operator's own, and what they do, are 183.
 *
 * What is set is read back from the running timer (`timer:state`,
 * `timers:states`), never from the control's own look.
 */
import { expect, test, type Locator } from '@playwright/test'
import { goTo, invoke, launch, storeState, type Harness } from './helpers'
import type { AppTimer, AppTimerState, Schedule, TimerState } from '../../src/shared/types'

let h: Harness
const timer = (): Promise<TimerState> => invoke<TimerState>(h.page, 'timer:state')
const clocks = (): Promise<AppTimerState[]> => invoke<AppTimerState[]>(h.page, 'timers:states')
const timers = async (): Promise<AppTimer[]> => (await invoke<{ timers: AppTimer[] }>(h.page, 'library:parts', ['timers'], null)).timers
const tab = (): Locator => h.page.locator('[data-rail-pane="timer"]')
const card = (): Locator => tab().locator('[data-app-timer="session-timer"]')
const digits = (): Locator => card().locator('[data-app-timer-time]')
/** A new type, length or time on a timer that has counted reaches it with Reset (8 Oct). */
const reset = (): Promise<void> => card().getByRole('button', { name: /^Reset / }).click()

test.describe.configure({ mode: 'serial' })

test.beforeAll(async () => {
  h = await launch()
  await goTo(h.page, 'service')
})

test.afterAll(async () => {
  await h?.close()
})

test('the Timer tab sits beside the other rail tabs, which span the column, and is remembered', async () => {
  const list = h.page.getByRole('tablist', { name: 'Rail' })
  const tabs = list.getByRole('tab')
  await expect(tabs).toHaveText(['Audio', 'Messages', 'Props', 'Stage', 'Timer', 'Macros'])
  // The last one ends where the column does, the first begins where it begins, and none is cut.
  const row = (await list.boundingBox())!
  const first = (await tabs.first().boundingBox())!
  const last = (await tabs.last().boundingBox())!
  expect(first.x - row.x, 'room was left before the first tab').toBeLessThanOrEqual(12)
  expect(row.x + row.width - (last.x + last.width), 'room was left after the last tab').toBeLessThanOrEqual(12)
  expect(await tabs.evaluateAll((all) => all.filter((t) => t.scrollWidth > t.clientWidth).map((t) => t.textContent))).toEqual([])

  await tabs.filter({ hasText: 'Timer' }).click()
  await expect(card()).toBeVisible()
  expect(await storeState<string>(h.page, 'railTab')).toBe('timer')
  // The same column on the Bible screen, on the same tab.
  await goTo(h.page, 'bible')
  await expect(card()).toBeVisible()
  await goTo(h.page, 'service')
  await expect(card()).toBeVisible()
})

test('the tab holds the timers alone: no session of the loaded schedule is listed in it', async () => {
  const schedule = await storeState<Schedule | null>(h.page, 'schedule')
  expect(schedule?.sessions.length ?? 0, 'the new profile has its sample schedule').toBeGreaterThan(1)
  await expect(tab().locator('[data-app-timer]')).toHaveCount(1)
  for (const session of schedule!.sessions) await expect(tab().getByText(session.name, { exact: true })).toHaveCount(0)
  await expect(tab()).not.toContainText(schedule!.name)
  await expect(tab().getByRole('button', { name: 'Next', exact: true })).toHaveCount(0)
})

test('a countdown: its length typed, started, paused and reset from the tab; one that has counted waits for Reset', async () => {
  await card().getByRole('button', { name: 'Show the settings of Session timer' }).click()
  await card().getByLabel('Timer type').selectOption({ label: 'Countdown' })
  const length = card().getByLabel('Timer length')
  await length.fill('3:30')
  await length.press('Enter')
  await expect(length).toHaveValue('3:30')
  // Nothing has been counted, so it is on the clock at once.
  await expect(digits()).toHaveText('3:30')
  await expect(card()).toContainText('Countdown · 3:30')

  // Minutes alone, and h:mm:ss, are lengths too; words are not, and change nothing.
  await length.fill('5')
  await length.press('Enter')
  await expect.poll(async () => (await timer()).duration).toBe(300)
  await length.fill('soon')
  await length.press('Enter')
  await h.page.waitForTimeout(300) // an absence has to be waited for
  expect((await timer()).duration).toBe(300)
  await expect(length).toHaveValue('5:00')

  await card().getByRole('button', { name: 'Start Session timer' }).click()
  await expect.poll(async () => (await timer()).running).toBe(true)
  // The readout ticks down on its own.
  await expect(digits()).not.toHaveText('5:00', { timeout: 5000 })
  // Another length typed while it runs: the clock goes on as it was.
  await length.fill('8:00')
  await length.press('Enter')
  await expect(card()).toContainText('Press Reset to use the new time')
  await expect(card().locator('[data-timer-pending]')).toBeVisible()
  expect((await timer()).remaining, 'the new length reached the clock as it was typed').toBeLessThanOrEqual(300)
  expect((await timer()).running).toBe(true)
  await card().getByRole('button', { name: 'Pause Session timer' }).click()
  await expect.poll(async () => (await timer()).running).toBe(false)
  await reset()
  await expect.poll(async () => (await timer()).remaining).toBe(480)
  await expect(digits()).toHaveText('8:00')
  await expect(card()).not.toContainText('Press Reset to use the new time')
  await expect(card().locator('[data-timer-pending]')).toHaveCount(0)
})

test('countdown to a time, typed key by key, and overrun', async () => {
  await card().getByLabel('Timer type').selectOption({ label: 'Countdown to time' })
  await expect.poll(async () => (await timer()).mode).toBe('countto')
  await expect(card()).toContainText('Countdown to')

  // The hours cleared are still clear after the clock has ticked, then hours, minutes and PM.
  const target = card().getByLabel('Target time')
  await target.click({ position: { x: 12, y: 10 } })
  await h.page.keyboard.press('Backspace')
  await h.page.waitForTimeout(1500)
  expect(await target.inputValue(), 'the time was put back while it was being typed').toBe('')
  for (const key of ['0', '9', '4', '5', 'P']) {
    await h.page.keyboard.press(key)
    await h.page.waitForTimeout(450)
  }
  await h.page.waitForTimeout(1200)
  await expect(target).toHaveValue('21:45')
  await target.blur()
  if ((await card().locator('[data-timer-pending]').count()) > 0) await reset()
  await expect.poll(async () => (await timer()).targetTime).toBe('21:45')

  const overrun = card().getByLabel('Allows overrun')
  const before = (await timer()).allowOverrun
  await expect(overrun).toBeChecked({ checked: before })
  await overrun.click()
  await expect.poll(async () => (await timer()).allowOverrun).toBe(!before)
  await overrun.click()
  await expect.poll(async () => (await timer()).allowOverrun).toBe(before)

  // Folded, the card keeps its name, readout and buttons.
  await card().getByRole('button', { name: 'Hide the settings of Session timer' }).click()
  await expect(card().getByLabel('Timer type')).toHaveCount(0)
  await expect(card().getByRole('button', { name: 'Start Session timer' })).toBeVisible()
})

test('a session that runs on it is named on its card, and Reset gives the timer back its own time', async () => {
  const session = await invoke<TimerState>(h.page, 'timers:save', { ...(await timers())[0], mode: 'countdown', duration: 480 }).then(() => storeState<Schedule>(h.page, 'schedule'))
  const first = session.sessions[0]
  await reset()
  await invoke(h.page, 'timer:startSession', first.id)
  await expect(card()).toContainText(first.name)
  await expect.poll(async () => (await clocks())[0].session?.name).toBe(first.name)
  await reset()
  await expect(digits()).toHaveText('8:00')
  await expect(card()).not.toContainText(first.name)
  expect((await timer()).currentSessionId, 'Reset took the schedule off its session').toBe(first.id)
})

test('it is renamed and deleted like any other, and what showed it shows nothing', async () => {
  await card().getByRole('button', { name: 'Show the settings of Session timer' }).click()
  const name = card().getByLabel('Timer name')
  await name.fill('Service clock')
  await name.press('Enter')
  await expect.poll(async () => (await timers()).map((t) => t.name)).toEqual(['Service clock'])
  await expect(card().getByRole('button', { name: 'Start Service clock' })).toBeVisible()
  // Its name goes with it to where a schedule picks it.
  await goTo(h.page, 'timer')
  const schedule = await storeState<Schedule>(h.page, 'schedule')
  const pick = h.page.getByTitle('The timer these sessions run on')
  await expect(pick).toHaveText('Timer: Service clock ▾')
  await goTo(h.page, 'service')

  await card().getByText('Service clock', { exact: true }).click({ button: 'right' })
  await h.page.getByRole('menuitem', { name: 'Delete' }).click()
  await h.page.getByRole('dialog', { name: 'Delete “Service clock”?' }).getByRole('button', { name: 'Delete', exact: true }).click()
  await expect(tab().locator('[data-app-timer]')).toHaveCount(0)
  await expect(tab()).toContainText('No timers')
  expect(await timers()).toEqual([])
  expect((await timer()).timerId).toBeNull()
  // The corner countdown under the program goes with the last timer, and the page of the schedule still works.
  await goTo(h.page, 'timer')
  await expect(pick).toHaveText('Timer: Not available ▾')
  await h.page.getByRole('row').filter({ has: h.page.getByText(schedule.sessions[0].name, { exact: true }) }).getByRole('button', { name: 'Start', exact: true }).click()
  await expect.poll(async () => (await timer()).currentSessionId).toBe(schedule.sessions[0].id)
  await goTo(h.page, 'service')

  // A new one is made from the tab, and is not the Session timer come back.
  await tab().getByRole('button', { name: '+ New timer' }).click()
  await expect(tab().locator('[data-app-timer]')).toHaveCount(1)
  expect((await timers())[0].id).not.toBe('session-timer')
})

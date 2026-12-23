/**
 * The schedule's switches reach the running schedule, a timer's Allows overrun
 * reaches every screen, and a deleted playlist or schedule can be brought back.
 *
 * The footer switches on the Schedule screen (Auto play, Use durations,
 * Trigger once, Dynamic adjustment), and Allows overrun, which each timer has
 * of its own since 21 Dec, used to be kept by the old Timer screen alone. The
 * clock every screen shows never heard of them: auto play worked only while
 * that screen was open, Allow overrun off stopped only its own copy of the
 * clock while the stage kept counting below zero, Use durations off did
 * nothing, and Shift+N never adjusted anything. Each test here flips the
 * switch where the operator does, and then checks the timer itself, mostly
 * from another screen.
 *
 * Deleted playlists and schedules skipped Recovery and were gone for good; the
 * last tests delete one of each and restore it from Settings → Recovery.
 *
 * Ids and names are prefixed `s89` so nothing here collides with another spec.
 */
import { expect, test } from '@playwright/test'
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { goTo, invoke, launch, type Harness } from './helpers'
import type { Playlist, Schedule, TimerState } from '../../src/shared/types'
import type { ImportResult, LibrarySnapshot } from '../../src/shared/ipc'

let h: Harness
let root = ''
const FIX = join(tmpdir(), 'autosermon-e2e-89')

test.describe.configure({ mode: 'serial' })

test.beforeAll(async () => {
  h = await launch()
  root = (await invoke<{ paths: Record<string, string> }>(h.page, 'app:info')).paths.root
  mkdirSync(FIX, { recursive: true })
})

test.afterAll(async () => {
  await h?.close()
  rmSync(FIX, { recursive: true, force: true })
})

/* ------------------------------------------------------------- shortcuts */

const timerState = (): Promise<TimerState> => invoke<TimerState>(h.page, 'timer:state')
const setTimer = (patch: unknown): Promise<TimerState> => invoke<TimerState>(h.page, 'timer:set', patch)
const snapshot = (): Promise<LibrarySnapshot> => invoke<LibrarySnapshot>(h.page, 'library:snapshot')

/** timer.json, where the timer keeps its switches; written 400ms after a change. */
async function savedTimer(): Promise<Record<string, unknown>> {
  await h.page.waitForTimeout(700)
  return JSON.parse(readFileSync(join(root, 'timer.json'), 'utf8')) as Record<string, unknown>
}

/** Sets a footer switch on the Schedule screen by clicking it. */
async function flip(label: string, on: boolean): Promise<void> {
  await goTo(h.page, 'timer')
  const toggle = h.page.getByRole('switch', { name: label })
  await expect(toggle).toBeVisible()
  if ((await toggle.getAttribute('aria-checked')) !== String(on)) await toggle.click()
  await expect(toggle).toHaveAttribute('aria-checked', String(on))
}

let seq = 0

function schedule89(
  name: string,
  rows: Array<{ name: string; start?: string; duration: number }>
): Schedule {
  seq += 1
  const at = Date.now()
  return {
    id: `s89-schedule-${seq}`,
    name,
    sessions: rows.map((row, i) => ({
      id: `s89-${seq}-${i}`,
      name: row.name,
      start: row.start,
      duration: row.duration,
      minister: '',
      triggerItemId: null,
      triggerSlideIndex: null,
      triggered: false
    })),
    createdAt: at,
    updatedAt: at
  }
}

async function openRecovery(): Promise<void> {
  await h.page.evaluate(() =>
    (
      window as unknown as { __STORE__: { getState: () => { setSettingsPage: (p: string) => void } } }
    ).__STORE__
      .getState()
      .setSettingsPage('recovery')
  )
  await h.page.waitForTimeout(300)
}

/** One row of the Recovery list, by the name it shows. */
const recoveryRow = (name: string) => h.page.locator('[class*="listRow"]').filter({ hasText: name })

/* ================================================================ switches */

/** Sets the Session timer's Allows overrun on its card in the Timer tab. */
async function overrun(on: boolean): Promise<void> {
  await goTo(h.page, 'service')
  await h.page.getByRole('tablist', { name: 'Rail' }).getByRole('tab', { name: 'Timer' }).click()
  const card = h.page.locator('[data-app-timer="session-timer"]')
  const show = card.getByRole('button', { name: 'Show the settings of Session timer' })
  if (await show.count()) await show.click()
  await card.getByLabel('Allows overrun').setChecked(on)
  await expect.poll(async () => (await timerState()).allowOverrun).toBe(on)
}

test.describe('the switches drive the timer every screen shows', () => {
  test('Allows overrun off stops the screens at zero', async () => {
    await setTimer({ autoPlay: false })
    await overrun(false)
    const kept = (): boolean | undefined =>
      (JSON.parse(readFileSync(join(root, 'library', 'timers.json'), 'utf8')) as { records: Array<{ id: string; allowOverrun: boolean }> }).records.find(
        (t) => t.id === 'session-timer'
      )?.allowOverrun
    await expect.poll(kept, { message: 'the switch is not saved with the timer' }).toBe(false)

    await setTimer({ mode: 'countdown', duration: 2 })
    await invoke(h.page, 'timer:reset')
    await invoke(h.page, 'timer:start')

    // What the timer sends the screens, sampled until well past zero.
    const seen: number[] = []
    const until = Date.now() + 4500
    while (Date.now() < until) {
      seen.push((await timerState()).remaining)
      await h.page.waitForTimeout(200)
    }
    // At least 0, not exactly: the quarter second before the tick stops it
    // reads as -0, which the screens draw as 0:00.
    expect(Math.min(...seen), 'the screens were sent a time below zero').toBeGreaterThanOrEqual(0)
    expect(seen.some((s) => s > 0), 'the clock never ran').toBe(true)
    const ended = await timerState()
    expect(ended.running).toBe(false)
    expect(ended.remaining).toBe(0)

    await overrun(true)
  })

  test('auto play set on the Schedule screen runs with that screen closed', async () => {
    await flip('Auto play', true)
    expect((await savedTimer()).autoPlay).toBe(true)
    await goTo(h.page, 'service')

    const sch = schedule89('s89 Auto', [
      { name: 's89 One', duration: 2 },
      { name: 's89 Two', duration: 120 }
    ])
    await invoke(h.page, 'timer:setSchedule', sch)
    await invoke(h.page, 'timer:startSession', sch.sessions[0].id)

    // Nobody presses anything and the Schedule screen is not open.
    await expect
      .poll(async () => (await timerState()).currentSessionId, { timeout: 15_000 })
      .toBe(sch.sessions[1].id)
    const rolled = await timerState()
    expect(rolled.running).toBe(true)
    expect(rolled.duration).toBe(120)
    await invoke(h.page, 'timer:pause')

    await flip('Auto play', false)
  })

  test('Use durations off runs a session up to the next start time', async () => {
    await setTimer({ overrunPolicy: 'none', autoPlay: false })
    await flip('Use durations', false)
    await goTo(h.page, 'service')

    const sch = schedule89('s89 Durations', [
      { name: 's89 Opening', start: '10:00', duration: 60 },
      { name: 's89 Notices', start: '10:07', duration: 60 }
    ])
    await invoke(h.page, 'timer:setSchedule', sch)
    await invoke(h.page, 'timer:startSession', sch.sessions[0].id)
    expect((await timerState()).duration, '10:00 to 10:07, whatever the stored duration').toBe(7 * 60)
    await invoke(h.page, 'timer:pause')

    await flip('Use durations', true)
    await invoke(h.page, 'timer:startSession', sch.sessions[0].id)
    expect((await timerState()).duration).toBe(60)
    await invoke(h.page, 'timer:pause')
  })

  test('Dynamic adjustment chosen on the Schedule screen applies to Shift+N', async () => {
    await setTimer({ autoPlay: false, allowOverrun: true, useDurations: true, overrunPolicy: 'none' })
    const sch = schedule89('s89 Adjust', [
      { name: 's89 Overrunning', duration: 1 },
      { name: 's89 Later A', duration: 31 },
      { name: 's89 Later B', duration: 31 }
    ])
    await invoke(h.page, 'timer:setSchedule', sch)

    await goTo(h.page, 'timer')
    await h.page.getByLabel('Dynamic adjustment').selectOption('compress')
    await expect.poll(async () => (await timerState()).overrunPolicy).toBe('compress')
    expect((await savedTimer()).overrunPolicy).toBe('compress')

    // Overrun the first session, then move on from another screen with the
    // hotkey, which never adjusted anything before.
    await invoke(h.page, 'timer:startSession', sch.sessions[0].id)
    await expect
      .poll(async () => (await timerState()).remaining, { timeout: 25_000, intervals: [250] })
      .toBeLessThanOrEqual(-3)
    await goTo(h.page, 'service')
    await h.page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur?.())
    await h.page.keyboard.press('Shift+N')

    await expect.poll(async () => (await timerState()).currentSessionId).toBe(sch.sessions[1].id)
    // 62s still to come and a floor of 2 x 30s: compressed to the floor.
    expect((await timerState()).duration).toBe(30)
    await invoke(h.page, 'timer:pause')
    await setTimer({ overrunPolicy: 'none' })
  })

  test('switches a window kept before the move are handed over once', async () => {
    await setTimer({ autoPlay: false, allowOverrun: true, useDurations: true, triggerOnce: true, overrunPolicy: 'none' })
    await h.page.evaluate(() =>
      window.localStorage.setItem(
        'autosermon.timer.options',
        JSON.stringify({ autoPlay: true, allowOverrun: false, useDurations: false, triggerOnce: false, overrunPolicy: 'shift' })
      )
    )
    await h.page.reload()
    await h.page.waitForSelector('header', { timeout: 20_000 })

    await expect
      .poll(async () => {
        const s = await timerState()
        return [s.autoPlay, s.allowOverrun, s.useDurations, s.triggerOnce, s.overrunPolicy]
      })
      .toEqual([true, false, false, false, 'shift'])
    expect(
      await h.page.evaluate(() => window.localStorage.getItem('autosermon.timer.options')),
      'handed over once, then forgotten'
    ).toBeNull()

    await setTimer({ autoPlay: false, allowOverrun: true, useDurations: true, triggerOnce: true, overrunPolicy: 'none' })
  })
})

/* ================================================================ files */

test.describe('schedule files', () => {
  test('Export… writes a schedule file that imports back', async () => {
    const out = join(tmpdir(), 'autosermon-e2e-out', 'schedule.assched')
    const before = existsSync(out) ? statSync(out).mtimeMs : 0

    // Loaded the way the Schedule screen loads one.
    const sch = schedule89('s89 Export', [
      { name: 's89 Welcome', start: '09:30', duration: 300 },
      { name: 's89 Sermon', start: '09:35', duration: 1800 }
    ])
    await h.page.evaluate(async (next) => {
      await (
        window as unknown as { __STORE__: { getState: () => { saveSchedule: (s: unknown) => Promise<void> } } }
      ).__STORE__
        .getState()
        .saveSchedule(next)
    }, sch)

    await goTo(h.page, 'timer')
    await h.page.getByRole('button', { name: /^Schedules/ }).click()
    await h.page.getByRole('menuitem', { name: 'Export…' }).click()
    await expect.poll(() => existsSync(out) && statSync(out).mtimeMs > before).toBe(true)

    const copy = join(FIX, '89-export.assched')
    copyFileSync(out, copy)
    const result = await invoke<ImportResult>(h.page, 'doc:import', [copy])
    expect(result.ok).toBe(true)
    const loaded = (await snapshot()).schedules.find((s) => s.id === result.created.schedules[0])
    expect(loaded?.sessions.map((s) => s.name)).toEqual(['s89 Welcome', 's89 Sermon'])
  })
})

/* ================================================================== naming */

test.describe('naming a schedule', () => {
  test('a new schedule is asked its name and made beside the loaded one, which is kept', async () => {
    /*
     * A new schedule emptied the loaded schedule and renamed it "New
     * schedule" — the same one, so the order of service it held was gone —
     * and there was no way to give the new one a name.
     */
    const sunday: Schedule = {
      id: 's91-sunday',
      name: 's91 Sunday',
      sessions: [
        { id: 's91-a', name: 's91 Worship', start: '10:00', duration: 600, minister: '', triggerItemId: null, triggerSlideIndex: null, triggered: false },
        { id: 's91-b', name: 's91 Sermon', start: '10:10', duration: 1800, minister: '', triggerItemId: null, triggerSlideIndex: null, triggered: false }
      ],
      createdAt: Date.now(),
      updatedAt: Date.now()
    }
    await h.page.evaluate(async (next) => {
      await (
        window as unknown as { __STORE__: { getState: () => { saveSchedule: (s: unknown) => Promise<void> } } }
      ).__STORE__
        .getState()
        .saveSchedule(next)
    }, sunday)
    await goTo(h.page, 'timer')
    await expect(h.page.getByRole('button', { name: 's91 Sunday', exact: true })).toBeVisible()

    await h.page.getByRole('button', { name: /^Schedules/ }).click()
    await h.page.getByRole('menuitem', { name: 'New schedule…' }).click()
    await h.page.getByLabel('Schedule name').fill('s91 Evening')
    await h.page.getByRole('dialog', { name: 'New schedule' }).getByRole('button', { name: 'Create', exact: true }).click()

    await expect.poll(async () => (await snapshot()).schedules.find((s) => s.name === 's91 Evening')?.sessions.length).toBe(0)
    const kept = (await snapshot()).schedules.find((s) => s.id === sunday.id)
    expect(kept?.name, 'the loaded schedule was renamed').toBe('s91 Sunday')
    expect(kept?.sessions.map((s) => s.name), 'the loaded schedule was emptied').toEqual(['s91 Worship', 's91 Sermon'])
    await expect(h.page.getByRole('button', { name: 's91 Evening', exact: true })).toBeVisible()
  })

  test('the loaded schedule is renamed from its name beside the title', async () => {
    const before = (await snapshot()).schedules.find((s) => s.name === 's91 Evening')!
    await h.page.getByRole('button', { name: 's91 Evening', exact: true }).click()
    await h.page.getByLabel('Schedule name').fill('s91 Evening Service')
    await h.page.getByRole('dialog', { name: 'Rename schedule' }).getByRole('button', { name: 'Rename', exact: true }).click()
    await expect.poll(async () => (await snapshot()).schedules.find((s) => s.id === before.id)?.name).toBe('s91 Evening Service')
    await expect(h.page.getByRole('button', { name: 's91 Evening Service', exact: true })).toBeVisible()
  })
})

/* ================================================================ recovery */

test.describe('deleted playlists and schedules go to Recovery', () => {
  test('a deleted playlist is restored from Settings → Recovery', async () => {
    const itemIds = (await snapshot()).items.slice(0, 2).map((i) => i.id)
    expect(itemIds.length).toBe(2)
    const playlist: Playlist = {
      id: 's89-playlist',
      name: 's89 Evening Service',
      itemIds,
      createdAt: Date.now(),
      updatedAt: Date.now()
    }
    await invoke(h.page, 'library:savePlaylist', playlist)
    await invoke(h.page, 'library:deletePlaylist', playlist.id)

    const after = await snapshot()
    expect(after.playlists.some((p) => p.id === playlist.id)).toBe(false)
    const entry = after.deleted.find((d) => d.id === playlist.id)
    expect(entry, 'a deleted playlist must be recoverable').toBeTruthy()
    expect(entry?.kind).toBe('playlist')
    expect(entry?.count).toBe(2)

    await openRecovery()
    const row = recoveryRow('s89 Evening Service')
    await expect(row).toBeVisible()
    await expect(row).toContainText('2 presentations')
    await row.getByRole('button', { name: 'Restore' }).click()

    await expect
      .poll(async () => (await snapshot()).playlists.find((p) => p.id === playlist.id)?.itemIds)
      .toEqual(itemIds)
    expect((await snapshot()).deleted.some((d) => d.id === playlist.id)).toBe(false)
    await expect(recoveryRow('s89 Evening Service')).toHaveCount(0)
  })

  test('a schedule deleted on the Schedule screen is restored from Settings → Recovery', async () => {
    const sch = schedule89('s89 Midweek', [
      { name: 's89 Prayer', start: '19:00', duration: 900 },
      { name: 's89 Study', start: '19:15', duration: 2700 }
    ])
    await invoke(h.page, 'library:saveSchedule', sch)

    await goTo(h.page, 'timer')
    await h.page.getByRole('button', { name: /^Schedules/ }).click()
    await h.page.getByRole('menuitem', { name: 'Manage schedules…' }).click()
    await expect(h.page.getByRole('dialog', { name: 'Schedules' })).toBeVisible()
    await h.page.getByRole('button', { name: 'Delete s89 Midweek' }).click()
    await h.page.getByRole('button', { name: 'Delete', exact: true }).click()
    await expect.poll(async () => (await snapshot()).schedules.some((s) => s.id === sch.id)).toBe(false)
    await h.page.keyboard.press('Escape')
    await h.page.waitForTimeout(300)

    const entry = (await snapshot()).deleted.find((d) => d.id === sch.id)
    expect(entry?.kind).toBe('schedule')
    expect(entry?.count).toBe(2)

    await openRecovery()
    const row = recoveryRow('s89 Midweek')
    await expect(row).toBeVisible()
    await expect(row).toContainText('2 sessions')
    await row.getByRole('button', { name: 'Restore' }).click()

    await expect
      .poll(async () => (await snapshot()).schedules.find((s) => s.id === sch.id)?.sessions.map((s) => s.name))
      .toEqual(['s89 Prayer', 's89 Study'])
    expect((await snapshot()).deleted.some((d) => d.id === sch.id)).toBe(false)
  })
})

/**
 * The Schedule screen, every control clicked.
 *
 * The specs before this one drove the schedule over IPC
 * (`timer:startSession`, `timer:resetTriggers`) and set sessions through the
 * store. They never pressed the buttons, so three things went wrong where
 * only a click goes:
 *
 *   - "Save as template" loaded the copy. Its sessions are all new, so the
 *     session that was running was dropped for the rest of the service.
 *   - "Reset triggers" also stopped following the running session, and said
 *     the triggers were re-armed even when they were not.
 *   - Choosing a Songs list in the session dialog hides the Trigger fields,
 *     but the old trigger was still saved, still fired, and could not be
 *     removed without first clearing the list.
 *
 * Everything else here pins what each control does: the observable effect is
 * read from the running schedule (`timer:state`), the timers
 * (`timers:states`), the library (`library:snapshot`), the store, settings or
 * the program output, never from the control's own look.
 *
 * The timers have no controls here since 21 Dec: they are in the Presentation
 * screen's Timer tab (140, 183). A schedule runs on one of them, chosen in its
 * header (22 Dec; for a day each session chose its own).
 *
 * Importing a schedule from a file, an image or the network belongs to the
 * overlays spec; those menu entries are only checked for being in the menu.
 *
 * Ids and names carry `s129` so nothing here collides with another spec.
 */
import { expect, test, type Locator, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { goTo, invoke, launch, storeState, type Harness } from './helpers'
import type { AppTimer, AppTimerState, ProgramState, Schedule, ServiceItem, Session, Settings, TimerState } from '../../src/shared/types'
import type { LibrarySnapshot } from '../../src/shared/ipc'

let h: Harness
let page: Page
let root = ''

test.beforeAll(async () => {
  h = await launch()
  page = h.page
  root = (await invoke<{ paths: Record<string, string> }>(page, 'app:info')).paths.root
  const items = (await invoke<LibrarySnapshot>(page, 'library:snapshot')).items.slice(0, 2)
  await invoke(page, 'library:savePlaylist', {
    id: 's129-playlist',
    name: 's129 Songs set',
    itemIds: items.map((i) => i.id),
    createdAt: Date.now(),
    updatedAt: Date.now()
  })
  await goTo(page, 'timer')
})

test.afterAll(async () => {
  await h?.close()
})

/** The timer is paused and rewound between tests, so none starts with the last one's clock. */
test.afterEach(async () => {
  await invoke(page, 'timer:pause').catch(() => undefined)
  await invoke(page, 'timer:reset').catch(() => undefined)
  await invoke(page, 'program:clear').catch(() => undefined)
  // A dialog or menu left open by a failed assertion must not hold the next test.
  await page.keyboard.press('Escape')
})

/* ------------------------------------------------------------- shortcuts */

const timerState = (): Promise<TimerState> => invoke<TimerState>(page, 'timer:state')
const clocks = (): Promise<AppTimerState[]> => invoke<AppTimerState[]>(page, 'timers:states')
/** The names of the sessions running, by the timer each is on. */
const onTimers = async (): Promise<Record<string, string>> =>
  Object.fromEntries((await clocks()).flatMap((t) => (t.session ? [[t.name, t.session.name]] : [])))
/**
 * The schedule that is loaded, from the file it is kept in (written 400ms
 * after a change). `timer:state` carries the running session, not the schedule.
 */
const timerSchedule = async (): Promise<Schedule | null> => {
  try {
    return (JSON.parse(readFileSync(join(root, 'timer.json'), 'utf8')) as { schedule: Schedule | null }).schedule
  } catch {
    return null
  }
}
/** For an assertion that something did not change: let the file catch up first. */
const timerScheduleSettled = async (): Promise<Schedule | null> => {
  await page.waitForTimeout(700)
  return timerSchedule()
}
const snapshot = (): Promise<LibrarySnapshot> => invoke<LibrarySnapshot>(page, 'library:snapshot')
const settings = (): Promise<Settings> => invoke<Settings>(page, 'settings:get')
const programState = (): Promise<ProgramState> => invoke<ProgramState>(page, 'program:state')

const saved = async (id: string): Promise<Schedule | undefined> => (await snapshot()).schedules.find((s) => s.id === id)
const savedNames = async (id: string): Promise<string[]> => (await saved(id))?.sessions.map((s) => s.name) ?? []
const savedSession = async (scheduleId: string, name: string): Promise<Session | undefined> =>
  (await saved(scheduleId))?.sessions.find((s) => s.name === name)

let seq = 0

/** A service of three parts, the middle one carrying a slide trigger. */
async function makeSchedule(tag: string, trigger?: { itemId: string; slide: number }): Promise<Schedule> {
  seq += 1
  const id = `s129-${seq}`
  const at = Date.now()
  return {
    id,
    name: `s129 ${tag}`,
    createdAt: at,
    updatedAt: at,
    sessions: [
      { id: `${id}-a`, name: `${tag} Welcome`, start: '09:00', duration: 300, kind: 'welcome', triggered: false },
      {
        id: `${id}-b`,
        name: `${tag} Praise`,
        start: '09:05',
        duration: 1200,
        kind: 'praise',
        triggered: false,
        triggerItemId: trigger?.itemId ?? null,
        triggerSlideIndex: trigger ? trigger.slide : null
      },
      { id: `${id}-c`, name: `${tag} Sermon`, start: '09:25', duration: 2400, kind: 'word', minister: 'Pastor Ade', triggered: false }
    ]
  }
}

/** Loads a schedule the way the screen does: saved, kept by the store, given to the main process. */
async function load(s: Schedule): Promise<void> {
  await page.evaluate(async (next) => {
    await (
      window as unknown as { __STORE__: { getState: () => { saveSchedule: (s: unknown) => Promise<void> } } }
    ).__STORE__
      .getState()
      .saveSchedule(next)
  }, s)
  await goTo(page, 'timer')
  await expect(page.getByRole('button', { name: s.name, exact: true })).toBeVisible()
}

const deck = async (): Promise<ServiceItem> => {
  const item = (await snapshot()).items.find((i) => i.slides.length >= 3)
  expect(item, 'the seeded library should hold a multi-slide item').toBeTruthy()
  return item as ServiceItem
}

const row = (name: string): Locator => page.getByRole('row').filter({ has: page.getByText(name, { exact: true }) })
/** What the timer reads, beside its name on the row of the session running on it. */
const rowTime = (name: string): Locator => row(name).locator('[data-session-time]')
/** The header's choice of the timer the loaded schedule runs on. */
const timerButton = (): Locator => page.getByTitle('The timer these sessions run on')
const dialogOf = (name: string | RegExp): Locator => page.getByRole('dialog', { name })
const toast = (text: string | RegExp): Locator => page.getByRole('status').filter({ hasText: text })

/** One of the session dialog's searchable lists, by its name. */
const chooser = (dlg: Locator, name: string): Locator => dlg.getByRole('combobox', { name, exact: true })
/** The labelled input, select or textarea of a form field in the session dialog. */
const field = (dlg: Locator, label: string): Locator =>
  dlg
    .locator('label')
    .filter({ has: page.locator('span', { hasText: new RegExp(`^${label.replace(/[()]/g, '\\$&')}$`) }) })
    .locator('input, select, textarea, [role="combobox"]')
/** Picks a value in one of the session editor's searchable lists (SearchSelect). */
const pick = async (dlg: Locator, label: string, value: string): Promise<void> => {
  await chooser(dlg, label).click()
  await page.locator(`[role="listbox"][aria-label="${label}"] [role="option"][data-value="${value}"]`).click()
}

/** Opens the header's Schedules menu. */
async function openMenu(): Promise<void> {
  await page.getByRole('button', { name: /^Schedules/ }).click()
  await expect(page.getByRole('menu').first()).toBeVisible()
}

/** Opens the Schedules dialog, the way the menu offers it. */
async function openManager(): Promise<Locator> {
  await openMenu()
  await page.getByRole('menuitem', { name: 'Manage schedules…', exact: true }).click()
  const dlg = dialogOf('Schedules')
  await expect(dlg).toBeVisible()
  return dlg
}

/** Types into a prompt dialog and confirms it with its button. */
async function prompt(title: string, label: string, text: string, confirm: string): Promise<void> {
  const dlg = dialogOf(title)
  await expect(dlg).toBeVisible()
  await dlg.getByLabel(label).fill(text)
  await dlg.getByRole('button', { name: confirm, exact: true }).click()
  await expect(dlg).toBeHidden()
}

/* ============================================================== header */

test.describe('schedule menu, templates and the Schedules dialog', () => {
  test.describe.configure({ mode: 'serial' })

  test('the Schedules menu ticks the loaded schedule, and picking another loads it', async () => {
    const a = await makeSchedule('Menu A')
    const b = await makeSchedule('Menu B')
    await invoke(page, 'library:saveSchedule', b)
    await load(a)

    await openMenu()
    // The loaded one carries a tick; the other does not.
    await expect(page.getByRole('menuitemcheckbox', { name: a.name + ' ✓', exact: true })).toBeVisible()
    await expect(page.getByRole('menuitemcheckbox', { name: b.name, exact: true })).toBeVisible()
    // Then every way to make one, and what the loaded one can do.
    await expect(page.locator('[role="menu"]').getByRole('menuitem')).toHaveText([
      'New schedule…',
      'From file…',
      'From image (AI)…',
      'From network…',
      'Rename…',
      'Save as template…',
      'Export…',
      'Manage schedules…'
    ])
    await page.getByRole('menuitemcheckbox', { name: b.name, exact: true }).click()

    await expect.poll(() => storeState<string>(page, 'schedule.id')).toBe(b.id)
    await expect.poll(async () => (await timerSchedule())?.id).toBe(b.id)
    await expect(page.getByRole('button', { name: b.name, exact: true })).toBeVisible()
    await expect(row('Menu B Sermon')).toBeVisible()
  })

  test('Save as template makes a copy in the library and leaves the running session running', async () => {
    const sch = await makeSchedule('Template')
    await load(sch)
    const praise = sch.sessions[1]
    await row('Template Praise').getByRole('button', { name: 'Start', exact: true }).click()
    await expect.poll(async () => (await timerState()).currentSessionId).toBe(praise.id)
    await expect(rowTime('Template Praise')).toBeVisible()

    await openMenu()
    await page.getByRole('menuitem', { name: 'Save as template…', exact: true }).click()
    await prompt('Save schedule template', 'Template name', 's129 Template one', 'Save template')
    await expect(toast('Saved “s129 Template one” as a template.')).toBeVisible()
    const copy = (await snapshot()).schedules.find((s) => s.name === 's129 Template one')
    expect(copy, 'the template was not saved').toBeTruthy()
    expect(copy!.id).not.toBe(sch.id)
    expect(copy!.sessions.map((s) => s.name)).toEqual(sch.sessions.map((s) => s.name))
    expect(copy!.sessions.every((s) => s.triggered === false)).toBe(true)

    // The service goes on: same session, same schedule.
    const state = await timerState()
    expect(state.currentSessionId, 'saving a template dropped the running session').toBe(praise.id)
    expect((await timerScheduleSettled())?.id, 'saving a template loaded the copy').toBe(sch.id)
    expect(await storeState<string>(page, 'schedule.id')).toBe(sch.id)
    await expect(rowTime('Template Praise')).toBeVisible()

    // The Schedules dialog's button goes the same way.
    const dlg = await openManager()
    await dlg.getByRole('button', { name: 'Save current as template' }).click()
    await prompt('Save schedule template', 'Template name', 's129 Template two', 'Save template')
    await expect.poll(async () => (await snapshot()).schedules.some((s) => s.name === 's129 Template two')).toBe(true)
    expect((await timerState()).currentSessionId).toBe(praise.id)
    expect((await timerScheduleSettled())?.id).toBe(sch.id)
    // The new template is listed in the dialog that is still open.
    await expect(dlg.getByText('s129 Template two')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(dlg).toBeHidden()
  })

  test('the schedule name and the menu both rename the loaded schedule', async () => {
    const sch = await makeSchedule('Rename')
    await load(sch)
    await openMenu()
    await page.getByRole('menuitem', { name: 'Rename…', exact: true }).click()
    await expect(dialogOf('Rename schedule').getByLabel('Schedule name')).toHaveValue(sch.name)
    await prompt('Rename schedule', 'Schedule name', 's129 Renamed by menu', 'Rename')
    await expect.poll(async () => (await saved(sch.id))?.name).toBe('s129 Renamed by menu')
    await expect(page.getByRole('button', { name: 's129 Renamed by menu', exact: true })).toBeVisible()
    await expect.poll(async () => (await timerSchedule())?.name).toBe('s129 Renamed by menu')

    // And from its name in the header.
    await page.getByRole('button', { name: 's129 Renamed by menu', exact: true }).click()
    await prompt('Rename schedule', 'Schedule name', 's129 Renamed by name', 'Rename')
    await expect.poll(async () => (await saved(sch.id))?.name).toBe('s129 Renamed by name')
  })

  test('Manage schedules… opens the list; Load loads, Delete asks first, Done and Esc close', async () => {
    const keep = await makeSchedule('Dialog keep')
    const drop = await makeSchedule('Dialog drop')
    await invoke(page, 'library:saveSchedule', drop)
    await load(keep)

    const dlg = await openManager()
    await expect(dlg.getByText('· loaded')).toHaveCount(1)

    // Load
    // The row is the innermost div that holds both the Load and the Delete button.
    const dropRow = dlg.locator('div').filter({ has: page.getByRole('button', { name: `Delete ${drop.name}` }) }).last()
    await dropRow.getByRole('button', { name: 'Load', exact: true }).click()
    await expect.poll(() => storeState<string>(page, 'schedule.id')).toBe(drop.id)
    await expect.poll(async () => (await timerSchedule())?.id).toBe(drop.id)
    await expect(toast(`Loaded “${drop.name}”.`)).toBeVisible()

    // Delete, then Cancel: nothing happens.
    await dlg.getByRole('button', { name: `Delete ${keep.name}` }).click()
    const confirm = dialogOf(`Delete “${keep.name}”?`)
    await expect(confirm).toBeVisible()
    await confirm.getByRole('button', { name: 'Cancel' }).click()
    await expect(confirm).toBeHidden()
    expect(await saved(keep.id), 'Cancel deleted it').toBeTruthy()

    // Delete, then confirm: gone from the library and from the dialog, the loaded one stays.
    await dlg.getByRole('button', { name: `Delete ${keep.name}` }).click()
    await dialogOf(`Delete “${keep.name}”?`).getByRole('button', { name: 'Delete', exact: true }).click()
    await expect.poll(async () => !!(await saved(keep.id))).toBe(false)
    await expect(dlg.getByText(keep.name)).toHaveCount(0)
    expect((await timerScheduleSettled())?.id, 'deleting another schedule changed the loaded one').toBe(drop.id)

    // Done closes it; Esc closes it.
    await dlg.getByRole('button', { name: 'Done', exact: true }).click()
    await expect(dlg).toBeHidden()
    await openManager()
    await page.keyboard.press('Escape')
    await expect(dlg).toBeHidden()
  })

  test('the screen has the schedule and nothing of the timers’ own', async () => {
    await load(await makeSchedule('Only'))
    const screen = page.locator('[data-screen-label="Schedule"]')
    await expect(screen).toBeVisible()
    await expect(page.locator('header').getByRole('button', { name: 'Schedule', exact: true })).toBeVisible()
    for (const gone of ['Remote link', 'Compact', 'Pause', 'Reset', '+ New timer', 'Save template']) {
      await expect(screen.getByRole('button', { name: gone, exact: true }), gone).toHaveCount(0)
    }
    // Its timer is one choice in the header, not a column or a field of each session.
    await expect(timerButton()).toHaveText('Timer: Session timer ▾')
    await expect(screen.getByRole('columnheader')).toHaveText(['', 'Session', 'Time', 'Duration', 'Minister', 'Actions'])
    await expect(screen.getByRole('table').locator('select')).toHaveCount(0)
    // One Start for each session and none for a clock.
    await expect(screen.getByRole('button', { name: 'Start', exact: true })).toHaveCount(3)
    await expect(screen.locator('[data-app-timer]')).toHaveCount(0)
    await expect(screen.getByRole('tab')).toHaveCount(0)
    await expect(screen.getByRole('switch')).toHaveText(['Auto play', 'Use durations', 'Trigger once'])
    await openMenu()
    await expect(page.getByRole('menuitem', { name: 'Compact mode' })).toHaveCount(0)
    await expect(page.getByRole('menuitem', { name: 'Remote access link' })).toHaveCount(0)
    await page.keyboard.press('Escape')
  })
})

/* ============================================================ switches */

test.describe('the switches under the table', () => {
  test.describe.configure({ mode: 'serial' })

  test('the three switches and Dynamic adjustment reach the running schedule', async () => {
    for (const [label, key] of [
      ['Auto play', 'autoPlay'],
      ['Use durations', 'useDurations'],
      ['Trigger once', 'triggerOnce']
    ] as const) {
      const toggle = page.getByRole('switch', { name: label })
      const was = (await timerState())[key]
      await toggle.click()
      await expect.poll(async () => (await timerState())[key], label).toBe(!was)
      await expect(toggle).toHaveAttribute('aria-checked', String(!was))
      await toggle.click()
      await expect.poll(async () => (await timerState())[key], label).toBe(was)
    }
    await page.getByLabel('Dynamic adjustment').selectOption('shift')
    await expect.poll(async () => (await timerState()).overrunPolicy).toBe('shift')
    await page.getByLabel('Dynamic adjustment').selectOption('compress')
    await expect.poll(async () => (await timerState()).overrunPolicy).toBe('compress')
    await page.getByLabel('Dynamic adjustment').selectOption('none')
    await expect.poll(async () => (await timerState()).overrunPolicy).toBe('none')
  })
})

/* ============================================================== table */

test.describe('the schedule table', () => {
  test.describe.configure({ mode: 'serial' })

  test('a row starts with its button and with Enter, and shows what its timer reads', async () => {
    const sch = await makeSchedule('Start')
    await load(sch)
    await row('Start Praise').getByRole('button', { name: 'Start', exact: true }).click()
    await expect.poll(async () => (await timerState()).currentSessionId).toBe(sch.sessions[1].id)
    const state = await timerState()
    // A countdown to the session's end (session-times.ts), whatever the time of day the spec runs.
    expect(state.mode).toBe('countto')
    expect(state.running).toBe(true)
    expect(state.duration).toBe(1200)
    // Past the session's end at the hour the spec runs, it is already below zero.
    await expect(rowTime('Start Praise')).toHaveText(/^-?\d+:\d\d/)
    await expect(page.locator('[data-session-time]')).toHaveCount(1)

    await row('Start Sermon').focus()
    await page.keyboard.press('Enter')
    await expect.poll(async () => (await timerState()).currentSessionId).toBe(sch.sessions[2].id)
    expect((await timerState()).duration).toBe(2400)
    await expect(rowTime('Start Sermon')).toBeVisible()
    await expect(rowTime('Start Praise')).toHaveCount(0)
    // Paused, the row still has the time it stands at.
    await invoke(page, 'timer:pause')
    await expect(rowTime('Start Sermon')).toBeVisible()
  })

  test('a schedule runs on the timer its header names; None gives its sessions no time', async () => {
    const now = Date.now()
    const own: AppTimer = { id: 's129-own', name: 's129 Service clock', mode: 'countdown', duration: 900, targetTime: '10:00', allowOverrun: true, cues: [], createdAt: now, updatedAt: now }
    await invoke(page, 'timers:save', own)
    const sch = await makeSchedule('Timer')
    await load(sch)
    const chosen = async (): Promise<string | null | undefined> => (await saved(sch.id))?.timerId
    const choose = async (name: string): Promise<void> => {
      await timerButton().click()
      await page.getByRole('menuitemcheckbox', { name: new RegExp(`^${name}`) }).click()
    }

    // Nothing chosen is the Session timer. Each timer is offered, and None.
    await expect(timerButton()).toHaveText('Timer: Session timer ▾')
    await timerButton().click()
    await expect(page.getByRole('menuitemcheckbox')).toHaveText(['Session timer✓', 's129 Service clock', 'None'])
    await page.keyboard.press('Escape')

    // Every session runs on it, one after the other.
    await row('Timer Praise').getByRole('button', { name: 'Start', exact: true }).click()
    await expect.poll(onTimers).toEqual({ 'Session timer': 'Timer Praise' })
    await row('Timer Sermon').getByRole('button', { name: 'Start', exact: true }).click()
    await expect.poll(onTimers).toEqual({ 'Session timer': 'Timer Sermon' })

    // Another one chosen while a session runs: the session goes on there, and the first timer stops.
    await choose('s129 Service clock')
    await expect(timerButton()).toHaveText('Timer: s129 Service clock ▾')
    await expect.poll(chosen).toBe('s129-own')
    await expect.poll(onTimers).toEqual({ 's129 Service clock': 'Timer Sermon' })
    expect((await timerState()).timerId).toBe('s129-own')
    const running = (await clocks()).filter((t) => t.running).map((t) => t.name)
    expect(running, 'the timer the session was on went on').toEqual(['s129 Service clock'])
    await expect(rowTime('Timer Sermon')).toBeVisible()
    await row('Timer Welcome').getByRole('button', { name: 'Start', exact: true }).click()
    await expect.poll(onTimers).toEqual({ 's129 Service clock': 'Timer Welcome' })

    // On none: it is still the current session, with no time beside it.
    await choose('None')
    await expect(timerButton()).toHaveText('Timer: None ▾')
    await expect.poll(chosen).toBeNull()
    await expect.poll(onTimers).toEqual({})
    expect((await timerState()).currentSessionId).toBe(sch.sessions[0].id)
    await expect(rowTime('Timer Welcome')).toHaveCount(0)

    // Back on the Session timer, which is what nothing chosen means.
    await choose('Session timer')
    await expect.poll(chosen).toBeUndefined()
    await expect.poll(onTimers).toEqual({ 'Session timer': 'Timer Welcome' })

    // A timer that is deleted leaves its schedule without one, and the header says so.
    await choose('s129 Service clock')
    await expect.poll(chosen).toBe('s129-own')
    await invoke(page, 'timers:delete', 's129-own')
    await expect(timerButton()).toHaveText('Timer: Not available ▾')
    await row('Timer Praise').getByRole('button', { name: 'Start', exact: true }).click()
    await expect.poll(async () => (await timerState()).currentSessionId).toBe(sch.sessions[1].id)
    expect(await onTimers()).toEqual({})
  })

  test('the minister cell edits in place: Enter and clicking away save, Escape cancels, empty clears', async () => {
    const sch = await makeSchedule('Minister')
    await load(sch)
    const cell = (): Locator => row('Minister Welcome')

    await cell().getByRole('button', { name: 'Add minister' }).click()
    const input = page.getByLabel('Minister for Minister Welcome')
    await input.fill('Pastor Tunde')
    await input.press('Enter')
    await expect.poll(async () => (await savedSession(sch.id, 'Minister Welcome'))?.minister).toBe('Pastor Tunde')
    await expect(cell().getByRole('button', { name: 'Pastor Tunde' })).toBeVisible()

    // Click away (blur) saves.
    await cell().getByRole('button', { name: 'Pastor Tunde' }).click()
    await page.getByLabel('Minister for Minister Welcome').fill('Deaconess Bisi')
    await page.getByText('Minister Praise', { exact: true }).click()
    await expect.poll(async () => (await savedSession(sch.id, 'Minister Welcome'))?.minister).toBe('Deaconess Bisi')

    // Escape throws the edit away.
    await cell().getByRole('button', { name: 'Deaconess Bisi' }).click()
    await page.getByLabel('Minister for Minister Welcome').fill('Somebody else')
    await page.getByLabel('Minister for Minister Welcome').press('Escape')
    await expect(page.getByLabel('Minister for Minister Welcome')).toHaveCount(0)
    await expect(dialogOf(/./)).toHaveCount(0)
    await page.waitForTimeout(400)
    expect((await savedSession(sch.id, 'Minister Welcome'))?.minister).toBe('Deaconess Bisi')

    // Emptied: no minister.
    await cell().getByRole('button', { name: 'Deaconess Bisi' }).click()
    await page.getByLabel('Minister for Minister Welcome').fill('')
    await page.getByLabel('Minister for Minister Welcome').press('Enter')
    await expect.poll(async () => (await savedSession(sch.id, 'Minister Welcome'))?.minister ?? '').toBe('')
    await expect(cell().getByRole('button', { name: 'Add minister' })).toBeVisible()
  })

  test('the row × asks first; Cancel keeps the session and Delete removes it', async () => {
    const sch = await makeSchedule('Delete')
    await load(sch)
    await row('Delete Welcome').getByRole('button', { name: 'Delete Delete Welcome' }).click()
    const confirm = dialogOf('Delete “Delete Welcome”?')
    await expect(confirm).toBeVisible()
    await confirm.getByRole('button', { name: 'Cancel' }).click()
    await expect(confirm).toBeHidden()
    expect(await savedNames(sch.id)).toHaveLength(3)

    await row('Delete Welcome').getByRole('button', { name: 'Delete Delete Welcome' }).click()
    await dialogOf('Delete “Delete Welcome”?').getByRole('button', { name: 'Delete', exact: true }).click()
    await expect.poll(() => savedNames(sch.id)).toEqual(['Delete Praise', 'Delete Sermon'])
    await expect(row('Delete Welcome')).toHaveCount(0)
  })

  test('right-click gives Start, Edit, Duplicate, Move up, Move down and Delete', async () => {
    const sch = await makeSchedule('Menu')
    await load(sch)
    const names = (): Promise<string[]> => savedNames(sch.id)

    // The ends cannot move past themselves.
    await row('Menu Welcome').click({ button: 'right' })
    await expect(page.getByRole('menu').getByRole('menuitem', { name: 'Move up', exact: true })).toBeDisabled()
    await expect(page.getByRole('menu').getByRole('menuitem', { name: 'Move down', exact: true })).toBeEnabled()
    await page.keyboard.press('Escape')
    await row('Menu Sermon').click({ button: 'right' })
    await expect(page.getByRole('menu').getByRole('menuitem', { name: 'Move down', exact: true })).toBeDisabled()
    await page.keyboard.press('Escape')

    await row('Menu Praise').click({ button: 'right' })
    await page.getByRole('menu').getByRole('menuitem', { name: 'Move up', exact: true }).click()
    await expect.poll(names).toEqual(['Menu Praise', 'Menu Welcome', 'Menu Sermon'])

    await row('Menu Praise').click({ button: 'right' })
    await page.getByRole('menu').getByRole('menuitem', { name: 'Move down', exact: true }).click()
    await expect.poll(names).toEqual(['Menu Welcome', 'Menu Praise', 'Menu Sermon'])

    await row('Menu Welcome').click({ button: 'right' })
    await page.getByRole('menu').getByRole('menuitem', { name: 'Duplicate', exact: true }).click()
    await expect.poll(names).toEqual(['Menu Welcome', 'Menu Welcome (copy)', 'Menu Praise', 'Menu Sermon'])
    const copy = (await savedSession(sch.id, 'Menu Welcome (copy)'))!
    expect(copy.id).not.toBe(sch.sessions[0].id)
    expect(copy.duration).toBe(300)

    await row('Menu Welcome (copy)').click({ button: 'right' })
    await page.getByRole('menu').getByRole('menuitem', { name: 'Delete', exact: true }).click()
    await dialogOf('Delete “Menu Welcome (copy)”?').getByRole('button', { name: 'Delete', exact: true }).click()
    await expect.poll(names).toEqual(['Menu Welcome', 'Menu Praise', 'Menu Sermon'])

    await row('Menu Sermon').click({ button: 'right' })
    await page.getByRole('menu').getByRole('menuitem', { name: 'Start', exact: true }).click()
    await expect.poll(async () => (await timerState()).currentSessionId).toBe(sch.sessions[2].id)

    await row('Menu Praise').click({ button: 'right' })
    await page.getByRole('menu').getByRole('menuitem', { name: 'Edit', exact: true }).click()
    await expect(dialogOf('Edit session')).toBeVisible()
    await expect(field(dialogOf('Edit session'), 'Session')).toHaveValue('Menu Praise')
    await page.keyboard.press('Escape')
  })

  test('a row is dragged to a new place, and Alt+Up and Alt+Down move the focused row', async () => {
    const sch = await makeSchedule('Order')
    await load(sch)
    const names = (): Promise<string[]> => savedNames(sch.id)

    // Taken by its name: the middle of a row is its minister, which a click edits.
    await row('Order Sermon').getByText('Order Sermon', { exact: true }).dragTo(row('Order Welcome').getByText('Order Welcome', { exact: true }))
    await expect.poll(names).toEqual(['Order Sermon', 'Order Welcome', 'Order Praise'])

    await row('Order Praise').focus()
    await page.keyboard.press('Alt+ArrowUp')
    await expect.poll(names).toEqual(['Order Sermon', 'Order Praise', 'Order Welcome'])
    await row('Order Sermon').focus()
    await page.keyboard.press('Alt+ArrowDown')
    await expect.poll(names).toEqual(['Order Praise', 'Order Sermon', 'Order Welcome'])
    // The first row cannot go further up.
    await row('Order Praise').focus()
    await page.keyboard.press('Alt+ArrowUp')
    await page.waitForTimeout(300)
    expect(await names()).toEqual(['Order Praise', 'Order Sermon', 'Order Welcome'])
  })

  test('Reset triggers re-arms the slides and leaves the running session where it is', async () => {
    const item = await deck()
    const sch = await makeSchedule('Reset', { itemId: item.id, slide: 1 })
    await load(sch)
    await invoke(page, 'timer:set', { triggerOnce: true })
    const praise = sch.sessions[1]

    await row('Reset Praise').getByRole('button', { name: 'Start', exact: true }).click()
    await expect.poll(async () => (await savedSession(sch.id, 'Reset Praise'))?.triggered).toBe(true)
    expect((await programState()).content?.type, 'the trigger did not put its slide up').toBe('slide')
    await expect(row('Reset Praise').getByText('◈ trigger')).toHaveAttribute('title', /already fired/)
    await invoke(page, 'timer:pause')

    await page.getByRole('button', { name: 'Reset triggers' }).click()
    await expect(toast('Slide triggers re-armed.')).toBeVisible()
    await expect.poll(async () => (await savedSession(sch.id, 'Reset Praise'))?.triggered).toBe(false)
    await expect(row('Reset Praise').getByText('◈ trigger')).toHaveAttribute('title', 'Slide trigger armed')
    // The service goes on: the session is still the current one.
    const state = await timerState()
    expect(state.currentSessionId, 'Reset triggers stopped following the running session').toBe(praise.id)
    await expect(rowTime('Reset Praise')).toBeVisible()

    // And it is armed for real: starting the session again puts the slide up.
    await invoke(page, 'program:clear')
    await row('Reset Praise').getByRole('button', { name: 'Start', exact: true }).click()
    await expect.poll(async () => (await programState()).content?.type).toBe('slide')
  })

  test('with Trigger once off a fired trigger shows as armed again', async () => {
    const item = await deck()
    const sch = await makeSchedule('Once', { itemId: item.id, slide: 0 })
    await load(sch)
    await invoke(page, 'timer:set', { triggerOnce: true })
    await row('Once Praise').getByRole('button', { name: 'Start', exact: true }).click()
    await expect(row('Once Praise').getByText('◈ trigger')).toHaveAttribute('title', /already fired/)
    await invoke(page, 'timer:pause')

    await page.getByRole('switch', { name: 'Trigger once' }).click()
    await expect.poll(async () => (await timerState()).triggerOnce).toBe(false)
    await expect(row('Once Praise').getByText('◈ trigger')).toHaveAttribute('title', 'Slide trigger armed')
    await invoke(page, 'program:clear')
    await row('Once Praise').getByRole('button', { name: 'Start', exact: true }).click()
    await expect.poll(async () => (await programState()).content?.type, 'it should fire again').toBe('slide')
    await invoke(page, 'timer:set', { triggerOnce: true })
  })

  test('a new schedule is empty, and + Add session fills it', async () => {
    await openMenu()
    await page.getByRole('menuitem', { name: 'New schedule…', exact: true }).click()
    await prompt('New schedule', 'Schedule name', 's129 Empty', 'Create')
    await expect(page.getByText('No sessions yet')).toBeVisible()
    await expect.poll(async () => (await snapshot()).schedules.find((s) => s.name === 's129 Empty')?.sessions.length).toBe(0)
    const empty = (await snapshot()).schedules.find((s) => s.name === 's129 Empty')!

    await page.getByRole('button', { name: '+ Add session' }).click()
    const dlg = dialogOf('Add session')
    await expect(dlg).toBeVisible()
    await field(dlg, 'Session').fill('Opening prayer')
    await dlg.getByRole('button', { name: 'Add session', exact: true }).click()
    await expect(dlg).toBeHidden()
    await expect.poll(() => savedNames(empty.id)).toEqual(['Opening prayer'])
    await expect(page.getByText('No sessions yet')).toHaveCount(0)

    // Pressed again, it adds another at the end.
    await page.getByRole('button', { name: '+ Add session' }).click()
    await field(dialogOf('Add session'), 'Session').fill('Closing prayer')
    await dialogOf('Add session').getByRole('button', { name: 'Add session', exact: true }).click()
    await expect.poll(() => savedNames(empty.id)).toEqual(['Opening prayer', 'Closing prayer'])
  })
})

/* ============================================================== dialog */

test.describe('the session dialog', () => {
  test.describe.configure({ mode: 'serial' })

  test('a new session takes every field, and is saved with Ctrl+Enter', async () => {
    const item = await deck()
    const sch = await makeSchedule('New')
    await load(sch)
    await page.getByRole('button', { name: '+ Add session' }).click()
    const dlg = dialogOf('Add session')
    await expect(dlg).toBeVisible()

    // Nothing to save without a name: the button is off, and the shortcut says why.
    await expect(dlg.getByRole('button', { name: 'Add session', exact: true })).toBeDisabled()
    await field(dlg, 'Session').press('ControlOrMeta+Enter')
    await expect(dlg.getByText('Give the session a name.')).toBeVisible()
    await expect(dlg).toBeVisible()
    expect(await savedNames(sch.id)).toHaveLength(3)

    await field(dlg, 'Session').fill('Thanksgiving')
    // The type is read from the name until one is chosen.
    await expect(field(dlg, 'Type').locator('option[value=""]')).toHaveText('Automatic (Songs)')
    await field(dlg, 'Type').selectOption('welcome')
    await field(dlg, 'Start time').fill('10:15')
    await expect(dlg.getByText(/^10:15/)).toBeVisible()
    await field(dlg, 'Duration (minutes)').fill('0')
    await field(dlg, 'Session').press('ControlOrMeta+Enter')
    await expect(dlg.getByText('At least one minute.')).toBeVisible()
    await field(dlg, 'Duration (minutes)').fill('12')
    // The timer is the schedule's, so a session has none to choose.
    await expect(field(dlg, 'Timer')).toHaveCount(0)
    await field(dlg, 'Minister').fill('Elder Sade')
    await field(dlg, 'Notes').fill('Collect the envelopes first')
    await pick(dlg, 'Trigger presentation', item.id)
    await pick(dlg, 'Trigger slide', '2')

    await field(dlg, 'Notes').press('ControlOrMeta+Enter')
    await expect(dlg).toBeHidden()
    await expect.poll(() => savedNames(sch.id)).toEqual(['New Welcome', 'New Praise', 'New Sermon', 'Thanksgiving'])
    const made = (await savedSession(sch.id, 'Thanksgiving'))!
    expect(made).toMatchObject({
      kind: 'welcome',
      start: '10:15',
      duration: 720,
      minister: 'Elder Sade',
      notes: 'Collect the envelopes first',
      triggerItemId: item.id,
      triggerSlideIndex: 2,
      triggered: false
    })
    expect(made.autoLive, 'an untouched Auto live should stay on the church setting').toBeUndefined()
    await expect(row('Thanksgiving')).toBeVisible()

    // Started from its row, the trigger puts its slide on air.
    await row('Thanksgiving').getByRole('button', { name: 'Start', exact: true }).click()
    await expect.poll(async () => (await programState()).content?.type).toBe('slide')
    expect(((await programState()).content as { slideIndex: number }).slideIndex).toBe(2)
  })

  test('Auto live: following the setting shows what the item takes of it, one is taken out or added, Nothing and Use the setting go back', async () => {
    const original = (await settings()).bible.general.autoLiveKinds
    await invoke(page, 'settings:patch', { bible: { general: { autoLiveKinds: ['verse', 'point'] } } })
    const sch = await makeSchedule('Auto')
    await load(sch)
    const dlg = dialogOf('Edit session')
    const pill = (name: string): Locator => dlg.getByRole('button', { name, exact: true })
    const edit = (): Promise<void> => row('Auto Praise').getByRole('button', { name: 'Edit', exact: true }).click()
    const pressed = async (name: string, on: boolean): Promise<void> => {
      await expect(pill(name), name).toHaveAttribute('aria-pressed', String(on))
    }

    await edit()
    await pressed('Use the setting', true)
    // A singing item has its slides, and holds verses and notes back over them.
    await pressed('Slides', true)
    await pressed('Verses', false)
    await pressed('Points', false)
    await pressed('Quotes', false)

    await pill('Verses').click()
    await pressed('Use the setting', false)
    await pressed('Verses', true)
    await pressed('Slides', true)
    await pill('Slides').click()
    await pressed('Slides', false)
    await pill('Quotes').click()
    await pressed('Quotes', true)
    await dlg.getByRole('button', { name: 'Save session' }).click()
    await expect.poll(async () => (await savedSession(sch.id, 'Auto Praise'))?.autoLive).toEqual(['verse', 'quote'])

    await edit()
    await pressed('Use the setting', false)
    await pressed('Verses', true)
    await pressed('Quotes', true)
    await pressed('Slides', false)
    await pill('Verses').click()
    await pressed('Verses', false)
    await pill('Nothing').click()
    await pressed('Nothing', true)
    await pressed('Quotes', false)
    await expect(dlg.getByText('Nothing goes live automatically')).toBeVisible()
    await dlg.getByRole('button', { name: 'Save session' }).click()
    await expect.poll(async () => (await savedSession(sch.id, 'Auto Praise'))?.autoLive).toEqual([])
    await expect(row('Auto Praise').getByText('Nothing auto')).toBeVisible()

    await edit()
    await pill('Use the setting').click()
    await pressed('Use the setting', true)
    await pressed('Slides', true)
    await dlg.getByRole('button', { name: 'Save session' }).click()
    await expect.poll(async () => (await savedSession(sch.id, 'Auto Praise'))?.autoLive).toBeUndefined()
    await expect(row('Auto Praise').getByText('Nothing auto')).toHaveCount(0)
    await invoke(page, 'settings:patch', { bible: { general: { autoLiveKinds: original } } })
  })

  test('Cancel, × and Esc close the dialog and leave the session as it was', async () => {
    const sch = await makeSchedule('Cancel')
    await load(sch)
    const before = JSON.stringify(await savedSession(sch.id, 'Cancel Sermon'))

    for (const how of ['Cancel', '×', 'Esc'] as const) {
      await row('Cancel Sermon').getByRole('button', { name: 'Edit', exact: true }).click()
      const dlg = dialogOf('Edit session')
      await field(dlg, 'Session').fill('Changed by ' + how)
      await field(dlg, 'Minister').fill('Changed minister')
      await field(dlg, 'Duration (minutes)').fill('5')
      if (how === 'Cancel') await dlg.getByRole('button', { name: 'Cancel', exact: true }).click()
      else if (how === '×') await dlg.getByTitle('Close').click()
      else await page.keyboard.press('Escape')
      await expect(dlg).toBeHidden()
    }
    await page.waitForTimeout(400)
    expect(JSON.stringify(await savedSession(sch.id, 'Cancel Sermon'))).toBe(before)
    expect(await savedNames(sch.id)).toEqual(['Cancel Welcome', 'Cancel Praise', 'Cancel Sermon'])
    // And the dialog starts again from the saved session, not from what was typed.
    await row('Cancel Sermon').getByRole('button', { name: 'Edit', exact: true }).click()
    await expect(field(dialogOf('Edit session'), 'Session')).toHaveValue('Cancel Sermon')
    await expect(field(dialogOf('Edit session'), 'Minister')).toHaveValue('Pastor Ade')
    await page.keyboard.press('Escape')
  })

  test('one list links a session to a playlist or a presentation, and its trigger stays', async () => {
    const item = await deck()
    const sch = await makeSchedule('Linked', { itemId: item.id, slide: 1 })
    await load(sch)
    await expect(row('Linked Praise').getByText('◈ trigger')).toBeVisible()

    await row('Linked Praise').getByRole('button', { name: 'Edit', exact: true }).click()
    const dlg = dialogOf('Edit session')
    const link = chooser(dlg, 'Presentation or playlist')
    await expect(link).toHaveText('None')
    await expect(dlg.getByText('No slides are followed')).toBeVisible()
    for (const gone of ['Songs', 'Service item']) await expect(chooser(dlg, gone), `${gone} is still asked`).toHaveCount(0)
    await expect(chooser(dlg, 'Trigger presentation')).toHaveAttribute('data-value', item.id)

    await pick(dlg, 'Presentation or playlist', 'playlist:s129-playlist')
    await expect(dlg.getByText('Auto follows it as it is sung or spoken')).toBeVisible()
    await expect(chooser(dlg, 'Trigger presentation'), 'linking a playlist took the trigger off').toHaveAttribute('data-value', item.id)
    await dlg.getByRole('button', { name: 'Save session' }).click()
    await expect(dlg).toBeHidden()
    await expect
      .poll(async () => savedSession(sch.id, 'Linked Praise'))
      .toMatchObject({ playlistId: 's129-playlist', presentationId: null, triggerItemId: item.id, triggerSlideIndex: 1 })
    await expect(row('Linked Praise').getByText('◈ trigger')).toBeVisible()

    // A presentation chosen in the same list takes the playlist's place.
    await row('Linked Praise').getByRole('button', { name: 'Edit', exact: true }).click()
    await expect(link).toHaveAttribute('data-value', 'playlist:s129-playlist')
    await pick(dlg, 'Presentation or playlist', `item:${item.id}`)
    await expect(link).toHaveText(item.name)
    await dlg.getByRole('button', { name: 'Save session' }).click()
    await expect
      .poll(async () => savedSession(sch.id, 'Linked Praise'))
      .toMatchObject({ playlistId: null, presentationId: item.id, triggerItemId: item.id })

    // Started, its trigger goes up.
    await invoke(page, 'program:clear')
    await row('Linked Praise').getByRole('button', { name: 'Start', exact: true }).click()
    await expect.poll(async () => (await programState()).content).toMatchObject({ type: 'slide', itemId: item.id, slideIndex: 1 })
  })

  test('None takes the link off, and No trigger the trigger', async () => {
    const item = await deck()
    const sch = await makeSchedule('Unlinked', { itemId: item.id, slide: 2 })
    sch.sessions[1] = { ...sch.sessions[1]!, playlistId: 's129-playlist' }
    await load(sch)
    await row('Unlinked Praise').getByRole('button', { name: 'Edit', exact: true }).click()
    const dlg = dialogOf('Edit session')
    await pick(dlg, 'Presentation or playlist', '')
    await expect(chooser(dlg, 'Presentation or playlist')).toHaveText('None')
    await pick(dlg, 'Trigger presentation', '')
    await expect(chooser(dlg, 'Trigger presentation')).toHaveText('No trigger')
    await expect(chooser(dlg, 'Trigger slide')).toBeDisabled()
    await dlg.getByRole('button', { name: 'Save session' }).click()
    await expect
      .poll(async () => savedSession(sch.id, 'Unlinked Praise'))
      .toMatchObject({ playlistId: null, presentationId: null, triggerItemId: null, triggerSlideIndex: null })
    await expect(row('Unlinked Praise').getByText('◈ trigger')).toHaveCount(0)

    // Started, it puts nothing up of its own.
    await invoke(page, 'program:clear')
    await row('Unlinked Praise').getByRole('button', { name: 'Start', exact: true }).click()
    await expect.poll(async () => (await timerState()).currentSessionId).toBe(sch.sessions[1]!.id)
    await page.waitForTimeout(600)
    expect((await programState()).content, 'a trigger taken off went live').toBeNull()
  })
})

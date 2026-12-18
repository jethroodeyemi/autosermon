/**
 * The Timer screen, every control clicked.
 *
 * The specs before this one drove the timer over IPC (`timer:start`,
 * `timer:startSession`, `timer:resetTriggers`) and set sessions through the
 * store. They never pressed the buttons, so three things went wrong where
 * only a click goes:
 *
 *   - "Save template" loaded the copy into the timer. Its sessions are all
 *     new, so the session that was running was dropped ("No session
 *     running") for the rest of the service.
 *   - "Reset triggers" also stopped following the running session, and said
 *     the triggers were re-armed even when they were not.
 *   - Choosing a Songs list in the session dialog hides the Trigger fields,
 *     but the old trigger was still saved, still fired, and could not be
 *     removed without first clearing the list.
 *
 * Everything else here pins what each control does: the observable effect is
 * read from the timer (`timer:state`), the library (`library:snapshot`), the
 * store, settings or the program output, never from the control's own look.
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
import type { ProgramState, Schedule, ServiceItem, Session, Settings, TimerState } from '../../src/shared/types'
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
  await invoke(page, 'timer:hide', false).catch(() => undefined)
  await invoke(page, 'program:clear').catch(() => undefined)
  // A dialog or menu left open by a failed assertion must not hold the next test.
  await page.keyboard.press('Escape')
})

/* ------------------------------------------------------------- shortcuts */

const timerState = (): Promise<TimerState> => invoke<TimerState>(page, 'timer:state')
/** The length the fields hold: on the clock once Reset is pressed (8 Oct). */
const stagedDuration = async (): Promise<number> =>
  (await storeState<number | undefined>(page, 'timerDraft.duration')) ?? (await timerState()).duration
const reset = (): Promise<void> => page.getByRole('button', { name: 'Reset', exact: true }).click()
/**
 * The schedule the timer itself holds, from the file it keeps (written 400ms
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

/** Loads a schedule the way the screen does: saved, kept by the store, given to the timer. */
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
const dialogOf = (name: string | RegExp): Locator => page.getByRole('dialog', { name })
const toast = (text: string | RegExp): Locator => page.getByRole('status').filter({ hasText: text })

/** The labelled input, select or textarea of a form field in the session dialog. */
const field = (dlg: Locator, label: string): Locator =>
  dlg
    .locator('label')
    .filter({ has: page.locator('span', { hasText: new RegExp(`^${label.replace(/[()]/g, '\\$&')}$`) }) })
    .locator('input, select, textarea, [role="combobox"]')
/** Picks a value in one of the session editor's searchable lists (SearchSelect). */
const pick = async (dlg: Locator, label: string, value: string): Promise<void> => {
  await field(dlg, label).click()
  await page.locator(`[role="listbox"][aria-label="${label}"] [role="option"][data-value="${value}"]`).click()
}

/** Opens the Load schedule menu (its top level). */
async function openMenu(): Promise<void> {
  await page.getByRole('button', { name: /Load schedule/ }).first().click()
  await expect(page.getByRole('menu').first()).toBeVisible()
}

async function openLoadSubmenu(): Promise<void> {
  await openMenu()
  await page.getByRole('menuitem', { name: 'Load schedule' }).hover()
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

  test('the Load schedule menu ticks the loaded schedule, and picking another loads it', async () => {
    const a = await makeSchedule('Menu A')
    const b = await makeSchedule('Menu B')
    await invoke(page, 'library:saveSchedule', b)
    await load(a)

    await openLoadSubmenu()
    // The loaded one carries a tick; the other does not.
    await expect(page.getByRole('menuitemcheckbox', { name: a.name + ' ✓', exact: true })).toBeVisible()
    await expect(page.getByRole('menuitemcheckbox', { name: b.name, exact: true })).toBeVisible()
    // The three ways in beside them.
    for (const entry of ['Start new schedule…', 'From file…', 'From image (AI)', 'From network…', 'Manage schedules…']) {
      await expect(page.getByRole('menuitem', { name: entry })).toBeVisible()
    }
    await page.getByRole('menuitemcheckbox', { name: b.name, exact: true }).click()

    await expect.poll(() => storeState<string>(page, 'schedule.id')).toBe(b.id)
    await expect.poll(async () => (await timerSchedule())?.id).toBe(b.id)
    await expect(page.getByRole('button', { name: b.name, exact: true })).toBeVisible()
    await expect(row('Menu B Sermon')).toBeVisible()
  })

  test('Build one from a playlist adds an "(songs)" schedule and keeps the one that was loaded', async () => {
    const loaded = await makeSchedule('Playlist base')
    await load(loaded)
    await openLoadSubmenu()
    await page.getByRole('menuitem', { name: 'Build one from a playlist' }).hover()
    await page.getByRole('menuitem', { name: 's129 Songs set' }).click()

    await expect.poll(async () => (await snapshot()).schedules.find((s) => s.name === 's129 Songs set (songs)')?.sessions.length).toBe(2)
    await expect(toast(/Built 2 sessions/)).toBeVisible()
    expect((await saved(loaded.id))?.sessions.length, 'the schedule that was loaded was overwritten').toBe(3)
    await expect(page.getByRole('button', { name: 's129 Songs set (songs)', exact: true })).toBeVisible()
  })

  test('Save template makes a copy in the library and leaves the running session running', async () => {
    const sch = await makeSchedule('Template')
    await load(sch)
    const praise = sch.sessions[1]
    await row('Template Praise').getByRole('button', { name: 'Start', exact: true }).click()
    await expect.poll(async () => (await timerState()).currentSessionId).toBe(praise.id)
    await expect(page.getByText('Template Praise', { exact: true }).first()).toBeVisible()

    // The header button.
    await page.getByRole('button', { name: 'Save template', exact: true }).click()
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
    await expect(page.getByText('No session running')).toHaveCount(0)

    // The menu entry and the Schedules dialog's button go the same way.
    await openMenu()
    await page.getByRole('menuitem', { name: 'Save as template' }).click()
    await prompt('Save schedule template', 'Template name', 's129 Template two', 'Save template')
    await expect.poll(async () => (await snapshot()).schedules.some((s) => s.name === 's129 Template two')).toBe(true)
    expect((await timerState()).currentSessionId).toBe(praise.id)

    await page.getByRole('button', { name: 'Schedules', exact: true }).click()
    const dlg = dialogOf('Schedules')
    await expect(dlg).toBeVisible()
    await dlg.getByRole('button', { name: 'Save current as template' }).click()
    await prompt('Save schedule template', 'Template name', 's129 Template three', 'Save template')
    await expect.poll(async () => (await snapshot()).schedules.some((s) => s.name === 's129 Template three')).toBe(true)
    expect((await timerState()).currentSessionId).toBe(praise.id)
    expect((await timerScheduleSettled())?.id).toBe(sch.id)
    // The new templates are listed in the dialog that is still open.
    await expect(dlg.getByText('s129 Template three')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(dlg).toBeHidden()
  })

  test('the schedule name and the menu both rename the loaded schedule', async () => {
    const sch = await makeSchedule('Rename')
    await load(sch)
    await openMenu()
    await page.getByRole('menuitem', { name: 'Rename schedule…' }).click()
    await expect(dialogOf('Rename schedule').getByLabel('Schedule name')).toHaveValue(sch.name)
    await prompt('Rename schedule', 'Schedule name', 's129 Renamed by menu', 'Rename')
    await expect.poll(async () => (await saved(sch.id))?.name).toBe('s129 Renamed by menu')
    await expect(page.getByRole('button', { name: 's129 Renamed by menu', exact: true })).toBeVisible()
    await expect.poll(async () => (await timerSchedule())?.name).toBe('s129 Renamed by menu')
  })

  test('Schedules opens the list from the menu; Load loads, Delete asks first, Done and Esc close', async () => {
    const keep = await makeSchedule('Dialog keep')
    const drop = await makeSchedule('Dialog drop')
    await invoke(page, 'library:saveSchedule', drop)
    await load(keep)

    await openMenu()
    await page.getByRole('menuitem', { name: 'Schedules…' }).click()
    const dlg = dialogOf('Schedules')
    await expect(dlg).toBeVisible()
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
    await page.getByRole('button', { name: 'Schedules', exact: true }).click()
    await expect(dlg).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(dlg).toBeHidden()
  })

  test('Remote link starts the server and puts the /remote address on the clipboard', async () => {
    await invoke(page, 'settings:patch', { network: { port: 20181 } })
    await invoke(page, 'server:stop').catch(() => undefined)
    await invoke(page, 'system:clipboardWrite', 'nothing yet')

    await page.getByRole('button', { name: 'Remote link', exact: true }).click()
    await expect.poll(async () => (await invoke<{ running: boolean }>(page, 'server:status')).running).toBe(true)
    await expect.poll(() => invoke<string>(page, 'system:clipboardRead')).toMatch(/^https?:\/\/.+:20181\/remote\/?$/)
    await expect(toast(/Remote link copied/)).toBeVisible()

    // The menu entry does the same.
    await invoke(page, 'system:clipboardWrite', 'nothing yet')
    await openMenu()
    await page.getByRole('menuitem', { name: 'Remote access link' }).click()
    await expect.poll(() => invoke<string>(page, 'system:clipboardRead')).toMatch(/:20181\/remote\/?$/)
    await invoke(page, 'server:stop')
  })

  test('Compact shows the clock alone; Exit compact, Esc and the menu leave it', async () => {
    const sch = await makeSchedule('Compact')
    await load(sch)
    await row('Compact Welcome').getByRole('button', { name: 'Start', exact: true }).click()
    await expect.poll(async () => (await timerState()).currentSessionId).toBe(sch.sessions[0].id)

    await page.getByRole('button', { name: 'Compact', exact: true }).click()
    const exit = page.getByRole('button', { name: 'Exit compact' })
    await expect(exit).toBeVisible()
    await expect(page.getByText('Compact Welcome', { exact: true })).toBeVisible()
    await expect(page.getByText(/^Next · Compact Praise/)).toBeVisible()
    await expect(page.getByRole('button', { name: 'Load schedule ▾' })).toHaveCount(0)

    await exit.click()
    await expect(page.getByRole('button', { name: 'Compact', exact: true })).toBeVisible()

    await page.getByRole('button', { name: 'Compact', exact: true }).click()
    await expect(exit).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(exit).toBeHidden()
    await expect(page.getByRole('button', { name: 'Compact', exact: true })).toBeVisible()

    // The menu has it both ways.
    await openMenu()
    await page.getByRole('menuitem', { name: 'Compact mode' }).click()
    await expect(exit).toBeVisible()
    await exit.click()
    await expect(exit).toBeHidden()
  })
})

/* ============================================================== clock */

test.describe('the clock and its buttons', () => {
  test.describe.configure({ mode: 'serial' })

  // A session run above leaves the clock counting to its end: back to a plain countdown, as an operator would.
  test.beforeAll(async () => {
    await invoke(page, 'timer:pause')
    await invoke(page, 'timer:set', { mode: 'countdown', duration: 300 })
  })

  test('the mode tabs switch between a countdown and a countdown to a time', async () => {
    await expect(page.getByRole('tab', { name: 'Countdown', exact: true })).toHaveAttribute('aria-selected', 'true')
    await page.getByRole('tab', { name: 'Countdown to time' }).click()
    await expect(page.getByLabel('Target time')).toBeVisible()
    await expect(page.getByLabel('Minutes', { exact: true })).toHaveCount(0)

    // The new type and time reach the clock with Reset.
    await page.getByLabel('Target time').fill('21:30')
    expect((await timerState()).mode).toBe('countdown')
    await reset()
    await expect.poll(async () => (await timerState()).mode).toBe('countto')
    expect((await timerState()).targetTime).toBe('21:30')

    await page.getByRole('tab', { name: 'Countdown', exact: true }).click()
    await expect(page.getByLabel('Minutes', { exact: true })).toBeVisible()
    await reset()
    await expect.poll(async () => (await timerState()).mode).toBe('countdown')
  })

  test('Hours, Minutes and Seconds set the length, put on the clock by Reset; the arrows nudge, Shift by ten', async () => {
    const hours = page.getByLabel('Hours', { exact: true })
    const minutes = page.getByLabel('Minutes', { exact: true })
    const seconds = page.getByLabel('Seconds', { exact: true })
    await hours.fill('0')
    await minutes.fill('7')
    await seconds.fill('30')
    await expect.poll(stagedDuration).toBe(450)

    await seconds.press('ArrowUp')
    await expect.poll(stagedDuration).toBe(451)
    await seconds.press('Shift+ArrowUp')
    await expect.poll(stagedDuration).toBe(461)
    await seconds.press('ArrowDown')
    await expect.poll(stagedDuration).toBe(460)
    await seconds.press('Shift+ArrowDown')
    await expect.poll(stagedDuration).toBe(450)
    await minutes.press('ArrowUp')
    await expect.poll(stagedDuration).toBe(510)
    await hours.press('Shift+ArrowUp')
    await expect.poll(stagedDuration).toBe(10 * 3600 + 510)
    // Not below nothing.
    await hours.fill('0')
    await minutes.fill('0')
    await seconds.fill('0')
    await seconds.press('ArrowDown')
    await expect.poll(stagedDuration).toBe(0)
    // And only digits are taken.
    await minutes.fill('1a2')
    await expect(minutes).toHaveValue('12')
    await expect.poll(stagedDuration).toBe(720)
    await reset()
    await expect.poll(async () => (await timerState()).duration).toBe(720)
    expect(await storeState(page, 'timerDraft')).toBeNull()
  })

  test('Start runs it and becomes Pause; Reset rewinds; Hide and Show switch the audience display', async () => {
    await page.getByLabel('Hours', { exact: true }).fill('0')
    await page.getByLabel('Minutes', { exact: true }).fill('2')
    await page.getByLabel('Seconds', { exact: true }).fill('0')
    await reset()
    await expect.poll(async () => (await timerState()).duration).toBe(120)

    await page.getByRole('button', { name: 'Start', exact: true }).first().click()
    await expect.poll(async () => (await timerState()).running).toBe(true)
    await expect(page.getByText('Running · visible on display')).toBeVisible()
    await page.waitForTimeout(1500)
    await page.getByRole('button', { name: 'Pause', exact: true }).click()
    await expect.poll(async () => (await timerState()).running).toBe(false)
    const paused = await timerState()
    expect(paused.remaining, 'the clock did not count').toBeLessThan(120)
    await expect(page.getByRole('button', { name: 'Start', exact: true }).first()).toBeVisible()

    await page.getByRole('button', { name: 'Reset', exact: true }).click()
    await expect.poll(async () => (await timerState()).remaining).toBe(120)
    expect((await timerState()).running).toBe(false)

    await page.getByRole('button', { name: 'Hide from display' }).click()
    await expect.poll(async () => (await timerState()).hidden).toBe(true)
    await expect(page.getByText('Hidden from audience display')).toBeVisible()
    await page.getByRole('button', { name: 'Show on display' }).click()
    await expect.poll(async () => (await timerState()).hidden).toBe(false)
    await expect(page.getByRole('button', { name: 'Hide from display' })).toBeVisible()
  })

  test('the divider between the controls and the clock is dragged and the size is kept', async () => {
    const handle = page.locator('[data-panel-group="timer"] > [role="separator"]')
    const controls = page.locator('[data-panel-group="timer"] > [data-panel="controls"]')
    const before = (await controls.boundingBox())!.width
    const box = (await handle.boundingBox())!
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    await page.mouse.down()
    await page.mouse.move(box.x + box.width / 2 + 90, box.y + box.height / 2, { steps: 6 })
    await page.mouse.up()
    const after = (await controls.boundingBox())!.width
    expect(after, 'the controls panel did not follow the drag').toBeGreaterThan(before + 40)
    await expect.poll(async () => (await settings()).panels?.timer?.[0] ?? 0, { timeout: 10_000 }).toBeGreaterThan(before + 40)
  })

  test('the four switches and Dynamic adjustment reach the timer, Trigger once included', async () => {
    for (const [label, key] of [
      ['Auto play', 'autoPlay'],
      ['Allow overrun', 'allowOverrun'],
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

  test('a row starts with its button and with Enter, and the screen follows', async () => {
    const sch = await makeSchedule('Start')
    await load(sch)
    await row('Start Praise').getByRole('button', { name: 'Start', exact: true }).click()
    await expect.poll(async () => (await timerState()).currentSessionId).toBe(sch.sessions[1].id)
    const state = await timerState()
    // A countdown to the session's end (session-times.ts), whatever the time of day the spec runs.
    expect(state.mode).toBe('countto')
    expect(state.running).toBe(true)
    expect(state.duration).toBe(1200)
    await expect(page.getByText('Running · visible on display')).toBeVisible()

    await row('Start Sermon').focus()
    await page.keyboard.press('Enter')
    await expect.poll(async () => (await timerState()).currentSessionId).toBe(sch.sessions[2].id)
    expect((await timerState()).duration).toBe(2400)
    await expect(page.getByText('Current', { exact: true }).locator('..')).toContainText('Start Sermon')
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

    await row('Order Sermon').dragTo(row('Order Welcome'))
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
    await expect(page.getByText('No session running')).toHaveCount(0)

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

  test('an empty schedule offers + Add session and From a playlist', async () => {
    await openLoadSubmenu()
    await page.getByRole('menuitem', { name: 'Start new schedule…' }).click()
    await prompt('New schedule', 'Schedule name', 's129 Empty', 'Create')
    await expect(page.getByText('No sessions yet')).toBeVisible()
    await expect.poll(async () => (await snapshot()).schedules.find((s) => s.name === 's129 Empty')?.sessions.length).toBe(0)
    const empty = (await snapshot()).schedules.find((s) => s.name === 's129 Empty')!

    // From a playlist: builds a separate schedule; the empty one stays empty.
    await page.getByRole('button', { name: 'From a playlist ▾' }).click()
    await page.getByRole('menuitem', { name: 's129 Songs set' }).click()
    await expect.poll(async () => (await snapshot()).schedules.some((s) => s.name === 's129 Songs set (songs)')).toBe(true)
    expect((await saved(empty.id))?.sessions.length).toBe(0)

    // + Add session in the empty state, on the schedule just built? It has sessions now: load the empty one again.
    await openLoadSubmenu()
    await page.getByRole('menuitemcheckbox', { name: 's129 Empty', exact: true }).click()
    await expect(page.getByText('No sessions yet')).toBeVisible()
    await page.getByRole('button', { name: '+ Add session' }).first().click()
    const dlg = dialogOf('Add session')
    await expect(dlg).toBeVisible()
    await field(dlg, 'Session').fill('Opening prayer')
    await dlg.getByRole('button', { name: 'Add session', exact: true }).click()
    await expect(dlg).toBeHidden()
    await expect.poll(() => savedNames(empty.id)).toEqual(['Opening prayer'])
    await expect(page.getByText('No sessions yet')).toHaveCount(0)

    // The button under the table adds another at the end.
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
    await expect(field(dlg, 'Type').locator('option[value=""]')).toHaveText(/From the name/)
    await field(dlg, 'Type').selectOption('offering')
    await field(dlg, 'Start time').fill('10:15')
    await expect(dlg.getByText(/^10:15/)).toBeVisible()
    await field(dlg, 'Duration (minutes)').fill('0')
    await field(dlg, 'Session').press('ControlOrMeta+Enter')
    await expect(dlg.getByText('At least one minute.')).toBeVisible()
    await field(dlg, 'Duration (minutes)').fill('12')
    await field(dlg, 'Minister').fill('Elder Sade')
    await field(dlg, 'Notes').fill('Collect the envelopes first')
    await pick(dlg, 'Service item', item.id)
    await pick(dlg, 'Slide', '2')

    await field(dlg, 'Notes').press('ControlOrMeta+Enter')
    await expect(dlg).toBeHidden()
    await expect.poll(() => savedNames(sch.id)).toEqual(['New Welcome', 'New Praise', 'New Sermon', 'Thanksgiving'])
    const made = (await savedSession(sch.id, 'Thanksgiving'))!
    expect(made).toMatchObject({
      kind: 'offering',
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
    await invoke(page, 'settings:patch', { bible: { general: { autoLiveKinds: ['song', 'verse', 'point'] } } })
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
    // A singing item takes the church's songs and holds verses and notes back over them.
    await pressed('Songs', true)
    await pressed('Verses', false)
    await pressed('Points', false)
    await pressed('Quotes', false)

    await pill('Verses').click()
    await pressed('Use the setting', false)
    await pressed('Verses', true)
    await pressed('Songs', true)
    await pill('Songs').click()
    await pressed('Songs', false)
    await pill('Quotes').click()
    await pressed('Quotes', true)
    await dlg.getByRole('button', { name: 'Save session' }).click()
    await expect.poll(async () => (await savedSession(sch.id, 'Auto Praise'))?.autoLive).toEqual(['verse', 'quote'])

    await edit()
    await pressed('Use the setting', false)
    await pressed('Verses', true)
    await pressed('Quotes', true)
    await pressed('Songs', false)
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
    await pressed('Songs', true)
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

  test('choosing a Songs list hides the trigger, and the old trigger is not saved with it', async () => {
    const item = await deck()
    const sch = await makeSchedule('Songs', { itemId: item.id, slide: 1 })
    await load(sch)
    const praise = sch.sessions[1]
    await expect(row('Songs Praise').getByText('◈ trigger')).toBeVisible()

    await row('Songs Praise').getByRole('button', { name: 'Edit', exact: true }).click()
    const dlg = dialogOf('Edit session')
    await expect(field(dlg, 'Service item')).toHaveAttribute('data-value', item.id)
    await pick(dlg, 'Songs', 's129-playlist')
    await expect(field(dlg, 'Service item')).toHaveCount(0)
    await dlg.getByRole('button', { name: 'Save session' }).click()
    await expect(dlg).toBeHidden()

    await expect.poll(async () => (await savedSession(sch.id, 'Songs Praise'))?.playlistId).toBe('s129-playlist')
    const after = (await savedSession(sch.id, 'Songs Praise'))!
    expect(after.triggerItemId, 'a trigger nobody can see was kept').toBeNull()
    expect(after.triggerSlideIndex ?? null).toBeNull()
    await expect(row('Songs Praise').getByText('◈ trigger')).toHaveCount(0)

    // Started, it puts nothing up of its own.
    await invoke(page, 'program:clear')
    await row('Songs Praise').getByRole('button', { name: 'Start', exact: true }).click()
    await expect.poll(async () => (await timerState()).currentSessionId).toBe(praise.id)
    await page.waitForTimeout(600)
    expect((await programState()).content, 'a hidden trigger went live').toBeNull()
  })

  test('the Songs list can be set back, and the trigger fields come back empty', async () => {
    const sch = await makeSchedule('Back')
    await load(sch)
    await row('Back Praise').getByRole('button', { name: 'Edit', exact: true }).click()
    const dlg = dialogOf('Edit session')
    await pick(dlg, 'Songs', 's129-playlist')
    await dlg.getByRole('button', { name: 'Save session' }).click()
    await expect.poll(async () => (await savedSession(sch.id, 'Back Praise'))?.playlistId).toBe('s129-playlist')

    await row('Back Praise').getByRole('button', { name: 'Edit', exact: true }).click()
    await expect(field(dlg, 'Songs')).toHaveAttribute('data-value', 's129-playlist')
    await pick(dlg, 'Songs', '')
    await expect(field(dlg, 'Songs')).toHaveText('None')
    await expect(field(dlg, 'Service item')).toHaveAttribute('data-value', '')
    await expect(field(dlg, 'Slide')).toBeDisabled()
    await dlg.getByRole('button', { name: 'Save session' }).click()
    await expect.poll(async () => (await savedSession(sch.id, 'Back Praise'))?.playlistId ?? null).toBeNull()
  })
})

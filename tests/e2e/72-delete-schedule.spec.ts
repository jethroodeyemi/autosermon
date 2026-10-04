/**
 * Getting rid of a schedule.
 *
 * An import that went wrong left two schedules with the same name in the Load
 * schedule list and no way to remove either, so the operator had to pick the
 * right one from memory every Sunday. The dialog that lists them all with a
 * Delete beside each already existed — it was called "Templates", which is
 * why nobody looking for their schedules ever opened it.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import { goTo, invoke, launch, storeState, type Harness } from './helpers'
import type { Schedule, TimerState } from '../../src/shared/types'

let h: Harness

const schedule = (id: string, name: string): Schedule => ({
  id,
  name,
  sessions: [{ id: `${id}-a`, name: 'Praise & Worship', start: '08:00', duration: 600, triggered: false }],
  createdAt: Date.now(),
  updatedAt: Date.now()
})

test.describe.configure({ mode: 'serial' })

test.beforeAll(async () => {
  h = await launch()
  await invoke(h.page, 'library:saveSchedule', schedule('keep-me', 'First Service'))
  await invoke(h.page, 'library:saveSchedule', schedule('kill-me', 'Second Service'))
  await goTo(h.page, 'timer')
  await h.page.waitForTimeout(400)
})

test.afterAll(async () => {
  await h?.close()
})

test('the Load schedule menu says where schedules are managed', async () => {
  await h.page.getByRole('button', { name: /Load schedule/ }).first().click()
  await h.page.waitForTimeout(400)
  await h.page.getByRole('menuitem').filter({ hasText: 'Load schedule' }).first().hover()
  await h.page.waitForTimeout(500)

  const entries = await h.page.evaluate(() =>
    [...document.querySelectorAll('[role="menuitem"], [role="menuitemcheckbox"]')].map((n) => (n.textContent ?? '').trim())
  )
  expect(entries, 'the schedules are not offered to load').toContain('First Service')
  expect(
    entries.some((e) => e === 'Manage schedules…'),
    'the menu does not say where a schedule can be deleted'
  ).toBe(true)
  await h.page.keyboard.press('Escape')
  await h.page.waitForTimeout(300)
})

test('deleting the loaded schedule warns, removes it, and empties the Timer', async () => {
  /*
   * Loaded the way the screen loads it. Which schedule the Timer has open is
   * kept by the renderer, so setting it over IPC alone leaves the screen
   * still showing the one before — and the warning below depends on the
   * screen's own answer, not main's.
   */
  await h.page.evaluate(async (next) => {
    await (
      window as unknown as { __STORE__: { getState: () => { saveSchedule: (s: unknown) => Promise<void> } } }
    ).__STORE__.getState().saveSchedule(next)
  }, schedule('kill-me', 'Second Service'))
  await h.page.waitForTimeout(900)

  await h.page.getByRole('button', { name: 'Schedules', exact: true }).first().click()
  await h.page.waitForTimeout(500)
  await expect(h.page.getByRole('dialog', { name: 'Schedules' })).toBeVisible()

  await h.page.getByRole('button', { name: 'Delete Second Service' }).click()
  await h.page.waitForTimeout(400)
  await expect(
    h.page.getByText(/is loaded\. Deleting it also clears the Timer/),
    'the dialog did not warn that this is the loaded one'
  ).toBeVisible()
  await h.page.getByRole('button', { name: 'Delete', exact: true }).click()
  await h.page.waitForTimeout(1200)

  const snap = await invoke<{ schedules: Schedule[]; items: unknown[] }>(h.page, 'library:snapshot')
  expect(snap.schedules.some((s) => s.id === 'kill-me'), 'it was not deleted').toBe(false)
  expect(snap.schedules.some((s) => s.id === 'keep-me'), 'it deleted the wrong one').toBe(true)
  // The songs it used are not part of it and stay where they are.
  expect(snap.items.length, 'deleting a schedule took the library with it').toBeGreaterThan(0)

  // And the Timer is not left showing an order of service that no longer exists:
  // not on its clock, not in the copy it keeps on disk, not on the Timer screen.
  const timer = await invoke<TimerState>(h.page, 'timer:state')
  expect(['kill-me-a'], 'the Timer is still timing an item of the deleted schedule').not.toContain(timer.currentSessionId)
  const kept = (): string | null =>
    (JSON.parse(readFileSync(join(h.userData, 'timer.json'), 'utf8')) as { schedule: Schedule | null }).schedule?.id ?? null
  await expect.poll(kept, { message: 'the Timer still keeps the deleted schedule' }).not.toBe('kill-me')
  expect((await storeState<Schedule | null>(h.page, 'schedule'))?.id ?? null, 'the Timer screen still shows the deleted schedule').not.toBe('kill-me')
})

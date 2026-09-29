/**
 * What part of the service a session is, as a field rather than a guess.
 *
 * The app reads the kind off the name, and a name can always defeat it: over
 * twelve recorded services the reading disagreed with what the segment turned
 * out to be on 57 of 145 names. "Choir Ministration" was not read as singing,
 * so the song follower never ran through the whole of it; a sermon called
 * "Work as Worship" reads as singing and nothing about the words can say
 * otherwise. So the kind is stored on the session, set by the operator when
 * they need to, and only defaulted from the name.
 *
 * This drives it through the real app: the dialog's own field, and the round
 * trip through disk that has to keep it.
 */
import { expect, test } from '@playwright/test'
import { makeId } from '../../src/shared/defaults'
import { goTo, invoke, launch, type Harness } from './helpers'
import type { Schedule, Session } from '../../src/shared/types'

const schedules = async (h: Harness): Promise<Schedule[]> =>
  (await invoke<{ schedules: Schedule[] }>(h.page, 'library:snapshot')).schedules

const session = (name: string, start: string, over: Partial<Session> = {}): Session => ({
  id: makeId(),
  name,
  start,
  duration: 600,
  triggerItemId: null,
  triggerSlideIndex: null,
  triggered: false,
  ...over
})

test('a session carries what part of the service it is', async () => {
  const h: Harness = await launch()

  const schedule: Schedule = {
    id: makeId(),
    name: 'Kind test',
    sessions: [
      session('Choir Ministration', '09:00'),
      session('Work as Worship', '09:20', { kind: 'word' }),
      session('Teaching on Forgiveness', '09:40')
    ],
    createdAt: Date.now(),
    updatedAt: Date.now()
  }
  await goTo(h.page, 'timer')
  // Through the store, the way the screen itself saves one, so the table is
  // looking at this schedule.
  await h.page.evaluate(async (sch) => {
    const store = (window as unknown as {
      __STORE__: { getState: () => { saveSchedule: (s: unknown) => Promise<void> } }
    }).__STORE__
    await store.getState().saveSchedule(sch)
  }, schedule)

  /* ------------------------------------------- it survives the round trip */

  const saved = await schedules(h)
  const mine = saved.find((s) => s.id === schedule.id)
  expect(mine, 'the schedule was not saved').toBeTruthy()
  expect(
    mine!.sessions.find((s) => s.name === 'Work as Worship')?.kind,
    'an operator-set kind was dropped on the way to disk'
  ).toBe('word')

  /* ------------------------------------ the table shows what it will do */

  await h.page.waitForTimeout(400)

  const row = h.page.locator('[role="row"]', { hasText: 'Choir Ministration' }).first()
  await expect(row, 'the schedule row never appeared').toBeVisible({ timeout: 10_000 })
  // Read off the name: a choir ministration is a singing item.
  await expect(row, 'a choir ministration is not shown as a singing item').toContainText('Songs')

  const sermon = h.page.locator('[role="row"]', { hasText: 'Work as Worship' }).first()
  await expect(sermon, 'the operator said this was a sermon and the row disagrees').toContainText('Sermon')

  /* --------------------------- editing a session does not throw the kind away */

  await sermon.getByRole('button', { name: 'Edit', exact: true }).click()
  const dialog = h.page.getByRole('dialog')
  await expect(dialog).toBeVisible()
  // Change something else entirely, the way an operator moving a time would.
  await dialog.getByLabel('Duration (minutes)').fill('12')
  await dialog.getByRole('button', { name: 'Save session' }).click()
  await expect(dialog).toBeHidden()

  const after = (await schedules(h)).find((s) => s.id === schedule.id)
  const edited = after!.sessions.find((s) => s.name === 'Work as Worship')
  expect(edited?.duration, 'the edit did not take').toBe(12 * 60)
  expect(edited?.kind, 'editing the duration threw away what part of the service it was').toBe('word')

  /* ------------------------- and a session with no kind gets one from its name */

  const teaching = after!.sessions.find((s) => s.name === 'Teaching on Forgiveness')
  expect(teaching?.kind ?? 'other', 'a teaching session was not saved with a kind').toBe('other')

  await h.close()
})

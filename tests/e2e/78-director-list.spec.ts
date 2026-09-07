/**
 * The header naming its item from the order of service it is actually running.
 *
 * The director keeps the schedule it started on — re-resolving mid-service
 * would move the service under the operator — while the Timer goes on showing
 * whatever has been loaded since. The header was naming its current item from
 * the first and listing its items from the second, so it read "Praise and
 * Worship" above a list containing no such item, and every jump pointed at
 * that index of the wrong service.
 */
import { expect, test } from '@playwright/test'
import { makeId } from '../../src/shared/defaults'
import { goTo, invoke, launch, type Harness } from './helpers'
import type { DirectorState, Schedule, Session } from '../../src/shared/types'

const session = (name: string, start: string): Session => ({
  id: makeId(),
  name,
  start,
  duration: 600,
  triggerItemId: null,
  triggerSlideIndex: null,
  triggered: false
})

const save = async (h: Harness, sch: Schedule): Promise<void> => {
  await h.page.evaluate(async (s) => {
    const store = (window as unknown as {
      __STORE__: { getState: () => { saveSchedule: (x: unknown) => Promise<void> } }
    }).__STORE__
    await store.getState().saveSchedule(s)
  }, sch)
  await h.page.waitForTimeout(300)
}

test('the running order it reports is the one it is running', async () => {
  const h: Harness = await launch()
  await goTo(h.page, 'timer')

  const running: Schedule = {
    id: makeId(),
    name: 'The one being run',
    sessions: [session('Praise and Worship', '09:00'), session('The WORD', '09:30')],
    createdAt: Date.now(),
    updatedAt: Date.now()
  }
  await save(h, running)
  await invoke(h.page, 'director:use', running.id, null)
  const started = await invoke<DirectorState>(h.page, 'director:start')

  expect(started.sessionNames, 'the director did not report its own running order').toEqual([
    'Praise and Worship',
    'The WORD'
  ])
  expect(started.segmentCount).toBe(2)

  /* ------- the operator loads a different service while this one is running */

  const other: Schedule = {
    id: makeId(),
    name: 'The one open in Timer',
    sessions: [session('Opening Prayer', '10:30'), session('Worship & Praise', '10:32'), session('Sermon', '10:53')],
    createdAt: Date.now(),
    updatedAt: Date.now()
  }
  await save(h, other)

  const now = await invoke<DirectorState>(h.page, 'director:state')
  expect(now.enabled, 'the director stopped when another schedule was loaded').toBe(true)
  expect(now.scheduleName, 'the director followed the Timer mid-service').toBe('The one being run')
  expect(
    now.sessionNames,
    'the director reported the schedule the operator was merely looking at'
  ).toEqual(['Praise and Worship', 'The WORD'])

  /*
   * The name it shows has to be one of the items it lists. That is the whole
   * of the bug: it named an item nobody could find in the list under it.
   */
  await invoke(h.page, 'director:goToSegment', 0)
  const at = await invoke<DirectorState>(h.page, 'director:state')
  expect(at.segmentName).toBe('Praise and Worship')
  expect(at.sessionNames, 'the item it names is not among the items it lists').toContain(at.segmentName)

  /* ------------------- and the operator can move onto the one they loaded */

  const switched = await invoke<DirectorState>(h.page, 'director:use', null, null)
  expect(switched.enabled, 'switching orders of service stopped the service').toBe(true)
  expect(switched.scheduleName, 'it did not move onto the loaded order of service').toBe(
    'The one open in Timer'
  )
  expect(switched.sessionNames).toEqual(['Opening Prayer', 'Worship & Praise', 'Sermon'])
  // A different service starts again from the top rather than at whatever
  // index the last one happened to be on.
  expect(switched.segmentIndex, 'it kept its place in a service it is no longer running').toBe(-1)

  await invoke(h.page, 'director:stop')
  await h.close()
})

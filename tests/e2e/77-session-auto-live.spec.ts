/**
 * A session deciding for itself what may go on the screens.
 *
 * Auto live is a church-wide setting, and one part of a service wants a
 * different answer from the rest. A testimony is the case that asked for this:
 * the words are written into slides and put up by whoever is running the desk,
 * so a point or a verse the app draws out of it arriving mid-sentence is worse
 * than a blank screen.
 *
 * Driven through the real dialog rather than the field, because the bug this
 * replaces was that the dialog rebuilt the session and dropped what it did not
 * know about — so what matters is what an operator's edit actually saves.
 */
import { expect, test } from '@playwright/test'
import { makeId } from '../../src/shared/defaults'
import { goTo, invoke, launch, type Harness } from './helpers'
import type { Detection, ProgramState, Schedule, Session, Verse } from '../../src/shared/types'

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

const verse = (ref: string): Verse[] => [
  { ref, book: 'John', bookIndex: 43, chapter: 3, verse: 16, text: 'For God so loved the world.', translation: 'KJV' }
]

const detection = (ref: string): Detection => ({
  id: makeId(),
  kind: 'direct',
  ref,
  verses: verse(ref),
  confidence: 100,
  at: Date.now(),
  sourceText: `turn to ${ref}`,
  starred: false,
  read: false,
  wentLive: false
})

test('a session can be silenced without touching the church setting', async () => {
  const h: Harness = await launch()

  const schedule: Schedule = {
    id: makeId(),
    name: 'Auto live per session',
    sessions: [session('Testimonies', '09:00'), session('The Word', '09:20')],
    createdAt: Date.now(),
    updatedAt: Date.now()
  }

  await goTo(h.page, 'timer')
  await h.page.evaluate(async (sch) => {
    const store = (window as unknown as {
      __STORE__: { getState: () => { saveSchedule: (s: unknown) => Promise<void> } }
    }).__STORE__
    await store.getState().saveSchedule(sch)
  }, schedule)
  await h.page.waitForTimeout(400)

  /* ------------------------------------------ the operator silences the one */

  const row = h.page.locator('[role="row"]', { hasText: 'Testimonies' }).first()
  await expect(row).toBeVisible({ timeout: 10_000 })
  await row.getByTitle('Edit session').click()

  const dialog = h.page.getByRole('dialog')
  await expect(dialog).toBeVisible()
  // It starts on the church's own setting, like every other session.
  await expect(dialog.getByRole('button', { name: 'Use the setting' })).toHaveAttribute(
    'aria-pressed',
    'true'
  )
  await dialog.getByRole('button', { name: 'Nothing' }).click()
  await dialog.getByRole('button', { name: 'Save session' }).click()
  await expect(dialog).toBeHidden()

  const saved = (await schedules(h)).find((s) => s.id === schedule.id)!
  const quiet = saved.sessions.find((s) => s.name === 'Testimonies')
  const loud = saved.sessions.find((s) => s.name === 'The Word')
  expect(quiet?.autoLive, 'the empty list did not survive the dialog').toEqual([])
  expect(loud?.autoLive, 'a session nobody touched was pinned to a list').toBeUndefined()

  /* ------------------------- and the church's own setting is left as it was */

  const settings = await invoke<{ bible: { general: { autoLiveKinds: string[] } } }>(h.page, 'settings:get')
  expect(settings.bible.general.autoLiveKinds, 'silencing one session changed the whole church').toContain(
    'verse'
  )

  /* ------------------------------- and nothing goes live during that session */

  await goTo(h.page, 'service')
  await invoke(h.page, 'program:setupScreens').catch(() => undefined)
  await invoke(h.page, 'program:setLive', true)
  await invoke(h.page, 'director:use', saved.id, null)
  await h.page.evaluate(() => {
    ;(window as unknown as { __STORE__: { getState: () => { setAutoLive: (v: boolean) => void } } }).__STORE__
      .getState()
      .setAutoLive(true)
  })
  await invoke(h.page, 'director:start')
  // Stand the director in the silenced item.
  await invoke(h.page, 'director:goToSegment', 0)
  await h.page.waitForTimeout(300)

  const push = async (ref: string): Promise<void> => {
    await h.page.evaluate((d) => {
      const store = (window as unknown as {
        __STORE__: { getState: () => { handleEvent: (e: unknown) => void } }
      }).__STORE__
      store.getState().handleEvent({ type: 'transcription:detection', detection: d })
    }, detection(ref))
    await h.page.waitForTimeout(600)
  }

  await push('John 3:16')
  let program = await invoke<ProgramState>(h.page, 'program:state')
  expect(
    program.content?.type,
    'a verse reached the screens during a session that allows nothing'
  ).not.toBe('scripture')

  /* ------------------------------ while the next item still behaves normally */

  await invoke(h.page, 'director:goToSegment', 1)
  await h.page.waitForTimeout(300)
  await push('Romans 8:28')
  program = await invoke<ProgramState>(h.page, 'program:state')
  expect(
    program.content?.type,
    'silencing one session silenced the rest of the service'
  ).toBe('scripture')

  await h.close()
})

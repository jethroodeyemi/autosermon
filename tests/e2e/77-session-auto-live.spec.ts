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
import { segmentKind } from '../../src/shared/types'
import type { Detection, ProgramState, Schedule, Session, Verse } from '../../src/shared/types'

const schedules = async (h: Harness): Promise<Schedule[]> =>
  (await invoke<{ schedules: Schedule[] }>(h.page, 'library:snapshot')).schedules

/**
 * A session as the dialog builds one.
 *
 * The kind is set from the name, which is what the dialog does and what an
 * imported order of service carries — a session with no kind at all is read as
 * 'other', and 'other' is not a singing item.
 */
const session = (name: string, start: string, over: Partial<Session> = {}): Session => ({
  id: makeId(),
  name,
  start,
  duration: 600,
  kind: segmentKind(name),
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
  await row.getByRole('button', { name: 'Edit', exact: true }).click()

  const dialog = h.page.getByRole('dialog')
  await expect(dialog).toBeVisible()
  // It starts on the church's own setting, like every other session.
  await expect(dialog.getByRole('button', { name: 'Default', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true'
  )
  await dialog.getByRole('button', { name: 'None', exact: true }).click()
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

test('a singing item keeps the screens for its songs, and a reference said outright over no singing still goes up', async () => {
  const h: Harness = await launch()

  /*
   * The screen through a praise session belongs to the words being sung.
   *
   * A verse the preacher has not reached yet, or a point drawn out of a
   * chorus, arrives over the top of the lyrics a congregation is reading.
   * Notes were already held back through singing; scripture was not, and went
   * up anyway. This is the default rather than a rule — an item that says what
   * it allows is still obeyed.
   *
   * But only while something is being sung. On s01 (3 Oct) the clock moved
   * into the Thanksgiving Celebration with sixteen minutes of sermon left, and
   * Proverbs 14:12, read out, never reached the screens.
   */
  const schedule: Schedule = {
    id: makeId(),
    name: 'Singing and preaching',
    sessions: [session('Praise & Worship', '09:00'), session('The WORD', '09:20')],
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
  await h.page.waitForTimeout(300)

  const saved = (await schedules(h)).find((s) => s.id === schedule.id)!
  expect(
    saved.sessions.find((s) => s.name === 'Praise & Worship')?.autoLive,
    'the church setting was written onto a session nobody edited'
  ).toBeUndefined()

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

  /** A detection, with the room singing or not. */
  const push = async (d: Detection, singing: boolean): Promise<ProgramState> => {
    await invoke(h.page, 'program:clear')
    await h.page.evaluate(
      ([det, sung]) => {
        const store = (window as unknown as {
          __STORE__: {
            getState: () => { director: Record<string, unknown> | null; handleEvent: (e: unknown) => void }
            setState: (p: Record<string, unknown>) => void
          }
        }).__STORE__
        store.setState({ director: { ...store.getState().director, singingNow: sung } })
        store.getState().handleEvent({ type: 'transcription:detection', detection: det })
      },
      [d, singing] as const
    )
    await h.page.waitForTimeout(600)
    return invoke<ProgramState>(h.page, 'program:state')
  }

  await invoke(h.page, 'director:goToSegment', 0)
  await h.page.waitForTimeout(300)
  expect((await push(detection('John 3:16'), true)).content?.type, 'a verse went up over the singing').not.toBe(
    'scripture'
  )
  const paraphrase = { ...detection('John 3:16'), kind: 'paraphrase' as const, confidence: 99 }
  expect(
    (await push(paraphrase, false)).content?.type,
    'a paraphrase went up in a singing item: that is what lyrics look like'
  ).not.toBe('scripture')
  expect(
    (await push(detection('Proverbs 14:12'), false)).content?.type,
    'a reference read out with nothing being sung was held for the item it was in'
  ).toBe('scripture')

  await invoke(h.page, 'director:goToSegment', 1)
  await h.page.waitForTimeout(300)
  expect((await push(detection('Romans 8:28'), false)).content?.type, 'the sermon stopped showing scripture too').toBe(
    'scripture'
  )

  await invoke(h.page, 'director:stop')
  await h.close()
})

test('a reference said outright goes up in a spoken part of the service, music under it or not', async () => {
  const h: Harness = await launch()

  /*
   * s08: "Psalm 150 verse 6, Psalm 150, verse 6", said twice in the prayer
   * session with the keyboard still playing, never reached the screens: the
   * gate heard singing, and every verse was held as if it were a lyric.
   */
  const schedule: Schedule = {
    id: makeId(),
    name: 'Worship and prayer',
    sessions: [session('Praise & Worship', '09:00'), session('Prayer Session', '09:20')],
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
  await h.page.waitForTimeout(300)
  const saved = (await schedules(h)).find((s) => s.id === schedule.id)!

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

  /** A detection, arriving while the gate calls the room singing. */
  const pushOverMusic = async (d: Detection): Promise<ProgramState> => {
    await invoke(h.page, 'program:clear')
    await h.page.evaluate((det) => {
      const store = (window as unknown as {
        __STORE__: {
          getState: () => { director: Record<string, unknown> | null; handleEvent: (e: unknown) => void }
          setState: (p: Record<string, unknown>) => void
        }
      }).__STORE__
      store.setState({ director: { ...store.getState().director, singingNow: true } })
      store.getState().handleEvent({ type: 'transcription:detection', detection: det })
    }, d)
    await h.page.waitForTimeout(600)
    return invoke<ProgramState>(h.page, 'program:state')
  }

  await invoke(h.page, 'director:goToSegment', 1)
  await h.page.waitForTimeout(300)
  expect((await pushOverMusic(detection('Psalm 150:6'))).content?.type, 'said outright in the prayer, it was held').toBe(
    'scripture'
  )
  const paraphrase = { ...detection('John 3:16'), kind: 'paraphrase' as const, confidence: 99 }
  expect((await pushOverMusic(paraphrase)).content?.type, 'a paraphrase went up over the music').not.toBe('scripture')

  await invoke(h.page, 'director:goToSegment', 0)
  await h.page.waitForTimeout(300)
  expect((await pushOverMusic(detection('Romans 8:28'))).content?.type, 'a verse went up over the worship').not.toBe(
    'scripture'
  )

  await invoke(h.page, 'director:stop')
  await h.close()
})

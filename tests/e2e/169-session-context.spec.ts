/**
 * A session follows what it names.
 *
 * Reported from the desk (18 Oct): something was said during a session and a
 * slide went up that had nothing to do with it. A session now follows only
 * the playlist or presentation it is linked to in Schedule; one linked to
 * nothing puts no song up. Settings → Bible & AI → General → Follow songs
 * outside the session, off by default, gives a session with nothing linked the
 * rest of the service's songs again. Verses and notes are not touched by it.
 *
 * Driven through Settings and the session dialog as an operator drives them,
 * and sung to the director through the fake remote transcript, as spec 147
 * does. The lyrics are made-up phrases.
 */
import { expect, test } from '@playwright/test'
import { makeId, textSlide } from '../../src/shared/defaults'
import { goTo, invoke, launch, startFakeAsr, type FakeAsr, type Harness } from './helpers'
import { flip, openPage, setting, switchRow } from './settings-kit'
import { SCHEDULE_VERSION } from '../../src/shared/types'
import type { DirectorState, Playlist, ProgramState, Schedule, ServiceItem, Session } from '../../src/shared/types'

let h: Harness
let asr: FakeAsr

const item = (name: string, kind: ServiceItem['kind'], slides: string[]): ServiceItem => ({
  id: makeId(),
  kind,
  name,
  color: '#e0407a',
  slides: slides.map((s) => textSlide(s)),
  arrangement: null,
  folderId: null,
  themeId: null,
  tags: [],
  createdAt: Date.now(),
  updatedAt: Date.now()
})

const HERON = item('e169 Marble Heron', 'song', [
  'Marble heron wading past the drowsy lantern pier\nCobalt thimble spinning on the dusty attic shelf',
  'Saffron trolley humming down the misty avenue\nVelvet compass pointing to the northern meadow'
])
const HERON_SUNG = [
  'marble heron wading past the drowsy lantern pier cobalt thimble spinning on the dusty attic shelf',
  'saffron trolley humming down the misty avenue velvet compass pointing to the northern meadow',
  'marble heron wading past the drowsy lantern pier cobalt thimble spinning on the dusty attic shelf'
]
const GLIDER = item('e169 Woollen Glider', 'song', [
  'Woollen glider drifting over chalky harvest dunes\nPewter kettle whistling near the crooked garden gate',
  'Amber ladder leaning on the quiet orchard wall\nPaper rocket climbing through the silver morning fog'
])
const GLIDER_SUNG = [
  'woollen glider drifting over chalky harvest dunes pewter kettle whistling near the crooked garden gate',
  'amber ladder leaning on the quiet orchard wall paper rocket climbing through the silver morning fog',
  'woollen glider drifting over chalky harvest dunes pewter kettle whistling near the crooked garden gate'
]
const NOTICES = item('e169 Picnic notices', 'presentation', [
  'Welcome to the autumn picnic in the copper meadow',
  'The bake sale meets in the lantern hall on Thursday'
])

const WORSHIP: Playlist = { id: makeId(), name: 'e169 Worship', itemIds: [HERON.id], createdAt: Date.now(), updatedAt: Date.now() }
const EVENING: Playlist = { id: makeId(), name: 'e169 Evening songs', itemIds: [GLIDER.id], createdAt: Date.now(), updatedAt: Date.now() }

const session = (id: string, name: string, kind: Session['kind'], over: Partial<Session> = {}): Session => ({
  id,
  name,
  duration: 1800,
  kind,
  triggerItemId: null,
  triggerSlideIndex: null,
  triggered: false,
  ...over
})
const SCHEDULE: Schedule = {
  id: 'e169-schedule',
  name: 'e169 What a session follows',
  sessions: [
    session('e169-praise', 'Praise & Worship', 'praise', { playlistId: WORSHIP.id }),
    session('e169-thanks', 'Thanksgiving', 'thanksgiving'),
    session('e169-word', 'Sermon', 'word'),
    session('e169-notices', 'Announcements', 'welcome', { presentationId: NOTICES.id })
  ],
  createdAt: Date.now(),
  updatedAt: Date.now(),
  version: SCHEDULE_VERSION
}
const PRAISE = 0
const THANKS = 1
const WORD = 2
const ANNOUNCEMENTS = 3

const LABEL = 'Follow songs outside the session'

const program = (): Promise<ProgramState> => invoke<ProgramState>(h.page, 'program:state')
const director = (): Promise<DirectorState> => invoke<DirectorState>(h.page, 'director:state')
/** The item and slide on the screens, when a slide is up. */
const slideUp = async (): Promise<string | null> => {
  const c = (await program()).content
  return c?.type === 'slide' ? `${c.itemId}:${c.slideIndex}` : null
}
const sing = async (lines: string[]): Promise<void> => {
  for (const phrase of lines) {
    asr.say(phrase, true)
    await h.page.waitForTimeout(400)
  }
}
/** The operator moving the service, from the header's Auto menu; the screens cleared after. */
const moveTo = async (index: number): Promise<DirectorState> => {
  const state = await invoke<DirectorState>(h.page, 'director:goToSegment', index)
  await invoke(h.page, 'program:clear')
  return state
}
const saved = async (id: string): Promise<Session | undefined> =>
  (await invoke<{ schedules: Schedule[] }>(h.page, 'library:snapshot')).schedules.find((s) => s.id === SCHEDULE.id)?.sessions.find((s) => s.id === id)
/** The Edit session dialog of a Timer row. */
const editRow = async (name: string): Promise<void> => {
  await goTo(h.page, 'timer')
  const row = h.page.locator('[role="row"]', { hasText: name }).first()
  await expect(row, `the ${name} row never appeared`).toBeVisible({ timeout: 10_000 })
  await row.getByRole('button', { name: 'Edit', exact: true }).click()
  await expect(h.page.getByRole('dialog')).toBeVisible()
}

test.describe.configure({ mode: 'serial', timeout: 3 * 60_000 })

test.beforeAll(async () => {
  h = await launch()
  asr = await startFakeAsr()
  await invoke(h.page, 'settings:patch', {
    transcription: { mode: 'remote', remoteUrl: asr.url },
    // Nothing here is scripture; nothing should be read as it.
    bible: { paraphrase: { enabled: false } }
  })
  for (const it of [HERON, GLIDER, NOTICES]) await invoke(h.page, 'library:saveItem', it)
  for (const list of [WORSHIP, EVENING]) await invoke(h.page, 'library:savePlaylist', list)
  // Through the store, as the Schedule screen saves one, so it is the one on show there.
  await goTo(h.page, 'timer')
  await h.page.evaluate(async (sch) => {
    const st = (window as unknown as { __STORE__: { getState: () => { saveSchedule: (s: unknown) => Promise<void> } } }).__STORE__
    await st.getState().saveSchedule(sch)
  }, SCHEDULE)
  await invoke(h.page, 'timer:setSchedule', SCHEDULE)
  await invoke(h.page, 'program:setupScreens').catch(() => undefined)
  await invoke(h.page, 'program:setLive', true)
})

test.afterAll(async () => {
  await invoke(h?.page, 'director:stop').catch(() => undefined)
  await invoke(h?.page, 'transcribe:stop').catch(() => undefined)
  await invoke(h?.page, 'program:clear').catch(() => undefined)
  await asr?.close()
  await h?.close()
})

test('Settings → Bible & AI → General: off by default, and the session dialog says what None means', async () => {
  expect(await setting(h, 'bible.general.followOutsideSession'), 'a fresh profile follows songs outside a session').toBe(false)
  await openPage(h, 'bible', 'General')
  await expect(switchRow(h.page, LABEL)).toHaveAttribute('title', `${LABEL} — currently off`)
  await expect(h.page.getByText("Sessions with nothing linked use the service's songs")).toBeVisible()

  // A session with nothing linked, with the setting off: it follows none.
  await editRow('Thanksgiving')
  const dialog = h.page.getByRole('dialog')
  await expect(dialog.getByRole('combobox', { name: 'Presentation or playlist', exact: true })).toHaveText('None')
  await expect(dialog.getByText('No slides are followed')).toBeVisible()
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click()
  await expect(dialog).toBeHidden()

  // On: None is the rest of the service's playlist again.
  await openPage(h, 'bible', 'General')
  await flip(h.page, LABEL)
  expect(await setting(h, 'bible.general.followOutsideSession')).toBe(true)
  await editRow('Thanksgiving')
  await expect(dialog.getByText('Follows the playlist the rest of the service uses')).toBeVisible()
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click()

  await openPage(h, 'bible', 'General')
  await flip(h.page, LABEL)
  expect(await setting(h, 'bible.general.followOutsideSession')).toBe(false)
})

test('off: a session with no playlist puts no song up, and the one that names it does', async () => {
  const used = await invoke<DirectorState>(h.page, 'director:use', SCHEDULE.id, null)
  // The songs of the lists the sessions name: the praise's.
  expect(used.songCount, 'the songs the praise names were not counted').toBe(1)
  await invoke(h.page, 'transcribe:start', 'remote')
  await asr.connected()
  expect((await invoke<DirectorState>(h.page, 'director:start')).enabled).toBe(true)

  expect((await moveTo(THANKS)).segmentName).toBe('Thanksgiving')
  await sing(HERON_SUNG)
  await h.page.waitForTimeout(2500)
  expect(await slideUp(), 'a song from another session’s playlist went up in a session that names none').toBeNull()
  expect((await director()).songId).toBeNull()

  // The same singing, in the session that names the playlist: followed and put up.
  expect((await moveTo(PRAISE)).segmentName).toBe('Praise & Worship')
  await sing(HERON_SUNG)
  await expect
    .poll(async () => (await slideUp())?.split(':')[0] ?? null, { timeout: 10_000, message: 'the praise did not follow its own playlist' })
    .toBe(HERON.id)
})

test('on, switched in Settings while the service runs: the same session sings from the service playlist', async () => {
  await openPage(h, 'bible', 'General')
  await flip(h.page, LABEL)
  expect(await setting(h, 'bible.general.followOutsideSession')).toBe(true)
  // The director reads its lists again a moment after the change.
  await h.page.waitForTimeout(800)

  expect((await moveTo(THANKS)).segmentName).toBe('Thanksgiving')
  await sing(HERON_SUNG)
  await expect
    .poll(async () => (await slideUp())?.split(':')[0] ?? null, { timeout: 10_000, message: 'with the setting on, the thanksgiving did not sing from the service playlist' })
    .toBe(HERON.id)

  // Off again: nothing from outside it, without stopping the service.
  await openPage(h, 'bible', 'General')
  await flip(h.page, LABEL)
  expect(await setting(h, 'bible.general.followOutsideSession')).toBe(false)
  await h.page.waitForTimeout(800)
  await invoke(h.page, 'program:clear')
  await sing(HERON_SUNG)
  await h.page.waitForTimeout(2500)
  expect(await slideUp(), 'with the setting off again, a song from outside the session went up').toBeNull()
  expect((await director()).enabled).toBe(true)
})

test('a playlist chosen for the session in Timer mid-service is followed at once', async () => {
  await editRow('Thanksgiving')
  const dialog = h.page.getByRole('dialog')
  const link = dialog.getByRole('combobox', { name: 'Presentation or playlist', exact: true })
  await link.click()
  await h.page.getByRole('listbox', { name: 'Presentation or playlist' }).locator(`[data-value="playlist:${EVENING.id}"]`).click()
  await expect(link).toHaveText(EVENING.name)
  await expect(dialog.getByText('Auto follows it as it is sung or spoken')).toBeVisible()
  await dialog.getByRole('button', { name: 'Save session' }).click()
  await expect(dialog).toBeHidden()
  await expect.poll(async () => (await saved('e169-thanks'))?.playlistId).toBe(EVENING.id)

  // Still running, still in the thanksgiving: the edit moved nothing but what it follows.
  await expect.poll(async () => (await director()).songCount, { message: 'the new playlist was not read' }).toBe(2)
  const now = await director()
  expect(now.enabled).toBe(true)
  expect(now.segmentName).toBe('Thanksgiving')

  await invoke(h.page, 'program:clear')
  await sing(GLIDER_SUNG)
  await expect
    .poll(async () => (await slideUp())?.split(':')[0] ?? null, { timeout: 10_000, message: 'the playlist chosen mid-service was not followed' })
    .toBe(GLIDER.id)
})

test('a presentation is followed only in the session that names it', async () => {
  // The sermon names none: asking for a slide, or preaching the notices' words, puts nothing up.
  expect((await moveTo(WORD)).presentation).toBeNull()
  asr.say('next slide please', true)
  await h.page.waitForTimeout(600)
  asr.say('the bake sale meets in the lantern hall on thursday', true)
  await h.page.waitForTimeout(2000)
  expect(await slideUp(), 'a slide of another session’s presentation went up in the sermon').toBeNull()

  // The announcements name it: the operator moving there puts its first slide up, and it is followed.
  const there = await invoke<DirectorState>(h.page, 'director:goToSegment', ANNOUNCEMENTS)
  expect(there.presentation?.itemId).toBe(NOTICES.id)
  await expect.poll(slideUp, { message: 'the announcements did not put their first slide up' }).toBe(`${NOTICES.id}:0`)
  asr.say('next slide please', true)
  await expect.poll(slideUp, { timeout: 8000, message: 'the presentation the session names was not followed' }).toBe(`${NOTICES.id}:1`)
})

test('editing a session that came with a playlist and a trigger keeps its trigger', async () => {
  await invoke(h.page, 'director:stop')
  /*
   * As the importer makes a singing session: its playlist, for Auto, and the
   * song the schedule starts it on without.
   */
  const current = (await invoke<{ schedules: Schedule[] }>(h.page, 'library:snapshot')).schedules.find((s) => s.id === SCHEDULE.id)!
  const both: Schedule = {
    ...current,
    sessions: current.sessions.map((s) => (s.id === 'e169-praise' ? { ...s, triggerItemId: HERON.id, triggerSlideIndex: 0 } : s))
  }
  await h.page.evaluate(async (sch) => {
    const st = (window as unknown as { __STORE__: { getState: () => { saveSchedule: (s: unknown) => Promise<void> } } }).__STORE__
    await st.getState().saveSchedule(sch)
  }, both)
  await invoke(h.page, 'timer:setSchedule', both)
  await expect.poll(async () => (await saved('e169-praise'))?.triggerItemId).toBe(HERON.id)

  // Only the minister changed: the list and the trigger both stay.
  await editRow('Praise & Worship')
  const dialog = h.page.getByRole('dialog')
  await expect(dialog.getByRole('combobox', { name: 'Presentation or playlist', exact: true })).toHaveText(WORSHIP.name)
  await expect(dialog.getByText('Sends a slide live when this session starts')).toBeVisible()
  await expect(dialog.getByRole('combobox', { name: 'Trigger presentation', exact: true })).toHaveText(HERON.name)
  await dialog.getByPlaceholder('Add minister').fill('Elder Quill')
  await dialog.getByRole('button', { name: 'Save session' }).click()
  await expect(dialog).toBeHidden()
  await expect.poll(async () => (await saved('e169-praise'))?.minister).toBe('Elder Quill')
  const kept = await saved('e169-praise')
  expect(kept?.playlistId).toBe(WORSHIP.id)
  expect(kept?.triggerItemId, 'editing the minister threw the session’s trigger away').toBe(HERON.id)
  expect(kept?.triggerSlideIndex).toBe(0)

  // Another list chosen here: the trigger is its own choice, and stays until it is taken off.
  await editRow('Praise & Worship')
  const link = dialog.getByRole('combobox', { name: 'Presentation or playlist', exact: true })
  await link.click()
  await h.page.getByRole('listbox', { name: 'Presentation or playlist' }).locator(`[data-value="playlist:${EVENING.id}"]`).click()
  await expect(link).toHaveText(EVENING.name)
  await dialog.getByRole('button', { name: 'Save session' }).click()
  await expect(dialog).toBeHidden()
  await expect.poll(async () => (await saved('e169-praise'))?.playlistId).toBe(EVENING.id)
  expect((await saved('e169-praise'))?.triggerItemId).toBe(HERON.id)
})

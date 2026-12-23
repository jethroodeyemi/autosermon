/**
 * Slides in a session's Auto live.
 *
 * Reported from the desk: a Songs item set to Nothing still put its songs up.
 * A session's Auto live covered verses and notes only, and slides went up
 * whatever it said. Slides are one of its kinds: an item that says nothing
 * still has its slides go up, whatever Settings allows, Nothing means nothing,
 * and an item can leave just Slides out so the operator puts them up by hand.
 *
 * Driven through the session dialog, and sung to the director through the
 * fake remote transcript, as spec 68 does.
 */
import { expect, test } from '@playwright/test'
import { makeId, textSlide } from '../../src/shared/defaults'
import { goTo, invoke, launch, startFakeAsr, type FakeAsr, type Harness } from './helpers'
import { SCHEDULE_VERSION, segmentKind } from '../../src/shared/types'
import type { DirectorState, Playlist, ProgramState, Schedule, ServiceItem, Session } from '../../src/shared/types'

let h: Harness
let asr: FakeAsr

const song = (name: string, slides: string[]): ServiceItem => ({
  id: makeId(),
  kind: 'song',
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

// Public domain hymns, two lines to a slide.
const GRACE = song('Amazing Grace', [
  'Amazing grace how sweet the sound\nThat saved a wretch like me',
  'I once was lost but now am found\nWas blind but now I see'
])
const HOLY = song('Holy Holy Holy', [
  'Holy holy holy Lord God Almighty\nEarly in the morning our song shall rise to thee',
  'Holy holy holy merciful and mighty\nGod in three persons blessed Trinity'
])
const SUNG = [
  'amazing grace how sweet the sound that saved a wretch like me',
  'I once was lost but now am found was blind but now I see',
  'amazing grace how sweet the sound that saved a wretch like me'
]

const LIST: Playlist = { id: makeId(), name: 'e147 Opening worship', itemIds: [GRACE.id, HOLY.id], createdAt: Date.now(), updatedAt: Date.now() }

const praise = (over: Partial<Session> = {}): Session => ({
  id: 'e147-praise',
  name: 'Praise & Worship',
  start: '09:00',
  duration: 1200,
  kind: segmentKind('Praise & Worship'),
  triggerItemId: null,
  triggerSlideIndex: null,
  triggered: false,
  playlistId: LIST.id,
  ...over
})
const SCHEDULE_ID = 'e147-schedule'
const scheduleWith = (session: Session): Schedule => ({
  id: SCHEDULE_ID,
  name: 'e147 Songs and Auto live',
  sessions: [session],
  createdAt: Date.now(),
  updatedAt: Date.now(),
  version: SCHEDULE_VERSION
})

type Win = { __STORE__: { getState: () => { saveSchedule: (s: unknown) => Promise<void> } } }
const load = async (schedule: Schedule): Promise<void> => {
  await h.page.evaluate(async (sch) => {
    await (window as unknown as Win).__STORE__.getState().saveSchedule(sch)
  }, schedule)
  await h.page.waitForTimeout(300)
}
const saved = async (): Promise<Session> =>
  (await invoke<{ schedules: Schedule[] }>(h.page, 'library:snapshot')).schedules.find((s) => s.id === SCHEDULE_ID)!.sessions[0]!
const program = (): Promise<ProgramState> => invoke<ProgramState>(h.page, 'program:state')

/** The director in the praise item, the screens clear, and the choir singing. */
const sing = async (): Promise<void> => {
  await invoke(h.page, 'director:stop').catch(() => undefined)
  await invoke(h.page, 'program:clear')
  const used = await invoke<DirectorState>(h.page, 'director:use', SCHEDULE_ID, LIST.id)
  expect(used.songCount, 'the playlist has no songs it can follow').toBe(2)
  await invoke(h.page, 'director:start')
  await invoke(h.page, 'director:goToSegment', 0)
  await h.page.waitForTimeout(300)
  for (const phrase of SUNG) {
    asr.say(phrase, true)
    await h.page.waitForTimeout(400)
  }
}

test.describe.configure({ mode: 'serial' })

test.beforeAll(async () => {
  h = await launch()
  asr = await startFakeAsr()
  await invoke(h.page, 'settings:patch', { transcription: { mode: 'remote', remoteUrl: asr.url } })
  for (const item of [GRACE, HOLY]) await invoke(h.page, 'library:saveItem', item)
  await invoke(h.page, 'library:savePlaylist', LIST)
  await goTo(h.page, 'timer')
  await load(scheduleWith(praise()))
  await invoke(h.page, 'program:setupScreens').catch(() => undefined)
  await invoke(h.page, 'program:setLive', true)
  await invoke(h.page, 'transcribe:start', 'remote')
  await asr.connected()
})

test.afterAll(async () => {
  await invoke(h?.page, 'director:stop').catch(() => undefined)
  await invoke(h?.page, 'transcribe:stop').catch(() => undefined)
  await asr?.close()
  await h?.close()
})

test('a singing item on the church setting shows Slides on, and Slides off is Nothing', async () => {
  await goTo(h.page, 'timer')
  const row = h.page.locator('[role="row"]', { hasText: 'Praise & Worship' }).first()
  await row.getByRole('button', { name: 'Edit', exact: true }).click()
  const dialog = h.page.getByRole('dialog')
  await expect(dialog.getByRole('button', { name: 'Use the setting' })).toHaveAttribute('aria-pressed', 'true')
  // The church's setting, as this item takes it: its slides, and nothing over them.
  await expect(dialog.getByRole('button', { name: 'Slides', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await expect(dialog.getByRole('button', { name: 'Verses', exact: true })).toHaveAttribute('aria-pressed', 'false')

  await dialog.getByRole('button', { name: 'Slides', exact: true }).click()
  await expect(dialog.getByRole('button', { name: 'Nothing', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await expect(dialog.getByText('Nothing goes live automatically')).toBeVisible()
  await dialog.getByRole('button', { name: 'Save session' }).click()
  await expect(dialog).toBeHidden()
  await expect.poll(async () => (await saved()).autoLive).toEqual([])
})

test('with Nothing, the songs are followed but not put up', async () => {
  await sing()
  await h.page.waitForTimeout(2500)
  const state = await program()
  expect(state.content?.type ?? null, 'a song slide went up during an item set to Nothing').not.toBe('slide')
})

test('with Verses but not Slides, the songs stay the operator’s to put up', async () => {
  await load(scheduleWith(praise({ autoLive: ['verse'] })))
  await sing()
  await h.page.waitForTimeout(2500)
  expect((await program()).content?.type ?? null, 'a song slide went up with Slides left out').not.toBe('slide')
})

test('on the church setting, the songs go up by themselves', async () => {
  await load(scheduleWith(praise()))
  expect((await saved()).autoLive).toBeUndefined()
  await sing()
  await expect
    .poll(async () => {
      const c = (await program()).content
      return c?.type === 'slide' ? c.itemId : null
    }, { timeout: 10_000, message: 'no song slide went up on the church setting' })
    .toBe(GRACE.id)
})

test('and with nothing chosen in Settings: linking the songs is enough', async () => {
  const before = (await invoke<{ bible: { general: { autoLiveKinds: string[] } } }>(h.page, 'settings:get')).bible.general.autoLiveKinds
  await invoke(h.page, 'settings:patch', { bible: { general: { autoLiveKinds: [] } } })
  try {
    await sing()
    await expect
      .poll(async () => {
        const c = (await program()).content
        return c?.type === 'slide' ? c.itemId : null
      }, { timeout: 10_000, message: 'no song slide went up with nothing chosen in Settings' })
      .toBe(GRACE.id)
  } finally {
    await invoke(h.page, 'settings:patch', { bible: { general: { autoLiveKinds: before } } })
  }
})

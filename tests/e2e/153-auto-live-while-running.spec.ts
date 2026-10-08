/**
 * Auto live switched off and on while the app runs the service.
 *
 * It was held on for as long as a service ran, so an operator could not take
 * the screens back without stopping the service (8 Oct). It is free now. Off,
 * the service is still followed and nothing goes up by itself: no song slide,
 * no verse. The header's Auto turns amber while it is off, and its menu has
 * Auto live too.
 *
 * Started from the header as the operator does, and sung to the director
 * through the fake remote transcript, as spec 147 does.
 */
import { expect, test, type Locator } from '@playwright/test'
import { makeId, textSlide } from '../../src/shared/defaults'
import { goTo, invoke, launch, startFakeAsr, storeState, type FakeAsr, type Harness } from './helpers'
import { SCHEDULE_VERSION, segmentKind } from '../../src/shared/types'
import type { DirectorState, Playlist, ProgramState, Schedule, ServiceItem, Verse } from '../../src/shared/types'

let h: Harness
let asr: FakeAsr

const GRACE: ServiceItem = {
  id: makeId(),
  kind: 'song',
  name: 'Amazing Grace',
  color: '#e0407a',
  slides: [
    'Amazing grace how sweet the sound\nThat saved a wretch like me',
    'I once was lost but now am found\nWas blind but now I see'
  ].map((s) => textSlide(s)),
  arrangement: null,
  folderId: null,
  themeId: null,
  tags: [],
  createdAt: Date.now(),
  updatedAt: Date.now()
}
const SUNG = [
  'amazing grace how sweet the sound that saved a wretch like me',
  'I once was lost but now am found was blind but now I see',
  'amazing grace how sweet the sound that saved a wretch like me'
]
const LIST: Playlist = { id: makeId(), name: 'e153 Worship', itemIds: [GRACE.id], createdAt: Date.now(), updatedAt: Date.now() }
const SCHEDULE: Schedule = {
  id: 'e153-schedule',
  name: 'e153 Auto live while running',
  sessions: [
    {
      id: 'e153-praise',
      name: 'Praise & Worship',
      start: '09:00',
      duration: 1200,
      kind: segmentKind('Praise & Worship'),
      triggerItemId: null,
      triggerSlideIndex: null,
      triggered: false,
      playlistId: LIST.id
    }
  ],
  createdAt: Date.now(),
  updatedAt: Date.now(),
  version: SCHEDULE_VERSION
}

const program = (): Promise<ProgramState> => invoke<ProgramState>(h.page, 'program:state')
const director = (): Promise<DirectorState> => invoke<DirectorState>(h.page, 'director:state')
const autoButton = (): Locator => h.page.locator('[data-tour="auto"]')
const sing = async (): Promise<void> => {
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
  await invoke(h.page, 'library:saveItem', GRACE)
  await invoke(h.page, 'library:savePlaylist', LIST)
  await goTo(h.page, 'timer')
  await h.page.evaluate(async (sch) => {
    const st = (window as unknown as { __STORE__: { getState: () => { saveSchedule: (s: unknown) => Promise<void> } } }).__STORE__
    await st.getState().saveSchedule(sch)
  }, SCHEDULE)
  await h.page.waitForTimeout(300)
  await invoke(h.page, 'program:setupScreens').catch(() => undefined)
  await invoke(h.page, 'program:setLive', true)
})

test.afterAll(async () => {
  await invoke(h?.page, 'director:stop').catch(() => undefined)
  await invoke(h?.page, 'transcribe:stop').catch(() => undefined)
  await asr?.close()
  await h?.close()
})

test('Auto live switches off while the service runs, and then nothing goes up by itself', async () => {
  await autoButton().click()
  await h.page.getByRole('menuitem', { name: `Start — ${SCHEDULE.name}` }).click()
  await expect.poll(async () => (await director()).enabled).toBe(true)
  await expect.poll(() => storeState<boolean>(h.page, 'autoLive')).toBe(true)
  await asr.connected()
  await expect(autoButton()).toHaveAttribute('data-auto-live', 'true')
  await invoke(h.page, 'director:goToSegment', 0)
  await invoke(h.page, 'program:clear')

  // The switch in the Detected panel, free while the service runs.
  await goTo(h.page, 'bible')
  const toggle = h.page.getByRole('switch', { name: /automatically/ })
  await expect(toggle).toBeEnabled()
  await toggle.click()
  await expect.poll(() => storeState<boolean>(h.page, 'autoLive')).toBe(false)
  await expect(toggle).toHaveAttribute('aria-checked', 'false')
  // Still running, and the header says what it is doing.
  expect((await director()).enabled).toBe(true)
  await expect(autoButton()).toHaveAttribute('data-auto-live', 'false')
  await expect(autoButton()).toHaveAttribute('title', /Auto live off/)

  // The choir sings: followed, and nothing put up.
  await sing()
  await h.page.waitForTimeout(1500)
  expect((await program()).content, 'a song went up with Auto live off').toBeNull()

  // A verse read out: found, and not put up.
  const john = await invoke<Verse[]>(h.page, 'bible:verses', 'KJV', { book: 'John', bookIndex: 43, chapter: 3, verse: 16 })
  await h.page.evaluate((verses) => {
    const st = (window as unknown as { __STORE__: { getState: () => { handleEvent: (e: unknown) => void } } }).__STORE__.getState()
    st.handleEvent({
      type: 'transcription:detection',
      detection: { id: 'e153-john', kind: 'direct', ref: 'John 3:16', verses, confidence: 100, at: Date.now(), sourceText: 'John 3:16', starred: false, read: false, wentLive: false }
    })
  }, john)
  await expect(h.page.locator('[data-row-id="e153-john"]')).toBeVisible()
  await h.page.waitForTimeout(800)
  expect((await program()).content, 'a verse went up with Auto live off').toBeNull()
})

test('the Auto menu turns it back on, and the songs go up again', async () => {
  await autoButton().click()
  const item = h.page.getByRole('menuitemcheckbox', { name: 'Auto live' })
  await expect(item).toHaveAttribute('aria-checked', 'false')
  await item.click()
  await expect.poll(() => storeState<boolean>(h.page, 'autoLive')).toBe(true)
  await expect(autoButton()).toHaveAttribute('data-auto-live', 'true')
  await expect(h.page.getByRole('switch', { name: /automatically/ })).toHaveAttribute('aria-checked', 'true')

  await sing()
  await expect.poll(async () => {
    const up = (await program()).content
    return up?.type === 'slide' ? up.itemId : null
  }, { message: 'the song did not go up once Auto live was back on' }).toBe(GRACE.id)
})

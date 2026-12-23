/**
 * The Service screen's keys, songs made in the app, and the follower taking
 * its place from the operator.
 *
 * Each of these was a report from reading the code, not from a Sunday, and
 * each looked like a working feature until tried: Enter on a clicked slide
 * opened the editor and Quick edit at once; E on a focused slide opened the
 * editor instead of jumping to the Ending; nothing in the app could make a
 * song; and a slide clicked to correct the song follower was not where the
 * follower went on from, so the wrong song came back.
 */
import { expect, test } from '@playwright/test'
import { makeId, textSlide } from '../../src/shared/defaults'
import { segmentKind } from '../../src/shared/types'
import type { DirectorState, Playlist, ProgramState, Schedule, ServiceItem, Session, Slide } from '../../src/shared/types'
import type { LibrarySnapshot } from '../../src/shared/ipc'
import { goTo, invoke, launch, startFakeAsr, storeState, type FakeAsr, type Harness } from './helpers'

let h: Harness
let asr: FakeAsr

test.describe.configure({ mode: 'serial', timeout: 3 * 60_000 })

const grouped = (text: string, group: string): Slide => ({ ...textSlide(text), group })

const item = (name: string, kind: ServiceItem['kind'], slides: Slide[]): ServiceItem => ({
  id: makeId(),
  kind,
  name,
  color: kind === 'song' ? '#e0407a' : '#8b9cf5',
  slides,
  arrangement: null,
  folderId: null,
  themeId: null,
  tags: [],
  createdAt: Date.now(),
  updatedAt: Date.now()
})

const setStore = (fn: string, ...args: unknown[]): Promise<void> =>
  h.page.evaluate(
    ([name, a]) => {
      const s = (window as unknown as { __STORE__: { getState: () => Record<string, (...x: unknown[]) => unknown> } })
        .__STORE__.getState()
      void s[name as string](...(a as unknown[]))
    },
    [fn, args] as const
  )

const program = (): Promise<ProgramState> => invoke<ProgramState>(h.page, 'program:state')
const shown = async (): Promise<{ itemId: string; index: number } | null> => {
  const c = (await program()).content
  return c?.type === 'slide' ? { itemId: c.itemId, index: c.slideIndex } : null
}
const card = (index: number) => h.page.locator(`[data-tour="slides"] [data-slide-index="${index}"]`).first()

/** Opens an item on the Service screen and waits for its cards. */
const open = async (target: ServiceItem): Promise<void> => {
  await goTo(h.page, 'service')
  await setStore('setActiveItem', target.id)
  await expect(card(target.slides.length - 1)).toBeVisible({ timeout: 8000 })
}

const song = item('Keys Song', 'song', [
  grouped('Verse words for the keys song', 'Verse 1'),
  grouped('Chorus words for the keys song', 'Chorus'),
  grouped('Ending words for the keys song', 'Ending')
])
const deck = item('Keys Deck', 'presentation', [textSlide('First point'), textSlide('Second point')])

test.beforeAll(async () => {
  h = await launch()
  asr = await startFakeAsr()
  await invoke(h.page, 'settings:patch', {
    transcription: { mode: 'remote', remoteUrl: asr.url },
    songs: { hotkeysEnabled: true }
  })
  for (const it of [song, deck]) await invoke(h.page, 'library:saveItem', it)
  await invoke(h.page, 'program:clear')
})

test.afterAll(async () => {
  await invoke(h?.page, 'director:stop').catch(() => undefined)
  await invoke(h?.page, 'transcribe:stop').catch(() => undefined)
  await invoke(h?.page, 'program:clear').catch(() => undefined)
  await asr?.close()
  await h?.close()
})

test.describe('one key, one thing', () => {
  test('Enter on a clicked slide opens Quick edit and nothing else', async () => {
    await open(song)
    await card(0).click()
    await h.page.keyboard.press('Enter')
    await expect.poll(() => storeState<{ slideIndex: number } | null>(h.page, 'quickEdit')).toMatchObject({ slideIndex: 0 })
    expect(await storeState<boolean>(h.page, 'editorOpen'), 'Enter opened the editor as well').toBe(false)
    await setStore('setOverlay', { quickEdit: null })
  })

  test('Ctrl+E on a clicked slide opens the editor and nothing else, as ProPresenter’s Open Edit Mode', async () => {
    await open(song)
    await card(1).click()
    await h.page.keyboard.press('ControlOrMeta+E')
    await expect.poll(() => storeState<boolean>(h.page, 'editorOpen')).toBe(true)
    expect(await storeState<unknown>(h.page, 'quickEdit'), 'Ctrl+E opened Quick edit as well').toBeNull()
    await setStore('closeOverlays')
    await expect.poll(() => storeState<boolean>(h.page, 'editorOpen')).toBe(false)
  })

  test('E on a focused slide of a song jumps to its Ending', async () => {
    await open(song)
    await card(0).click()
    await expect.poll(shown).toEqual({ itemId: song.id, index: 0 })
    await h.page.keyboard.press('e')
    await expect.poll(shown, { timeout: 5000 }).toEqual({ itemId: song.id, index: 2 })
    expect(await storeState<boolean>(h.page, 'editorOpen'), 'E opened the editor over the section key').toBe(false)
  })

  test('E on a presentation with no sections still opens the editor', async () => {
    await open(deck)
    await card(1).click()
    await h.page.keyboard.press('e')
    await expect.poll(() => storeState<boolean>(h.page, 'editorOpen')).toBe(true)
    await setStore('closeOverlays')
    await invoke(h.page, 'program:clear')
  })

  test('a section key works in any presentation that has the section', async () => {
    const talk = item('Keys Talk', 'presentation', [textSlide('Welcome'), textSlide('First point'), grouped('Say it together', 'Chorus')])
    await invoke(h.page, 'library:saveItem', talk)
    await setStore('refreshLibrary')
    expect((await invoke<LibrarySnapshot>(h.page, 'library:snapshot')).items.find((i) => i.id === talk.id)?.kind).toBe('presentation')
    await open(talk)
    await card(0).click()
    await expect.poll(shown).toEqual({ itemId: talk.id, index: 0 })
    await h.page.keyboard.press('c')
    await expect.poll(shown, { timeout: 5000 }).toEqual({ itemId: talk.id, index: 2 })
    await invoke(h.page, 'program:clear')
  })
})

test.describe('songs made in the app', () => {
  test('Import text makes a song, with the pasted sections as groups, in Songs', async () => {
    await open(deck)
    await h.page.click('button:has-text("+ Add content")')
    await h.page.getByRole('menuitem').filter({ hasText: /^Import text/ }).first().click()
    const dialog = h.page.getByRole('dialog', { name: 'Import text' })
    await expect(dialog).toBeVisible()
    await dialog.getByLabel('Import into').selectOption('new')
    await dialog.getByLabel('Text to import').fill('[Verse 1]\nMade in the app today\n\nChorus:\nSing it once again')
    await dialog.getByLabel('Presentation name').fill('Made In The App')
    await expect(dialog).toContainText('2 slides ready', { timeout: 5000 })
    await dialog.getByRole('button', { name: 'Import' }).click()

    const made = async (): Promise<ServiceItem | undefined> =>
      (await invoke<LibrarySnapshot>(h.page, 'library:snapshot')).items.find((i) => i.name === 'Made In The App')
    await expect.poll(async () => (await made())?.kind, { timeout: 6000 }).toBe('song')
    const it = (await made())!
    expect(it.slides.map((s) => s.group)).toEqual(['Verse 1', 'Chorus'])
    const snap = await invoke<LibrarySnapshot>(h.page, 'library:snapshot')
    expect(snap.folders.find((f) => f.id === it.folderId)?.name).toBe('Songs')
  })

  test('a presentation becomes a song when lyrics are typed into it, and stops being one without them', async () => {
    const kind = async (): Promise<string | undefined> =>
      (await invoke<LibrarySnapshot>(h.page, 'library:snapshot')).items.find((i) => i.id === deck.id)?.kind
    const lyrics = [
      grouped('Morning light upon the mountain\nEvery valley hears it ring', 'Verse 1'),
      grouped('Lift a song across the water\nAll the islands rise and sing', 'Chorus')
    ]
    await invoke(h.page, 'library:saveItem', { ...deck, slides: [...deck.slides, ...lyrics] })
    await expect.poll(kind).toBe('song')
    await invoke(h.page, 'library:saveItem', deck)
    await expect.poll(kind).toBe('presentation')
  })
})

test.describe('the follower takes its place from the operator', () => {
  const first = item('Mountain Morning Song', 'song', [
    textSlide('Morning breaks upon the mountain bright and clear'),
    textSlide('Rivers run and valleys ring with joyful sound'),
    textSlide('Every tree along the hillside claps its hands')
  ])
  const second = item('Harbour Evening Song', 'song', [
    textSlide('Lanterns glow along the quiet harbour wall'),
    textSlide('Boats come home beneath a violet evening sky'),
    textSlide('Sailors sing their thanks for safe return tonight'),
    textSlide('Gulls are resting on the silver water now')
  ])

  test.beforeAll(async () => {
    for (const it of [first, second]) await invoke(h.page, 'library:saveItem', it)
    const list: Playlist = {
      id: makeId(),
      name: 'Follower list',
      itemIds: [first.id, second.id],
      createdAt: Date.now(),
      updatedAt: Date.now()
    }
    await invoke(h.page, 'library:savePlaylist', list)
    const session: Session = {
      id: makeId(),
      name: 'Praise & Worship',
      start: '09:00',
      duration: 1800,
      kind: segmentKind('Praise & Worship'),
      triggerItemId: null,
      triggerSlideIndex: null,
      triggered: false,
      playlistId: list.id
    }
    const schedule: Schedule = { id: makeId(), name: 'Follower Sunday', sessions: [session], createdAt: Date.now(), updatedAt: Date.now() }
    await goTo(h.page, 'timer')
    await h.page.evaluate(
      async (sch) =>
        (window as unknown as { __STORE__: { getState: () => { saveSchedule: (s: unknown) => Promise<void> } } }).__STORE__
          .getState()
          .saveSchedule(sch),
      schedule
    )
    await invoke(h.page, 'transcribe:start')
    await asr.connected()
    await invoke(h.page, 'director:use', schedule.id, list.id)
    await invoke(h.page, 'director:start')
    await invoke(h.page, 'director:goToSegment', 0)
    await invoke(h.page, 'program:clear')
  })

  const director = (): Promise<DirectorState> => invoke<DirectorState>(h.page, 'director:state')

  test('clicking a slide of another song moves the follower there, and it follows on from it', async () => {
    // The follower finds the first song on its own.
    asr.say('Morning breaks upon the mountain bright and clear', true)
    await expect.poll(async () => (await director()).songId, { timeout: 8000 }).toBe(first.id)

    // The operator puts up the second song's second slide.
    await open(second)
    await card(1).click()
    await expect.poll(shown).toEqual({ itemId: second.id, index: 1 })

    // The follower's place is now that slide, before anything more is heard.
    await expect
      .poll(async () => {
        const d = await director()
        return `${d.songId}:${d.slideIndex}`
      }, { timeout: 8000 })
      .toBe(`${second.id}:1`)

    // And the next line of that song moves on inside it.
    asr.say('Sailors sing their thanks for safe return tonight', true)
    await expect.poll(shown, { timeout: 8000 }).toEqual({ itemId: second.id, index: 2 })
  })
})

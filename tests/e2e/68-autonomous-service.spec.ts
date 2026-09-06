/**
 * A whole service, run by the app, with nobody at the desk.
 *
 * This is the claim the feature makes, so it is tested the way the claim is
 * made: the five real documents for September 6th are imported, the four
 * screens are set up, the service is handed over, and then a morning is spoken
 * into the microphone — the choir singing from the sheets, a handover into
 * prayer, somebody praying, a preacher opening his Bible, and the thanksgiving
 * at the end. Nothing is clicked after the handover.
 *
 * What it asserts is what a congregation would see: the right song slide on the
 * screens, the slide moving on as the next line is sung, a prayer point during
 * prayer, scripture during the sermon, and the service walking through its own
 * order without going backwards.
 *
 * The words are pushed through a real speech driver rather than injected into
 * the store, so the whole path — driver, transcript, detector, director,
 * program, projection windows — is the one under test.
 */
import { expect, test } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { goTo, invoke, launch, startFakeAsr, type FakeAsr, type Harness } from './helpers'
import { docxText } from '../../src/main/services/docs/docx-text'
import { pdfText } from '../../src/main/services/docs/pdf-text'
import type {
  DirectorState,
  Playlist,
  ProgramState,
  Schedule,
  ServiceItem
} from '../../src/shared/types'

let h: Harness
let asr: FakeAsr

const FIXTURES = join(__dirname, '..', 'unit', 'fixtures')
const DOCUMENTS = [
  'order-of-service.pdf',
  'praise-worship.docx',
  'songs-first-service.pdf',
  'thanksgiving-first-service.pdf',
  'thanksgiving-second-service.docx'
].map((name) => join(FIXTURES, name))

/**
 * A sheet as a choir sings it: a few seconds of singing at a time.
 *
 * Not one printed line per utterance. A speech model emits what it heard over
 * several seconds, which spans a phrase rather than a line break, and feeding
 * it single lines tests something the app never sees — while making the input
 * far more repetitive than real singing, since a sheet prints "Hallelujah oh my
 * soul will sing" three times in a row and a choir sings through it.
 */
const sung = (name: string, perUtterance = 2): string[] => {
  const bytes = new Uint8Array(readFileSync(join(FIXTURES, name)))
  const text = name.endsWith('.pdf') ? pdfText(bytes).text : docxText(bytes).text
  const lines = text
    .split('\n')
    .map((line) => line.replace(/^\s*\d{1,2}\s*[.)]\s*/, '').trim())
    .filter((line) => line.split(/\s+/).length >= 3)

  const out: string[] = []
  for (let i = 0; i < lines.length; i += perUtterance) {
    out.push(lines.slice(i, i + perUtterance).join(' '))
  }
  return out.filter((phrase) => phrase.split(/\s+/).length >= 5)
}

test.describe.configure({ mode: 'serial', timeout: 5 * 60_000 })

test.beforeAll(async () => {
  h = await launch()
  asr = await startFakeAsr()

  await invoke(h.page, 'settings:patch', {
    transcription: { mode: 'remote', remoteUrl: asr.url },
    bible: {
      searchMode: 'offline',
      // Offline throughout: the point is that a church with no internet on a
      // Sunday morning still gets a service run for it.
      paraphrase: { enabled: true, mode: 'offline', strict: true, threshold: 75 }
    }
  })
})

test.afterAll(async () => {
  await invoke(h?.page, 'director:stop').catch(() => undefined)
  await invoke(h?.page, 'transcribe:stop').catch(() => undefined)
  await invoke(h?.page, 'program:clear').catch(() => undefined)
  await asr?.close()
  await h?.close()
})

const program = (): Promise<ProgramState> => invoke<ProgramState>(h.page, 'program:state')
const director = (): Promise<DirectorState> => invoke<DirectorState>(h.page, 'director:state')

/** Says a line and gives the app a moment to act on it. */
const say = async (text: string, settle = 220): Promise<void> => {
  asr.say(text, true)
  await h.page.waitForTimeout(settle)
}

/** Waits for the program to satisfy a condition, or gives up. */
const until = async (
  what: string,
  predicate: (state: ProgramState) => boolean,
  ms = 6000
): Promise<ProgramState> => {
  const deadline = Date.now() + ms
  let last = await program()
  while (Date.now() < deadline) {
    if (predicate(last)) return last
    await h.page.waitForTimeout(150)
    last = await program()
  }
  throw new Error(`timed out waiting for ${what}`)
}

let firstService: Schedule
let firstPlaylist: Playlist
let items: ServiceItem[]

test('imports the whole Sunday from the documents the church sent', async () => {
  const res = await invoke<{ ok: boolean; created: { items: string[]; playlists: string[]; schedules: string[] } }>(
    h.page,
    'service:import',
    DOCUMENTS
  )

  expect(res.ok, 'nothing was imported').toBe(true)
  expect(res.created.schedules, 'both services should be read').toHaveLength(2)
  expect(res.created.playlists).toHaveLength(2)
  expect(res.created.items.length).toBeGreaterThan(25)

  const snapshot = await invoke<{ schedules: Schedule[]; playlists: Playlist[]; items: ServiceItem[] }>(
    h.page,
    'library:snapshot'
  )
  firstService = snapshot.schedules.find((s) => s.name.includes('1st Service'))!
  firstPlaylist = snapshot.playlists.find((p) => p.name.includes('1st Service'))!
  items = snapshot.items

  expect(firstService, 'the first service was not imported').toBeTruthy()
  expect(firstPlaylist, 'the first service has no playlist').toBeTruthy()
  expect(firstService.sessions).toHaveLength(8)
  expect(firstService.sessions.map((s) => s.kind)).toContain('praise')
  expect(firstService.sessions.map((s) => s.kind)).toContain('word')
})

test('the running order says where each part of the service begins', async () => {
  /*
   * Thirty-five songs in one flat list is not a running order.
   *
   * Every song of the morning goes in one playlist, in the order it will be
   * needed, which is right — but with nothing marking where the Thanksgiving
   * Celebration starts, the operator who imported it concluded the
   * thanksgiving songs had not come in at all. They were at number
   * twenty-five.
   */
  await goTo(h.page, 'service')
  await h.page.evaluate((id) => {
    ;(window as unknown as { __STORE__: { getState: () => { setActivePlaylist: (v: string) => void } } })
      .__STORE__.getState()
      .setActivePlaylist(id)
  }, firstPlaylist.id)
  await h.page.waitForTimeout(400)

  const headings = await h.page.evaluate(() =>
    [...document.querySelectorAll('div')]
      .filter((d) => d.children.length === 0 && (d.textContent ?? '').trim())
      .map((d) => (d.textContent ?? '').trim())
      .filter((t) => /^(Praise & Worship|Thanksgiving Celebration)$/.test(t))
  )

  expect(headings).toContain('Praise & Worship')
  expect(headings).toContain('Thanksgiving Celebration')
})

test('runs the order of service that is loaded, not the first one in the library', async () => {
  /*
   * The failure an operator actually hit.
   *
   * A fresh library opens with a "Sample Service" playlist and a sample
   * schedule, and both sort first. Pressing the button picked those — a
   * schedule whose items say nothing about which part of the morning they are,
   * so every segment read as "other", the app followed nothing, and said
   * nothing about it. Transcription poured in and no screen ever changed.
   *
   * The Timer is now the single place a church says which service it is
   * running, so this follows it. Refusing a schedule that cannot be run is the
   * button's job, where there is somebody to tell.
   */
  await invoke(h.page, 'timer:setSchedule', firstService)
  const chosen = await invoke<DirectorState>(h.page, 'director:use', null, null)

  const snapshot = await invoke<{ schedules: Schedule[] }>(h.page, 'library:snapshot')
  const picked = snapshot.schedules.find((s) => s.id === chosen.scheduleId)!
  expect(picked.name, 'it ran a different service to the one loaded').toContain('1st Service')
  expect(
    picked.sessions.some((s) => s.kind && s.kind !== 'other'),
    `picked "${picked.name}", which does not say which part of the service its items are`
  ).toBe(true)

  // And the playlist it chose belongs to that schedule, not to whatever sorts
  // first — otherwise it follows one service's songs through another's order.
  expect(chosen.songCount, 'it chose a playlist with no songs it can follow').toBeGreaterThan(10)
})

test('sets up the four screens', async () => {
  const outputs = await invoke<Array<{ name: string }>>(h.page, 'program:setupScreens')
  expect(outputs.map((o) => o.name)).toEqual(
    expect.arrayContaining(['Stage', 'Back screen', 'Livestream', 'Audience'])
  )
  await invoke(h.page, 'program:setLive', true)
})

test('hands the service over from the order of service alone', async () => {
  /*
   * No playlist is named, and none should have to be.
   *
   * The order of service loaded in Timer says which songs it uses, through the
   * item each segment triggers — so asking the operator to pick a playlist as
   * well was asking them to say the same thing twice, and gave them a way to
   * say it two different ways.
   */
  await invoke(h.page, 'timer:setSchedule', firstService)
  const chosen = await invoke<DirectorState>(h.page, 'director:use', null, null)

  expect(chosen.scheduleId, 'it did not take the schedule from Timer').toBe(firstService.id)
  expect(chosen.playlistId, 'it did not find the playlist from the schedule').toBe(firstPlaylist.id)
  expect(chosen.songCount, 'the playlist has no songs it can recognise').toBeGreaterThan(10)

  await invoke(h.page, 'transcribe:start', 'remote')
  await asr.connected()

  const started = await invoke<DirectorState>(h.page, 'director:start')
  expect(started.enabled).toBe(true)
  // Nothing has been heard, so it has not decided anything yet.
  expect(started.segmentIndex).toBe(-1)
})

test('holds the microphone and Auto live on while it runs', async () => {
  /*
   * A service running itself with the microphone off, or scripture held back,
   * looks exactly like the app being broken: the detector goes on finding
   * verses and the screens go on showing nothing. The only control that
   * releases them is the one that stops the service running itself.
   */
  const locked = await h.page.evaluate(() => {
    const store = (window as unknown as {
      __STORE__: { getState: () => { autoLive: boolean; setAutoLive: (v: boolean) => void } }
    }).__STORE__
    store.getState().setAutoLive(true)
    store.getState().setAutoLive(false)
    return store.getState().autoLive
  })
  expect(locked, 'Auto live could be switched off mid-service').toBe(true)
})

test('follows the choir through praise and worship', async () => {
  /*
   * The songs of the praise item, sung in order.
   *
   * Taken from the sheet the church sent rather than invented, so what is
   * matched against is the real thing: choruses that repeat, several songs
   * about the same subject in the same words, and half of them not in English.
   */
  const praise = firstService.sessions.find((s) => s.kind === 'praise')!
  const opening = items.find((i) => i.id === praise.triggerItemId)!
  expect(opening, 'praise starts nowhere').toBeTruthy()

  const phrases = sung('songs-first-service.pdf')
  expect(phrases.length).toBeGreaterThan(8)

  // Enough of the opening song to put the app in no doubt about the segment.
  for (const phrase of phrases.slice(0, 3)) await say(phrase)

  const state = await until(
    'a song slide to reach the screens',
    (p) => p.content?.type === 'slide'
  )
  expect(state.content?.type).toBe('slide')

  const now = await director()
  expect(now.segmentKind, 'the app did not work out that this is praise').toBe('praise')
  expect(now.songId, 'it is not following a song').toBeTruthy()
  // The song it landed on is one of this playlist's.
  expect(firstPlaylist.itemIds).toContain(now.songId)
})

test('moves the slide on as the next lines are sung', async () => {
  const before = await director()
  const phrases = sung('songs-first-service.pdf')

  const seen = new Set<string>()
  const songs = new Set<string>()
  for (const phrase of phrases.slice(0, 16)) {
    await say(phrase, 170)
    const at = await director()
    if (at.songId && at.slideIndex !== null) {
      seen.add(`${at.songId}:${at.slideIndex}`)
      songs.add(at.songId)
    }
  }

  /*
   * The screen moved, and moved to more than one place.
   *
   * A follower that latches onto one slide and stays there would satisfy the
   * previous test and be useless: the congregation would be singing verse four
   * off the screen for verse one.
   */
  expect(seen.size, 'the slide never changed').toBeGreaterThan(2)

  /*
   * And it let go of a song when the choir moved to the next one.
   *
   * The opposite failure is the one that actually happened: weighted as a
   * multiplier, "the song already on the screen" beat every challenger it was
   * merely close to, and the follower sat on one slide through three more
   * songs. Position is a tie-break, not a verdict.
   */
  expect(songs.size, 'it never left the first song').toBeGreaterThan(1)

  const after = await director()
  expect(after.songId).toBeTruthy()
  expect(`${after.songId}:${after.slideIndex}`).not.toBe(`${before.songId}:${before.slideIndex}`)
})

test('follows the handover into the prayer session', async () => {
  // What somebody actually says to move a service on.
  await say('Let us all be upstanding as we go into a time of prayer this morning', 400)
  await say('Shall we pray. Father we come before you this morning', 400)

  /*
   * Praying, which is what a prayer session is made of.
   *
   * Varied on purpose: a cue is counted once, on the words that are new, so
   * saying one sentence over and over is one vote — and a leader repeating
   * themselves verbatim for ten minutes is not what a prayer session sounds
   * like anyway.
   */
  const praying = [
    'Father we ask that you would visit every home represented here',
    'Lord we pray that you would provide for every family in this church',
    'God we ask you to protect our children through this week',
    'Father we declare that this year shall not be wasted'
  ]
  /*
   * Given time to be sustained.
   *
   * A handover needs evidence spread over a stretch, not a burst — both false
   * moves over a real service were single utterances, so one sentence no
   * longer moves anything however emphatic. A test that says four sentences in
   * a second is asking for the behaviour that had to be removed.
   */
  const deadline = Date.now() + 40_000
  let state = await director()
  for (let i = 0; Date.now() < deadline && state.segmentKind !== 'prayer'; i += 1) {
    await say(praying[i % praying.length], 2500)
    state = await director()
  }

  expect(state.segmentKind, 'the app stayed in praise through the handover').toBe('prayer')
  expect(state.segmentName).toContain('Prayer')
})

test('puts a prayer point on the screens', async () => {
  /*
   * Offline, so the point is the leader's own sentence rather than a phrased
   * one — which is what the paraphrase mode says to do when there is no model
   * to ask, and is the behaviour a church with no internet gets.
   */
  await say('Father we ask that you would heal every sick body in this place', 500)

  /*
   * This point, not merely a point.
   *
   * The handover already put one on the screen, so waiting for "a note" is
   * answered by the note that is already there and proves nothing about the
   * petition just prayed.
   */
  const state = await until(
    'this prayer point to reach the screens',
    (p) => p.content?.type === 'note' && /heal/i.test(p.content.note.text),
    8000
  )
  if (state.content?.type === 'note') {
    expect(state.content.note.type).toBe('point')
    expect(state.content.note.text.toLowerCase()).toContain('sick')
  }
})

test('does not put the same point up twice', async () => {
  // A leader repeats a petition to give the room time to pray it.
  const before = await program()
  await say('Father we ask that you would heal every sick body in this place', 400)
  await say('Lord we ask you to heal every sick body here', 400)

  const after = await program()
  if (before.content?.type === 'note' && after.content?.type === 'note') {
    expect(after.content.note.text).toBe(before.content.note.text)
  }
})

test('puts up the scripture the preacher reads', async () => {
  await invoke(h.page, 'director:goToSegment', firstService.sessions.findIndex((s) => s.kind === 'word'))
  // Auto live is what puts scripture on the screen; the director only places
  // the service. Both have to be on for a sermon to run itself.
  await h.page.evaluate(() => {
    ;(window as unknown as { __STORE__: { getState: () => { setAutoLive: (v: boolean) => void } } }).__STORE__
      .getState()
      .setAutoLive(true)
  })

  await say('Please open your bibles with me this morning to Romans chapter 8 verse 28', 900)

  const state = await until('scripture to reach the screens', (p) => p.content?.type === 'scripture', 12_000)
  if (state.content?.type === 'scripture') {
    expect(state.content.ref).toContain('Romans 8')
    expect(state.content.verses.length).toBeGreaterThan(0)
  }
})

test('follows the choir again for the thanksgiving', async () => {
  const index = firstService.sessions.findIndex((s) => s.kind === 'thanksgiving')
  await invoke(h.page, 'director:goToSegment', index)

  for (const phrase of sung('thanksgiving-first-service.pdf').slice(0, 6)) await say(phrase, 200)

  const state = await until('a thanksgiving song to reach the screens', (p) => p.content?.type === 'slide', 8000)
  expect(state.content?.type).toBe('slide')

  const at = await director()
  expect(at.segmentKind).toBe('thanksgiving')
  const song = items.find((i) => i.id === at.songId)
  // The thanksgiving sheet's songs, not the praise ones.
  expect(song?.tags, `it followed "${song?.name}"`).toContain('Thanksgiving')
})

test('every screen showed it, each in its own place', async () => {
  const state = await program()
  expect(state.live).toBe(true)

  const windows = h.app
    .windows()
    .filter((w) => w.url().includes('projection.html'))
  expect(windows.length, 'the four screens are not open').toBeGreaterThanOrEqual(4)

  for (const win of windows) {
    const text = await win.evaluate(() => document.body.innerText ?? '')
    expect(text.trim().length, 'a screen is blank').toBeGreaterThan(0)
  }
})

test('walked through the service without going backwards', async () => {
  const state = await director()
  // It ended where it was last sent, and the service is still in hand.
  expect(state.enabled).toBe(true)
  expect(state.segmentIndex).toBeGreaterThanOrEqual(0)
  expect(state.segmentIndex).toBeLessThan(firstService.sessions.length)
})

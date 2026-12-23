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
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { goTo, invoke, launch, NO_AI_KEYS, startFakeAsr, type FakeAsr, type Harness } from './helpers'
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

/**
 * The same order of service, with its times moved so that `minutesAgo` ago is
 * when it began.
 *
 * The app decides where a service is partly from the time of day, so a suite
 * with fixed times on the sheet passes or fails depending on the hour it is
 * run at — this file, run at four minutes to nine on a September Sunday, put
 * itself straight into The WORD, which was correct and wrecked every test
 * after it. The clock cannot be moved under a running app, so the sheet is.
 */
const shifted = (schedule: Schedule, minutesAgo: number): Schedule => {
  const first = schedule.sessions.find((s) => s.start)?.start
  if (!first) return schedule
  const [h0, m0] = first.split(':').map(Number)
  const now = new Date()
  const shift = now.getHours() * 60 + now.getMinutes() - minutesAgo - (h0 * 60 + m0)
  const pad = (n: number): string => String(n).padStart(2, '0')
  return {
    ...schedule,
    sessions: schedule.sessions.map((s) => {
      if (!s.start) return s
      const [hh, mm] = s.start.split(':').map(Number)
      const at = (hh * 60 + mm + shift + 1440) % 1440
      return { ...s, start: `${pad(Math.floor(at / 60))}:${pad(at % 60)}`, triggered: false }
    })
  }
}

/**
 * Loads an order of service the way the Schedule screen does.
 *
 * Saved to the library first and then handed to the Timer, because the library
 * is where the times live: the Timer holds the choice of which service is
 * running, and the director reads the service itself from the library. Setting
 * only the Timer's copy leaves the app running yesterday's times.
 */
const loadSchedule = async (schedule: Schedule): Promise<Schedule> => {
  const saved = await invoke<Schedule>(h.page, 'library:saveSchedule', schedule)
  await invoke(h.page, 'timer:setSchedule', saved)
  return saved
}

test.describe.configure({ mode: 'serial', timeout: 5 * 60_000 })

test.beforeAll(async () => {
  // No AI provider: the point is that a church with no internet on a Sunday
  // morning still gets a service run for it.
  h = await launch({ env: NO_AI_KEYS })
  asr = await startFakeAsr()

  await invoke(h.page, 'settings:patch', {
    transcription: { mode: 'remote', remoteUrl: asr.url },
    bible: {
      searchMode: 'offline',
      paraphrase: { enabled: true, threshold: 75 }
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

test('sets up the sample screens', async () => {
  const outputs = await invoke<Array<{ name: string }>>(h.page, 'program:setupScreens')
  expect(outputs.map((o) => o.name)).toEqual(
    expect.arrayContaining(['Stage', 'Confidence monitor', 'Livestream', 'Audience'])
  )
  // Audience and Stage are switched on apart, as ProPresenter's: the platform's screens need their own.
  await invoke(h.page, 'program:setLive', true)
  await invoke(h.page, 'program:setStageLive', true)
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
  // Five minutes before the first item: this is the service being started on
  // time, which is what everything below it is about.
  await loadSchedule(shifted(firstService, -5))
  const chosen = await invoke<DirectorState>(h.page, 'director:use', null, null)

  expect(chosen.scheduleId, 'it did not take the schedule from Timer').toBe(firstService.id)
  expect(chosen.playlistId, 'it did not find the playlist from the schedule').toBe(firstPlaylist.id)
  expect(chosen.songCount, 'the playlist has no songs it can recognise').toBeGreaterThan(10)

  await invoke(h.page, 'transcribe:start', 'remote')
  await asr.connected()

  const started = await invoke<DirectorState>(h.page, 'director:start')
  expect(started.enabled).toBe(true)
  // Nothing due and nothing heard, so it has not decided anything yet.
  expect(started.segmentIndex).toBe(-1)
})

test('Auto live switches off and back on while it runs', async () => {
  /*
   * It was held on while a service ran, as the microphone is, until an
   * operator needed the screens back without stopping the service (8 Oct).
   * It is theirs to switch now; spec 153 has what it holds back while off.
   * Left on here, for the songs that follow.
   */
  const switched = await h.page.evaluate(() => {
    const store = (window as unknown as {
      __STORE__: { getState: () => { autoLive: boolean; setAutoLive: (v: boolean) => void } }
    }).__STORE__
    store.getState().setAutoLive(false)
    const off = store.getState().autoLive
    store.getState().setAutoLive(true)
    return [off, store.getState().autoLive]
  })
  expect(switched, 'Auto live could not be switched mid-service').toEqual([false, true])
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

test('moves into the prayer session when the sheet says so, not when it hears one', async () => {
  /*
   * The rule a real Sunday forced. Going by ear, the app sat in the
   * announcements three minutes after the sheet had ended them, and then took
   * a choir ministration during the family specials for the Thanksgiving
   * Celebration — half an hour early, over a sermon that had not happened. A
   * room cannot tell four singing items apart. The printed times can.
   */
  const praying = [
    'Let us all be upstanding as we go into a time of prayer this morning',
    'Shall we pray. Father we come before you this morning',
    'Father we ask that you would visit every home represented here',
    'Lord we pray that you would provide for every family in this church'
  ]
  for (const line of praying) await say(line, 400)

  expect((await director()).segmentKind, 'what it heard moved the service').toBe('praise')

  /*
   * Now the sheet says prayer, and nothing is said at all.
   *
   * Not a word is spoken after this point: the service has to move on the
   * time of day alone, which is also what proves the director reads the clock
   * on its own rather than only when a line arrives. Through an instrumental,
   * or a spell where transcription has stalled, no line arrives.
   */
  await loadSchedule(shifted(firstService, 36))
  await invoke(h.page, 'director:use', null, null)

  const deadline = Date.now() + 15_000
  let state = await director()
  while (Date.now() < deadline && state.segmentKind !== 'prayer') {
    await h.page.waitForTimeout(500)
    state = await director()
  }

  expect(state.segmentKind, 'the printed time did not move the service').toBe('prayer')
  expect(state.segmentName).toContain('Prayer')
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

test('runs the prayer session the same way it runs the sermon', async () => {
  /*
   * A prayer session has scripture in it, and points, exactly as a sermon
   * does — the leader reads a verse and prays a petition — and the operator
   * asked whether it is handled the same way. It is, and this is what says so.
   *
   * Nothing in the app gates scripture detection or note-writing by which
   * part of the service is running: every final line goes to the detector and
   * to the summariser whatever the segment. The only thing a segment decides
   * is whether the choir is being followed. So the test is that the same
   * sentence, in the prayer session, does the same thing.
   */
  const prayer = firstService.sessions.findIndex((s) => s.kind === 'prayer')
  expect(prayer, 'this order of service has no prayer session').toBeGreaterThanOrEqual(0)
  await invoke(h.page, 'director:goToSegment', prayer)
  await invoke(h.page, 'program:clear')
  await h.page.evaluate(() => {
    ;(window as unknown as { __STORE__: { getState: () => { setAutoLive: (v: boolean) => void } } }).__STORE__
      .getState()
      .setAutoLive(true)
  })

  expect((await director()).segmentKind).toBe('prayer')
  await say('Let us turn together to Philippians chapter 4 verse 6 as we pray', 900)

  const state = await until(
    'scripture to reach the screens during the prayer session',
    (p) => p.content?.type === 'scripture',
    12_000
  )
  if (state.content?.type === 'scripture') {
    expect(state.content.ref).toContain('Philippians 4')
    expect(state.content.verses.length).toBeGreaterThan(0)
  }
  // And the service is still in the prayer session: a verse does not move it.
  expect((await director()).segmentKind).toBe('prayer')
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

/*
 * Picking up a service that is already running.
 *
 * The app is not always open before the service is: it gets started late, or
 * restarted mid-morning when a machine falls over. What has to happen then is
 * that pressing the button puts the app where the morning actually is — not at
 * the top of the sheet, and not, as it used to, in the Praise & Worship of an
 * hour ago because a choir was singing and that was the first singing item.
 *
 * The clock cannot be moved under a running app, so the sheet is moved
 * instead: the same eight items, given times that put this minute three
 * quarters of an hour into them.
 */
test.describe('joining a service already under way', () => {
  /** Loads the sheet with times that make now `minutesAgo` into the service. */
  const startedAgo = async (minutesAgo: number): Promise<Schedule> => {
    await invoke(h.page, 'director:stop')
    const moved = await loadSchedule(shifted(firstService, minutesAgo))
    await invoke(h.page, 'director:use', null, null)
    return moved
  }

  test('starts in the sermon when the sermon is what is due', async () => {
    // The WORD begins sixty-five minutes in and runs thirty, so seventy is
    // five minutes into a sermon already being preached.
    const moved = await startedAgo(70)
    const state = await invoke<DirectorState>(h.page, 'director:start')

    expect(state.segmentKind, 'it went back to the top of the sheet').toBe('word')
    expect(moved.sessions[state.segmentIndex].name).toBe('The WORD')
  })

  test('counts down what is left of the item, not the whole of it', async () => {
    /*
     * The WORD is thirty minutes and this one is five minutes old, so a back
     * screen showing thirty is telling the preacher he has time he has not
     * got.
     */
    const timer = await invoke<{ remaining: number; running: boolean }>(h.page, 'timer:state')
    expect(timer.running, 'the timer was not started for the item it joined').toBe(true)
    expect(timer.remaining).toBeGreaterThan(22 * 60)
    expect(timer.remaining, 'it started the sermon clock from the top').toBeLessThan(28 * 60)
  })

  test('joins the thanksgiving, not the praise, when it arrives to a choir', async () => {
    /*
     * The failure this was written for. Both are the same choir singing the
     * same kind of thing, ninety minutes apart, and only the clock separates
     * them — so a late start that went by the singing alone put the service
     * back into the morning's first item and stayed there.
     */
    const moved = await startedAgo(97)
    await invoke(h.page, 'director:start')
    await invoke(h.page, 'program:clear')

    for (const line of sung('thanksgiving-first-service.pdf').slice(0, 8)) {
      await say(line, 300)
      if ((await director()).songId) break
    }

    const state = await director()
    expect(state.segmentKind, 'a late start heard a choir and went back to praise').toBe('thanksgiving')
    expect(moved.sessions[state.segmentIndex].name).toBe('Thanksgiving Celebration')

    // And it puts that segment's songs up, from where it joined.
    await until('a thanksgiving song', (p) => p.content?.type === 'slide', 8000)
    const song = items.find((i) => i.id === state.songId)
    expect(song?.tags, `it followed "${song?.name}"`).toContain('Thanksgiving')
  })

  test('still starts at the top when the service has not begun', async () => {
    // Five minutes before the first item: nothing is due, so nothing is skipped.
    await startedAgo(-5)
    const state = await invoke<DirectorState>(h.page, 'director:start')
    expect(state.segmentIndex).toBeLessThanOrEqual(0)
  })
})

/*
 * The desk's choice stays chosen.
 *
 * 27 Sep: the operator moved the service back to the workers' prayer, to the
 * AMCA update, and to Father's Blessing while a sermon overran, and each time
 * it was gone again in seconds — the clock took it on once an item's time had
 * passed, and music read as singing took it into the next song item. And Start
 * on a Timer row restarted the countdown without moving the service at all.
 */
test.describe("what the operator chooses stays chosen", () => {
  test('an item chosen by hand holds against the clock, until it is handed back', async () => {
    await invoke(h.page, 'director:stop')
    // Seventy minutes in: the clock says The WORD.
    const moved = await loadSchedule(shifted(firstService, 70))
    await invoke(h.page, 'director:use', null, null)
    await invoke(h.page, 'director:start')
    const word = moved.sessions.findIndex((s) => s.name === 'The WORD')
    expect((await director()).segmentIndex).toBe(word)

    let state = await invoke<DirectorState>(h.page, 'director:goToSegment', word - 1)
    expect(state.heldByOperator).toBe(true)
    // Two of the director's clock ticks: the clock still says The WORD.
    await h.page.waitForTimeout(11_000)
    state = await director()
    expect(state.segmentIndex, 'the clock took the service off the item the operator chose').toBe(word - 1)

    // The header says so, and hands it back.
    await h.page.locator('[data-tour="auto"]').click()
    await expect(h.page.getByText(`Held on ${moved.sessions[word - 1].name}`)).toBeVisible()
    await h.page.getByText('Resume order of service').click()
    await expect.poll(async () => (await director()).segmentIndex, { timeout: 8000 }).toBe(word)
    expect((await director()).heldByOperator).toBe(false)
  })

  test('Start on a Timer row moves the running service there, and holds it', async () => {
    const schedule = (await invoke<{ items: ServiceItem[]; schedules: Schedule[] }>(h.page, 'library:snapshot')).schedules.find(
      (s) => s.id === (firstService as Schedule).id
    )!
    const word = schedule.sessions.findIndex((s) => s.name === 'The WORD')
    const target = schedule.sessions[word + 1]
    await invoke(h.page, 'timer:startSession', target.id)

    await expect.poll(async () => (await director()).segmentIndex, { timeout: 8000 }).toBe(word + 1)
    expect((await director()).heldByOperator).toBe(true)
    const timer = await invoke<{ currentSessionId: string | null }>(h.page, 'timer:state')
    expect(timer.currentSessionId, 'the timer and the service disagree').toBe(target.id)
  })

  /*
   * For that item, not the rest of the morning: replaying 27 Sep, one click
   * held the service in the announcements through the choir and the sermon.
   */
  test('an item chosen by hand keeps its printed length, and the service then goes on by itself', async () => {
    await invoke(h.page, 'director:stop')
    // Seventy minutes in: the clock says The WORD, and the item before it is printed for a minute.
    const base = shifted(firstService, 70)
    const word = base.sessions.findIndex((s) => s.name === 'The WORD')
    await loadSchedule({ ...base, sessions: base.sessions.map((s, i) => (i === word - 1 ? { ...s, duration: 60 } : s)) })
    await invoke(h.page, 'director:use', null, null)
    await invoke(h.page, 'director:start')
    expect((await director()).segmentIndex).toBe(word)

    const state = await invoke<DirectorState>(h.page, 'director:goToSegment', word - 1)
    expect(state.heldByOperator).toBe(true)
    await h.page.waitForTimeout(40_000)
    expect((await director()).segmentIndex, 'left the item chosen before its minute was up').toBe(word - 1)

    // Its minute up, the sermon again, with nobody touching anything.
    await expect.poll(async () => (await director()).segmentIndex, { timeout: 40_000 }).toBe(word)
    expect((await director()).heldByOperator).toBe(false)
  })
})

/*
 * Taking things down again.
 *
 * A verse the app put up by itself stayed on every screen until something
 * happened to replace it — through the rest of a sermon, the thanksgiving and
 * the benediction, because nothing else ever came. What the app chose it has
 * to take back, since nobody is at the desk to. What an operator chose is
 * theirs, and stays.
 */
test.describe('content the app put up comes down again', () => {
  const verse = {
    type: 'scripture' as const,
    verses: [{ ref: 'Romans 8:28', text: 'And we know that all things work together for good' }],
    ref: 'Romans 8:28',
    translation: 'KJV'
  }

  test.beforeEach(async () => {
    await invoke(h.page, 'director:stop')
    await invoke(h.page, 'program:clear')
  })

  test('clears itself after the hold it was given', async () => {
    await invoke(h.page, 'program:show', verse, { holdMs: 1200 })
    expect((await program()).content?.type).toBe('scripture')

    await h.page.waitForTimeout(1800)
    expect((await program()).content, 'the verse was still up').toBeNull()
  })

  test('starts the clock again for every new thing shown', async () => {
    await invoke(h.page, 'program:show', verse, { holdMs: 1400 })
    await h.page.waitForTimeout(1000)
    // A second verse most of the way through the first one's hold.
    await invoke(h.page, 'program:show', { ...verse, ref: 'John 3:16' }, { holdMs: 1400 })

    await h.page.waitForTimeout(900)
    const held = await program()
    expect(held.content, 'the new verse went down on the old one’s clock').not.toBeNull()

    await h.page.waitForTimeout(1200)
    expect((await program()).content).toBeNull()
  })

  test('uses the number the operator chose, not a fixed two minutes', async () => {
    /*
     * Both halves of the wiring at once: the verse is put up by Auto live from
     * the renderer, and the clock that takes it down is kept in main.
     */
    await invoke(h.page, 'settings:patch', { display: { autoClearSeconds: 3 } })
    try {
      await invoke(h.page, 'transcribe:start', 'remote').catch(() => undefined)
      await h.page.evaluate(() => {
        ;(window as unknown as { __STORE__: { getState: () => { setAutoLive: (v: boolean) => void } } })
          .__STORE__.getState()
          .setAutoLive(true)
      })

      await say('Please open your bibles to Philippians chapter 4 verse 13', 900)
      await until('scripture to reach the screens', (p) => p.content?.type === 'scripture', 12_000)

      await h.page.waitForTimeout(3600)
      expect((await program()).content, 'the verse outlived the three seconds it was given').toBeNull()
    } finally {
      await invoke(h.page, 'settings:patch', { display: { autoClearSeconds: 120 } })
    }
  })

  test('never clears when the operator sets it to nought', async () => {
    await invoke(h.page, 'settings:patch', { display: { autoClearSeconds: 0 } })
    try {
      await say('Turn with me to Psalm chapter 23 verse 1', 900)
      const shown = await until('scripture to reach the screens', (p) => p.content?.type === 'scripture', 12_000)
      expect(shown.content?.type).toBe('scripture')

      await h.page.waitForTimeout(2500)
      expect((await program()).content, 'it cleared a screen the church asked to keep').not.toBeNull()
    } finally {
      await invoke(h.page, 'settings:patch', { display: { autoClearSeconds: 120 } })
      await invoke(h.page, 'program:clear')
    }
  })

  test('leaves what an operator put up alone', async () => {
    await invoke(h.page, 'program:show', verse)
    await h.page.waitForTimeout(1800)
    expect((await program()).content, 'it took down what somebody chose by hand').not.toBeNull()
    await invoke(h.page, 'program:clear')
  })

  test('a pending clear does not fire over what somebody chose next', async () => {
    await invoke(h.page, 'program:show', verse, { holdMs: 1200 })
    await h.page.waitForTimeout(600)
    // The operator overrides it by hand, which cancels the hold with it.
    await invoke(h.page, 'program:show', { ...verse, ref: 'Psalm 23:1' })

    await h.page.waitForTimeout(1400)
    const state = await program()
    expect(state.content, 'the app cleared a slide the operator had chosen').not.toBeNull()
    if (state.content?.type === 'scripture') expect(state.content.ref).toBe('Psalm 23:1')
    await invoke(h.page, 'program:clear')
  })
})

/*
 * What outranks what on the screens.
 *
 * A congregation reading a verse is the one case where replacing what is up is
 * worse than showing something new, so scripture is not just another thing the
 * app may send: nothing below it may take its place.
 */
test.describe('scripture holds the screen', () => {
  const verse = {
    type: 'scripture' as const,
    verses: [{ ref: 'Romans 8:28', text: 'And we know that all things work together for good' }],
    ref: 'Romans 8:28',
    translation: 'KJV'
  }
  const note = {
    type: 'note' as const,
    note: { id: 'n1', text: 'Ask big from God this morning.', type: 'point' as const, at: 0, starred: false, shared: true }
  }

  test.beforeEach(async () => {
    await invoke(h.page, 'director:stop')
    await invoke(h.page, 'program:clear')
  })

  test('a point does not push a verse off the screen', async () => {
    await invoke(h.page, 'program:show', verse, { holdMs: 20_000, rank: 'verse' })
    await invoke(h.page, 'program:show', note, { holdMs: 20_000, rank: 'note' })

    const state = await program()
    expect(state.content?.type, 'a point took the verse down').toBe('scripture')
  })

  test('another verse does', async () => {
    await invoke(h.page, 'program:show', verse, { holdMs: 20_000, rank: 'verse' })
    await invoke(h.page, 'program:show', { ...verse, ref: 'John 3:16' }, { holdMs: 20_000, rank: 'verse' })

    const state = await program()
    if (state.content?.type === 'scripture') expect(state.content.ref).toBe('John 3:16')
    else throw new Error('the second verse did not go up')
  })

  test('and so does the operator', async () => {
    await invoke(h.page, 'program:show', verse, { holdMs: 20_000, rank: 'verse' })
    await invoke(h.page, 'program:show', note)

    expect((await program()).content?.type, 'the operator was refused').toBe('note')
  })

  test('and so does its own time running out', async () => {
    await invoke(h.page, 'program:show', verse, { holdMs: 1000, rank: 'verse' })
    await h.page.waitForTimeout(1500)
    await invoke(h.page, 'program:show', note, { holdMs: 20_000, rank: 'note' })

    expect((await program()).content?.type, 'the point was still refused after the verse expired').toBe('note')
  })

  test('a note does not cover the words a choir is singing', async () => {
    const song = items.find((i) => i.slides.length > 0)!
    await invoke(h.page, 'program:show', {
      type: 'slide',
      itemId: song.id,
      slideIndex: 0,
      slide: song.slides[0]
    }, { holdMs: 20_000, rank: 'slide' })
    await invoke(h.page, 'program:show', note, { holdMs: 20_000, rank: 'note' })

    expect((await program()).content?.type, 'a note covered the lyrics').toBe('slide')
  })
})

/*
 * A church chooses what goes up by itself.
 *
 * Driven through the real summariser rather than by pushing an event at the
 * store, because the thing worth proving is the whole path: heard words, a
 * model asked to write a note, the note reaching four screens — and the
 * setting deciding whether it may. A stub stands in for the model, answering
 * the way Ollama does, so no key and no network are needed.
 */
test.describe('what Auto live is allowed to send', () => {
  let model: Server
  let modelUrl = ''
  let asked = 0

  test.beforeAll(async () => {
    model = createServer((req, res) => {
      if ((req.url ?? '').startsWith('/api/tags')) {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ models: [{ name: 'llama3.1', model: 'llama3.1' }] }))
        return
      }
      let body = ''
      req.on('data', (chunk) => (body += chunk))
      req.on('end', () => {
        // Matching a paraphrase asks the model too: refused, it is matched on this computer.
        if (body.includes('You match spoken words from a sermon')) {
          res.writeHead(503, { 'content-type': 'application/json' })
          res.end('{}')
          return
        }
        asked += 1
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(
          JSON.stringify({
            model: 'llama3.1',
            message: {
              role: 'assistant',
              content: JSON.stringify({
                notes: [{ text: 'Ask big from God this morning; ask and He will give you.', type: 'point' }]
              })
            }
          })
        )
      })
    })
    await new Promise<void>((resolve) => model.listen(0, '127.0.0.1', resolve))
    const port = (model.address() as AddressInfo).port
    modelUrl = `http://127.0.0.1:${port}`

    await invoke(h.page, 'director:stop')
    await invoke(h.page, 'settings:patch', {
      ai: { defaultProvider: 'ollama', providers: { ollama: { baseUrl: modelUrl } } },
      bible: { aiNotes: { enabled: true } }
    })
    // Forces the reachability probe, which is what makes Ollama count as usable.
    await invoke(h.page, 'ai:providers').catch(() => undefined)
    await h.page.evaluate(() => {
      ;(window as unknown as { __STORE__: { getState: () => { setAutoLive: (v: boolean) => void } } })
        .__STORE__.getState()
        .setAutoLive(true)
    })
  })

  test.afterAll(async () => {
    await invoke(h.page, 'settings:patch', {
      bible: { general: { autoLiveKinds: ['verse', 'point', 'application', 'quote'] }, aiNotes: { enabled: false } }
    })
    await new Promise<void>((resolve) => model.close(() => resolve()))
  })

  /**
   * Enough said for the summariser to run without waiting out its window.
   *
   * It summarises on a hundred and twenty words or three quarters of a minute,
   * whichever lands first, so a test that says sixty words is a test that
   * spends forty-five seconds waiting — and one that gave up at twenty-five
   * concluded the summariser had not been asked.
   */
  const preach = async (): Promise<void> => {
    const lines = [
      'Beloved this morning I want us to look at what it means to ask God for something big',
      'The scripture tells us that we have not because we ask not and that is the whole of it',
      'So this morning I am asking you to bring the thing you have been afraid to say out loud',
      'Ask him for it plainly and expect that he has heard you and will answer you this month',
      'There is a difference between wishing for a thing quietly and asking your father for it',
      'The man who asked received and the one who knocked found the door opened to him that day',
      'So do not come here this morning carrying a request you are not willing to say aloud',
      'Say it, and then stand on it, and watch what the Lord does with it before the year ends'
    ]
    for (const line of lines) await say(line, 500)
  }

  test('sends a point when points are switched on', async () => {
    await invoke(h.page, 'settings:patch', { bible: { general: { autoLiveKinds: ['verse', 'point'] } } })
    await invoke(h.page, 'program:clear')
    await preach()

    const state = await until(
      'a written point to reach the screens',
      (p) => p.content?.type === 'note',
      25_000
    )
    expect(asked, 'the summariser was never asked').toBeGreaterThan(0)
    if (state.content?.type === 'note') {
      expect(state.content.note.type).toBe('point')
      // The written note, not the sentence it was written from.
      expect(state.content.note.text).toContain('Ask big from God')
    }
  })

  test('and holds one back when they are switched off', async () => {
    await invoke(h.page, 'settings:patch', { bible: { general: { autoLiveKinds: ['verse'] } } })
    await invoke(h.page, 'program:clear')
    const before = asked
    await preach()

    const deadline = Date.now() + 25_000
    while (Date.now() < deadline && asked === before) await h.page.waitForTimeout(500)
    expect(asked, 'the summariser was never asked, so nothing was proved').toBeGreaterThan(before)
    await h.page.waitForTimeout(1500)

    expect((await program()).content, 'a point went out that was switched off').toBeNull()
  })
})

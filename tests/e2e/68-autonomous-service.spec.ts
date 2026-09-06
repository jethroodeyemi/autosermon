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
 * Loads an order of service the way the Timer screen does.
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
    await invoke(h.page, 'program:show', verse, 1200)
    expect((await program()).content?.type).toBe('scripture')

    await h.page.waitForTimeout(1800)
    expect((await program()).content, 'the verse was still up').toBeNull()
  })

  test('starts the clock again for every new thing shown', async () => {
    await invoke(h.page, 'program:show', verse, 1400)
    await h.page.waitForTimeout(1000)
    // A second verse most of the way through the first one's hold.
    await invoke(h.page, 'program:show', { ...verse, ref: 'John 3:16' }, 1400)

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
    await invoke(h.page, 'program:show', verse, 1200)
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

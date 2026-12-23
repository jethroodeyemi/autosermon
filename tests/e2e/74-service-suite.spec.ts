/**
 * A whole service, played into the app as sound, and judged on what reached
 * the screens.
 *
 * The audio is the recording, not a transcript of it: the microphone path, the
 * voice gate that decides whether anybody is singing, the driver's buffering
 * and every threshold that depends on them are all in the test, because those
 * are the parts most likely to be wrong on a Sunday. Feeding the app text
 * instead would exercise the detector and skip the half of the system that
 * decides whether the detector ever hears anything.
 *
 * The playlist is the church's own: each song the service sang, as filed in its
 * ProPresenter library — see tests/asr/corpus-songs.ts, which the replays in
 * tests/asr share so both judge the same playlist. The parts Gemini heard
 * become the running order, with times compressed to match the replay so the
 * clock that drives the service is the real one. That is what the operator
 * would have loaded on the day, and it is the only way to ask whether the app
 * finds a song that is actually there rather than one it was handed.
 *
 *   SERVICE=s01 SPEED=3 npx playwright test tests/e2e/74-service-suite.spec.ts
 */
import { expect, test } from '@playwright/test'
import { existsSync, readFileSync, writeFileSync, mkdirSync, readdirSync, copyFileSync, cpSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import { devModels, goTo, hasSecret, invoke, launch, storeState, type Harness } from './helpers'
import { makeId } from '../../src/shared/defaults'
import { corpusSongs } from '../asr/corpus-songs'
import { parseReferences } from '../../src/main/services/bible/parser'
import { LOCAL_MODELS } from '../../src/main/services/transcription/modes'
import { NVIDIA_DEFAULT, NVIDIA_MODELS } from '../../src/main/services/transcription/nvidia/install'
import { printedSchedule, sheetFor } from './sheets'
import { timedBlocks } from './blocks'
import { segmentSings } from '../../src/shared/types'
import type {
  DirectorState,
  Playlist,
  ProgramState,
  Schedule,
  SegmentKind,
  ServiceItem,
  Session
} from '../../src/shared/types'

const SERVICE = process.env.SERVICE ?? 's01'
/*
 * The model the app chooses here, now that a pass costs what it should.
 *
 * Whisper pads every window to thirty seconds and encodes all of it, so the
 * cost of a pass barely depended on how much audio was in it. Sizing the
 * encoder's context to the window instead — see `AUDIO_CONTEXT_FRAMES` — takes
 * a sung window on this laptop, which has no graphics backend whisper.cpp
 * publishes a build for, from twelve seconds to three:
 *
 *              before   after
 *   turbo       12.0s    3.1s
 *   small        3.0s      —
 *
 * That is the difference between a slide that can change every twelve seconds
 * and one that can change every three, and a congregation moves through a
 * slide every ten to twenty. Before it was measured, this suite asked for
 * Turbo on the strength of a real-time factor taken over a whole minute, which
 * hides the fixed per-pass cost and answers the wrong question entirely: not
 * how much audio an hour the machine can get through, but how soon the next
 * answer reaches the screens.
 *
 * Turbo is no longer offered, and the default is NVIDIA's pair, which is what
 * a church meets out of the box; ASR_MODEL=small runs whisper Small instead.
 */
const MODEL_WANTED = process.env.ASR_MODEL ?? NVIDIA_DEFAULT
const ENGINE = process.env.ENGINE ?? 'bin'
/**
 * Which recogniser is being measured: the local engine, or a hosted one.
 *
 * `PROVIDER=gemini` runs the identical service through Google Gemini instead
 * of whisper on this machine, so the two can be compared on the same audio,
 * the same playlist and the same score. The key is not wired up here: the
 * harness already puts `.secrets/test.env` into the app's environment, and
 * `resolveApiKey` falls back to `GEMINI_API_KEY` there, so a run needs nothing
 * but this variable.
 *
 * A hosted recogniser is a different shape of thing and the numbers have to be
 * read knowing it: it batches four to nine seconds of audio into one request,
 * returns only settled text — no provisional lines at all, so the follower's
 * fast path for entering a song cannot fire — and adds a network round trip on
 * top of the window. It should read the words better and reach the screens
 * later, and this is how much of each.
 */
const PROVIDER = process.env.PROVIDER ?? 'local'
const ONLINE = PROVIDER !== 'local'
/*
 * Faster than real time, except online, where it cannot be.
 *
 * A hosted recogniser drops audio once three windows are outstanding, and that
 * rule is measured in wall clock rather than in service time — so playing at
 * three times speed throws away two thirds of the morning and calls the result
 * an accuracy measurement.
 */
const SPEED = Number(process.env.SPEED ?? (ONLINE ? '1' : '3'))
/**
 * A slice of the recording, for checking a fix without replaying two hours.
 *
 * A service the church has timed by hand says where its own useful recording
 * starts — one of them was streamed back when Sunday school still was, and the
 * app would never be given those twenty minutes.
 */
const TIMED = timedBlocks(process.env.SERVICE ?? 's01')
const FROM = Number(process.env.FROM ?? TIMED?.from ?? 0)
const SECONDS = Number(process.env.SECONDS ?? '0')
/**
 * SCREENS=off: no audience or stage windows, for a run on a machine someone
 * is using. What went up is read from the program's state and its lag is
 * stamped when the program takes it, so neither needs a window to be open.
 */
const SCREENS = process.env.SCREENS !== 'off'
const TRUTH = `.cache/runs/truth-${SERVICE}.json`
/** The audio played, when an experiment swaps it for another take of the same service: WAV=<file>. */
const WAV = process.env.WAV ?? `.cache/services/${SERVICE}.wav`
/**
 * Seconds the service is running behind its sheet when a slice begins: SLIP=<n>.
 *
 * A whole replay finds out how late the morning is as it goes, and the sheet
 * moves with it. A slice starts cold, so a sheet read at its own times puts
 * s16's thanksgiving — sung twenty-one minutes after the sheet had it — in the
 * closing prayers, with no list to sing from. Every printed time is moved this
 * much later, as the paper would read by then.
 */
const SLIP = Number(process.env.SLIP ?? '0')
/** Where each verse's time up goes, when named (see verseWatch below). */
const VERSE_LOG = process.env.VERSE_LOG ?? ''
/**
 * Milliseconds of audio in each push: PUSH_MS=100 is what the microphone's
 * worklet posts (captureWorklet.ts). A quarter of a second is the default the
 * replays have always used; the 160 ms stream reads in steps finer than it.
 */
const PUSH_MS = Number(process.env.PUSH_MS ?? '250')

/*
 * A Sunday the app ran live replays against what it ran.
 *
 * PLAN=<file>, written by tests/asr/plan-from-profile.mjs from the church's
 * own profile: that morning's order of service, the playlists its singing
 * items named with every song in them, and the presentations its items
 * followed. Without it the service is built from its recording as before.
 */
interface Plan {
  service: string
  /** The room's clock at the recording's first second. */
  wallStart: string
  name: string
  sessions: Array<{
    name: string
    kind: string
    start: string | null
    minutes: number
    playlist: string | null
    presentation: string | null
    /** The library folder the presentation is filed in, when the plan names one. */
    presentationFolder?: string | null
    autoLive?: string[]
  }>
  playlists: Array<{ name: string; items: ServiceItem[] }>
}
const PLAN: Plan | null = process.env.PLAN ? JSON.parse(readFileSync(process.env.PLAN, 'utf8')) : null
/** Seconds into the recording of a time on the room's clock. */
const onRecording = (clock: string): number => {
  const secs = (t: string): number => {
    const [h = 0, m = 0, s = 0] = t.split(':').map(Number)
    return h * 3600 + m * 60 + s
  }
  return secs(clock) - secs(PLAN?.wallStart ?? '00:00:00')
}

interface Truth {
  duration: number
  segments: Array<{ at: number; kind: string; name: string }>
  songs: Array<{ at: number; endsAt?: number; title: string; language?: string; lines: string[] }>
  scriptures: Array<{ at: number; reference: string; spokenAs?: string }>
}

/** 16 kHz mono PCM out of a WAV, whatever chunk layout it used. */
const pcmOf = (file: string): Int16Array => {
  const buf = readFileSync(file)
  let at = 12
  while (at + 8 <= buf.length) {
    const id = buf.toString('ascii', at, at + 4)
    const size = buf.readUInt32LE(at + 4)
    if (id === 'data') return new Int16Array(buf.buffer, buf.byteOffset + at + 8, Math.floor(size / 2))
    at += 8 + size + (size % 2)
  }
  throw new Error('no data chunk in that WAV')
}

test.describe.configure({ mode: 'serial', timeout: 6 * 60 * 60_000 })

test('the app runs this whole service', async () => {
  test.skip(!existsSync(TRUTH) || !existsSync(WAV), `no recording or ground truth for ${SERVICE}`)
  const truth: Truth = JSON.parse(readFileSync(TRUTH, 'utf8'))

  /* ------------------------------------------------ a model for the notes */

  let asked = 0
  const model: Server = createServer((req, res) => {
    if ((req.url ?? '').startsWith('/api/tags')) {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ models: [{ name: 'llama3.1', model: 'llama3.1' }] }))
      return
    }
    let body = ''
    req.on('data', (c) => (body += c))
    req.on('end', () => {
      // Matching a paraphrase asks the model too: refused, it is matched on this computer.
      if (body.includes('You match spoken words from a sermon')) {
        res.writeHead(503, { 'content-type': 'application/json' })
        res.end('{}')
        return
      }
      asked += 1
      /*
       * A note built from the words it was given, so a note that reaches the
       * screens can be checked against what was being said at the time rather
       * than being a fixed string that always looks right.
       */
      const said = /"content":"([^"]{0,400})/.exec(body.split('"role":"user"')[1] ?? '')?.[1] ?? ''
      /*
       * The song question gets the honest offline answer.
       *
       * The director asks a model which song is being sung when its own
       * matcher has come up empty. This stub summarises whatever it is handed,
       * so answering that question with a note would give the follower a
       * number scraped out of the sermon — a song on the screens that no model
       * chose and no choir sang. Replying "none" leaves the replay measuring
       * the local follower, which is what a church without a provider runs and
       * what every number quoted about this suite was measured on.
       */
      if (/Which song is this|identify which song/i.test(body)) {
        /*
         * A stand-in for the model, judged the way a model would be.
         *
         * Answering "none" to everything left the shipped feature untested and
         * the replay measuring only the local matcher. Answering from an
         * oracle would be worse: the suite would report a follower nobody
         * has.
         *
         * So it does what is asked of a model and no more — reads the words it
         * was given, counts how many of each song's own distinctive words are
         * in them, and names the best if it is clearly ahead. It refuses on a
         * tie or on thin evidence, because that is the answer that matters
         * most: a wrong song on the screens is worse than none.
         */
        const numbered = [...body.matchAll(/(\d{1,3})\. ([^\\]{0,240})/g)]
        const heard = new Set(
          (/Heard just now:[\s\S]{0,40}?\\"([^\\]{0,600})/.exec(body)?.[1] ?? '')
            .toLowerCase()
            .split(/[^a-z]+/)
            .filter((w) => w.length > 3)
        )
        const scored = numbered
          .map((m) => {
            const words = new Set(m[2].toLowerCase().split(/[^a-z]+/).filter((w) => w.length > 3))
            let shared = 0
            for (const w of words) if (heard.has(w)) shared += 1
            return { n: m[1], shared }
          })
          .sort((a, b) => b.shared - a.shared)
        const best = scored[0]
        /*
         * Two of a song's own words, and clear of everything else.
         *
         * Three was too shy to stand in for a model. "I hear the stars" — the
         * app's own hearing of "I see the stars, and I hear the rolling
         * thunder" — shares "stars" and "hear" with the hymn and nothing at
         * all with any other song on the list, and a refusal there is not what
         * a model would do. Being uniquely ahead is what keeps it honest: on a
         * tie it still refuses, which is the answer that matters most.
         */
        const clear = best && best.shared >= 2 && best.shared > (scored[1]?.shared ?? 0)
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(
          JSON.stringify({
            model: 'llama3.1',
            message: {
              role: 'assistant',
              content: JSON.stringify({ song: clear ? best.n : 'none' })
            }
          })
        )
        return
      }
      /*
       * A note written from the words, and every fourth one cut out of them.
       *
       * This used to return the last twelve words of the transcript verbatim,
       * which was fine while nothing looked at how a note was made — and then
       * the app learnt to hold back a note that lifts six of the transcript's
       * own words in a row, because a real model quotes a mangled transcript
       * faithfully and "His shot. Who not thank this barrier?" reached a
       * congregation. Against a stub that only ever lifts, the app correctly
       * refused all one hundred and ninety-seven of them and the suite
       * reported no notes at all, which said nothing about either.
       *
       * So the stub does both now, and stays checkable against the moment:
       * the written note carries a distinctive word from what was just said,
       * and the lift is a lift. Three notes in four should reach the screens.
       * None reaching them means the rule has stopped telling them apart.
       */
      const heardWords = said.replace(/\\[nrt]/g, ' ').split(/\s+/).filter(Boolean).slice(-12)
      const subject = [...heardWords].reverse().find((w) => /^[a-z]{5,}$/i.test(w)) ?? 'this'
      const text =
        asked % 4 === 0
          ? `Point: ${heardWords.join(' ')}`.slice(0, 150)
          : `What was said turns on ${subject.toLowerCase()}.`
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(
        JSON.stringify({
          model: 'llama3.1',
          message: {
            role: 'assistant',
            content: JSON.stringify({ notes: [{ text, type: 'point' }] })
          }
        })
      )
    })
  })
  await new Promise<void>((r) => model.listen(0, '127.0.0.1', r))
  const modelUrl = `http://127.0.0.1:${(model.address() as AddressInfo).port}`

  const h: Harness = await launch()

  /* ------------------------------------------------------- speech engine */

  const root = devModels()
  const engineDir = join(root, ENGINE)
  /*
   * NVIDIA's pair is a second local engine, and nothing about it is a .bin
   * beside a whisper-cli: an engine and two model directories under
   * models/nvidia, all of which are copied onto the profile.
   */
  const nvidiaModel = NVIDIA_MODELS.find((m) => m.id === MODEL_WANTED)
  const NVIDIA = Boolean(nvidiaModel)
  const nvidiaDir = join(root, 'nvidia')
  const nvidiaParts = nvidiaModel ? ['engine', nvidiaModel.stream.dir, nvidiaModel.settle.dir] : []
  test.skip(
    !ONLINE && MODEL_WANTED.startsWith('nvidia-') && (!NVIDIA || nvidiaParts.some((p) => !existsSync(join(nvidiaDir, p)))),
    `${MODEL_WANTED} is not installed on this machine`
  )
  const OWN_ENGINE = NVIDIA

  const binary = [join(engineDir, 'whisper-cli.exe'), join(engineDir, 'whisper-cli')].find((p) => existsSync(p))
  const modelFile = OWN_ENGINE
    ? undefined
    : readdirSync(root).find((f) => f.endsWith('.bin') && f.includes(MODEL_WANTED))
  // A hosted recogniser needs neither, and a machine without them can still
  // run this measurement.
  test.skip(!ONLINE && !OWN_ENGINE && (!binary || !modelFile), 'no whisper engine and model on this machine')
  test.skip(ONLINE && !hasSecret('GEMINI_API_KEY'), 'no GEMINI_API_KEY for an online run')
  /*
   * And tell the app to use the one that was copied.
   *
   * Naming a model in the settings that is not on the profile is how the suite
   * ran an hour and a half of a service against an engine that never started.
   */
  const modelId = OWN_ENGINE ? MODEL_WANTED : LOCAL_MODELS.find((m) => m.file === modelFile)?.id
  test.skip(!ONLINE && !modelId, `${modelFile ?? MODEL_WANTED} is not a model the app knows`)

  if (!ONLINE) {
    const profileModels = join(h.userData, 'models')
    mkdirSync(join(profileModels, 'bin'), { recursive: true })
    if (NVIDIA) {
      for (const part of nvidiaParts) cpSync(join(nvidiaDir, part), join(profileModels, 'nvidia', part), { recursive: true })
    } else {
      copyFileSync(join(root, modelFile!), join(profileModels, modelFile!))
      for (const f of readdirSync(engineDir)) copyFileSync(join(engineDir, f), join(profileModels, 'bin', f))
    }
  }

  /* ---------------------------------------------------------- the library */

  let playlistSongs: ReturnType<typeof corpusSongs>
  let items: ServiceItem[]
  let playlist: Playlist
  /** A plan's playlists and presentations, by name and by file, as saved in this profile. */
  const planLists = new Map<string, string>()
  const planDecks = new Map<string, string>()
  if (PLAN) {
    items = []
    for (const list of PLAN.playlists) {
      for (const item of list.items) {
        await invoke(h.page, 'library:saveItem', { ...item, folderId: null })
        if (!items.some((i) => i.id === item.id)) items.push(item)
      }
      const saved: Playlist = {
        id: makeId(),
        name: list.name,
        itemIds: list.items.map((i) => i.id),
        createdAt: Date.now(),
        updatedAt: Date.now()
      }
      await invoke(h.page, 'library:savePlaylist', saved)
      planLists.set(list.name, saved.id)
    }
    playlistSongs = {
      songs: [],
      titles: new Set(items.map((i) => i.name.toLowerCase().trim())),
      fromLibrary: items.length,
      fromTranscript: [],
      fallback: null
    }
    // The decks the church's items followed, imported the way an operator would.
    for (const file of new Set(PLAN.sessions.map((s) => s.presentation).filter((f): f is string => Boolean(f)))) {
      const imported = await invoke<{ created: { items: string[] }; error?: string }>(h.page, 'doc:import', [file])
      expect(imported.created.items, `${file} did not import: ${imported.error ?? ''}`).toHaveLength(1)
      const id = imported.created.items[0]!
      planDecks.set(file, id)
      // Filed where the church keeps it, as an operator would: "Sermon Notes".
      const folderName = PLAN.sessions.find((s) => s.presentation === file)?.presentationFolder
      if (folderName) {
        const snapshot = await invoke<{ items: ServiceItem[]; folders: Array<{ id: string; name: string }> }>(
          h.page,
          'library:snapshot'
        )
        const folder =
          snapshot.folders.find((f) => f.name.toLowerCase() === folderName.toLowerCase()) ??
          (await invoke<{ id: string; name: string }>(h.page, 'library:saveFolder', { id: makeId(), name: folderName, parentId: null }))
        const item = snapshot.items.find((i) => i.id === id)!
        await invoke(h.page, 'library:saveItem', { ...item, folderId: folder.id })
      }
    }
    playlist = {
      id: planLists.values().next().value ?? makeId(),
      name: PLAN.playlists[0]?.name ?? `${SERVICE} songs`,
      itemIds: PLAN.playlists[0]?.items.map((i) => i.id) ?? [],
      createdAt: Date.now(),
      updatedAt: Date.now()
    }
  } else {
    playlistSongs = corpusSongs(truth, SERVICE, { from: process.env.SONGS_FROM })
    if (playlistSongs.fallback) console.warn(`SONGS FROM THE TRANSCRIPT: ${playlistSongs.fallback}`)
    items = playlistSongs.songs.map((song) => ({
      id: makeId(),
      kind: 'song',
      name: song.name,
      color: '#e0407a',
      slides: song.slides,
      arrangement: null,
      folderId: null,
      themeId: null,
      tags: ['Service'],
      createdAt: Date.now(),
      updatedAt: Date.now()
    }))
    for (const item of items) await invoke(h.page, 'library:saveItem', item)

    playlist = {
      id: makeId(),
      name: `${SERVICE} songs`,
      itemIds: items.map((i) => i.id),
      createdAt: Date.now(),
      updatedAt: Date.now()
    }
    await invoke(h.page, 'library:savePlaylist', playlist)
  }

  /*
   * The order of service the church would have printed for this morning.
   *
   * Built out of the ground truth directly, this used to come to sixteen and
   * twenty-five rows — "Opening Worship", "Sermon", "Opening Prayer",
   * "Welcome and Announcements", "Offering", "Prayer for the Offering",
   * "Worship", "Testimonies", "Worship" — because the truth is taken five
   * minutes at a time. No church prints that and the app will never be handed
   * it: the real Sunday sheet has seven rows. Measuring against one nobody
   * would print made the task both harder than and different from the one that
   * matters.
   *
   * So the church's own sheet is used, with the times this recording actually
   * ran its parts at.
   */
  const sheet = PLAN ? { name: PLAN.name } : sheetFor(truth)
  const parts = PLAN
    ? PLAN.sessions
        .filter((s) => s.start)
        .map((s) => ({ at: onRecording(`${s.start}:00`), kind: s.kind as SegmentKind, name: s.name, minutes: s.minutes }))
    : printedSchedule(sheetFor(truth).rows)
  test.skip(parts.length < 2, `${SERVICE} has too little of an order of service to run`)

  /* --------------------------------------------------------- the settings */

  await invoke(h.page, 'settings:patch', {
    transcription: ONLINE
      ? {
          mode: 'cloud',
          cloudProvider: PROVIDER,
          microphoneId: 'no-such-microphone',
          language: 'en'
        }
      : {
          mode: 'local',
          localBinary: binary!,
          localModel: modelId,
          microphoneId: 'no-such-microphone',
          language: 'en'
        },
    ai: { defaultProvider: 'ollama', providers: { ollama: { baseUrl: modelUrl } } },
    bible: {
      searchMode: 'offline',
      aiNotes: { enabled: true },
      paraphrase: { enabled: true, threshold: 75 },
      // Songs and verses, and the notes this suite measures.
      general: { autoLiveThreshold: 85, autoLiveKinds: ['verse', 'point', 'application', 'quote'] }
    },
    display: { autoClearSeconds: 120 }
  })
  await invoke(h.page, 'ai:providers').catch(() => undefined)
  await goTo(h.page, 'service')
  if (SCREENS) {
    await invoke(h.page, 'program:setupScreens').catch(() => undefined)
    await invoke(h.page, 'program:setLive', true)
  }
  await h.page.evaluate(() => {
    ;(window as unknown as { __STORE__: { getState: () => { setAutoLive: (v: boolean) => void } } }).__STORE__
      .getState()
      .setAutoLive(true)
  })
  /*
   * The engine is up and warm before the sheet is written.
   *
   * Launching whisper and paying for its first pass takes seconds, and every
   * one of them used to sit between the printed times and the first sample of
   * audio.
   */
  /*
   * Start the mode being measured, and prove it is the one that ran.
   *
   * This asked for 'local' whatever the settings said, and an online run
   * reached the hosted recogniser only because the local driver could not
   * start and the fallback ladder caught it — silently, with a toast nobody
   * collects. On a machine that does have a whisper binary the same command
   * would have measured whisper and filed the report under Gemini's name.
   */
  await invoke(h.page, 'transcribe:start', ONLINE ? 'cloud' : 'local')
  const started = await storeState<{ mode?: string; state?: string; message?: string }>(
    h.page,
    'transcription'
  ).catch(() => null)
  const ranAs = started?.mode ?? '(unknown)'
  console.log(`${SERVICE}: transcription started as ${ranAs} (${started?.state ?? '?'})`)
  expect(started?.state, `transcription would not start: ${started?.message ?? ''}`).not.toBe('error')
  expect(ranAs, 'the driver that started is not the one being measured').toBe(ONLINE ? 'cloud' : 'local')
  /*
   * Stamped once everything slow is behind us.
   *
   * The printed times are written from this moment, and the audio does not
   * start until the engine has been launched and warmed — a minute of setup
   * that the sheet knew nothing about. Every item was therefore printed a
   * minute early, and at three times speed the director entered each part of
   * the service two to four minutes before it began. Measured over a whole
   * service, every one of its sixteen items was entered early by between 114
   * and 225 seconds: a fixed offset, which is what setup time looks like.
   */
  const began = new Date()
  const startedAt = began.getHours() * 60 + began.getMinutes()
  const clockFor = (at: number): string => {
    /*
     * The printed time, undivided.
     *
     * The director reads its sheet on the service's own clock, which runs at
     * the speed the audio arrives — so a replay at three times has a service
     * clock running at three times, and the sheet it is handed is the one the
     * church would load rather than one with every time divided by the replay
     * speed. Measured from where the replay actually starts, so a slice of a
     * service does not put the director back at the top of the sheet.
     */
    /*
     * The sheet's own times are already measured from where the stream starts
     * — its first streamed row is zero — and the audio starts there too. This
     * used to subtract `FROM` as well, because the times came from the
     * recording rather than from the sheet, and subtracting it twice put the
     * director twenty minutes into a service that had not begun: it opened in
     * the prayer session while the choir was still singing.
     */
    /*
     * And anchored to where the sheet's first row actually is in the
     * recording, not to where the replay was told to start.
     *
     * The app's clock begins at zero when the run does, so a sheet written
     * from that moment says its first row starts wherever the replay was cut
     * in. Starting four minutes into a worship set that began at 20:29 moved
     * every printed boundary 251 seconds later down the recording: the app sat
     * in the prayer session through the whole welcome and would have reached
     * the sermon five minutes after the preacher did. Nothing about the app
     * was late — the paper it was handed was.
     *
     * `anchor` is where the sheet's zero lives in the recording, which is
     * where the useful stream starts. Skipping forward past it has to take the
     * sheet along.
     */
    const anchor = TIMED?.from ?? 0
    const minutes = (startedAt + Math.round((at + SLIP - (FROM - anchor)) / 60) + 1440) % 1440
    const pad = (n: number): string => String(n).padStart(2, '0')
    return `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`
  }
  const sessions: Session[] = parts.map((p) => ({
    id: makeId(),
    name: p.name,
    start: clockFor(p.at),
    /*
     * The length the sheet prints, not the length the morning took.
     *
     * Praise & Worship is twenty minutes on the sheet whether the choir sang
     * for fifteen or thirty-five, and that is the number an operator reads off
     * the Timer. Writing the elapsed time instead made the printed order of
     * service disagree with the paper it was copied from. The director never
     * reads this — it runs off the printed start times — so what belongs here
     * is what the church wrote down.
     */
    duration: Math.max(60, p.minutes * 60),
    kind: p.kind as Session['kind'],
    /*
     * A singing item names its list, and nothing else.
     *
     * The trigger — a fixed item and slide sent when the item starts — is what
     * a sheet used to say its songs with, and a playlist says it better: the
     * follower finds the song and the slide from what it hears. A slide sent
     * at the start would only be the first thing it replaces.
     */
    triggerItemId: null,
    triggerSlideIndex: null,
    triggered: false,
    /*
     * A singing item sings from the service's list, and puts nothing else up.
     *
     * The screen through a praise session belongs to the words being sung; a
     * verse or a point arriving over the top of the lyrics is a distraction.
     * That is the church's own answer for these items, and the app's default
     * — set explicitly here so the replay measures it rather than inheriting.
     */
    // Its songs and nothing else: ['song'] (an empty list is Nothing, songs included, since Songs joined Auto live).
    ...(segmentSings(p.kind) ? { playlistId: playlist.id, autoLive: ['song'] as Session['autoLive'] } : {}),
    // A plan's item names its own list, its deck, and what it let go live.
    ...(() => {
      const planned = PLAN?.sessions.find((s) => s.name === p.name)
      if (!planned) return {}
      return {
        playlistId: planned.playlist ? (planLists.get(planned.playlist) ?? null) : null,
        presentationId: planned.presentation ? (planDecks.get(planned.presentation) ?? null) : null,
        ...(planned.autoLive
          ? // A plan's list said nothing of songs, which went up whatever it said: a singing item's keeps them.
            { autoLive: (segmentSings(p.kind) && !planned.autoLive.includes('song') ? ['song', ...planned.autoLive] : planned.autoLive) as Session['autoLive'] }
          : segmentSings(p.kind)
            ? { autoLive: ['song'] as Session['autoLive'] }
            : {})
      }
    })()
  }))
  const schedule: Schedule = {
    id: makeId(),
    name: PLAN ? PLAN.name : `${SERVICE} order of service`,
    sessions,
    createdAt: Date.now(),
    updatedAt: Date.now()
  }
  /*
   * Saved the way the Schedule screen saves one, so the app on screen is honest.
   *
   * Over raw IPC the library takes it and the renderer never hears, so the
   * Timer went on showing the sample schedule every profile is seeded with
   * while the director ran this one — six items called one thing above a
   * header naming an item from eight called another. Anyone watching a replay
   * saw an app that looked broken and was not.
   */
  await h.page.evaluate(async (sch) => {
    const store = (window as unknown as {
      __STORE__: { getState: () => { saveSchedule: (s: unknown) => Promise<void> } }
    }).__STORE__
    await store.getState().saveSchedule(sch)
  }, schedule)
  await invoke(h.page, 'timer:setSchedule', schedule)
  await invoke(h.page, 'director:use', schedule.id, playlist.id)
  await invoke(h.page, 'director:start')

  /* ------------------------------------------------------------ the audio */

  const whole = pcmOf(WAV)
  /*
   * From where the recording becomes useful, to the end unless told otherwise.
   *
   * `FROM` used to be applied only when a length was given as well, so every
   * slice began in the right place and every full service began at zero. The
   * one recording that opens with twenty minutes of Sunday school — which this
   * church does not stream, and the app must never be handed — was played in
   * full. `played` starts at `FROM` either way, so the run was labelled twenty
   * minutes out on top of it.
   */
  const audio = whole.subarray(
    Math.floor(FROM * 16_000),
    SECONDS ? Math.floor((FROM + SECONDS) * 16_000) : whole.length
  )
  const seconds = audio.length / 16_000
  console.log(
    `${SERVICE}: playing ${(seconds / 60).toFixed(0)} minutes at ${SPEED}x, ${items.length} songs loaded, ` +
      `recogniser ${ONLINE ? PROVIDER : `local ${MODEL_WANTED}`}`
  )

  const shown: Array<{
    at: number
    type: string
    what: string
    slide?: number
    lagMs?: number
    settled?: boolean
  }> = []
  const segmentsSeen: Array<{ at: number; kind: SegmentKind; name: string | null }> = []
  let lastShown = ''
  let lastSegment = ''
  let played = FROM

  const sample = async (): Promise<void> => {
    const at = Math.round(played)
    const [p, d] = await Promise.all([
      invoke<ProgramState>(h.page, 'program:state'),
      invoke<DirectorState>(h.page, 'director:state')
    ])
    const c = p.content
    const what =
      c?.type === 'slide'
        ? items.find((i) => i.id === c.itemId)?.name ?? c.itemId
        : c?.type === 'scripture'
          ? c.ref
          : c?.type === 'note'
            ? c.note.text
            : ''
    /*
     * The slide, not only the song.
     *
     * Keyed on the song's name alone, moving from its first line to its second
     * was invisible — a run that put a song up and then sat on its opening
     * slide for twenty minutes looked identical to one that followed the choir
     * through it. Following the singing line by line is half of what the app
     * is for, so the slide is part of what changed.
     */
    const key = `${c?.type ?? 'none'}|${what}|${c?.type === 'slide' ? c.slideIndex : ''}`
    if (key !== lastShown) {
      shown.push({
        at,
        type: c?.type ?? 'none',
        what,
        ...(c?.type === 'slide' ? { slide: c.slideIndex } : {}),
        /*
         * How long this took to get from the room to the screens, measured by
         * the app itself between two readings of the same clock. Every attempt
         * to infer it instead — from a caption track, from a paragraph's first
         * word, from the replay's own clock — gave a different answer.
         */
        /*
         * A verse's own, read off the program: verses go up from the renderer,
         * and stamping them with the director's figure recorded whatever the
         * last song slide had measured.
         */
        ...(c?.type === 'scripture'
          ? typeof p.shownLagMs === 'number'
            ? { lagMs: p.shownLagMs }
            : {}
          : typeof d.shownLagMs === 'number'
            ? { lagMs: d.shownLagMs }
            : {}),
        // Which path put it there, so the two can be read apart.
        ...(c?.type === 'scripture'
          ? typeof p.shownSettled === 'boolean'
            ? { settled: p.shownSettled }
            : {}
          : typeof d.shownSettled === 'boolean'
            ? { settled: d.shownSettled }
            : {})
      })
      lastShown = key
    }
    const segKey = `${d.segmentIndex}|${d.segmentKind}`
    if (segKey !== lastSegment) {
      segmentsSeen.push({ at, kind: d.segmentKind, name: d.segmentName })
      lastSegment = segKey
    }
  }
  /*
   * A running account of the service, written as it goes.
   *
   * A replay takes half an hour and used to write nothing until it finished,
   * so the only way to find out that a worship set had reached a blank screen
   * was to watch the app or wait. Three real faults were found by somebody
   * looking over my shoulder rather than by me reading anything. This file is
   * how a run is watched: what is on the screens, what part of the service it
   * believes it is in, and how far through the audio it has got.
   */
  const progressFile = `.cache/runs/progress-${SERVICE}.json`
  /*
   * The last thing the recogniser heard goes in too.
   *
   * Watching a run and seeing nothing on the screens says only that; it does
   * not say whether the room is silent, whether the engine has died, or
   * whether the words arrived and the matcher turned them down. One is a
   * catastrophe and one is a tuning question, and they look the same from
   * outside.
   */
  const writeProgress = async (): Promise<void> => {
    let heardTail: Array<{ t: number; text: string }> = []
    try {
      heardTail = await h.page.evaluate(() => {
        const store = (window as unknown as {
          __STORE__: { getState: () => { transcript: Array<{ t: number; text: string; final: boolean }> } }
        }).__STORE__
        return store
          .getState()
          .transcript.filter((l) => l.final)
          .slice(-4)
          .map((l) => ({ t: Math.round(l.t), text: l.text }))
      })
    } catch {
      /* mid-navigation, or the window has gone */
    }
    try {
      mkdirSync('.cache/runs', { recursive: true })
      writeFileSync(
        progressFile,
        JSON.stringify(
          {
            service: SERVICE,
            playedSeconds: Math.round(played),
            ofSeconds: Math.round(FROM + seconds),
            slides: shown.filter((x) => x.type === 'slide').length,
            verses: shown.filter((x) => x.type === 'scripture').length,
            notes: shown.filter((x) => x.type === 'note').length,
            segment: segmentsSeen[segmentsSeen.length - 1] ?? null,
            heardTail,
            lastShown: shown.slice(-6),
            segments: segmentsSeen
          },
          null,
          1
        )
      )
    } catch {
      /* watching a run must never be able to stop one */
    }
  }

  const watcher = setInterval(() => void sample().catch(() => undefined), 2000)
  const progress = setInterval(() => void writeProgress(), 15_000)

  /*
   * The audio is kept on the clock, not merely paced by it.
   *
   * The director runs the service off the wall clock, and the printed sheet is
   * written from the recording's own times divided by the replay speed — so
   * the two only line up while the replay actually keeps to that speed. It did
   * not: sleeping a fixed quarter-second between pushes adds however long each
   * push took, and over two hours that put the sheet seventeen minutes of
   * service ahead of what was being said. The app was following the order of
   * service faithfully and being marked wrong for it.
   *
   * So each quarter-second of audio is given a wall-clock deadline measured
   * from the first sample, and the pause is whatever is left of it. A machine
   * that cannot keep up no longer drifts silently — it stops sleeping, and the
   * lateness is reported with the run.
   */
  const BLOCK = 16_000 * 20
  const clockFrom = Date.now()
  let behindMs = 0
  /*
   * VERSE_LOG=<file>: each verse as it goes up, to a tenth of a second of
   * service time, read off the replay's own clock — for two models on one
   * slice (13 Dec: the 160 ms stream against the default). The two-second
   * samples above cannot tell them apart.
   */
  const verseUps: Array<{ at: number; ref: string }> = []
  let lastVerse = ''
  const verseWatch = VERSE_LOG
    ? setInterval(() => {
        void invoke<ProgramState>(h.page, 'program:state')
          .then((p) => {
            const ref = p.content?.type === 'scripture' ? p.content.ref : ''
            if (ref && ref !== lastVerse) verseUps.push({ at: Math.round((FROM + ((Date.now() - clockFrom) / 1000) * SPEED) * 10) / 10, ref })
            lastVerse = ref
          })
          .catch(() => undefined)
      }, 100)
    : null
  try {
    for (let from = 0; from < audio.length; from += BLOCK) {
      const slice = audio.subarray(from, Math.min(audio.length, from + BLOCK))
      const b64 = Buffer.from(slice.buffer, slice.byteOffset, slice.byteLength).toString('base64')
      behindMs = await h.page.evaluate(
        async ([encoded, speed, base, done, pushMs]) => {
          const raw = atob(encoded as string)
          const bytes = new Uint8Array(raw.length)
          for (let i = 0; i < raw.length; i += 1) bytes[i] = raw.charCodeAt(i)
          const samples = new Int16Array(bytes.buffer)
          const rate = 16_000
          const step = Math.round((rate * (pushMs as number)) / 1000)
          const api = (window as unknown as {
            autosermon: Record<string, (...args: unknown[]) => Promise<unknown>>
          }).autosermon
          let late = 0
          for (let at = 0; at < samples.length; at += step) {
            const part = samples.slice(at, Math.min(samples.length, at + step))
            await api['transcribe:pushAudio'](part.buffer, false)
            // Where this much audio was due, in wall time, from the very first
            // sample of the service rather than of this block.
            const seconds = (done as number) + (at + part.length) / rate
            const due = (base as number) + (seconds / (speed as number)) * 1000
            const wait = due - Date.now()
            if (wait > 0) await new Promise((r) => setTimeout(r, wait))
            else late = -wait
          }
          return late
        },
        [b64, SPEED, clockFrom, played - FROM, PUSH_MS] as [string, number, number, number, number]
      )
      played += slice.length / 16_000
    }
  } finally {
    clearInterval(watcher)
    clearInterval(progress)
    if (verseWatch) {
      clearInterval(verseWatch)
      writeFileSync(VERSE_LOG, JSON.stringify({ model: MODEL_WANTED, from: FROM, seconds: SECONDS, speed: SPEED, ups: verseUps }, null, 1))
    }
  }
  /*
   * How far the sheet and the service came apart, in seconds of service.
   *
   * Reported rather than asserted: a slow machine is allowed to fall behind,
   * but every number below has to be read knowing whether it did.
   */
  const driftSeconds = Math.round((behindMs / 1000) * SPEED)
  await invoke(h.page, 'transcribe:stop').catch(() => undefined)
  await h.page.waitForTimeout(8000)
  await sample()

  /*
   * What the app actually heard, kept with the report.
   *
   * A run costs the better part of an hour, so a missed song has to be
   * answerable afterwards — against the words the matcher was given — rather
   * than by playing the service again to find out.
   */
  const heard = await h.page.evaluate(() => {
    const store = (window as unknown as {
      __STORE__: { getState: () => { transcript: Array<{ t: number; text: string; final: boolean }> } }
    }).__STORE__
    return store.getState().transcript.filter((l) => l.final).map((l) => ({ t: l.t, text: l.text }))
  })

  /* ---------------------------------------------------------- the scoring */

  const slides = shown.filter((s) => s.type === 'slide')
  const verses = shown.filter((s) => s.type === 'scripture')
  const notes = shown.filter((s) => s.type === 'note')

  /*
   * Room to screens, as the app measured it, for a list of things it showed.
   * The median is what a congregation usually waits; the ninetieth percentile
   * is the wait somebody notices.
   */
  const lagOf = (list: typeof shown): { n: number; median: number | null; p90: number | null; max: number | null } => {
    const ms = list
      .map((s) => s.lagMs)
      .filter((n): n is number => typeof n === 'number')
      .sort((a, b) => a - b)
    const at = (q: number): number | null => (ms.length ? ms[Math.min(ms.length - 1, Math.floor(q * ms.length))] : null)
    return { n: ms.length, median: at(0.5), p90: at(0.9), max: ms.length ? ms[ms.length - 1] : null }
  }

  /*
   * When a song was sung, to the nearest five minutes.
   *
   * Ground truth is taken five minutes at a time and its song start times
   * bunch at the top of each chunk — five songs reported as beginning in the
   * first three seconds of one. The identities and the words are sound; the
   * seconds are not, so a song is judged over the chunk it was reported in.
   */
  const CHUNK = 300
  const windowOf = (song: { at: number; endsAt?: number }): [number, number] => {
    const from = Math.floor(song.at / CHUNK) * CHUNK
    return [from - 60, Math.max(song.endsAt ?? 0, from + CHUNK) + 120]
  }
  const looksLike = (name: string, title: string): boolean =>
    name.toLowerCase().includes(title.toLowerCase().slice(0, Math.min(18, title.length)))

  const singable = truth.songs.filter((s) => playlistSongs.titles.has(s.title.toLowerCase().trim()))
  const foundSongs = singable.filter((song) => {
    const [from, to] = windowOf(song)
    return slides.some((s) => s.at >= from && s.at <= to && looksLike(s.what, song.title))
  })
  const wrongSlides = slides.filter((s) => {
    const near = truth.songs.filter((song) => {
      const [from, to] = windowOf(song)
      return s.at >= from && s.at <= to
    })
    return near.length > 0 && !near.some((song) => looksLike(s.what, song.title))
  })

  /*
   * The passages this run was actually asked about.
   *
   * Two things were being counted here that the morning never asked, and both
   * of them made the score worse than the run.
   *
   * The ground truth is written five minutes at a time and names a passage
   * again for every chunk that mentions it: s13's fifty-one entries are
   * thirty-six passages, six of which are Zechariah 4:7 at the same second,
   * 2614s. Six copies of a reference are still one reference the app either
   * put up or did not, and s12's eighty-five come down to sixty the same way.
   *
   * Copies are one reading when they name the same reference within a minute
   * of the first of them. They used to share a second, because the truth's
   * times were the start of the window that first named the book; now that
   * they are the line where it was said, s12's John 6:53 lands at 4579, 4589
   * and 4594s, and matching on the second counted one reading three times. A
   * reading is found if the verse came in time for any of its copies.
   *
   * And a replay that starts at FROM never hears what came before it. s13
   * starts at 1229s and thirteen of its passages are read before that — a
   * quarter of the question — and all ten rows of the missed list it printed
   * were from them, so the list an operator reads said nothing at all about
   * the run it was attached to.
   */
  const heardUntil = SECONDS ? FROM + SECONDS : Infinity
  const SAME_READING_S = 60
  const sameReference = (a: string, b: string): boolean =>
    a.toLowerCase().replace(/\s+/g, ' ').trim() === b.toLowerCase().replace(/\s+/g, ' ').trim()
  /** Every reading's rows, under the first of them. */
  const copiesOf = new Map<(typeof truth.scriptures)[number], number[]>()
  const spokenRefs: typeof truth.scriptures = []
  for (const ref of truth.scriptures.filter((r) => r.at >= FROM && r.at <= heardUntil).sort((a, b) => a.at - b.at)) {
    const first = spokenRefs.find((r) => sameReference(r.reference, ref.reference) && ref.at - r.at <= SAME_READING_S)
    if (first) copiesOf.get(first)?.push(ref.at)
    else {
      spokenRefs.push(ref)
      copiesOf.set(ref, [ref.at])
    }
  }

  /*
   * The parts of the morning where the sheet had told the app to put nothing
   * up by itself.
   *
   * Every singing item here is given `autoLive: []` above — the church's
   * answer and the app's, because the screen through a praise session belongs
   * to the words being sung. A passage read out inside one of those windows
   * could not have reached the congregation however well it was heard, so
   * counting it as a miss marks the detector down for obeying the running
   * order. Six of s12's passages are in those windows and two of s13's, and
   * one of them — John 15:8 at 539s — the detector parses cleanly.
   *
   * The windows are the segments the run actually entered, not the printed
   * times, because on a slice the two are nowhere near each other: s13's sheet
   * prints Praise & Worship from 0s to 1200s, before the replay even begins,
   * while the director was in it from 1229s to 2549s. Scored off the paper,
   * both of s13's silenced passages go back to being misses.
   */
  const silentWindows = segmentsSeen
    .map((seg, i) => ({ from: seg.at, to: segmentsSeen[i + 1]?.at ?? Infinity, sings: segmentSings(seg.kind) }))
    .filter((w) => w.sings)

  /*
   * Near enough to be an answer to this passage: the app has three minutes
   * after it was read to get it up. The two minutes before were for a truth
   * written a chunk at a time, whose second could be that late; placed at the
   * line that names the chapter it is not, but the window stays, so every
   * saved report is scored the same way.
   */
  const inTime = (shownAt: number, readAt: number): boolean => shownAt >= readAt - 120 && shownAt <= readAt + 180

  const foundVerses = spokenRefs.filter((ref) =>
    verses.some((v) => (copiesOf.get(ref) ?? [ref.at]).some((at) => inTime(v.at, at)) && sameRef(v.what, ref.reference))
  )
  /*
   * Found before silenced, so a passage that got there late still counts.
   *
   * 2 Corinthians 10:3-5 is read at 1174s, inside s12's praise window, and
   * went up at 1260s once the prayer session had started and the screen was
   * the app's again. It reached the congregation, which is the only thing
   * being asked.
   */
  const silencedVerses = spokenRefs.filter(
    (ref) => !foundVerses.includes(ref) && silentWindows.some((w) => ref.at >= w.from && ref.at < w.to)
  )
  const missedVerses = spokenRefs.filter((ref) => !foundVerses.includes(ref) && !silencedVerses.includes(ref))
  /*
   * A passage on the screens that nobody was reading — what `wrongSlides` is
   * for songs, and what nothing was for scripture.
   *
   * s13 put "1 Samuel 24:3-4" up and then "1 Samuel 24:4" while the preacher
   * read Psalm 24:3-4: two wrong passages in front of a congregation, and all
   * the report said was that Psalm 24 had been missed.
   *
   * Judged in the found-check's own window, read from the verse's side — the
   * truth has to name that passage somewhere between three minutes before the
   * verse went up and two minutes after — and against the whole ground truth
   * rather than the passages inside the run, so a verse is only called wrong
   * when nothing said all morning would explain it.
   *
   * That still charges a verse that arrives very late even when it names the
   * right passage, and it should: s13 put John 11:40 up at 4429s, twelve and a
   * half minutes after the preacher read John 11:39-44. The other nine of
   * s13's ten wrong verses name a passage nobody read that morning at all.
   */
  const wrongVerses = verses.filter(
    (v) => !truth.scriptures.some((ref) => inTime(v.at, ref.at) && sameRef(v.what, ref.reference))
  )

  const report = {
    service: SERVICE,
    // Which recogniser produced these numbers, so two runs are never confused.
    recogniser: ONLINE ? PROVIDER : `local ${MODEL_WANTED}`,
    minutes: Math.round(truth.duration / 60),
    speed: SPEED,
    songsSung: truth.songs.length,
    songsInLibrary: items.length,
    /*
     * Where the playlist's words came from. Titles the matcher could not settle
     * keep what Gemini heard, and a machine without the church's library runs
     * the old playlist throughout; two runs are only comparable if these agree.
     */
    songsFromLibrary: playlistSongs.fromLibrary,
    songsFromTranscript: playlistSongs.fromTranscript.map((s) => `${s.title}: ${s.why}`),
    songsFallback: playlistSongs.fallback,
    songsFound: foundSongs.length,
    songsSingable: singable.length,
    slidesShown: slides.length,
    slidesWrong: wrongSlides.length,
    /*
     * How many paragraphs the morning came to.
     *
     * Both the song matcher and the verse detector are handed a paragraph at a
     * time, so this is the rate at which either of them gets to act, and it
     * belongs beside the scores rather than buried in the transcript. A run
     * through a hosted recogniser once came to two of them for half an hour,
     * because its windows carried no audio time and a paragraph can only be
     * ended by one — against about eighty for the same audio locally.
     */
    paragraphs: heard.length,
    /*
     * CHANGED MEANING: the passages read aloud in the audio this run was
     * played, counted once each.
     *
     * It used to be every row of the ground truth — which repeats a passage
     * for every chunk that mentions it, and covers the whole recording however
     * little of it was played. That is 85 for s12 where 63 were read, and 51
     * for s13 where 23 were inside the run at all.
     *
     * Only tests/asr/report.mjs reads this key, as the denominator of the
     * table's scripture column: that column printed 28/85 for s12 and 11/51
     * for s13 where the run had done 26 of 63 and 8 of 23. Ten other files
     * read these runs — rescore, service-report, segments, notes-phrasing and
     * song-truth in tests/asr, the follower replay, and the song recall, verse
     * recall, entry-rule and entry-tuning tests — and every one of them works
     * off `shown`, `segments`, `heard`, `from` or the sheet rows.
     * `scripturesSpoken` and `scripturesFound` appear nowhere but report.mjs.
     */
    scripturesSpoken: spokenRefs.length,
    /* Of those, the ones the running order allowed the app to answer at all. */
    scripturesAsked: spokenRefs.length - silencedVerses.length,
    scripturesFound: foundVerses.length,
    /* Read during a singing item, where the sheet puts nothing up by itself. */
    scripturesSilenced: silencedVerses.length,
    /* On the screens with nothing near it in the truth that it could answer. */
    scripturesWrong: wrongVerses.length,
    versesLive: verses.length,
    /*
     * Room to screens in ms, by kind and by path. A verse has to be up within
     * a second of being said; this is the only place a run says whether it was.
     */
    lagMs: {
      slides: lagOf(slides),
      slidesUnsettled: lagOf(slides.filter((s) => s.settled === false)),
      verses: lagOf(verses),
      versesUnsettled: lagOf(verses.filter((s) => s.settled === false))
    },
    notesLive: notes.length,
    notesAsked: asked,
    sheet: sheet.name,
    /* Where in the recording the replay began, so a report can line up. */
    from: FROM,
    slip: SLIP,
    /*
     * The sheet the app was given, kept with the run.
     *
     * Scoring needs to tell two different failures apart: the app losing its
     * place in its own order of service, and the order of service not matching
     * what the morning actually did. Only the first is the app's.
     */
    sheetRows: parts.map((p) => ({ at: p.at, kind: p.kind, name: p.name, minutes: p.minutes })),
    /*
     * What the church says was actually running, when somebody wrote it down.
     *
     * Moved onto the replay's own clock — the recording is played from `FROM`,
     * so a block at twenty minutes of the video is at zero of the replay — and
     * kept with the run so the scorer prefers it to anything a model inferred.
     */
    /*
     * Left on the recording's own clock, which is what everything else here
     * uses: the replay reports what it showed at the second of the recording
     * it showed it, and the ground truth's songs and passages are in those
     * seconds too. Shifting only these to a replay-relative zero put the
     * blocks twenty minutes away from everything they had to be compared with.
     */
    blocks: (TIMED?.blocks ?? []).filter((b) => b.at >= FROM),
    segmentsPlanned: sessions.length,
    segmentsEntered: segmentsSeen.length,
    /* Seconds of service by which the replay fell behind its own sheet. */
    driftSeconds,
    missedSongs: singable.filter((s) => !foundSongs.includes(s)).map((s) => `${s.at}s ${s.title}`).slice(0, 10),
    missedScriptures: missedVerses.map((s) => `${s.at}s ${s.reference}`).slice(0, 10),
    silencedScriptures: silencedVerses.map((s) => `${s.at}s ${s.reference}`).slice(0, 10),
    wrongScriptures: wrongVerses.map((v) => `${v.at}s ${v.what}`).slice(0, 10),
    wrongSlides: wrongSlides.map((s) => `${s.at}s ${s.what}`).slice(0, 10)
  }
  mkdirSync('.cache/runs', { recursive: true })
  writeFileSync(
    /*
     * A slice is not a service, and must not be filed as one.
     *
     * Checking a fix over four minutes of a worship set wrote its report over
     * the whole service's, and every scorer that reads these — the recall
     * test, the follower replay, the service report — then read four minutes
     * as a morning and said the app had found none of its eight songs.
     *
     * Nor is another recogniser's morning. Nine things read
     * `suite-<service>.json` as what the local engine did with that service —
     * the recall test, the two entry-rule tests, the tuning test, the follower
     * replay and four of the scorers in tests/asr. A hosted run filed under
     * that name silently rebases every one of them onto a different engine.
     */
    SECONDS
      ? `.cache/runs/slice-${SERVICE}${ONLINE ? `-${PROVIDER}` : ''}.json`
      : `.cache/runs/suite-${SERVICE}${ONLINE ? `-${PROVIDER}` : ''}.json`,
    JSON.stringify(
      { report, shown, segments: segmentsSeen, plan: sessions.map((s) => `${s.start} ${s.kind} ${s.name}`), heard },
      null,
      1
    )
  )
  console.log(JSON.stringify(report, null, 1))

  await new Promise<void>((r) => model.close(() => r()))
  await h.close()

  // A floor, so a run that heard nothing at all fails rather than scoring zero
  // quietly. What the run is for is the report.
  expect(shown.length, 'nothing ever reached the screens').toBeGreaterThan(0)
})

/**
 * Whether two references name the same passage, through the app's own parser
 * so the report cannot disagree with the app about what a reference is.
 *
 * Comparing the strings scored four of s12's passages as missed while they
 * were on the screens: "Psalms 37:31" never matched "Psalm 37:31", because the
 * app spells the book the way its canon does and Gemini spells it the way the
 * preacher said it. It could not see that the "2 Corinthians 10:5" it settled
 * on answers the "2 Corinthians 10:3-5" that was read, either — so overlapping
 * is the test rather than equality. The app shows the verse it landed on; the
 * truth writes down the range that was read out.
 */
function sameRef(a: string, b: string): boolean {
  const x = passageOf(a)
  const y = passageOf(b)
  // Whatever the parser will not take is compared as words, which is all this
  // ever did.
  if (!x || !y) return sameWords(a, b)
  return x.book === y.book && x.from <= y.to && y.from <= x.to
}

/**
 * A reference as a book and a span, for overlap tests. Chapter and verse are
 * folded into one number a thousand apart, which Psalm 119's 176 verses fit
 * inside with room to spare.
 */
function passageOf(text: string): { book: number; from: number; to: number } | null {
  const [ref] = parseReferences(text)
  if (!ref) return null
  const from = ref.chapter * 1000 + ref.verse
  const to = (ref.endChapter ?? ref.chapter) * 1000 + (ref.endVerse ?? ref.verse)
  return { book: ref.bookIndex, from, to: Math.max(from, to) }
}

/** The old string comparison, kept for anything the parser does not recognise. */
function sameWords(a: string, b: string): boolean {
  const norm = (s: string): string =>
    s.toLowerCase().replace(/\s+/g, ' ').replace(/(\d+):(\d+)\s*-\s*\d+/, '$1:$2').trim()
  return norm(a) === norm(b) || norm(a).startsWith(norm(b)) || norm(b).startsWith(norm(a))
}

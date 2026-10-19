/**
 * A real service, start to finish, through the microphone.
 *
 * Everything until now fed the app text — the song sheets' own words, cut into
 * phrases, pushed through a fake recogniser. That proves the logic and nothing
 * about the job: what a choir with a band behind it sounds like through one
 * microphone, what whisper makes of Yoruba lyrics, whether a handover is
 * audible at all over applause.
 *
 * So this plays ninety minutes of an actual recorded service into the app and
 * writes down everything it did. The service is the 2nd of August; its songs
 * are not the ones on the September sheets, which is the point — the playlist
 * is built from what that choir actually sang, exactly as a church would build
 * it from the list their music team sent that week.
 *
 * It asserts nothing about accuracy. It produces the record; `score-service.mjs`
 * judges it against ground truth taken from the same recording, so that a
 * number can be argued with rather than asserted into existence.
 *
 *   AUDIO=<wav>  SONGS=<dir with songs-*.json>  OUT=<run.json>  SPEED=3
 */
import { expect, test } from '@playwright/test'
import { existsSync, readFileSync, readdirSync, writeFileSync, copyFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { devModels, invoke, launch, type Harness } from './helpers'
import { makeId } from '../../src/shared/defaults'
import { songSlides } from '../../src/main/services/docs/songbook'
import { segmentKind } from '../../src/main/services/docs/service-plan'
import type { DirectorState, ProgramState, Schedule, ServiceItem, Session } from '../../src/shared/types'

const AUDIO = process.env.AUDIO ?? ''
const SONGS = process.env.SONGS ?? ''
const OUT = process.env.OUT ?? ''
const SPEED = Number(process.env.SPEED ?? '3')
/** A slice of the recording, for validating one part of a service on its own. */
const FROM = Number(process.env.FROM ?? '0')
const SECONDS = Number(process.env.SECONDS ?? '0')
/**
 * The church's own documents, instead of a hand-written list of what was sung.
 *
 * When the recording is of a service whose sheets exist — the September 6th
 * first service is — the honest test is the one the church would run: import
 * the documents, load the order of service, press the button. Nothing about
 * the songs, the order or the times is then supplied by the test.
 */
const DOCS = (process.env.DOCS ?? '').split(',').map((d) => d.trim()).filter(Boolean)
const SERVICE = process.env.SERVICE ?? '1st Service'
/**
 * Move the printed times so the service begins now.
 *
 * The app reads the time of day: it places a service that has already started,
 * and the sheet's times argue against leaving a segment early. Replaying at a
 * fixed hour of the afternoon tests neither. Offsets are divided by SPEED so
 * the sheet keeps pace with the replay — exact at 1x, and at anything faster
 * the sheet's minutes are compressed while the thresholds measured against it
 * are not, so run the number that matters at 1x.
 */
const ALIGN = process.env.ALIGN === '1'
/**
 * Which item of the order of service the slice begins in.
 *
 * A recording of a whole morning is validated a part at a time, and the part
 * being played is rarely the one the sheet's first line describes. Naming it
 * shifts the times so that item is the one running when the audio starts.
 */
const ALIGN_TO = process.env.ALIGN_TO ?? ''

test.describe.configure({ timeout: 4 * 60 * 60_000 })

/** 16 kHz mono PCM out of a WAV, whatever chunk layout it used. */
const pcmOf = (file: string): Int16Array => {
  const buf = readFileSync(file)
  let at = 12
  while (at + 8 <= buf.length) {
    const id = buf.toString('ascii', at, at + 4)
    const size = buf.readUInt32LE(at + 4)
    if (id === 'data') {
      return new Int16Array(buf.buffer, buf.byteOffset + at + 8, Math.floor(size / 2))
    }
    at += 8 + size + (size % 2)
  }
  throw new Error('no data chunk in that WAV')
}

/** The songs a service actually sang, as library items. */
const songsFrom = (file: string, tag: string): ServiceItem[] => {
  const parsed = JSON.parse(readFileSync(file, 'utf8'))
  const list: Array<{ title: string; lines: string[] }> = parsed.songs ?? parsed
  return list
    .filter((s) => Array.isArray(s.lines) && s.lines.length >= 2)
    .map((s) => ({
      id: makeId(),
      kind: 'song' as const,
      name: s.title,
      color: '#e0407a',
      // Two lines a slide, which is how this church writes them.
      slides: songSlides(s.lines, 2),
      arrangement: null,
      folderId: null,
      themeId: null,
      tags: [tag],
      createdAt: Date.now(),
      updatedAt: Date.now()
    }))
}

/**
 * The order of program, which is the same every Sunday at this church.
 *
 * Times are the printed ones. They do not line up with when this recording is
 * being replayed, and that is deliberate: the clock cannot help here, so what
 * is under test is whether the app can follow a service by ear alone.
 */
const ORDER: Array<[string, string, number]> = [
  ["Worker's Prayer Meeting", '07:45', 15],
  ['Praise & Worship', '08:00', 20],
  ['Prayer Session', '08:20', 10],
  ['Welcoming, Announcement & Offerings, Testimony', '08:30', 10],
  ['Our Family Specials: Baby dedication, Marriage, & Birthdays', '08:40', 10],
  ['The WORD', '08:50', 30],
  ['Thanksgiving Celebration', '09:20', 15],
  ['Closing Prayers, Pastoral Blessing, Benediction & Closing Songs', '09:35', 10]
]

test('plays a whole recorded service into the app and writes down what it did', async () => {
  test.skip(!AUDIO || !existsSync(AUDIO), 'set AUDIO to a service recording')
  test.skip(
    !DOCS.length && (!SONGS || !existsSync(SONGS)),
    'set DOCS to the church documents, or SONGS to ground-truth song lists'
  )

  const h: Harness = await launch()

  /* ------------------------------------------------ the speech engine */

  const root = devModels()
  // ENGINE names the engine folder, so an accelerated build can be replayed too.
  const engineDir = join(root, process.env.ENGINE ?? 'bin')
  const binary = [join(engineDir, 'whisper-cli.exe'), join(engineDir, 'whisper-cli')].find((p) => existsSync(p))
  /*
   * Whichever model this run is about, copied into the throwaway profile.
   * ASR_MODEL matches part of the app's id — "small" or "turbo".
   */
  const wanted = process.env.ASR_MODEL ?? 'small'
  const model = readdirSync(root).find((f) => f.endsWith('.bin') && f.includes(wanted))
  test.skip(!binary || !model, `no whisper engine and ${wanted} model on this machine`)

  const profileModels = join(h.userData, 'models')
  mkdirSync(profileModels, { recursive: true })
  copyFileSync(join(root, model!), join(profileModels, model!))
  const binDir = join(profileModels, 'bin')
  if (existsSync(join(root, 'bin'))) {
    mkdirSync(binDir, { recursive: true })
    for (const f of readdirSync(engineDir)) copyFileSync(join(engineDir, f), join(binDir, f))
  }

  await invoke(h.page, 'settings:patch', {
    transcription: { mode: 'local', localBinary: binary!, microphoneId: 'no-such-microphone' },
    bible: {
      searchMode: 'offline',
      // Offline everywhere: a church with no internet on a Sunday morning must
      // still get its service run.
      paraphrase: { enabled: true, strict: true, mode: 'offline', threshold: 75 },
      general: { autoLiveThreshold: 85 }
    }
  })
  const offered = await invoke<Array<{ id: string; installed: boolean }>>(h.page, 'transcribe:localModels')
  const usable = offered.find((m) => m.installed && m.id.includes(process.env.ASR_MODEL ?? 'small'))
  expect(usable, `the ${wanted} model is not offered`).toBeTruthy()
  await invoke(h.page, 'settings:patch', { transcription: { localModel: usable!.id } })

  /* ------------------------------------------- the service, as it was */

  let items: ServiceItem[]
  let schedule: Schedule
  let playlistId: string

  if (DOCS.length) {
    // Exactly what the church does with the files their teams send.
    const imported = await invoke<{ ok: boolean; created: { schedules: string[] } }>(h.page, 'service:import', DOCS)
    expect(imported.ok, 'the documents did not import').toBe(true)

    const snap = await invoke<{ schedules: Schedule[]; playlists: Array<{ id: string; name: string; itemIds: string[] }>; items: ServiceItem[] }>(
      h.page,
      'library:snapshot'
    )
    const found = snap.schedules.find((s) => s.name.includes(SERVICE))
    const list = snap.playlists.find((p) => p.name.includes(SERVICE))
    expect(found, `no schedule for ${SERVICE} came out of those documents`).toBeTruthy()
    expect(list, `no playlist for ${SERVICE} came out of those documents`).toBeTruthy()
    schedule = found!
    playlistId = list!.id
    items = snap.items.filter((i) => list!.itemIds.includes(i.id))
  } else {
    items = [
      ...songsFrom(join(SONGS, 'songs-praise.json'), 'Praise & Worship'),
      ...songsFrom(join(SONGS, 'songs-thanks.json'), 'Thanksgiving')
    ]
    for (const item of items) await invoke(h.page, 'library:saveItem', item)

    const playlist = {
      id: makeId(),
      name: 'August 2 — 1st Service',
      itemIds: items.map((i) => i.id),
      createdAt: Date.now(),
      updatedAt: Date.now()
    }
    await invoke(h.page, 'library:savePlaylist', playlist)
    playlistId = playlist.id

    const firstOf = (tag: string): string | null => items.find((i) => i.tags.includes(tag))?.id ?? null
    const sessions: Session[] = ORDER.map(([name, start, minutes]) => ({
      id: makeId(),
      name,
      start,
      duration: minutes * 60,
      kind: segmentKind(name),
      triggerItemId:
        segmentKind(name) === 'praise'
          ? firstOf('Praise & Worship')
          : segmentKind(name) === 'thanksgiving'
            ? firstOf('Thanksgiving')
            : null,
      triggerSlideIndex: 0,
      triggered: false,
      // Its singing items name the playlist, as an imported service's do: a session follows only what it names.
      ...(segmentKind(name) === 'praise' || segmentKind(name) === 'thanksgiving' ? { playlistId } : {})
    }))
    schedule = {
      id: makeId(),
      name: 'August 2 — 1st Service',
      sessions,
      createdAt: Date.now(),
      updatedAt: Date.now()
    }
  }

  if (ALIGN) {
    const anchor = ALIGN_TO
      ? schedule.sessions.find((x) => x.name.toLowerCase().includes(ALIGN_TO.toLowerCase()))
      : null
    const printed = anchor?.start ?? schedule.sessions.map((s) => s.start).find(Boolean)
    if (printed) {
      const [h0, m0] = printed.split(':').map(Number)
      const base = h0 * 60 + m0
      const now = new Date()
      const pad = (n: number): string => String(n).padStart(2, '0')
      schedule = {
        ...schedule,
        sessions: schedule.sessions.map((s) => {
          if (!s.start) return s
          const [hh, mm] = s.start.split(':').map(Number)
          const offset = Math.round((hh * 60 + mm - base) / SPEED)
          const at = (now.getHours() * 60 + now.getMinutes() + offset + 1440) % 1440
          return { ...s, start: `${pad(Math.floor(at / 60))}:${pad(at % 60)}`, triggered: false }
        })
      }
    }
  }

  const sessions = schedule.sessions
  await invoke(h.page, 'library:saveSchedule', schedule)
  await invoke(h.page, 'timer:setSchedule', schedule)

  await invoke(h.page, 'program:setupScreens')
  await invoke(h.page, 'program:setLive', true)
  await invoke(h.page, 'director:use', schedule.id, playlistId)

  // Auto live is what puts scripture on the screen; the director only places
  // the service. A sermon runs itself only with both.
  await h.page.evaluate(() => {
    ;(window as unknown as { __STORE__: { getState: () => { setAutoLive: (v: boolean) => void } } })
      .__STORE__.getState()
      .setAutoLive(true)
  })

  await invoke(h.page, 'transcribe:start', 'local')
  const started = await invoke<DirectorState>(h.page, 'director:start')
  expect(started.enabled).toBe(true)

  /* ------------------------------------------------------- the service */

  const whole = pcmOf(AUDIO)
  const audio = SECONDS
    ? whole.subarray(Math.floor(FROM * 16_000), Math.floor((FROM + SECONDS) * 16_000))
    : whole
  const seconds = audio.length / 16_000
  console.log(`playing ${(seconds / 60).toFixed(1)} minutes at ${SPEED}x`)

  /** Audio position, so every observation can be placed in the service. */
  let played = 0
  const lineLog: Array<{ at: number; text: string }> = []
  const stateLog: Array<{ at: number; segment: string | null; kind: string; songId: string | null; slide: number | null }> = []
  const screenLog: Array<{ at: number; type: string; what: string }> = []

  let lastState = ''
  let lastScreen = ''
  const sample = async (): Promise<void> => {
    const at = Math.round(played)
    const [dir, prog] = await Promise.all([
      invoke<DirectorState>(h.page, 'director:state'),
      invoke<ProgramState>(h.page, 'program:state')
    ])

    const key = `${dir.segmentIndex}|${dir.songId}|${dir.slideIndex}`
    if (key !== lastState) {
      stateLog.push({
        at,
        segment: dir.segmentName,
        kind: dir.segmentKind,
        songId: dir.songId,
        slide: dir.slideIndex
      })
      lastState = key
    }

    const c = prog.content
    const what =
      c?.type === 'slide'
        ? `${items.find((i) => i.id === c.itemId)?.name ?? c.itemId}#${c.slideIndex}`
        : c?.type === 'scripture'
          ? c.ref
          : c?.type === 'note'
            ? c.note.text
            : ''
    const screenKey = `${c?.type ?? 'none'}|${what}`
    if (screenKey !== lastScreen) {
      screenLog.push({ at, type: c?.type ?? 'none', what })
      lastScreen = screenKey
    }

    /*
     * Only the lines that are new.
     *
     * Fetching the whole transcript on every sample re-serialises a growing
     * array across the process boundary a thousand times over an hour, which
     * is how a ninety-minute run died of heap exhaustion at seventy.
     */
    const lines = await h.page.evaluate((from: number) => {
      const store = (window as unknown as {
        __STORE__: { getState: () => { transcript: Array<{ text: string; final: boolean }> } }
      }).__STORE__
      return store
        .getState()
        .transcript.filter((l) => l.final)
        .slice(from)
        .map((l) => l.text)
    }, lineLog.length)
    for (const text of lines) lineLog.push({ at, text })
  }

  const watcher = setInterval(() => void sample().catch(() => undefined), 2000)

  /** Everything gathered so far, so a run that dies still leaves its evidence. */
  const writeReport = (): void => {
    const paragraphs = lineLog.reduce<typeof lineLog>((kept, entry) => {
      const last = kept[kept.length - 1]
      if (last && entry.text.startsWith(last.text)) kept[kept.length - 1] = entry
      else kept.push(entry)
      return kept
    }, [])
    writeFileSync(
      OUT || 'real-service.run.json',
      JSON.stringify(
        {
          audio: AUDIO,
          speed: SPEED,
          audioSeconds: Math.round(seconds),
          playedSeconds: Math.round(played),
          songs: items.map((i) => ({ id: i.id, name: i.name, tag: i.tags[0], slides: i.slides.length })),
          order: sessions.map((s) => ({ name: s.name, kind: s.kind })),
          lines: paragraphs,
          states: stateLog,
          screens: screenLog
        },
        null,
        1
      )
    )
  }

  /*
   * Twenty seconds at a time, as base64.
   *
   * A minute of audio handed over as an array of numbers is about ten
   * megabytes of JSON on the wire and as much again in garbage; the same
   * samples base64-encoded are under a megabyte. Over ninety minutes that
   * difference is the run finishing or not.
   */
  const BLOCK = 16_000 * 20
  try {
    for (let from = 0; from < audio.length; from += BLOCK) {
      const slice = audio.subarray(from, Math.min(audio.length, from + BLOCK))
      const b64 = Buffer.from(slice.buffer, slice.byteOffset, slice.byteLength).toString('base64')
      await h.page.evaluate(
        async ([encoded, speed]) => {
          const raw = atob(encoded as string)
          const bytes = new Uint8Array(raw.length)
          for (let i = 0; i < raw.length; i += 1) bytes[i] = raw.charCodeAt(i)
          const samples = new Int16Array(bytes.buffer)

          const rate = 16_000
          const step = rate / 4
          const api = (window as unknown as {
            autosermon: Record<string, (...args: unknown[]) => Promise<unknown>>
          }).autosermon
          const began = performance.now()
          for (let i = 0; i < samples.length; i += step) {
            await api['transcribe:pushAudio'](samples.slice(i, i + step).buffer, false)
            const due = began + (((i + step) / rate) * 1000) / (speed as number)
            const wait = due - performance.now()
            if (wait > 0) await new Promise((r) => setTimeout(r, wait))
          }
        },
        [b64, SPEED] as const
      )
      played = Math.min(audio.length, from + BLOCK) / 16_000
      const minute = Math.floor(played / 60)
      if (minute !== Math.floor((played - BLOCK / 16_000) / 60)) {
        console.log(`  ${minute} / ${(seconds / 60).toFixed(0)} min`)
        writeReport()
      }
    }
  } finally {
    clearInterval(watcher)
  }

  await invoke(h.page, 'transcribe:stop').catch(() => undefined)
  await h.page.waitForTimeout(4000)
  await sample()

  writeReport()
  console.log(`wrote ${OUT}`)
  console.log(`  ${lineLog.length} transcript samples`)
  console.log(`  ${stateLog.length} director state changes`)
  console.log(`  ${screenLog.length} things put on the screens`)

  await h.close()
  // Scaled to what was played: this spec also runs over a slice of a service.
  expect(lineLog.length).toBeGreaterThan(Math.min(50, Math.floor(seconds / 60)))
})

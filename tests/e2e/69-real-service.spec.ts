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
import { invoke, launch, type Harness } from './helpers'
import { makeId } from '../../src/shared/defaults'
import { songSlides } from '../../src/main/services/docs/songbook'
import { segmentKind } from '../../src/main/services/docs/service-plan'
import type { DirectorState, ProgramState, Schedule, ServiceItem, Session } from '../../src/shared/types'

const AUDIO = process.env.AUDIO ?? ''
const SONGS = process.env.SONGS ?? ''
const OUT = process.env.OUT ?? ''
const SPEED = Number(process.env.SPEED ?? '3')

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
  test.skip(!SONGS || !existsSync(SONGS), 'set SONGS to the directory of ground-truth song lists')

  const h: Harness = await launch()

  /* ------------------------------------------------ the speech engine */

  const root =
    process.platform === 'win32'
      ? join(process.env.APPDATA ?? '', 'autosermon', 'models')
      : join(process.env.HOME ?? '', '.config', 'autosermon', 'models')
  const binary = [join(root, 'bin', 'whisper-cli.exe'), join(root, 'whisper-cli')].find((p) => existsSync(p))
  const model = readdirSync(root).find((f) => f === 'ggml-small.en.bin')
  test.skip(!binary || !model, 'no whisper engine and small.en on this machine')

  const profileModels = join(h.userData, 'models')
  mkdirSync(profileModels, { recursive: true })
  copyFileSync(join(root, model!), join(profileModels, model!))
  const binDir = join(profileModels, 'bin')
  if (existsSync(join(root, 'bin'))) {
    mkdirSync(binDir, { recursive: true })
    for (const f of readdirSync(join(root, 'bin'))) copyFileSync(join(root, 'bin', f), join(binDir, f))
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
  const usable = offered.find((m) => m.installed && m.id.includes('small'))
  expect(usable, 'small.en is not offered').toBeTruthy()
  await invoke(h.page, 'settings:patch', { transcription: { localModel: usable!.id } })

  /* ------------------------------------------- the service, as it was */

  const items = [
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

  const firstOf = (tag: string): string | null => items.find((i) => i.tags.includes(tag))?.id ?? null
  const sessions: Session[] = ORDER.map(([name, start, minutes]) => {
    const kind = segmentKind(name)
    const session: Session = {
      id: makeId(),
      name,
      start,
      duration: minutes * 60,
      kind,
      triggerItemId:
        kind === 'praise' ? firstOf('Praise & Worship') : kind === 'thanksgiving' ? firstOf('Thanksgiving') : null,
      triggerSlideIndex: 0,
      triggered: false
    }
    return session
  })
  const schedule: Schedule = {
    id: makeId(),
    name: 'August 2 — 1st Service',
    sessions,
    createdAt: Date.now(),
    updatedAt: Date.now()
  }
  await invoke(h.page, 'library:saveSchedule', schedule)
  await invoke(h.page, 'timer:setSchedule', schedule)

  await invoke(h.page, 'program:setupScreens')
  await invoke(h.page, 'program:setLive', true)
  await invoke(h.page, 'director:use', schedule.id, playlist.id)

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

  const audio = pcmOf(AUDIO)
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
  expect(lineLog.length).toBeGreaterThan(50)
})

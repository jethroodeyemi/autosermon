/**
 * verse-audit copy of director-pass.test.ts (8 Dec): the same replay, plus a
 * `held` row naming the Auto live gate that held each detection, and the
 * singing flag and segment name on each `verse-live` row. Run by
 * tests/asr/verse-pass.sh; keep in step with director-pass.test.ts.
 *
 * The app's own director, replayed over a service the engine has already read.
 *
 * engine-pass.mjs reads a service once and writes down what the two models said
 * and when; this plays those messages back into the real director module, as
 * the NVIDIA driver and the transcription host hand them over in the app, on a
 * fake clock — a 75-minute service in a minute or two, the same every time.
 *
 * The path from the worker to the director is the app's: TwoPassLines from
 * nvidia/driver.ts orders the readings, and the paragraph rule from
 * transcription/index.ts (endsParagraph, longestParagraph, Silence 8 s, text
 * running ahead of its settled reading) makes the lines the director is given.
 * Gate verdicts go to onSound a second after the second they describe, as the
 * driver reports them. A message reaches the director when the audio behind it
 * had been fed, plus LAG for the read, plus `ms` for a settled one.
 *
 * What is not the app: the program, library, timer and settings are stand-ins,
 * as in director-session-context.test.ts; the order of service is SHEET (one
 * Praise session over the whole service unless a file says otherwise); the
 * playlist is SONGS.
 *
 *   ENGINE=<engine.jsonl> SONGS=<json: item ids or names> OUT=<shows.jsonl> [SHEET=<json sessions>] [LAG=0.3]
 *   npx vitest run --config tests/asr/vitest.asr.config.ts tests/asr/director-pass.test.ts
 *
 * OUT, one JSON line each: { at, k: 'show', itemId, name, slide } | { at, k: 'clear' } | { at, k: 'line', final, text }
 *   | { at, k: 'segment', index, name, kind }
 * with `at` in seconds of the service.
 */
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve as resolvePath } from 'node:path'
import { expect, it, vi } from 'vitest'
import type { ServiceContext, ServiceModule } from '../../src/main/context'
import type { MainEvent, Playlist, ProgramContent, Schedule, ServiceItem, Session, Settings, TranscriptLine } from '../../src/shared/types'
import { takesReadingBack } from '../../src/shared/passage'
import { defaultSettings } from '../../src/shared/defaults'
import { TwoPassLines } from '../../src/main/services/transcription/nvidia/driver'
import { endsParagraph, longestParagraph } from '../../src/main/services/transcription/paragraphs'
import { createDetector, type Detector } from '../../src/main/services/transcription/detect'
import { parseReferences } from '../../src/main/services/bible/parser'
import { segmentSings, type SegmentKind, type Verse, type VerseRef } from '../../src/shared/types'
import { autoLiveIsNew } from '../../src/renderer/src/store'
import { ReadAlong } from '../../src/main/services/bible/read-along'

vi.mock('../../src/main/ipc', () => ({ onMainEvent: () => () => undefined }))

const ENGINE = process.env.ENGINE ?? ''
const SONGS = process.env.SONGS ?? ''
const OUT = process.env.OUT ?? ''
const SHEET = process.env.SHEET ?? ''
const LAG = Number(process.env.LAG ?? 0.3)
const LIBRARY = process.env.LIBRARY ?? '.cache/profiles/dev/library/items.json'
/** Rolling re-reads of the newest audio (glimpse-pass.mjs), handed over as unsettled words. */
const GLIMPSE = process.env.GLIMPSE ?? ''
/** TRACKER=0 leaves songs to the slide matcher, =old uses the word-by-word tracker; the line follower is the default. SPOTTER=0 likewise. */
/** The verse detector too, and what Auto live would put up (verse and verse-live rows). */
const VERSES = process.env.VERSES === '1'
/** And the reading followed verse by verse from the first verse up (bible/read-along.ts): read rows. */
const READALONG = process.env.READALONG === '1'
/**
 * The sound's shape per second (audio-features.mjs), so the gate verdicts carry
 * it as the app's drivers send it (sound-shape.ts); without it the session
 * model reads no change of voice at the microphone.
 */
const AUDIOFEAT = process.env.AUDIOFEAT ?? ''
/**
 * The speaker embedding of every second (speaker-pass.mjs, <id>.f32 beside its
 * .json), handed over as the engine's voice thread does: each two seconds from
 * second 0, VOICE_MS after they were heard. Without it the session model hears
 * no new voice take the microphone.
 */
const VOICES = process.env.VOICES ?? ''
const VOICE_MS = Number(process.env.VOICE_MS ?? 100)
/** The longest a settling read takes at 1x with the processor to itself. */
const SETTLE_CAP_MS = Number(process.env.SETTLE_CAP_MS ?? 600)
/** The transcription host's Silence setting (Settings → Transcription), as shipped. */
const SILENCE = 8

interface Row {
  k: string
  at?: number
  reason?: string
  seq?: number
  text?: string
  from?: number
  to?: number
  fed?: number
  ms?: number
  words?: Array<[string, number]>
}

/** The transcription host's paragraphs, as handleResult makes them for a driver whose text runs ahead. */
export class Paragraphs {
  private active: TranscriptLine | null = null
  private activeAt: number | null = null
  private committed = ''
  private lastAudio: number | null = null
  private made = 0

  constructor(private readonly emit: (line: TranscriptLine) => void) {}

  result(text: string, final: boolean, at: number, heardAt: number): void {
    const clean = text.replace(/\s+/g, ' ').trim()
    if (!clean) return
    const gap = this.lastAudio !== null ? at - this.lastAudio : 0
    const overlong = this.active !== null && at - (this.activeAt ?? at) > longestParagraph(SILENCE)
    const breaking = endsParagraph({
      open: this.active !== null,
      final,
      ahead: true,
      committed: this.committed,
      overlong,
      gap,
      silence: SILENCE,
      measured: true
    })
    if (breaking) {
      if (this.active && !this.active.final) this.active.text = this.committed
      this.finalise()
      this.made += 1
      this.active = { id: `p${this.made}`, t: Math.round(at * 100) / 100, text: '', final: false }
      this.committed = ''
      this.activeAt = at
    }
    if (final || breaking) this.lastAudio = at
    const line = this.active
    if (!line) return
    if (final) {
      this.committed = this.committed ? `${this.committed} ${clean}` : clean
      line.text = this.committed
      line.final = true
    } else {
      line.text = this.committed ? `${this.committed} ${clean}` : clean
      line.final = false
    }
    line.heardAt = heardAt
    this.emit({ ...line })
  }

  finalise(): void {
    if (!this.active || this.active.final) return
    this.active.final = true
    this.emit({ ...this.active })
  }
}

const songsFor = (spec: string, items: ServiceItem[]): ServiceItem[] => {
  const wanted: string[] = JSON.parse(readFileSync(spec, 'utf8'))
  const byId = new Map(items.map((i) => [i.id, i]))
  const byName = new Map(items.map((i) => [i.name.toLowerCase(), i]))
  return wanted.map((w) => byId.get(w) ?? byName.get(w.toLowerCase())).filter((i): i is ServiceItem => Boolean(i))
}

it.runIf(Boolean(ENGINE && SONGS && OUT))('replays the director over an engine pass', async () => {
  /*
   * PARAPHRASE=local: tier 2 with the app's own local index (TF-IDF and
   * trigrams, bible/embed.ts) over a copy of the dev profile's KJV, opened
   * before the clock is faked because loading it yields to the event loop.
   * Otherwise tier 2 finds nothing.
   */
  let semantic: (text: string, translation: string, threshold: number, limit: number) => Promise<unknown[]> = async () => []
  if (VERSES && process.env.PARAPHRASE === 'local') {
    const dir = '.cache/replay-bibles'
    mkdirSync(dir, { recursive: true })
    for (const f of ['KJV.json', 'KJV.index.bin', 'KJV.index.json', 'translations.json']) {
      if (!existsSync(`${dir}/${f}`) && existsSync(`.cache/profiles/dev/bibles/${f}`)) copyFileSync(`.cache/profiles/dev/bibles/${f}`, `${dir}/${f}`)
    }
    const { BibleStore } = await import('../../src/main/services/bible/store')
    const { query } = await import('../../src/main/services/bible/embed')
    const { neighboursToResults } = await import('../../src/main/services/bible/search')
    const bibleSettings = defaultSettings()
    const bibleCtx = { paths: { bibles: resolvePath(dir) }, settings: () => bibleSettings, toast: () => undefined, services: {}, emit: () => undefined } as unknown as ServiceContext
    const store = new BibleStore(bibleCtx)
    await store.init()
    const doc = await store.load('KJV')
    if (!doc) throw new Error('PARAPHRASE=local: the KJV did not load')
    await query({ ctx: bibleCtx, store }, 'KJV', 'the Lord is my shepherd', 5)
    semantic = async (text, translation, threshold, limit) => {
      const neighbours = await query({ ctx: bibleCtx, store }, translation || 'KJV', text, limit)
      return neighboursToResults(store, doc, text, neighbours, threshold, limit)
    }
  }
  vi.useFakeTimers()
  // START: the wall clock the audio began at (epoch seconds), so a sheet's times fall where they did live.
  const startWall = process.env.START ? Number(process.env.START) * 1000 : new Date(2026, 10, 29, 9, 0, 0).getTime()
  vi.setSystemTime(startWall)

  const library: ServiceItem[] = JSON.parse(readFileSync(LIBRARY, 'utf8')).records.filter((r: ServiceItem) => r.kind === 'song')
  const songs = songsFor(SONGS, library)
  const libraryById = new Map(library.map((i) => [i.id, i]))
  // An empty list is allowed for verses: a service whose order of service names no songs (SR7tG4I4HP4) still has scripture.
  if (!(VERSES && /^\s*\[\s*\]\s*$/.test(existsSync(SONGS) ? readFileSync(SONGS, 'utf8') : '')))
    expect(songs.length, 'none of SONGS is in the library').toBeGreaterThan(0)
  const sessions: Session[] = SHEET
    ? JSON.parse(readFileSync(SHEET, 'utf8'))
    : [{ id: 's-praise', name: 'Praise & Worship', kind: 'praise', duration: 3 * 3600, triggered: false, playlistId: 'worship' } as Session]

  const settings: Settings = defaultSettings()
  let content: ProgramContent | null = null
  const out: string[] = []
  const at = (): number => (Date.now() - startWall) / 1000
  const record = (row: Record<string, unknown>): void => void out.push(JSON.stringify({ at: Math.round(at() * 100) / 100, ...row }))
  const handlers = new Map<string, (...args: unknown[]) => unknown>()
  const ctx = {
    /*
     * SONG_ORDERS_DIR: the folder whose song-orders.json the director reads at
     * Start and adds each song's order to (song-orders.ts). Replaying services
     * oldest first into one folder is the memory a church's app builds week by week.
     */
    ...(process.env.SONG_ORDERS_DIR ? { paths: { library: process.env.SONG_ORDERS_DIR } } : {}),
    settings: () => settings,
    onSettingsChanged: () => () => undefined,
    emit: (_event: MainEvent) => undefined,
    toast: () => undefined,
    handle: (key: string, fn: (...args: unknown[]) => unknown) => void handlers.set(key, fn),
    services: {
      library: {
        snapshot: async () => ({
          // The whole library, as the app has it: the song spotter weighs words by how common they are in it.
          items: library,
          playlists: [{ id: 'worship', name: 'Worship', itemIds: songs.map((s) => s.id) } as Playlist],
          schedules: [{ id: 'sched', name: 'Sunday', sessions, createdAt: 0, updatedAt: 0 } as unknown as Schedule]
        }),
        getItem: (id: string) => libraryById.get(id)
      },
      program: {
        state: () => ({ content }),
        show: (next: ProgramContent) => {
          content = next
          if (next.type === 'slide') record({ k: 'show', itemId: next.itemId, name: libraryById.get(next.itemId)?.name, slide: next.slideIndex })
          return true
        },
        releaseHold: () => undefined,
        clearSlide: () => {
          content = null
          record({ k: 'clear' })
        }
      },
      timer: { scheduleId: () => 'sched', startSession: () => undefined }
    }
  } as unknown as ServiceContext

  if (process.env.TRACKER) process.env.AUTOSERMON_LINE_TRACKER = process.env.TRACKER
  if (process.env.SPOTTER) process.env.AUTOSERMON_SPOTTER = process.env.SPOTTER
  const director: ServiceModule = (await import('../../src/main/services/director')).default
  await director.register(ctx)
  await director.ready?.()
  await handlers.get('director:use')!('sched', 'worship')
  await handlers.get('director:start')!()
  const d = ctx.services.director!

  /*
   * The verse detector, fed as transcription/index.ts feeds it (VERSES=1): a
   * settled paragraph with the two before it, inside ninety seconds; the
   * unsettled paragraph as it grows. Each detection goes to the director, as in
   * the app, and through the renderer's Auto live gate (store/index.ts): a
   * reference said outright, a verse and not a chapter, not over the singing
   * unless said outright in a part that is not sung, and not one put up in the
   * last two minutes.
   */
  let detector: Detector | null = null
  /** The text last handed to the detector, kept on each verse row (src) so a wrong verse can be traced to its words. */
  const lastFed = { final: false, text: '' }
  /** FED=<from>-<to> (seconds): every text handed to the detector in that window, whole, as `fed` rows, to replay one moment through the detector alone. */
  const [fedFrom, fedTo] = (process.env.FED ?? '-1--1').split(/-(?=\d)/).map(Number)
  const fed = (final: boolean, text: string): void => {
    lastFed.final = final
    lastFed.text = text
    if (at() >= fedFrom! && at() <= fedTo!) record({ k: 'fed', final, text })
  }
  const finals: Array<{ id: string; at: number; text: string }> = []
  const livedAt = new Map<string, number>()
  /** The reading being followed (READALONG): until another passage goes up or its verse comes down. */
  let reading: { follower: ReadAlong; book: string; bookIndex: number; chapter: number; shownAt: number; fresh: boolean; followed: boolean } | null = null
  const READ_HOLD_MS = (settings.display.autoClearSeconds || 120) * 1000
  if (VERSES) {
    const kjv = JSON.parse(readFileSync('.cache/profiles/dev/bibles/KJV.json', 'utf8')) as {
      books: Array<{ index: number; name: string; chapters: number }>
      verses: Array<{ b: number; c: number; v: number; t: string }>
    }
    const bookName = new Map(kjv.books.map((b) => [b.index, b.name]))
    const chapterRows = new Map<string, Array<{ v: number; t: string }>>()
    for (const row of kjv.verses) {
      const key = `${row.b}:${row.c}`
      if (!chapterRows.has(key)) chapterRows.set(key, [])
      chapterRows.get(key)!.push({ v: row.v, t: row.t })
    }
    // As BibleStore.verses: a chapter alone is its first verse, a range runs to its end verse.
    const versesOf = (_translation: string, ref: VerseRef): Verse[] => {
      const name = bookName.get(ref.bookIndex)
      if (!name) return []
      const first = Math.max(1, Math.trunc(ref.verse) || 1)
      const last = ref.endVerse !== undefined && !ref.endChapter ? Math.max(first, Math.trunc(ref.endVerse)) : first
      return (chapterRows.get(`${ref.bookIndex}:${ref.chapter}`) ?? [])
        .filter((r) => r.v >= first && r.v <= last)
        .slice(0, 40)
        .map((r) => ({ ref: `${name} ${ref.chapter}:${r.v}`, bookIndex: ref.bookIndex, book: name, chapter: ref.chapter, verse: r.v, text: r.t, translation: 'KJV' }))
    }
    const detectCtx = {
      settings: () => settings,
      emit: () => undefined,
      toast: () => undefined,
      services: {
        bible: { parse: (text: string) => parseReferences(text), verses: versesOf, semantic },
        director: { state: () => d.state() }
      }
    } as unknown as ServiceContext
    detector = createDetector(detectCtx, (detection) => {
      record({ k: 'verse', ref: detection.ref, kind: detection.kind, confidence: detection.confidence, chapterOpening: detection.chapterOpening ?? false, settled: detection.settled ?? null, src: lastFed.text.slice(-1200), srcFinal: lastFed.final })
      d.onDetection?.(detection)
      const s = d.state()
      const singingNow = s.singingNow === true
      const sings = segmentSings(s.segmentKind as SegmentKind | null)
      const saidOutright = detection.kind === 'direct' && !sings
      const sure = detection.kind === 'direct' || detection.confidence >= (settings.bible.general.autoLiveThreshold ?? 85)
      // verse-audit: which gate held it (the same rules, in the same order, as director-pass.test.ts).
      const held = (why: string): void =>
        record({ k: 'held', ref: detection.ref, why, kind: detection.kind, confidence: detection.confidence, singingNow, segment: s.segmentKind ?? null, segmentName: s.segmentName ?? null })
      if (!sure) return held('unsure')
      if (!detection.verses.length) return held('no-verses')
      if (detection.chapterOpening) return held('chapter-opening')
      if (detection.outsidePassage) return held('outside-passage')
      if (singingNow && !saidOutright) return held('singing-now')
      // A singing item shows songs only, except a reference said outright while nothing is sung (sessionAutoLive, overNothing).
      if (sings && !(detection.kind === 'direct' && !singingNow)) return held('sung-segment')
      // The renderer's rule for the passage being read raised again (takesReadingBack), on the screens as this run has them.
      if (READALONG && reading && !reading.fresh) {
        const at = reading.follower.shown
        const up = { type: 'scripture', ref: '', translation: 'KJV', followed: reading.followed, verses: [{ ref: '', bookIndex: reading.bookIndex, book: reading.book, chapter: reading.chapter, verse: at, text: '', translation: 'KJV' }] } as ProgramContent
        if (takesReadingBack(detection, up)) return held('reading-back')
      }
      // The renderer's own repeat rule, with this run's decisions.
      if (!autoLiveIsNew(detection.ref, Date.now(), livedAt, detection.settled === false || detection.saidNow === true)) return held('repeat')
      record({ k: 'verse-live', ref: detection.ref, kind: detection.kind, segment: s.segmentKind ?? null, segmentName: s.segmentName ?? null, singingNow, heardAt: detection.heardAt ?? null })
      if (READALONG) {
        // A range goes up as its first verse, and the reading is followed from there.
        const first = detection.verses[0]!
        const last = detection.verses[detection.verses.length - 1]!
        const rows = chapterRows.get(`${first.bookIndex}:${first.chapter}`) ?? []
        reading = {
          follower: new ReadAlong(
            rows.map((r) => ({ verse: r.v, text: r.t })),
            { first: first.verse, last: last.chapter === first.chapter ? last.verse : first.verse },
            first.verse
          ),
          book: first.book,
          bookIndex: first.bookIndex,
          chapter: first.chapter,
          shownAt: Date.now(),
          fresh: true,
          followed: false
        }
        record({ k: 'read', ref: first.ref, why: 'shown', range: detection.ref, bookIndex: first.bookIndex, chapter: first.chapter, first: first.verse, last: last.chapter === first.chapter ? last.verse : first.verse })
      }
    })
    detector.reset()
  }
  /** The reading followed on these words, after the detector has had them (a new passage replaces it first). */
  const follow = (line: TranscriptLine): void => {
    if (!reading) return
    if (Date.now() - reading.shownAt > READ_HOLD_MS) {
      record({ k: 'read', ref: null, why: 'cleared' })
      reading = null
      return
    }
    // The words as the follower had them, so readalong-tune.test.ts can replay it alone.
    record({ k: 'heard', id: line.id, final: line.final, text: line.text })
    if (reading.fresh) {
      // The line that put it up: its words are before it.
      reading.fresh = false
      reading.follower.skip(line.id, line.text)
      return
    }
    const move = reading.follower.hear(line.id, line.text, line.final, Date.now())
    if (!move) return
    reading.shownAt = Date.now()
    reading.followed = true
    record({ k: 'read', ref: `${reading.book} ${reading.chapter}:${move.verse}`, why: move.why, final: line.final })
  }
  const paragraphs = new Paragraphs((line) => {
    record({ k: 'line', final: line.final, text: line.text.slice(-160) })
    d.onLine(line)
    if (!detector) return
    if (!line.final) {
      fed(false, line.text)
      detector.onProvisionalLine(line.text, line.heardAt)
      follow(line)
      return
    }
    const text = line.text.replace(/\s+/g, ' ').trim()
    if (!text) return
    const now = Date.now()
    const kept = finals.filter((f) => f.id !== line.id && now - f.at < 90_000)
    finals.length = 0
    finals.push(...[...kept, { id: line.id, at: now, text }].slice(-3))
    fed(true, finals.map((f) => f.text).join(' '))
    detector.onFinalLine(lastFed.text, line.heardAt)
    follow(line)
  })
  const lines = new TwoPassLines((text, final, from) => paragraphs.result(text, final, from, Date.now()))

  // Every message, at the second it reached the director.
  const rows: Row[] = readFileSync(ENGINE, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((l) => JSON.parse(l))
  const closedAt = new Map<number, number>()
  const events: Array<{ t: number; order: number; run: () => void }> = []
  const shapes = new Map<number, number[]>()
  if (AUDIOFEAT && existsSync(AUDIOFEAT))
    for (const l of readFileSync(AUDIOFEAT, 'utf8').split(/\r?\n/).filter(Boolean)) {
      const s = JSON.parse(l) as { t: number; reason: string; mel: number[] }
      if (s.reason !== 'silence') shapes.set(s.t, s.mel)
    }
  rows.forEach((row, order) => {
    if (row.k === 'gate') {
      const second = row.at ?? 0
      const shape = row.reason === 'silence' ? null : (shapes.get(second) ?? null)
      events.push({ t: second + 1, order, run: () => d.onSound({ voiced: row.reason === 'voiced', speech: row.reason === 'speech', atSeconds: second, seconds: 1, shape }) })
    } else if (row.k === 'partial') {
      events.push({ t: (row.fed ?? 0) + LAG, order, run: () => lines.onPartial(row.seq!, row.text ?? '', row.from ?? 0) })
    } else if (row.k === 'closed') {
      closedAt.set(row.seq!, (row.fed ?? 0) + LAG)
      events.push({ t: (row.fed ?? 0) + LAG, order, run: () => lines.onClosed(row.seq!, row.text ?? '', row.from ?? 0) })
    } else if (row.k === 'settled') {
      /*
       * Read again as soon as it closed, so it is back `ms` after. Capped: read
       * faster than life, the two models share the processor and a settle that
       * takes 0.3 s alone took 3 s a quarter of the time (29 Nov clip).
       */
      const t = (closedAt.get(row.seq!) ?? (row.fed ?? 0) + LAG) + Math.min(row.ms ?? 0, SETTLE_CAP_MS) / 1000
      events.push({
        t,
        order,
        run: () => {
          lines.onSettled(row.seq!, row.text ?? '')
          if (row.words?.length) d.onWords?.(row.words, true)
        }
      })
    }
  })
  if (GLIMPSE) {
    const glimpses: Array<{ to: number; ms: number; words: Array<[string, number]> }> = readFileSync(GLIMPSE, 'utf8')
      .split(/\r?\n/)
      .filter(Boolean)
      .map((l) => JSON.parse(l))
    glimpses.forEach((g, i) =>
      events.push({ t: g.to + Math.min(g.ms, SETTLE_CAP_MS) / 1000, order: rows.length + i, run: () => d.onWords?.(g.words, false) })
    )
  }
  if (VOICES && existsSync(`${VOICES}.json`)) {
    const { dim, seconds } = JSON.parse(readFileSync(`${VOICES}.json`, 'utf8')) as { dim: number; seconds: number }
    const buf = readFileSync(VOICES)
    const all = new Float32Array(buf.buffer, buf.byteOffset, seconds * dim)
    // Row r of the file is the two seconds ending at r+1, so [a, a+2) is row a+1; a row of zeros was too quiet.
    for (let a = 0; a + 1 < seconds; a += 2) {
      const e = all.slice((a + 1) * dim, (a + 2) * dim)
      if (!e.some((x) => x !== 0)) continue
      events.push({ t: a + 2 + VOICE_MS / 1000, order: rows.length + a, run: () => d.onVoice?.(a, e) })
    }
  }
  events.sort((a, b) => a.t - b.t || a.order - b.order)

  // The part of the service the director is in, whenever it changes.
  let segment = -2
  const noteSegment = (): void => {
    const s = d.state()
    if (s.segmentIndex === segment) return
    segment = s.segmentIndex
    record({ k: 'segment', index: s.segmentIndex, name: s.segmentName, kind: s.segmentKind })
  }
  for (const event of events) {
    const wait = Math.round(event.t * 1000) - (Date.now() - startWall)
    if (wait > 0) await vi.advanceTimersByTimeAsync(wait)
    event.run()
    noteSegment()
  }
  await vi.advanceTimersByTimeAsync(5000)
  paragraphs.finalise()
  await director.dispose?.()
  vi.useRealTimers()
  if (process.env.SONG_ORDERS_DIR) await (await import('../../src/main/services/director/song-orders')).songOrdersSaved()
  writeFileSync(OUT, `${out.join('\n')}\n`)
  console.log(`${out.filter((l) => l.includes('"show"')).length} shows, ${events.length} events -> ${OUT}`)
}, 30 * 60_000)

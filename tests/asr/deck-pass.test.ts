/**
 * The app following a sermon's deck, replayed over a service the engine has
 * already read.
 *
 * director-pass.test.ts with the deck in the library and the sermon's part of
 * the service holding it, so that session switching decides nothing here: one
 * part, The WORD, with the deck as its presentation and the service's songs
 * as its list, from the first second of the clip to the last. The operator
 * puts the deck's first slide up at OPERATOR (slide@seconds), as a desk does
 * when the preacher begins; every move after that is the app's.
 *
 * What reaches the screens is modelled as the app has it, because it decides
 * what the deck may do: the program's claims (screen-rank.ts: a verse
 * outranks a slide and holds the screens until "Clear after"), Auto live
 * putting up a verse the preacher reads unless the deck quotes it (the
 * renderer's rule, store/index.ts), and the reading followed a verse at a
 * time (transcription/reading.ts), which renews that hold. VERSES=0 leaves the
 * verses out, to see the deck follower alone.
 *
 *   ENGINE=<engine.jsonl> DECK=<item.json> OUT=<follow.jsonl> [SONGS=<json ids>] [OPERATOR=0@0|none]
 *   [FROM=<s>] [UNTIL=<s>] [VERSES=1] [AUDIOFEAT=<jsonl>] [START=<epoch s>] [LAG=0.3]
 *
 * FROM and UNTIL keep the replay to the sermon in an engine pass of the whole
 * service: nothing before FROM reaches the app (its clock starts there).
 *   npx vitest run --config tests/asr/vitest.asr.config.ts tests/asr/deck-pass.test.ts
 *
 * OUT is the director's follow log (AUTOSERMON_FOLLOW_LOG: line, deck, program,
 * sound rows, `at` in ms of the clip) with these rows added:
 *   { k: 'verse', ref, kind, confidence } a detection; { k: 'verse-live', ref } Auto live put it up;
 *   { k: 'refused', what } the screens turned a show down; { k: 'read', ref } the reading moved on.
 * Score it with deck-ruler.mjs.
 */
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve as resolvePath } from 'node:path'
import { expect, it, vi } from 'vitest'
import type { ServiceContext, ServiceModule } from '../../src/main/context'
import type { MainEvent, Playlist, ProgramContent, Schedule, ServiceItem, Session, Settings, TranscriptLine, Verse, VerseRef } from '../../src/shared/types'
import { segmentSings, type SegmentKind } from '../../src/shared/types'
import { defaultSettings } from '../../src/shared/defaults'
import { TwoPassLines } from '../../src/main/services/transcription/nvidia/driver'
import { endsParagraph, longestParagraph } from '../../src/main/services/transcription/paragraphs'
import { createDetector, type Detector } from '../../src/main/services/transcription/detect'
import { createReadingFollower } from '../../src/main/services/transcription/reading'
import { parseReferences } from '../../src/main/services/bible/parser'
import { claimOf, outranked, type ShowRank } from '../../src/main/services/screen-rank'
import { keepReading, oneVerseAtATime } from '../../src/shared/passage'
import { autoLiveIsNew } from '../../src/renderer/src/store'

vi.mock('../../src/main/ipc', () => ({ onMainEvent: () => () => undefined }))

const ENGINE = process.env.ENGINE ?? ''
const DECK = process.env.DECK ?? ''
const OUT = process.env.OUT ?? ''
const SONGS = process.env.SONGS ?? ''
const OPERATOR = process.env.OPERATOR ?? '0@0'
const VERSES = process.env.VERSES !== '0'
const LAG = Number(process.env.LAG ?? 0.3)
const LIBRARY = process.env.LIBRARY ?? '.cache/profiles/dev/library/items.json'
const AUDIOFEAT = process.env.AUDIOFEAT ?? ''
const FROM = Number(process.env.FROM ?? 0)
const UNTIL = Number(process.env.UNTIL ?? Infinity)
const SETTLE_CAP_MS = Number(process.env.SETTLE_CAP_MS ?? 600)
const SILENCE = 8

interface Row {
  k: string
  at?: number
  reason?: string
  seq?: number
  text?: string
  from?: number
  fed?: number
  ms?: number
  words?: Array<[string, number]>
}

/** The transcription host's paragraphs, as handleResult makes them for a driver whose text runs ahead (director-pass.test.ts). */
class Paragraphs {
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
    const breaking = endsParagraph({ open: this.active !== null, final, ahead: true, committed: this.committed, overlong, gap, silence: SILENCE, measured: true })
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

it.runIf(Boolean(ENGINE && DECK && OUT))('replays the app following a deck over an engine pass', async () => {
  writeFileSync(OUT, '')
  process.env.AUTOSERMON_FOLLOW_LOG = resolvePath(OUT)
  const note = (row: Record<string, unknown>): void => appendFileSync(OUT, `${JSON.stringify({ at: Math.round(clipMs()), ...row })}\n`)

  vi.useFakeTimers()
  const startWall = process.env.START ? Number(process.env.START) * 1000 : new Date(2026, 10, 29, 9, 0, 0).getTime()
  vi.setSystemTime(startWall)
  const clipMs = (): number => Date.now() - startWall

  const deckItem = JSON.parse(readFileSync(DECK, 'utf8')) as ServiceItem
  const library: ServiceItem[] = [
    ...JSON.parse(readFileSync(LIBRARY, 'utf8')).records.filter((r: ServiceItem) => r.kind === 'song'),
    deckItem
  ]
  const libraryById = new Map(library.map((i) => [i.id, i]))
  const songIds: string[] = SONGS && existsSync(SONGS) ? JSON.parse(readFileSync(SONGS, 'utf8')) : []
  const songs = songIds.map((id) => libraryById.get(id)).filter((i): i is ServiceItem => Boolean(i))
  const startDate = new Date(startWall)
  const sessions: Session[] = [
    {
      id: 'word',
      name: 'The WORD',
      kind: 'word',
      start: `${String(startDate.getHours()).padStart(2, '0')}:${String(startDate.getMinutes()).padStart(2, '0')}`,
      duration: 4 * 3600,
      triggered: false,
      playlistId: 'worship',
      presentationId: deckItem.id
    } as unknown as Session
  ]

  const settings: Settings = defaultSettings()
  const holdMsFor = (): number | undefined => {
    const seconds = settings.display.autoClearSeconds
    return seconds && seconds > 0 ? seconds * 1000 : undefined
  }

  /* --------------------------------------------- the screens, with their claims (program.ts) */
  let content: ProgramContent | null = null
  // As program.ts keeps them: when what is up went up, and its trip from the room when the app put it up from something heard.
  let contentAt = 0
  let shownLagMs: number | null = null
  let holding: ShowRank | null = null
  let holdTimer: ReturnType<typeof setTimeout> | null = null
  const describe = (c: ProgramContent | null): string =>
    !c ? 'none' : c.type === 'slide' ? `${libraryById.get(c.itemId)?.name ?? c.itemId}#${c.slideIndex}` : c.type === 'scripture' ? c.ref : c.type
  const clearSlide = (): void => {
    content = null
    holding = null
  }
  const holdFor = (ms: number | undefined, rank: ShowRank | undefined): void => {
    if (holdTimer) clearTimeout(holdTimer)
    holdTimer = null
    holding = claimOf(rank)
    if (!ms || !Number.isFinite(ms) || ms <= 0) return
    holdTimer = setTimeout(() => {
      holdTimer = null
      holding = null
      clearSlide()
    }, ms)
  }
  const show = (next: ProgramContent, opts?: { holdMs?: number; rank?: ShowRank; heardAt?: number }): boolean => {
    let shown = next
    if (shown.type === 'scripture') shown = keepReading(oneVerseAtATime(shown, settings.bible.general.followReading !== false), content)
    if (outranked(holding, opts?.rank)) {
      note({ k: 'refused', what: describe(shown), by: holding, up: describe(content) })
      return false
    }
    if (describe(shown) !== describe(content)) contentAt = Date.now()
    shownLagMs = typeof opts?.heardAt === 'number' ? Date.now() - opts.heardAt : null
    content = shown
    holdFor(opts?.holdMs, opts?.rank)
    return true
  }

  const handlers = new Map<string, (...args: unknown[]) => unknown>()
  const ctx = {
    settings: () => settings,
    onSettingsChanged: () => () => undefined,
    emit: (_event: MainEvent) => undefined,
    toast: () => undefined,
    handle: (key: string, fn: (...args: unknown[]) => unknown) => void handlers.set(key, fn),
    services: {
      library: {
        snapshot: async () => ({
          items: library,
          playlists: [{ id: 'worship', name: 'Worship', itemIds: songs.map((s) => s.id) } as Playlist],
          schedules: [{ id: 'sched', name: 'Sunday', sessions, createdAt: 0, updatedAt: 0 } as unknown as Schedule]
        }),
        getItem: (id: string) => libraryById.get(id)
      },
      program: {
        state: () => ({ content, contentAt, shownLagMs }),
        show,
        releaseHold: () => {
          if (holdTimer) clearTimeout(holdTimer)
          holdTimer = null
          holding = null
        },
        clearSlide
      },
      timer: { scheduleId: () => 'sched', startSession: () => undefined }
    }
  } as unknown as ServiceContext

  const director: ServiceModule = (await import('../../src/main/services/director')).default
  await director.register(ctx)
  await director.ready?.()
  await handlers.get('director:use')!('sched', 'worship')
  await handlers.get('director:start')!()
  const d = ctx.services.director!
  ;(ctx.services as Record<string, unknown>).director = d

  /* --------------------------------------------- the verses: detector, Auto live, the reading */
  let detector: Detector | null = null
  let reading: ReturnType<typeof createReadingFollower> | null = null
  const finals: Array<{ id: string; at: number; text: string }> = []
  const livedAt = new Map<string, number>()
  if (VERSES) {
    const kjv = JSON.parse(readFileSync('.cache/profiles/dev/bibles/KJV.json', 'utf8')) as {
      books: Array<{ index: number; name: string }>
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
        .slice(0, 200)
        .map((r) => ({ ref: `${name} ${ref.chapter}:${r.v}`, bookIndex: ref.bookIndex, book: name, chapter: ref.chapter, verse: r.v, text: r.t, translation: 'KJV' }))
    }
    ;(ctx.services as Record<string, unknown>).bible = { parse: (text: string) => parseReferences(text), verses: versesOf, semantic: async () => [] }
    detector = createDetector(ctx, (detection) => {
      note({ k: 'verse', ref: detection.ref, kind: detection.kind, confidence: detection.confidence })
      d.onDetection?.(detection)
      // The renderer's Auto live (store/index.ts), with the deck's own verses left to the deck.
      const s = d.state()
      const singingNow = s.singingNow === true
      const sings = segmentSings(s.segmentKind as SegmentKind | null)
      const saidOutright = detection.kind === 'direct' && !sings
      const sure = detection.kind === 'direct' || detection.confidence >= (settings.bible.general.autoLiveThreshold ?? 85)
      if (!sure || !detection.verses.length || detection.chapterOpening || (singingNow && !saidOutright)) return
      const quoted = new Set(s.presentation?.verses ?? [])
      if (detection.verses.some((v) => quoted.has(`${v.bookIndex}|${v.chapter}|${v.verse}`))) return
      if (!autoLiveIsNew(detection.ref, Date.now(), livedAt, detection.settled === false || detection.saidNow === true)) return
      const shown = show(
        { type: 'scripture', verses: detection.verses, ref: detection.ref, translation: 'KJV' } as ProgramContent,
        { holdMs: holdMsFor(), rank: 'verse', heardAt: detection.heardAt }
      )
      note({ k: 'verse-live', ref: detection.ref, shown })
    })
    detector.reset()
    reading = createReadingFollower(ctx)
  }

  const paragraphs = new Paragraphs((line) => {
    d.onLine(line)
    if (!detector) return
    const before = describe(content)
    if (!line.final) {
      detector.onProvisionalLine(line.text, line.heardAt)
      reading?.hear(line.id, line.text, false, line.heardAt)
    } else {
      const text = line.text.replace(/\s+/g, ' ').trim()
      if (!text) return
      const now = Date.now()
      const kept = finals.filter((f) => f.id !== line.id && now - f.at < 90_000)
      finals.length = 0
      finals.push(...[...kept, { id: line.id, at: now, text }].slice(-3))
      detector.onFinalLine(finals.map((f) => f.text).join(' '), line.heardAt)
      reading?.hear(line.id, text, true, line.heardAt)
    }
    const after = describe(content)
    if (after !== before && content?.type === 'scripture') note({ k: 'read', ref: after })
  })
  const lines = new TwoPassLines((text, final, from) => paragraphs.result(text, final, from, Date.now()))

  /* --------------------------------------------- every message, at the second it reached the app */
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
  // The operator putting the deck up as the preacher begins: a click, which outranks everything.
  if (OPERATOR !== 'none') {
    const [slide, seconds] = OPERATOR.split('@').map(Number)
    const s = deckItem.slides[slide ?? 0]
    if (s) {
      events.push({
        t: seconds ?? 0,
        order: -1,
        run: () => {
          show({ type: 'slide', itemId: deckItem.id, slideIndex: slide ?? 0, slide: s } as ProgramContent)
          note({ k: 'operator', slide })
        }
      })
    }
  }
  events.sort((a, b) => a.t - b.t || a.order - b.order)
  const played = events.filter((e) => e.t >= FROM && e.t <= UNTIL)
  events.length = 0
  events.push(...played)

  let segment = -2
  for (const event of events) {
    const wait = Math.round(event.t * 1000) - clipMs()
    if (wait > 0) await vi.advanceTimersByTimeAsync(wait)
    event.run()
    const s = d.state()
    if (s.segmentIndex !== segment) {
      segment = s.segmentIndex
      note({ k: 'segment', index: s.segmentIndex, name: s.segmentName, kind: s.segmentKind })
    }
  }
  await vi.advanceTimersByTimeAsync(5000)
  paragraphs.finalise()
  await director.dispose?.()
  vi.useRealTimers()
  const log = readFileSync(OUT, 'utf8')
  const moves = log.split('\n').filter((l) => l.includes('"k":"deck"')).length
  console.log(`${moves} deck moves, ${events.length} events -> ${OUT}`)
  expect(events.length).toBeGreaterThan(0)
}, 30 * 60_000)

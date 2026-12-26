/**
 * Which part of the order of service the room is in, worked out ten seconds
 * at a time from what it sounds like and the printed sheet together.
 *
 * Neither alone is enough. The printed times are right to a minute or two on
 * most Sundays and wrong by twenty on some (27 Sep ran twenty minutes ahead
 * for its first half); the room's sound says whether people are singing,
 * praying, hearing notices or a sermon, but four items of a morning sing and
 * three pray. So this keeps a belief over every item at once:
 *
 *   - the order is kept, and an item lasts about its printed length (log-normal
 *     around it, so a long one runs long more easily than a short one);
 *   - how late the service is running is worked out, not assumed: each belief
 *     carries a slip, minutes behind the printed times, from a prior around
 *     none, and it may move a little at each hand-over;
 *   - the clock pulls only when the room is more than two minutes outside an
 *     item's printed time moved by that slip;
 *   - each window is read by a classifier trained on recorded services
 *     (sung and spoken seconds, words, scripture read out, five short word
 *     lists, the song follower moving) into singing, prayer, notices,
 *     preaching, closing or not started, and a special (a choir song, or a
 *     solo with talk around it) as the better of singing and notices;
 *   - and a part's first forty seconds are where hand-overs happen: a greeting
 *     or a call to stand or pray, and a new voice at the microphone (see
 *     sound-shape.ts), count for an item having just begun;
 *   - a sound tagger (sound-tags.ts) checks the voice gate where music
 *     covers the voice: a two-second block it hears as more sung than spoken
 *     is no voice speaking for that new voice, and a new speaker it hears as
 *     speech without singing, out of a song into a spoken item, moves the
 *     screen once a tenth of the belief has gone on (a prayer over the keys).
 *
 * The screen moves on once most of the belief has been past the item shown
 * for twenty seconds, never back by itself, and past the next item only once
 * the items it would pass over are over by the printed times (skipWaits).
 *
 * Replayed over seven recorded services against when each part really began
 * (tests/asr/sessions, each scored with tables trained on the others): the
 * right item 91% of the time against 84% for the printed times alone, 30 of
 * 46 parts entered within a minute against 22, and 4 moves into an item that
 * was not on against 19. The numbers it runs on are session-model.json,
 * written by tests/asr/sessions/export.mjs.
 */
import type { SegmentKind } from '@shared/types'
import { tagBlock, tagWindow, type TagBlock, type TagWindow } from '../transcription/sound-tags'
import { folded, isUnspaced, spaced } from '@shared/words'
import { heardWords, wordsHeard, type Lexicon } from './heard-words'
import TRAINED from './session-model.json'

export type SessionClass = 'sing' | 'pray' | 'talk' | 'word' | 'close' | 'pre'

/** Which way of sounding each kind of item has; a kind not here is 'other', never the best fit and never ruled out. */
const CLASS_OF: Partial<Record<SegmentKind, SessionClass>> = {
  praise: 'sing',
  thanksgiving: 'sing',
  prayer: 'pray',
  welcome: 'talk',
  testimony: 'talk',
  offering: 'talk',
  specials: 'talk',
  word: 'word',
  closing: 'close'
}

/**
 * Kinds whose items sound either way: a special is a choir song, or a solo
 * with talk around it (sung share 0.15 to 0.80 a part on the 28 services with
 * truth). With soundsAs, each window reads for such an item as the better of
 * these classes, so neither its song nor its talk argues the room out of it;
 * CLASS_OF still sets its gates and how often it is skipped. 18 Dec, 28
 * services (20 each left out of training in turn, 8 never trained on): the
 * choir song no longer moves the screen on to the next item, 21 -> 17 wrong
 * moves, 109 -> 114 of 173 parts entered within 30 s (with skipWaits too,
 * 15 wrong).
 */
const SOUNDS_AS: Partial<Record<SegmentKind, SessionClass[]>> = { specials: ['sing', 'talk'] }

/** Ten seconds of the room, as the director heard them. */
export interface HeardWindow {
  /** Seconds of the ten the voice gate called sung. */
  voiced: number
  /** And spoken. */
  speech: number
  /** And neither: an instrument, a hum, silence. */
  flat: number
  /** Settled words heard. */
  words: number
  /** Their text, for the word lists. */
  text: string
  /** Scripture references read out. */
  refs: number
  /** Word triples heard that are lines of the service's songs. */
  lyric: number
  /** Song slides the follower moved to. */
  followed: number
  /** How far the sound's shape moved from the minute before last; null when not known. */
  shift: number | null
  /**
   * How alike the voice at the microphone over this window and the five
   * seconds before it is to the voice of the minute before last (speaker
   * embeddings of the spoken and sung seconds; 1 the same voice); null when
   * either had too little voice, or no embeddings are being made.
   */
  voice?: number | null
  /** This window's own voice: the sum of its spoken and sung embeddings (each unit length), null under three. */
  voiceSum?: Float64Array | null
  /**
   * Who is speaking against who spoke last: the voice of this window's spoken
   * seconds against the last few spoken seconds before it, however long ago,
   * so the singing between is skipped (1 the same speaker); null when either
   * had too little speech, or no embeddings are being made.
   */
  turn?: number | null
  /**
   * What an AudioSet tagger heard in the window's two-second blocks
   * (sound-tags.ts): how likely speech and singing were. Null when nothing
   * was tagged (no tagger model): then nothing waits on it (tagQuick).
   */
  tags?: TagWindow | null
}

/** One item of the sheet, as the model needs it. */
export interface SessionPart {
  kind: SegmentKind | undefined
  /** Printed start, in minutes on the sheet's own line (see onSheet in segments.ts); null when none was printed. */
  begin: number | null
  /** Printed length in seconds; 0 when not known. */
  seconds: number
}

export interface Trained {
  classes: string[]
  features: string[]
  weights: number[][]
  greet: { start: number[]; later: number[] }
  shift: { start: number[]; later: number[] }
  /** A part beginning in a window against none, by how the voice heard then compares with the minute before (voiceBin). */
  boundary?: { start: number[]; later: number[] }
  /** The same by who is speaking against who spoke last (turnBin). */
  turnEdge?: { start: number[]; later: number[] }
  /** An item's first windows against later in it, by who is speaking against who spoke last (turnBin), as greet and shift. */
  turnStart?: { start: number[]; later: number[] }
  params: Record<string, number>
}

/*
 * The word lists, as the study measured them (tests/asr/sessions/model2.mjs).
 * Counted, not just matched: three prayer phrases in ten seconds is prayer.
 * Another language's are in heard-words.ts.
 */
const LEXICONS: Record<Exclude<Lexicon, 'greet'>, RegExp> = {
  pray: /\b(?:let us pray|let's pray|we pray|i pray|pray(?:ing|ed)?|jesus'? (?:mighty |precious )?name|in the name of jesus|amen|heavenly father|father|we (?:decree|declare)|i (?:decree|declare)|holy spirit|thank you (?:lord|jesus|father))\b/gi,
  talk: /\b(?:good morning|welcome|first time|visitors?|guests?|announcements?|birthdays?|anniversar\w+|program\w*|meeting|saturday|friday|p\.?\s?m\b|ushers?|envelopes?|online|platform|register\w*|department\w*|budget|offering|tithes?|giving|donat\w+|seated|clap|on your feet|please|choir|thank you)\b/gi,
  word: /\b(?:the bible says|bible|scriptures?|chapters?|verses?|book of|turn (?:with me )?to|the text|my message|the message|title|topic|sermon|preach\w*|points?|number (?:one|two|three)|firstly|secondly|thirdly|beloved|listen|story|church)\b/gi,
  close: /\b(?:grace of our lord|the grace|fellowship of the holy spirit|benediction|go in peace|god bless you|have a (?:blessed|wonderful|great|good) (?:week|day|sunday)|see you|next (?:week|sunday)|second service|closing|dismiss\w*|until we meet|forevermore|pastor)\b/gi,
  thanks: /\b(?:thanksgiving|dance|dancing|celebrat\w+|come forward|january|february|march|april|june|july|august|september|october|november|december)\b/gi,
  specials: /\b(?:birthdays?|anniversar\w+|dedicat\w+|wedding|married|marriage|baby|babies|newborn|celebrants?)\b/gi
}
/** What somebody says taking the microphone: a greeting, a call to stand, sit or pray. */
const GREET =
  /\b(?:good morning|good afternoon|good evening|praise the lord|let us pray|let's pray|shall we pray|let us bow|bow (?:our|your) heads?|can we (?:all )?(?:stand|rise|be seated|bow|sit)|please (?:stand|be seated|rise|sit)|be seated|have (?:your|our) seats?|on (?:your|our) feet|welcome)\b/gi

const count = (re: RegExp, text: string): number => (text.match(re) ?? []).length
/** How many of a list's phrases a text has, in the language of the service. */
const said = (list: Lexicon, text: string): number => {
  const words = heardWords()
  return words ? words.count(list, text) : count(list === 'greet' ? GREET : LEXICONS[list], text)
}
const bin3 = (n: number): number => (n <= 0 ? 0 : n === 1 ? 1 : 2)
/**
 * The greetings in a window (tests/asr/sessions/model2.mjs greetOf): with
 * greetSpoken, none in a window more sung than spoken (a welcome song's "we
 * welcome you" is a lyric).
 */
const greetBin = (window: HeardWindow, p: Record<string, number>): number => {
  if (p.greetSpoken && window.voiced > window.speech) return 0
  return bin3(said('greet', window.text))
}
/** How far the sound moved: not known, small, some, large. */
const shiftBin = (shift: number | null): number => (shift === null ? 0 : shift < 0.6 ? 1 : shift < 0.9 ? 2 : 3)

/** How alike the voice is to the minute before: not known, the same, maybe, another (tests/asr/sessions/model2.mjs voiceOf). */
const voiceBin = (voice: number | null | undefined): number =>
  voice === null || voice === undefined ? 0 : voice >= 0.75 ? 1 : voice >= 0.5 ? 2 : 3

/** Who is speaking against who spoke last (HeardWindow.turn): not known, the same, maybe, somebody else (tests/asr/sessions/model2.mjs turnOf). */
const turnBin = (turn: number | null | undefined): number =>
  turn === null || turn === undefined ? 0 : turn >= 0.6 ? 1 : turn >= 0.4 ? 2 : 3

/** Parts whose own voice keeps them going: everything but singing. */
const SPOKEN = new Set<SessionClass | 'other'>(['talk', 'word', 'pray', 'close'])

/** Some windows' voices as one unit vector; null when none has one. */
const unitSum = (sums: ReadonlyArray<Float64Array | null | undefined>): Float64Array | null => {
  const present = sums.filter((x): x is Float64Array => Boolean(x))
  if (!present.length) return null
  const acc = new Float64Array(present[0].length)
  for (const x of present) for (let i = 0; i < acc.length; i += 1) acc[i] += x[i]
  let n = 0
  for (const x of acc) n += x * x
  n = Math.sqrt(n)
  if (!n) return null
  for (let i = 0; i < acc.length; i += 1) acc[i] /= n
  return acc
}
const dot = (a: Float64Array, b: Float64Array): number => {
  let s = 0
  for (let i = 0; i < a.length; i += 1) s += a[i] * b[i]
  return s
}

/** A window with the half minute that ends with it. */
type InContext = HeardWindow & { ctxWords: number; ctxSung: number | null }

const FEATURES: Record<string, (w: InContext) => number> = {
  bias: () => 1,
  voiced: (w) => w.voiced / 10,
  speech: (w) => w.speech / 10,
  flat: (w) => w.flat / 10,
  ctxSung: (w) => w.ctxSung ?? 0.5,
  ctxSungKnown: (w) => (w.ctxSung === null ? 0 : 1),
  words: (w) => Math.min(w.words, 40) / 40,
  ctxWords: (w) => Math.min(w.ctxWords, 40) / 40,
  noWords: (w) => (w.words === 0 ? 1 : 0),
  lyric: (w) => (w.lyric >= 2 ? 1 : 0),
  followed: (w) => (w.followed > 0 ? 1 : 0),
  refs: (w) => (w.refs > 0 ? 1 : 0),
  ...Object.fromEntries(([...Object.keys(LEXICONS), 'greet'] as Lexicon[]).map((list) => [list, (w: InContext) => Math.min(said(list, w.text), 3) / 3]))
}

const logAdd = (a: number, b: number): number =>
  a === -Infinity ? b : b === -Infinity ? a : Math.max(a, b) + Math.log1p(Math.exp(-Math.abs(a - b)))

const erf = (x: number): number => {
  // Abramowitz and Stegun 7.1.26.
  const t = 1 / (1 + 0.3275911 * Math.abs(x))
  const y = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x)
  return x >= 0 ? y : -y
}
/** Chance a log-normal length around `windows` is still going after `d`. */
const survival = (d: number, windows: number, sigma: number): number =>
  0.5 * (1 - erf((Math.log(Math.max(d, 1e-6)) - Math.log(windows)) / (sigma * Math.SQRT2)))

/** What the model believes after a window. */
export interface SessionBelief {
  /** Before the service. */
  pre: number
  /** Per item. */
  parts: number[]
  /** Minutes behind the printed times, on average over the belief; negative when ahead. */
  slip: number
}

export class SessionModel {
  private readonly p: Record<string, number>
  private readonly classes: Array<SessionClass | 'other'>
  /** Per item, the classes a window is read against: its own, or for a kind in SOUNDS_AS the better of those. */
  private readonly heardAs: Array<ReadonlyArray<SessionClass | 'other'>>
  private readonly begins: Array<number | null>
  private readonly ends: Array<number | null>
  private readonly maxD: number[]
  private readonly logStay: Float64Array[]
  private readonly logLeave: Float64Array[]
  private readonly skips: number[]
  private readonly slips: number[] = []
  private readonly slipPrior: number[]
  private readonly drift: number[][]
  private readonly startWindows: number
  private readonly classIndex: Map<string, number>
  /** Log belief per slip, per item, per windows spent in it so far. */
  private alpha: Float64Array[][]
  /** Log belief that the service has not begun. */
  private pre = 0
  private recent: HeardWindow[] = []
  private shownIndex = -1
  private aheadRun = 0
  private last: SessionBelief | null = null
  /** Windows heard so far; the one being heard is number `heard - 1`. */
  private heard = 0
  /** The window the item shown was entered at, for its own voice. */
  private entered = 0
  /** Each window's own voice (HeardWindow.voiceSum) by number, kept from the item shown's entry on. */
  private voices = new Map<number, Float64Array | null>()
  /** The voice measure of the window before this one. */
  private voiceBefore: number | null | undefined = null
  /** And its turn (HeardWindow.turn). */
  private turnBefore: number | null | undefined = null
  /** And what the tagger heard in it (HeardWindow.tags). */
  private tagsBefore: TagWindow | null | undefined = null
  /** Each window's turn by number, from the item shown's entry on, for turnGate. */
  private turns = new Map<number, number | null | undefined>()
  /** Whether any window has said who is at the microphone (voice or turn): without the speaker model nothing waits for somebody new. */
  private voicesHeard = false
  /** When the window just heard began (ms of the service), if the caller said. */
  private windowAt: number | null = null
  /** And the first window this model heard: nothing it believes began before it. */
  private firstAt: number | null = null
  /** When the item shown began, as the belief had it on showing it. */
  private shownSinceAt: number | null = null
  /** The window a move past the next item was first held at (skipWaits), while the item shown stays the same. */
  private skipHeldFrom: number | null = null

  constructor(
    private readonly parts: SessionPart[],
    private readonly trained: Trained = TRAINED as Trained
  ) {
    const p = trained.params
    this.p = p
    const K = parts.length
    this.classes = parts.map((s) => (s.kind ? (CLASS_OF[s.kind] ?? 'other') : 'other'))
    this.heardAs = parts.map((s, k) => (p.soundsAs && s.kind ? SOUNDS_AS[s.kind] : undefined) ?? [this.classes[k]])
    this.classIndex = new Map(trained.classes.map((c, i) => [c, i]))
    this.begins = parts.map((s) => s.begin)
    const lengths = parts.map((s, k) => {
      // No printed length: the gap to the next printed start, else the study's default.
      const next = parts.slice(k + 1).find((n) => n.begin !== null)?.begin
      const gap = s.begin !== null && next !== undefined && next !== null && next > s.begin ? (next - s.begin) * 60 : 0
      const seconds = s.seconds > 0 ? s.seconds : gap > 0 ? gap : p.defaultLength
      return Math.max(p.minWindows, Math.round(seconds / 10))
    })
    this.ends = this.begins.map((b, k) => (b === null ? null : b + (lengths[k] * 10) / 60))
    this.skips = this.classes.map((c) => (c === 'other' ? p.skipOther : p.skip))
    this.maxD = lengths.map((n) => Math.max(n * 4, 60))
    const hazard = lengths.map((n, k) =>
      Float64Array.from({ length: this.maxD[k] + 1 }, (_, d) => {
        if (d < p.minWindows) return 0
        const before = survival(d - p.minWindows + 0.5, n - p.minWindows + 1, p.sigma)
        const after = survival(d - p.minWindows + 1.5, n - p.minWindows + 1, p.sigma)
        return before > 1e-12 ? Math.min(0.5, Math.max(1e-4, (before - after) / before)) : 0.5
      })
    )
    this.logStay = hazard.map((row) => row.map((h) => Math.log(1 - h)))
    this.logLeave = hazard.map((row) => row.map((h) => (h > 0 ? Math.log(h) : -Infinity)))
    for (let s = p.slipMin; s <= p.slipMax + 1e-9; s += p.slipStep) this.slips.push(s)
    const prior = this.slips.map((s) => -0.5 * (s / p.slipSd) ** 2)
    const priorTotal = prior.reduce((a, x) => logAdd(a, x), -Infinity)
    this.slipPrior = prior.map((x) => x - priorTotal)
    this.drift = this.slips.map((s) => {
      const row = this.slips.map((t) => -Math.abs(t - s) / p.slipDrift)
      const total = row.reduce((a, x) => logAdd(a, x), -Infinity)
      return row.map((x) => x - total)
    })
    this.startWindows = Math.ceil(p.startSeconds / 10)
    this.alpha = this.fresh()
  }

  /** The item the screen should show, or -1 before the service. */
  get shown(): number {
    return this.shownIndex
  }

  /** What it believed after the last window, for a caller explaining a decision. */
  get belief(): SessionBelief | null {
    return this.last
  }

  /**
   * When the item shown began (ms of the service, as `hear` was given it), as
   * the belief had it when the screen moved: null before then, after the
   * operator placed it, or when `hear` was given no times.
   *
   * The screen moves some windows after the room did, once enough of the
   * belief has gone on. The belief already says how long it has been in the
   * item, so a part's countdown can run from when the part began rather than
   * from when the app was sure of it (the user, 17 Dec: "when it finally sets
   * the timer, it adds the new timer on top").
   */
  get shownSince(): number | null {
    return this.shownSinceAt
  }

  /**
   * When item k began, read off the belief: the median of the windows it has
   * been in so far (d, over every slip), counted back from the window just
   * heard. The model's own unit is the window, so this is to ten seconds.
   *
   * Never more than BACKDATE_CAP_MS before the move: on 28 services (173
   * parts, 17 Dec) the median start error fell from 21 s (counting from the
   * move) to 8 s, and a cap of 3 minutes kept the worst case, an early move,
   * from taking whole minutes off the next part (p90 210 s uncapped, 182 s).
   */
  private entryOf(k: number): number | null {
    const at = this.windowAt
    if (at === null || k < 0 || k >= this.parts.length) return null
    const maxD = this.maxD[k]
    const mass = new Float64Array(maxD + 1)
    let total = 0
    for (let j = 0; j < this.slips.length; j += 1) {
      const a = this.alpha[j][k]
      for (let d = 1; d <= maxD; d += 1) {
        if (a[d] === -Infinity) continue
        const x = Math.exp(a[d])
        mass[d] += x
        total += x
      }
    }
    if (!(total > 0)) return at
    let d = 1
    for (let run = 0; d <= maxD; d += 1) {
      run += mass[d]
      if (run >= total / 2) break
    }
    const movedAt = at + (WINDOW_SECONDS + WINDOW_GRACE_SECONDS) * 1000
    const began = Math.max(at - (Math.min(d, maxD) - 1) * WINDOW_SECONDS * 1000, movedAt - BACKDATE_CAP_MS)
    return this.firstAt === null ? began : Math.max(this.firstAt, began)
  }

  private fresh(): Float64Array[][] {
    return this.slips.map(() => this.maxD.map((n) => new Float64Array(n + 1).fill(-Infinity)))
  }

  /** How many minutes outside item k's printed time, moved by slip s, the clock says it is. */
  private outside(minutes: number | null, k: number, s: number): number {
    const begin = this.begins[k]
    const end = this.ends[k]
    if (minutes === null || begin === null || end === null) return 0
    return Math.max(0, begin + s - this.p.clockSlack - minutes, minutes - (end + s) - this.p.clockSlack)
  }

  /** Log likelihood of a window under each class, relative to the best, floored. */
  private emission(w: InContext): Record<string, number> {
    const p = this.p
    const out: Record<string, number> = {}
    /*
     * A window with nothing in it says nothing about which part this is: a
     * muted feed or a pause between parts. Only the time before the service
     * is quiet by nature.
     */
    if (p.silenceNeutral && w.voiced + w.speech < 2 && !(w.words > 0)) {
      for (const c of this.trained.classes) out[c] = 0
      out.pre = p.silencePre
      out.other = 0
      return out
    }
    const v = this.trained.features.map((name) => FEATURES[name]?.(w) ?? 0)
    const z = this.trained.weights.map((row) => row.reduce((a, wi, i) => a + wi * v[i], 0))
    const m = Math.max(...z)
    this.trained.classes.forEach((c, i) => (out[c] = Math.max(p.temper * (z[i] - m), -p.floor)))
    out.other = -p.otherPenalty
    return out
  }

  /**
   * Takes ten more seconds of the room, heard at `minutes` on the sheet's line
   * (null when the sheet's times do not apply), and returns the item to show.
   * `at` is when the window began, in ms of the service, for `shownSince`.
   */
  hear(window: HeardWindow, minutes: number | null, at?: number): number {
    const p = this.p
    const K = this.parts.length
    const J = this.slips.length
    if (!K) return -1
    const fi = this.heard
    this.heard += 1
    this.windowAt = at !== undefined && Number.isFinite(at) ? at : null
    if (this.firstAt === null && this.windowAt !== null) this.firstAt = this.windowAt
    this.voices.set(fi, window.voiceSum ?? null)
    this.recent = [...this.recent.slice(-2), window]
    const voice = this.recent.reduce((a, g) => a + g.voiced + g.speech, 0)
    const w: InContext = {
      ...window,
      ctxWords: this.recent.reduce((a, g) => a + g.words, 0) / this.recent.length,
      ctxSung: voice >= 5 ? this.recent.reduce((a, g) => a + g.voiced, 0) / voice : null
    }
    const e = this.emission(w)
    // How well the window fits each item: its class, or the better of its classes (SOUNDS_AS).
    const fit = this.heardAs.map((cs) => (cs.length === 1 ? e[cs[0]] : Math.max(...cs.map((c) => e[c]))))
    const turn = window.turn
    if ((window.voice !== null && window.voice !== undefined) || (turn !== null && turn !== undefined)) this.voicesHeard = true
    const next = this.fresh()
    let nextPre = this.pre + Math.log(p.preStay)

    // From before the service into an item: which one, and so how late, by how near its start is.
    const fromPre = this.pre + Math.log(1 - p.preStay)
    if (fromPre > -Infinity) {
      const entry = new Float64Array(J * K)
      let entryTotal = -Infinity
      for (let j = 0; j < J; j += 1)
        for (let k = 0; k < K; k += 1) {
          const begin = this.begins[k]
          const x =
            this.slipPrior[j] +
            (minutes === null || begin === null ? -p.untimedEntry * k : -Math.abs(minutes - (begin + this.slips[j])) / p.entryScale)
          entry[j * K + k] = x
          entryTotal = logAdd(entryTotal, x)
        }
      for (let j = 0; j < J; j += 1)
        for (let k = 0; k < K; k += 1) next[j][k][1] = logAdd(next[j][k][1], fromPre + entry[j * K + k] - entryTotal)
    }

    /*
     * A hand-over is where a new voice takes the microphone: an item ends in
     * this window more readily when the voice heard is unlike the minute
     * before, less readily when it is the same voice going on.
     */
    const boundary = this.trained.boundary
    const vb = voiceBin(window.voice)
    const turnEdge = this.trained.turnEdge
    const tb = turnBin(turn)
    // By the voice of the minute before last (edgeVoice, on unless set to 0), by who spoke last (edgeTurn), or both.
    const edgeVoice = boundary && (p.edgeVoice ?? 1) ? boundary.start[vb] - boundary.later[vb] : 0
    const edgeTurn = turnEdge && p.edgeTurn ? turnEdge.start[tb] - turnEdge.later[tb] : 0
    const edge = p.boundaryWeight ? p.boundaryWeight * (edgeVoice + edgeTurn) : 0

    // Within an item, and out of it into the next (or, rarely, past it).
    for (let k = 0; k < K; k += 1) {
      const leaving = new Float64Array(J).fill(-Infinity)
      const maxD = this.maxD[k]
      for (let j = 0; j < J; j += 1) {
        const a = this.alpha[j][k]
        const n = next[j][k]
        for (let d = 1; d <= maxD; d += 1) {
          const x = a[d]
          if (x === -Infinity) continue
          const stayD = d < maxD ? d + 1 : d
          n[stayD] = logAdd(n[stayD], x + this.logStay[k][d])
          if (k + 1 < K) leaving[j] = logAdd(leaving[j], x + this.logLeave[k][d])
          else n[stayD] = logAdd(n[stayD], x + this.logLeave[k][d])
        }
      }
      if (k + 1 >= K) continue
      const skip = k + 2 < K ? this.skips[k + 1] : 0
      for (let j2 = 0; j2 < J; j2 += 1) {
        let into = -Infinity
        for (let j = 0; j < J; j += 1) if (leaving[j] > -Infinity) into = logAdd(into, leaving[j] + this.drift[j][j2])
        if (into === -Infinity) continue
        next[j2][k + 1][1] = logAdd(next[j2][k + 1][1], into + edge + Math.log(1 - skip))
        if (k + 2 < K) next[j2][k + 2][1] = logAdd(next[j2][k + 2][1], into + edge + Math.log(skip))
      }
    }

    // What was heard, and the clock moved by each slip.
    nextPre += e.pre
    let total = nextPre
    const greet = this.trained.greet
    const shift = this.trained.shift
    const g = greetBin(window, p)
    const sh = shiftBin(window.shift)
    const turnStart = this.trained.turnStart
    const startBonus =
      p.greetWeight * (greet.start[g] - greet.later[g]) +
      p.shiftWeight * (shift.start[sh] - shift.later[sh]) +
      (turnStart && p.turnWeight ? p.turnWeight * (turnStart.start[tb] - turnStart.later[tb]) : 0)
    for (let j = 0; j < J; j += 1)
      for (let k = 0; k < K; k += 1) {
        const n = next[j][k]
        const add = fit[k] - p.clockWeight * this.outside(minutes, k, this.slips[j])
        for (let d = 1; d <= this.maxD[k]; d += 1) {
          if (n[d] === -Infinity) continue
          n[d] += add + (d <= this.startWindows ? startBonus : 0)
          total = logAdd(total, n[d])
        }
      }
    this.pre = nextPre - total
    const post = new Array<number>(K).fill(0)
    const slipPost = new Array<number>(J).fill(0)
    for (let j = 0; j < J; j += 1)
      for (let k = 0; k < K; k += 1) {
        const n = next[j][k]
        let mass = 0
        for (let d = 1; d <= this.maxD[k]; d += 1) {
          if (n[d] === -Infinity) continue
          n[d] -= total
          mass += Math.exp(n[d])
        }
        post[k] += mass
        slipPost[j] += mass
      }
    this.alpha = next
    const slipMass = slipPost.reduce((a, b) => a + b, 0)
    this.last = {
      pre: Math.exp(this.pre),
      parts: post,
      slip: slipPost.reduce((a, x, j) => a + x * this.slips[j], 0) / Math.max(1e-12, slipMass)
    }

    // The window before this one's voice and turn, for the quick move; and this window's turn, for the gate.
    const voiceBefore = this.voiceBefore
    const turnBefore = this.turnBefore
    const tagsBefore = this.tagsBefore
    this.voiceBefore = window.voice
    this.turnBefore = turn
    this.tagsBefore = window.tags
    this.turns.set(fi, turn)
    if (this.shownIndex === -1) {
      /*
       * The screen waits for the service: the item it is most likely in, once
       * it has more likely begun than not, and once the belief has settled on
       * that item (placeBest): nothing later takes the screen back.
       */
      if (Math.exp(this.pre) < 0.5) {
        let best = 0
        for (let k = 1; k < K; k += 1) if (post[k] > post[best]) best = k
        if (post[best] >= (p.placeBest ?? 0)) {
          this.shownIndex = best
          this.shownSinceAt = this.entryOf(best)
        }
      }
      return this.shownIndex
    }
    let past = 0
    for (let k = this.shownIndex + 1; k < K; k += 1) past += post[k]
    this.aheadRun = past >= p.enter ? this.aheadRun + 1 : 0
    /*
     * A new voice at the microphone, in this window or the one before: the
     * move need not wait. With quickTurn, somebody new speaking (the turn,
     * under turnBelow) rather than a voice unlike the minute before last.
     */
    const quickTurn = Boolean(p.quickTurn)
    const limit = quickTurn ? (p.turnBelow ?? 0) : (p.voiceBelow ?? 0)
    const below = (x: number | null | undefined): boolean => x !== null && x !== undefined && x < limit
    const newVoice = quickTurn ? below(turn) || below(turnBefore) : below(window.voice) || below(voiceBefore)
    let best = this.shownIndex + 1
    for (let k = this.shownIndex + 1; k < K; k += 1) if (post[k] > post[best]) best = k
    /*
     * Out of a sung item into a spoken one, somebody new speaking (this window
     * or the one before) where the tagger hears speech and no singing: the
     * room has stopped singing, and the screen need not wait for the belief
     * to reach quick, only tagQuick (a prayer over the keyboard begins).
     */
    const spokeOverIt = (t: number | null | undefined, tags: TagWindow | null | undefined): boolean =>
      t !== null && t !== undefined && t < (p.turnBelow ?? 0) && Boolean(tags) && tags!.speech >= (p.tagSpeech ?? Infinity) && tags!.sing <= (p.tagSing ?? -1)
    const tagTurn =
      (p.tagQuick ?? 0) > 0 && this.classes[this.shownIndex] === 'sing' && SPOKEN.has(this.classes[best]) && (spokeOverIt(turn, window.tags) || spokeOverIt(turnBefore, tagsBefore))
    if (!this.ownVoiceGoesOn(fi, past) && ((newVoice && past >= (p.quick ?? Infinity)) || (tagTurn && past >= p.tagQuick) || this.aheadRun >= p.hold)) {
      if (this.somebodyNewSpoke(fi, best, past) && !this.skipWaits(fi, best, minutes)) {
        this.shownIndex = best
        this.shownSinceAt = this.entryOf(best)
        this.aheadRun = 0
        this.skipHeldFrom = null
        this.enter(fi + 1)
      }
    }
    // Only the turns the gate can still ask for.
    for (const i of [...this.turns.keys()]) if (i <= fi - (p.turnGate ?? 0)) this.turns.delete(i)
    // Past the item's own first windows, only the last two are ever asked for again.
    if (fi - 2 >= this.entered + (p.ownerWindows ?? 12)) this.voices.delete(fi - 2)
    return this.shownIndex
  }

  /**
   * A spoken item goes on while the voice it began with (its first
   * ownerWindows windows) is the one at the microphone over the last twenty
   * seconds: the announcer back after a promotional video, the preacher still
   * praying at the altar call. Not when the belief is sure it has moved on.
   */
  private ownVoiceGoesOn(fi: number, past: number): boolean {
    const p = this.p
    if (!((p.ownerSim ?? 2) < 1) || !SPOKEN.has(this.classes[this.shownIndex]) || past >= (p.sure ?? 1) || fi - this.entered < 3) return false
    const own: Array<Float64Array | null | undefined> = []
    for (let i = this.entered; i <= Math.min(fi, this.entered + (p.ownerWindows ?? 12) - 1); i += 1) own.push(this.voices.get(i))
    const owner = unitSum(own)
    const recent = unitSum([this.voices.get(Math.max(this.entered, fi - 1)), ...(fi - 1 >= this.entered ? [this.voices.get(fi)] : [])])
    return Boolean(owner && recent && dot(owner, recent) >= p.ownerSim)
  }

  /**
   * A spoken item (prayer, notices, sermon, closing) begins when somebody new
   * takes the microphone: with turnGate W, the screen moves into one only once
   * somebody new has spoken (turn under turnBelow) in one of the last W
   * windows since the item shown was entered, or once the belief is sure
   * (gateSure). Singing begins without anybody speaking, and is not held;
   * nor is anything while no window has said who is at the microphone (the
   * speaker model not installed, or a transcriber without it).
   */
  private somebodyNewSpoke(fi: number, best: number, past: number): boolean {
    const p = this.p
    const gate = p.turnGate ?? 0
    if (!(gate > 0) || !this.voicesHeard || !SPOKEN.has(this.classes[best]) || past >= (p.gateSure ?? 1)) return true
    for (let i = Math.max(this.entered, fi - gate + 1); i <= fi; i += 1) {
      const x = this.turns.get(i)
      if (x !== null && x !== undefined && x < (p.turnBelow ?? 0)) return true
    }
    return false
  }

  /**
   * A move past the next item waits until every item it would pass over is
   * over by the printed sheet: its printed end, plus skipWait minutes, gone by
   * on the sheet's line (`minutes`, without the slip). The slip can carry the
   * belief far ahead of the room (27 Sep: from the sermon to the closing, past
   * the two items still to come). It waits at most skipCap minutes from the
   * window it was first held at, for a room that did leave an item out. An
   * item with no printed time holds nothing, nor does a sheet whose times do
   * not apply now, nor a skipWait under 0. 18 Dec, 28 services: the only two
   * moves past an item were both wrong; both go, the items passed over are
   * entered instead (162 and 212 s late), and no other service's moves change.
   */
  private skipWaits(fi: number, best: number, minutes: number | null): boolean {
    const p = this.p
    if (!((p.skipWait ?? -1) >= 0) || minutes === null) return false
    let waits = false
    for (let k = this.shownIndex + 1; k < best; k += 1) {
      const end = this.ends[k]
      if (end !== null && minutes < end + p.skipWait) waits = true
    }
    if (!waits) return false
    if (this.skipHeldFrom === null) this.skipHeldFrom = fi
    return fi - this.skipHeldFrom < ((p.skipCap ?? Infinity) * 60) / WINDOW_SECONDS
  }

  /** The item shown changes at window `at`: only its own windows' voices are kept from now on. */
  private enter(at: number): void {
    this.entered = at
    for (const i of [...this.voices.keys()]) if (i < at - 1) this.voices.delete(i)
  }

  /**
   * Somebody who can see the room put the service in item `index` (-1: not
   * begun) at `minutes` on the sheet's line: all of the belief goes there,
   * just begun, at a slip that puts its printed start near now.
   */
  place(index: number, minutes: number | null): void {
    this.alpha = this.fresh()
    this.aheadRun = 0
    this.recent = []
    this.shownSinceAt = null
    this.skipHeldFrom = null
    this.enter(this.heard)
    if (index < 0 || index >= this.parts.length) {
      this.pre = 0
      this.shownIndex = -1
      return
    }
    this.pre = -Infinity
    const begin = this.begins[index]
    const weights = this.slips.map(
      (s, j) => this.slipPrior[j] + (minutes === null || begin === null ? 0 : -Math.abs(minutes - (begin + s)) / this.p.entryScale)
    )
    const total = weights.reduce((a, x) => logAdd(a, x), -Infinity)
    weights.forEach((x, j) => (this.alpha[j][index][1] = x - total))
    this.shownIndex = index
  }

  /** Back to before the service. */
  reset(): void {
    this.place(-1, null)
    this.last = null
  }
}

/** How long after a window ends it is closed: the last of its words settle a second or two behind the sound. */
const WINDOW_GRACE_SECONDS = 3
const WINDOW_SECONDS = 10
/** How far before a move the belief may say the item began (entryOf). */
const BACKDATE_CAP_MS = 180_000
/**
 * Who is at the microphone, as the study measured it (tests/asr/sessions/
 * voices.mjs): the voice of a window's own seconds and the five before them,
 * against the voice of 75 to 25 seconds before it, each the mean of the
 * two-second speaker embeddings the gate called spoken or sung, three at least.
 */
const VOICE_NOW: readonly [number, number] = [-5, 10]
const VOICE_BEFORE: readonly [number, number] = [-75, -25]
const VOICE_MIN_BLOCKS = 3
/**
 * Who is speaking against who spoke last (tests/asr/sessions/common.mjs
 * turn): the window's spoken blocks, two at least, against the last ten
 * spoken blocks before the window (three at least), no further back than ten
 * minutes. A block is spoken when the gate called either of its seconds so.
 */
const TURN_MIN_BLOCKS = 2
const TURN_LAST_BLOCKS = 10
const TURN_BACK_SECONDS = 600

/** Characters of Chinese or Japanese that say as much as three words. */
const TRIPLE_CHARACTERS = 5

/**
 * A text's word triples as the study counted them: lower case, letters and
 * apostrophes only, apostrophes dropped. In a service that is not in English
 * the letters are any alphabet's.
 */
export const wordTriples = (text: string): string[] => {
  const english = !heardWords()
  const words = (english ? text.toLowerCase().replace(/[^a-z' ]+/g, ' ') : folded(spaced(text)).replace(/[^\p{L}\p{M}' ]+/gu, ' '))
    .replace(/'/g, '')
    .split(/\s+/)
    .filter(Boolean)
  const size = !english && isUnspaced(text) ? TRIPLE_CHARACTERS : 3
  const out: string[] = []
  for (let i = 0; i + size <= words.length; i += 1) out.push(words.slice(i, i + size).join(' '))
  return out
}

/** Every word triple of every line of these songs' slides: what a window's words are looked for in. */
export const lyricTriples = (songs: ReadonlyArray<{ slides: ReadonlyArray<{ layers: ReadonlyArray<{ kind: string; text?: string }> }> }>): Set<string> => {
  const out = new Set<string>()
  for (const song of songs)
    for (const slide of song.slides)
      for (const layer of slide.layers) {
        if (layer.kind !== 'text') continue
        for (const line of String(layer.text ?? '').split('\n')) for (const g of wordTriples(line)) out.add(g)
      }
  return out
}

interface OpenWindow {
  voiced: number
  speech: number
  flat: number
  words: number
  text: string[]
  refs: number
  /** The sum of the shapes of its seconds that were not silent, each less its own mean, and how many seconds. */
  shape: number[] | null
  shaped: number
}

/**
 * What the director hears, gathered into the model's ten-second windows on
 * the voice gate's clock (seconds since the service started), as the study
 * gathered them from a recording (tests/asr/segment-features.mjs and
 * audio-features.mjs).
 */
export class RoomWindows {
  private open = new Map<number, OpenWindow>()
  /** The shape of each window already closed, for the ones after it to compare with. */
  private shapes = new Map<number, number[] | null>()
  private closedTo = -1
  /** The gate's verdict on each second, while a voice block can still ask what it was. */
  private reasons = new Map<number, 'voiced' | 'speech' | 'flat'>()
  /** Each two seconds' speaker embedding, unit length, by the second it began, while a window can still compare with it. */
  private blocks = new Map<number, Float32Array>()
  /** The word triples of the service's songs (`lyricTriples`). */
  private lyrics: Set<string> = new Set()
  /** The newest spoken blocks of the windows already closed, oldest first, by the second each began: who spoke last. */
  private spokenBefore: Array<{ at: number; e: Float32Array }> = []
  /** What the tagger heard in each two seconds (sound-tags.ts), by the second it began, until its window closes. */
  private tagBlocks = new Map<number, TagBlock>()

  private at(index: number): OpenWindow {
    let w = this.open.get(index)
    if (!w) {
      w = { voiced: 0, speech: 0, flat: 0, words: 0, text: [], refs: 0, shape: null, shaped: 0 }
      this.open.set(index, w)
    }
    return w
  }

  /** The window a sound or a word at `seconds` belongs in: its own, or the first still open when its own has closed. */
  private indexOf(seconds: number): number {
    return Math.max(Math.floor(seconds / WINDOW_SECONDS), this.closedTo + 1)
  }

  /** One verdict of the voice gate covering `seconds` of sound from `atSeconds`, with the sound's shape when it was not silent. */
  sound(atSeconds: number, seconds: number, reason: 'voiced' | 'speech' | 'flat' | 'silence', shape: number[] | null): void {
    const w = this.at(this.indexOf(atSeconds))
    if (reason === 'voiced') w.voiced += seconds
    else if (reason === 'speech') w.speech += seconds
    else w.flat += seconds
    const kind = reason === 'voiced' || reason === 'speech' ? reason : 'flat'
    for (let s = Math.floor(atSeconds); s < Math.ceil(atSeconds + seconds); s += 1) this.reasons.set(s, kind)
    if (reason === 'silence' || !shape) return
    const mean = shape.reduce((a, b) => a + b, 0) / shape.length
    w.shape ??= new Array<number>(shape.length).fill(0)
    for (let b = 0; b < shape.length; b += 1) w.shape[b] += (shape[b] - mean) * seconds
    w.shaped += seconds
  }

  /** The speaker embedding of the two seconds from `atSeconds` (an even second on the gate's clock). */
  voice(atSeconds: number, embedding: ArrayLike<number>): void {
    let n = 0
    for (let i = 0; i < embedding.length; i += 1) n += embedding[i] * embedding[i]
    n = Math.sqrt(n)
    if (!(n > 0)) return
    const unit = new Float32Array(embedding.length)
    for (let i = 0; i < embedding.length; i += 1) unit[i] = embedding[i] / n
    this.blocks.set(Math.round(atSeconds), unit)
  }

  /**
   * What the tagger heard in the two seconds from `atSeconds` (an even second
   * on the gate's clock): the probabilities of sound-tags.ts TAG_LABELS, in
   * that order. Two seconds whose window has closed are let go.
   */
  tags(atSeconds: number, probs: ArrayLike<number>): void {
    const at = Math.round(atSeconds)
    if (at < (this.closedTo + 1) * WINDOW_SECONDS) return
    this.tagBlocks.set(at, tagBlock(probs))
  }

  /** The word triples of the service's songs, for how many of each window's own are lines of them. */
  setLyrics(triples: Set<string>): void {
    this.lyrics = triples
  }

  /** A block counts when the gate called either of its seconds spoken, or else either sung. */
  private blockSpoken(a: number): boolean {
    const r = [this.reasons.get(a), this.reasons.get(a + 1)]
    return r.includes('speech') || r.includes('voiced')
  }

  /**
   * A block counts as spoken when the gate called either of its seconds so,
   * and the tagger, when it heard the block, heard more speech than singing:
   * the gate calls some sung seconds spoken, and a singer is not somebody new
   * taking the microphone.
   */
  private blockSpeech(a: number): boolean {
    if (this.reasons.get(a) !== 'speech' && this.reasons.get(a + 1) !== 'speech') return false
    const tags = this.tagBlocks.get(a)
    return !tags || tags.speech > tags.sing
  }

  /**
   * Who is speaking in window `t` against who spoke last (`HeardWindow.turn`),
   * and the window's spoken blocks, to remember once it is closed.
   */
  private turnAt(t: number): { turn: number | null; spoken: Array<{ at: number; e: Float32Array }> } {
    const spoken: Array<{ at: number; e: Float32Array }> = []
    for (let a = t; a < t + WINDOW_SECONDS; a += 1) {
      const e = this.blocks.get(a)
      if (e && this.blockSpeech(a)) spoken.push({ at: a, e })
    }
    const before = this.spokenBefore.filter((b) => b.at < t && b.at >= t - TURN_BACK_SECONDS).slice(-TURN_LAST_BLOCKS)
    if (spoken.length < TURN_MIN_BLOCKS || before.length < 3) return { turn: null, spoken }
    const unit = (list: Array<{ e: Float32Array }>): Float64Array | null => {
      const acc = new Float64Array(list[0].e.length)
      for (const b of list) for (let i = 0; i < acc.length; i += 1) acc[i] += b.e[i]
      let n = 0
      for (const x of acc) n += x * x
      n = Math.sqrt(n)
      if (!n) return null
      for (let i = 0; i < acc.length; i += 1) acc[i] /= n
      return acc
    }
    const a = unit(spoken)
    const b = unit(before)
    return { turn: a && b ? dot(a, b) : null, spoken }
  }

  /** The sum of the counted blocks that begin in [from, to), and how many. */
  private blockSum(from: number, to: number): { sum: Float64Array | null; count: number } {
    let sum: Float64Array | null = null
    let count = 0
    for (let a = Math.max(0, Math.ceil(from)); a < to; a += 1) {
      const e = this.blocks.get(a)
      if (!e || !this.blockSpoken(a)) continue
      sum ??= new Float64Array(e.length)
      for (let i = 0; i < e.length; i += 1) sum[i] += e[i]
      count += 1
    }
    return { sum, count }
  }

  /** How alike the voice of window `t`'s seconds (and the five before) is to the voice of the minute before last; null without three blocks of each. */
  private voiceAt(t: number): number | null {
    const now = this.blockSum(t + VOICE_NOW[0], t + VOICE_NOW[1])
    const before = this.blockSum(t + VOICE_BEFORE[0], t + VOICE_BEFORE[1])
    if (!now.sum || !before.sum || now.count < VOICE_MIN_BLOCKS || before.count < VOICE_MIN_BLOCKS) return null
    let ab = 0
    let aa = 0
    let bb = 0
    for (let i = 0; i < now.sum.length; i += 1) {
      ab += now.sum[i] * before.sum[i]
      aa += now.sum[i] * now.sum[i]
      bb += before.sum[i] * before.sum[i]
    }
    return aa > 0 && bb > 0 ? ab / Math.sqrt(aa * bb) : null
  }

  /** Newly settled words with no times of their own, heard by `atSeconds`, and how many scripture references they read out. */
  words(text: string, refs: number, atSeconds: number): void {
    const trimmed = text.trim()
    if (!trimmed) return
    const w = this.at(this.indexOf(atSeconds))
    w.words += wordsHeard(trimmed)
    w.text.push(trimmed)
    w.refs += refs
  }

  /**
   * A stretch of settled words, each with the second it began: each goes in
   * its own window, and the stretch's references where its last word is.
   */
  timedWords(words: ReadonlyArray<readonly [string, number]>, refs: number): void {
    if (!words.length) return
    const groups = new Map<number, string[]>()
    for (const [word, began] of words) {
      const index = this.indexOf(began)
      groups.set(index, [...(groups.get(index) ?? []), word])
    }
    for (const [index, group] of groups) {
      const w = this.at(index)
      const text = group.join(' ')
      w.words += wordsHeard(text)
      w.text.push(text)
    }
    this.at(this.indexOf(words[words.length - 1][1])).refs += refs
  }

  /** The windows over by `heardTo` seconds (and its words settled), oldest first, each with the second it began. */
  close(heardTo: number): Array<{ t: number; window: HeardWindow }> {
    const out: Array<{ t: number; window: HeardWindow }> = []
    const last = Math.floor((heardTo - WINDOW_GRACE_SECONDS) / WINDOW_SECONDS) - 1
    for (const index of [...this.open.keys()].sort((a, b) => a - b)) {
      if (index > last) break
      const w = this.open.get(index)!
      this.open.delete(index)
      this.closedTo = Math.max(this.closedTo, index)
      const shape = w.shape && w.shaped ? w.shape.map((x) => x / w.shaped) : null
      this.shapes.set(index, shape)
      const t = index * WINDOW_SECONDS
      const text = w.text.join(' ')
      const own = this.blockSum(t, t + WINDOW_SECONDS)
      const { turn, spoken } = this.turnAt(t)
      this.spokenBefore = [...this.spokenBefore, ...spoken].slice(-TURN_LAST_BLOCKS)
      const tagged: TagBlock[] = []
      for (let a = t; a < t + WINDOW_SECONDS; a += 1) {
        const b = this.tagBlocks.get(a)
        if (b) tagged.push(b)
        this.tagBlocks.delete(a)
      }
      out.push({
        t,
        window: {
          voiced: w.voiced,
          speech: w.speech,
          flat: w.flat,
          words: w.words,
          text,
          refs: w.refs,
          lyric: this.lyrics.size ? wordTriples(text).filter((g) => this.lyrics.has(g)).length : 0,
          // The song follower's moves are left out of the model: they follow from it (model2.mjs VECTOR).
          followed: 0,
          shift: this.shiftAt(index, shape),
          voice: this.voiceAt(t),
          voiceSum: own.count >= VOICE_MIN_BLOCKS ? own.sum : null,
          turn,
          tags: tagWindow(tagged)
        }
      })
    }
    this.closedTo = Math.max(this.closedTo, last)
    // Blocks of windows closed without being opened (nothing heard in them) go too.
    for (const a of this.tagBlocks.keys()) if (a < (this.closedTo + 1) * WINDOW_SECONDS) this.tagBlocks.delete(a)
    // Only the last minute and a half is ever compared with.
    for (const index of this.shapes.keys()) if (index < this.closedTo - 10) this.shapes.delete(index)
    const oldest = (this.closedTo + 1) * WINDOW_SECONDS + VOICE_BEFORE[0] - 2
    for (const a of this.blocks.keys()) if (a < oldest) this.blocks.delete(a)
    for (const s of this.reasons.keys()) if (s < oldest) this.reasons.delete(s)
    return out
  }

  /** How far a window's shape is from the average of the windows 40 to 90 seconds before it (three at least). */
  private shiftAt(index: number, shape: number[] | null): number | null {
    if (!shape) return null
    const before: number[][] = []
    for (let k = index - 9; k < index - 3; k += 1) {
      const s = this.shapes.get(k)
      if (s) before.push(s)
    }
    if (before.length < 3) return null
    let sum = 0
    for (let b = 0; b < shape.length; b += 1) {
      const ref = before.reduce((a, s) => a + s[b], 0) / before.length
      sum += (shape[b] - ref) ** 2
    }
    return Math.sqrt(sum / shape.length)
  }

  /** Forgets everything heard: a new service. */
  reset(): void {
    this.open.clear()
    this.shapes.clear()
    this.reasons.clear()
    this.blocks.clear()
    this.spokenBefore = []
    this.tagBlocks.clear()
    this.closedTo = -1
  }
}

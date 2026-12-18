/**
 * Where in a song the room is, second by second, and which slide that puts up.
 *
 * The tracker before this one (song-tracker.ts) lined heard words up with the
 * song's words one word at a time. On real Sundays its likeliest line was the
 * room's line 61% of the time and the screens showed other words for 38% of
 * the sung seconds (7 services, 8 Dec 2026), for reasons this follower is
 * built around:
 *
 *  - Time. A third to a half of sung words never come back from the
 *    recogniser, and a word-by-word model cannot tell three seconds of silence
 *    from none. Here the room's place moves on in time, a step every DT, at
 *    the song's own tempo, whether or not words come back, and a heard word is
 *    matched to the place the room was in when it was sung.
 *  - The shape of a sung line. On the services' truth a line takes 3.2 s plus
 *    0.53 s per word that counts (lyricKeys), 4.8 s on average for three: the
 *    words are quick and the end is held (a long note, a breath, a bar of
 *    music). So each line is its words and then HOLD seconds in three steps,
 *    which also makes the end of a line come at a predictable time.
 *  - Common words. "You", "my", "Lord" are in every line of every song. A heard
 *    word counts by how rare it is in the church's library (HIT over its share
 *    of all lyric words, capped), so "Judah" moves the room and "you" barely.
 *  - Copies. A chorus printed four times leads to four different slides. Each
 *    copy is its own place here, so the copy the room came to (after verse 2)
 *    says where it goes next, and when the room could be on either copy the
 *    way on is split, and nothing is guessed.
 *
 * What goes up is the slide the room will be on LOOK seconds from now when
 * that is sure enough: so the next slide goes up while the singer is on the
 * current slide's last line (the church's rule, 7 Dec 2026) when the way on is
 * known, and otherwise the slide the room is on now. Where the room goes after
 * a slide is learned as it sings: a section once followed by another is
 * likely to be again.
 */
import type { Id, Slide } from '@shared/types'
import { lyricKeys } from './songs'
import { slideLines, slideSignature, type HeardKey } from './song-tracker'

/** The follower's numbers (one object, so a replay can try others: AUTOSERMON_FOLLOWER_TUNE). */
const F = {
  /** Seconds per step of the room's place. */
  DT: 0.25,
  /** Seconds per word that counts, and the held end of a line, at the song's own tempo 1. */
  PACE: 0.53,
  HOLD: 3.2,
  /** Steps the held end is made of: more is a surer length. */
  HOLD_STEPS: 3,
  /** Per step, the chance the room is somewhere the song's order does not say (a chorus out of turn, a jump back). */
  JUMP: 0.004,
  /** Jumps land on the start of any line (1), or of any slide (0). */
  JUMP_LINES: 0,
  /** Per step, the chance the room is a line further on than time says (it sang that line faster). */
  CATCH_UP: 0,
  /** At a line's end, the chance it is sung again. */
  AGAIN: 0.06,
  /** At a slide's end: the file's next slide, and what the room did here before, before anything else. */
  FILE_NEXT: 0.72,
  /**
   * A way the room took once was its way again 60% of the time on 7 services, twice
   * the same 79%, three times or more 5 of 5 (8 Dec): the habit's share starts at
   * LEARNED and closes the gap to 1 by LEARNED_GROW with each time after the first.
   */
  LEARNED: 0.6,
  LEARNED_GROW: 0.5,
  /** The habit's share when its ways on are evenly split (LEARNED when it always went one way). */
  LEARNED_SPLIT: 0.5,
  /**
   * A way off the file's order taken only once counts this much of its share;
   * the rest goes back to the file's order. Taken once, the room took it again
   * 29% of the time on 21 services' trimmed truth (the file's next 48%), 45% on
   * the human operators' screens of 11 services, against 89% and 91% for a way
   * that is the file's next (13 Dec). Replayed on 19 services: slides put up
   * while none of their lines was sung 252 -> 244, wrong slides 117 -> 116,
   * flicker 2 -> 3. For ways taken twice too: 238 and 115, but a way taken
   * twice is no longer put up ahead, so it stays once only; at 0.4 flicker 4.
   */
  LEARNED_OFF: 0.7,
  /** Weights for the rest of a slide's way on: a slide already sung, the song's first, any other. */
  BACK_SUNG: 3,
  BACK_FIRST: 2,
  BACK_ANY: 0.3,
  /** A heard word that is the song's word there: its chance over its share of all lyrics, at most MAX_RATIO. */
  HIT: 0.5,
  NEAR: 0.15,
  /** A heard word that is not the word there: a little less likely than chance. */
  MISS: 0.5,
  MAX_RATIO: 300,
  /** The share of heard words that are nobody's word in the song (talk, ad-libs, misreadings). */
  NOISE: 0.25,
  /** A word heard a word or two off the place is still most likely that word: the recogniser's times and the room's pace are rough. */
  N1: 0.6,
  N2: 0.25,
  /** Share of all lyric words for a word the library never has, and the share below which rarer words count no more. */
  RARE: 2e-4,
  FLOOR: 0.002,
  /** Seconds ahead the screens are set for (2 -> 2.5 on 8 Dec: 66 wrong slides up on 7 services' songs, not 70). */
  LOOK: 2.5,
  /** A slide put up ahead stays while the room is this likely to be on it LOOK from now. */
  AHEAD_KEEP: 0.5,
  /**
   * How sure, of where the room will be LOOK ahead or is now, before a slide goes up.
   * NOW at 0.6 put up the slide the room had just left 51 times in 68 on 7 services
   * (a late catch-up after being lost); at 0.9 the screens are on the sung line as
   * long, with 27 fewer wrong slides and flicker 9 -> 4 (8 Dec). Higher bars for
   * the look ahead lose time on the sung line.
   */
  AHEAD_SURE: 0.6,
  NOW_SURE: 0.9,
  /** By how much the slide wanted must be likelier than the slide up. */
  MARGIN: 0.25,
  /**
   * SPLIT_RULE 1: also put the next slide up when the room is surely on the slide
   * up (ON_SURE), likely to leave it within LOOK (LEAVE_SURE) and surely for that
   * slide (WAY_SURE); it stays while leaving stays above LEAVE_KEEP.
   */
  SPLIT_RULE: 0,
  ON_SURE: 0.6,
  LEAVE_SURE: 0.5,
  WAY_SURE: 0.75,
  LEAVE_KEEP: 0.3,
  /**
   * Above 0: the next slide also goes up once the room is this surely on the last
   * line of the slide up, for a way on that is WAY_SURE. The file's next slide is
   * the way 71-74% of the time, so at WAY_SURE 0.6 the rule added 70 wrong slides
   * and flicker 10 -> 47 on 7 services; at 0.75 it moves on ways the room has
   * shown twice (this service, or song-orders.ts from earlier ones). Off since
   * 12 Dec: at 0.8 its moves were wrong 16 and unsung 14 times for 29 sung (19
   * services, trimmed playlist truth); off, the look-ahead makes those moves a
   * little later and the sung line is up 45 -> 47%, wrong slides 130 -> 121,
   * flicker 4 -> 2, changes missed 55 -> 53%.
   */
  LAST_SURE: 0,
  LAST_KEEP: 0.3,
  /** The newest word may be this many seconds old for the last-line rule. */
  LAST_RECENT: 4,
  /** The last-line rule waits until the slide's end is due within this many seconds. */
  LAST_LEAD: 3,
  /** The least seconds a slide the follower put up stays up. */
  MIN_DWELL: 1.5,
  /**
   * Once this many seconds have gone without three of the song's words heard in
   * its order (three of four, one missed or one extra), the room may not be
   * singing this song, whatever single words of it the talk or another song
   * share: the look-ahead then needs UNSUNG_SURE, and the last-line and now
   * rules wait. 0 turns it off. Replayed on 8 services (8 Dec): slides put up
   * while none of their lines was sung 186 -> 145, the sung line up 50 -> 51%.
   * No moves at all once unsung lost the sung line (lines ready 47 -> 43%), and
   * UNSUNG_SURE 0.85 lost 2 points of it for 12 fewer. 20 -> 5 s (8 Dec night,
   * with the entry run rule and runs read from runWords): wrong slides 67 -> 66,
   * unsung 116 -> 90, flicker 4 -> 1, the sung line up 50 -> 51%, lines ready
   * 45%. 8 s gave 64/101, 12 s 68/110. Runs only of three words within 1.8 s
   * gave 56 wrong and 85 unsung, but lines ready 42%, the sung line up 48%, and
   * a hymn's two-word lines held its slides back.
   */
  RUN_HOLD: 5,
  /** Above 0: three words in order across the turn from a slide to the file's next count for RUN_HOLD too. */
  ORDER_RUNS: 1,
  /** Seconds of settled words kept for the runs (runWords). */
  RUN_KEEP: 30,
  /**
   * Above 0: slides move only on the room's own words (heardSlide), never on time
   * or single words; EVIDENCE_RECENT seconds of words are read for it.
   */
  EVIDENCE: 0,
  EVIDENCE_RECENT: 5,
  UNSUNG_SURE: 0.75,
  /**
   * Above 0: once this many seconds have gone without a run of the song heard,
   * the slide up stays (the look-ahead moves on time alone no more). On 19
   * services (12 Dec) look-ahead moves that long after a run were sung 8 times,
   * wrong 3 and unsung 28; at 20 slides up while none of their lines was sung
   * 281 -> 257, wrong 130 -> 128, the sung line up as long (45%).
   */
  RUN_STOP: 20,
  /** Words sung longer ago than this are taken as final even when no settled word has come for them; and never newer than FINAL_LEAST. */
  FINAL_MOST: 20,
  FINAL_LEAST: 2,
  /** Words this long before the song was entered still place the room. */
  BEFORE: 8,
  /** The song's tempo is learned from this many line starts, and kept within these bounds. */
  TEMPO_LINES: 8,
  TEMPO_MIN: 0.6,
  TEMPO_MAX: 2.2,
  /** Without singing the room's place moves on this much slower. */
  QUIET: 0.15
}
if (process.env.AUTOSERMON_FOLLOWER_TUNE) Object.assign(F, JSON.parse(process.env.AUTOSERMON_FOLLOWER_TUNE))
const DEFAULTS = { ...F }
/** Seconds per step of the room's place: where time alone puts the room changes only at these seconds of the engine clock. */
export const followerStep = (): number => F.DT
/** Other numbers for a replay (song-lab.mjs): the defaults with these changed. */
export const tuneFollower = (changes: Partial<typeof F>): void => {
  Object.assign(F, DEFAULTS, changes)
}

/** Each key's share of all lyric words in the library. */
export const keyShares = (songs: Iterable<{ slides: Slide[] }>): Map<string, number> => {
  const counts = new Map<string, number>()
  let total = 0
  for (const song of songs)
    for (const slide of song.slides)
      for (const line of slideLines(slide))
        for (const key of lyricKeys(line)) {
          counts.set(key, (counts.get(key) ?? 0) + 1)
          total += 1
        }
  const shares = new Map<string, number>()
  for (const [key, n] of counts) shares.set(key, n / Math.max(1, total))
  return shares
}

const near = (a: string, b: string): boolean => {
  if (a === b) return true
  if (Math.abs(a.length - b.length) > 1 || Math.min(a.length, b.length) < 3) return false
  let i = 0
  let j = 0
  let edits = 0
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      i += 1
      j += 1
      continue
    }
    edits += 1
    if (edits > 1) return false
    if (a.length > b.length) i += 1
    else if (b.length > a.length) j += 1
    else {
      i += 1
      j += 1
    }
  }
  return edits + (a.length - i) + (b.length - j) <= 1
}

export class SongFollower {
  readonly itemId: Id
  /**
   * Places, in file order: each line's words, then its held end. Per place: its
   * key ('' for the held end), file slide, the first place of its line, whether
   * it is the line's last place, and for a line's last place the first of the
   * next line on its slide (-1 on the slide's last line).
   */
  private readonly key: string[] = []
  private readonly slideOf: number[] = []
  private readonly lineFirst: number[] = []
  private readonly lineLast: boolean[] = []
  private readonly nextLine: number[] = []
  private readonly held: boolean[] = []
  /** Per place, the last place of its line; and every line's first place. */
  private readonly lineEnd: number[] = []
  private readonly starts: number[] = []
  /** Per line (by its first place): the words that count in it. */
  private readonly lineWords = new Map<number, number>()
  /** Per key place: the places a word heard there lifts, and by how much. */
  private readonly around: Array<Array<[number, number]>> = []
  /** Per file slide: its first and last place (-1 for a slide with no words), and its words' signature. */
  private readonly slideFirst: number[] = []
  private readonly slideLast: number[] = []
  readonly sigOf: number[] = []
  private readonly sigCopies: number[][] = []
  private readonly slides: number
  private readonly shares: Map<string, number>
  /** Heard key -> the places it is (hits) or nearly is. */
  private readonly matches = new Map<string, { hit: number[]; near: number[] }>()

  private settledWords: HeardKey[] = []
  /**
   * Settled words of the last RUN_KEEP seconds, for the runs (heardRun): the
   * place lets its own go about a second behind where it has committed, and a
   * run over a line's held end then lost its first words.
   */
  private runWords: HeardKey[] = []
  private glimpseWords: HeardKey[] = []
  /** The newest settled word's second: the words before it are all the settled words there will be. */
  private settledTo = -Infinity
  /** Whether the gate heard singing, per step. */
  private readonly singing = new Map<number, boolean>()
  private lastSinging = true

  /** The room's place, as of `t0`, on the words taken as final. */
  private t0: number | null = null
  private dist: Float64Array
  /**
   * The slide (signature) the final place was surely on, the one before it, and
   * the ways on the room has taken: from signature -> to signature -> times, and
   * the same from a pair (the slide before, the slide) -> to, which tells the
   * chorus after verse 1 from the chorus after verse 2.
   */
  private committedSig = -1
  private committedBefore = -1
  private readonly learned = new Map<number, Map<number, number>>()
  private readonly learned2 = new Map<string, Map<number, number>>()
  /** The slides the final place went through, in order (one file slide per signature): what song-orders.ts keeps. */
  private readonly sungOrder: number[] = []
  private readonly sung = new Set<number>()
  private exitsCache = new Map<number, Array<[number, number]>>()
  /** The room's place now, as last worked out by target(). */
  private lastNow: Float64Array | null = null
  /** The line the final place was surely in, when it began, and the song's tempo as observed line lengths over expected ones. */
  private committedLine = -1
  private committedLineAt = 0
  private readonly tempos: number[] = []
  private tempo = 1
  private movedAt = -Infinity
  /** The slide whose next one was put up ahead (SPLIT_RULE), while the room may still be on it. */
  private aheadFrom = -1
  /** Three words of the song in its order, as heard (three of four): see RUN_HOLD. */
  private readonly runs = new Map<string, Set<number>>()
  /** Three of the song's words in its order across the turn from one slide to the next (ORDER_RUNS): the song sung on, on no one slide. */
  private readonly orderRuns = new Set<string>()
  /** When the room was last heard singing a run of the song's words; the entry counts as one. */
  private runAt = -Infinity
  /** When the newest run was heard to end (engine seconds): only runs, never the start of following. */
  private lastRun = -Infinity
  /** Every decision, for a replay that asks (AUTOSERMON_TRACKER_TRACE). */
  trace: ((row: Record<string, unknown>) => void) | null = null

  constructor(itemId: Id, slides: Slide[], slideIndex: number, shares?: Map<string, number>) {
    this.itemId = itemId
    this.slides = slides.length
    this.shares = shares ?? new Map()
    const sigIds = new Map<string, number>()
    let lastWords: string[] = []
    slides.forEach((slide, s) => {
      const lineKeys = slideLines(slide)
        .map((t) => lyricKeys(t))
        .filter((k) => k.length)
      const sig = slideSignature(lineKeys)
      let id = sigIds.get(sig)
      if (id === undefined) {
        id = sigIds.size
        sigIds.set(sig, id)
        this.sigCopies.push([])
      }
      this.sigOf.push(id)
      this.sigCopies[id].push(s)
      const first = this.key.length
      const ends: number[] = []
      for (const keys of lineKeys) {
        const start = this.key.length
        this.lineWords.set(start, keys.length)
        const add = (key: string, isHeld: boolean): void => {
          this.key.push(key)
          this.slideOf.push(s)
          this.lineFirst.push(start)
          this.lineLast.push(false)
          this.nextLine.push(-1)
          this.held.push(isHeld)
        }
        for (const key of keys) add(key, false)
        for (let h = 0; h < F.HOLD_STEPS; h += 1) add('', true)
        this.lineLast[this.key.length - 1] = true
        ends.push(this.key.length - 1)
      }
      for (let li = 0; li + 1 < ends.length; li += 1) this.nextLine[ends[li]] = ends[li] + 1
      const words = lineKeys.flat()
      const addRun = (run: string): void => void (this.runs.get(run) ?? this.runs.set(run, new Set()).get(run)!).add(id)
      for (let i = 0; i + 3 <= words.length; i += 1) addRun(words.slice(i, i + 3).join(' '))
      for (let i = 0; i + 4 <= words.length; i += 1) for (const drop of [1, 2]) addRun(words.filter((_, j) => j >= i && j < i + 4 && j !== i + drop).join(' '))
      // Across the turn from the slide before, in the file's order: the room singing on is singing the song.
      if (F.ORDER_RUNS && words.length && lastWords.length) {
        const span = [...lastWords.slice(-3), ...words.slice(0, 3)]
        const turn = Math.min(3, lastWords.length)
        for (let i = 0; i + 3 <= span.length; i += 1) if (i < turn && i + 3 > turn) this.orderRuns.add(span.slice(i, i + 3).join(' '))
        for (let i = 0; i + 4 <= span.length; i += 1)
          for (const drop of [1, 2]) if (i < turn && i + 4 > turn) this.orderRuns.add(span.filter((_, j) => j >= i && j < i + 4 && j !== i + drop).join(' '))
      }
      if (words.length) lastWords = words
      this.slideFirst.push(lineKeys.length ? first : -1)
      this.slideLast.push(lineKeys.length ? this.key.length - 1 : -1)
    })
    const n = this.key.length
    for (let p = 0; p < n; p += 1) if (this.lineFirst[p] === p) this.starts.push(p)
    for (let p = n - 1; p >= 0; p -= 1) this.lineEnd[p] = this.lineLast[p] || p === n - 1 ? p : this.lineEnd[p + 1]
    // What a word heard at each key place says: that place, the words either side on the slide, and a line's held end for its last word.
    for (let p = 0; p < n; p += 1) {
      const lifts: Array<[number, number]> = []
      if (!this.held[p]) {
        lifts.push([p, 1])
        const s = this.slideOf[p]
        let back = 0
        for (let q = p - 1; q >= 0 && this.slideOf[q] === s && back < 2; q -= 1) {
          if (this.held[q]) {
            if (back === 0) lifts.push([q, F.N1])
            continue
          }
          back += 1
          lifts.push([q, back === 1 ? F.N1 : F.N2])
        }
        let on = 0
        for (let q = p + 1; q < n && this.slideOf[q] === s && on < 2; q += 1) {
          if (this.held[q]) {
            if (on === 0) lifts.push([q, F.N1])
            continue
          }
          on += 1
          lifts.push([q, on === 1 ? F.N1 : F.N2])
        }
      }
      this.around.push(lifts)
    }
    this.dist = this.prior(slideIndex)
  }

  /** Where the room is when the song is entered on slide `s`: most likely on it, else at the start of any line. */
  private prior(s: number): Float64Array {
    const n = this.key.length
    const d = new Float64Array(n)
    if (!n) return d
    const lineStarts: number[] = []
    for (let p = 0; p < n; p += 1) if (this.lineFirst[p] === p) lineStarts.push(p)
    for (let p = 0; p < n; p += 1) d[p] = 0.1 / n
    for (const p of lineStarts) d[p] += 0.3 / lineStarts.length
    if (this.slideFirst[s] >= 0) {
      const own = this.slideLast[s] - this.slideFirst[s] + 1
      d[this.slideFirst[s]] += 0.3
      for (let p = this.slideFirst[s]; p <= this.slideLast[s]; p += 1) d[p] += 0.3 / own
    }
    return this.normal(d)
  }

  get size(): number {
    return this.key.length
  }

  settle(words: HeardKey[]): void {
    if (!words.length) return
    this.settledWords.push(...words)
    this.settledTo = Math.max(this.settledTo, words[words.length - 1].at)
    this.runWords = [...this.runWords, ...words].filter((w) => w.at >= this.settledTo - F.RUN_KEEP)
    this.glimpseWords = this.glimpseWords.filter((w) => w.at > this.settledTo + 0.05)
  }

  /** The newest re-read of the last seconds: it replaces what it covers of the one before. */
  glimpse(words: HeardKey[]): void {
    const from = words.length ? words[0].at : Infinity
    this.glimpseWords = [...this.glimpseWords.filter((w) => w.at < from - 0.05), ...words].filter((w) => w.at > this.settledTo + 0.05)
  }

  private matchesOf(heard: string): { hit: number[]; near: number[] } {
    let m = this.matches.get(heard)
    if (!m) {
      m = { hit: [], near: [] }
      for (let p = 0; p < this.key.length; p += 1) {
        if (this.held[p]) continue
        if (this.key[p] === heard) m.hit.push(p)
        else if (near(this.key[p], heard)) m.near.push(p)
      }
      this.matches.set(heard, m)
    }
    return m
  }

  /** One heard word sung while the room was in `d`. */
  private hear(d: Float64Array, heard: string): void {
    const n = this.key.length
    const share = Math.max(F.FLOOR, this.shares.get(heard) ?? F.RARE)
    const { hit, near: close } = this.matchesOf(heard)
    if (!hit.length && !close.length) return
    const r = new Float64Array(n).fill(F.MISS)
    const lift = (p: number, ratio: number): void => {
      for (const [q, w] of this.around[p]) if (ratio * w > r[q]) r[q] = ratio * w
    }
    for (const p of close) lift(p, Math.min(F.MAX_RATIO, F.NEAR / share))
    for (const p of hit) lift(p, Math.min(F.MAX_RATIO, F.HIT / share))
    for (let p = 0; p < n; p += 1) d[p] *= (1 - F.NOISE) * r[p] + F.NOISE
    this.normal(d)
  }

  /** The ways on from the end of file slide s, as [place, chance] summing to one. */
  private exits(s: number): Array<[number, number]> {
    // The slide the room came to s from: the one before the final place's slide when s is that slide, else that slide.
    const came = this.sigOf[s] === this.committedSig ? this.committedBefore : this.committedSig
    const cacheKey = s * 4096 + came + 1
    const cached = this.exitsCache.get(cacheKey)
    if (cached) return cached
    const to = new Map<number, number>()
    const add = (slide: number, w: number): void => {
      if (slide >= 0 && this.slideFirst[slide] >= 0 && w > 0) to.set(slide, (to.get(slide) ?? 0) + w)
    }
    let rest = 1
    let next = s + 1
    while (next < this.slides && this.slideFirst[next] < 0) next += 1
    const nextSig = next < this.slides ? this.sigOf[next] : -1
    const habit = this.learned2.get(`${came}>${this.sigOf[s]}`) ?? this.learned.get(this.sigOf[s])
    if (habit) {
      let total = 0
      let most = 0
      for (const v of habit.values()) {
        total += v
        most = Math.max(most, v)
      }
      /*
       * As sure of the habit as the habit is of itself: a way taken every time counts for more
       * than one of two, and more the more times it was taken (LEARNED_GROW below 1).
       */
      const sure = 1 - (1 - F.LEARNED) * Math.pow(F.LEARNED_GROW, Math.max(0, most - 1))
      const share = sure * (most / total) + F.LEARNED_SPLIT * (1 - most / total)
      for (const [sig, v] of habit) {
        const w = ((share * v) / total) * (sig === nextSig || v > 1 ? 1 : F.LEARNED_OFF)
        add(this.copyAfter(sig, s), w)
        rest -= w
      }
    }
    if (next < this.slides) {
      add(next, rest * F.FILE_NEXT)
      rest *= 1 - F.FILE_NEXT
    }
    let weights = 0
    const back: Array<[number, number]> = []
    for (let v = 0; v < this.slides; v += 1) {
      if (this.slideFirst[v] < 0 || this.sigCopies[this.sigOf[v]][0] !== v) continue
      const w = this.sung.has(this.sigOf[v]) ? F.BACK_SUNG : v === 0 ? F.BACK_FIRST : F.BACK_ANY
      back.push([v, w])
      weights += w
    }
    for (const [v, w] of back) add(v, (rest * w) / weights)
    const out = [...to].map(([slide, w]): [number, number] => [this.slideFirst[slide], w])
    this.exitsCache.set(cacheKey, out)
    return out
  }

  /** The room went from signature `from` (having come to it from `before`, -1 when not known) on to `to`. */
  private learnWay(before: number, from: number, to: number, times: number): void {
    const one = this.learned.get(from) ?? new Map<number, number>()
    one.set(to, (one.get(to) ?? 0) + times)
    this.learned.set(from, one)
    if (before >= 0) {
      const key = `${before}>${from}`
      const two = this.learned2.get(key) ?? new Map<number, number>()
      two.set(to, (two.get(to) ?? 0) + times)
      this.learned2.set(key, two)
    }
    this.exitsCache.clear()
  }

  /**
   * How the room sang this song before (other services): each an order of file
   * slides as they were sung. Their ways on count as if this room had taken
   * them, `weight` times each.
   */
  remember(orders: number[][], weight = 1): void {
    for (const order of orders) {
      const sigs: number[] = []
      for (const s of order) {
        const sig = this.sigOf[s]
        if (sig === undefined || this.slideFirst[s] < 0) continue
        if (sigs[sigs.length - 1] !== sig) sigs.push(sig)
      }
      for (let i = 0; i + 1 < sigs.length; i += 1) this.learnWay(i > 0 ? sigs[i - 1] : -1, sigs[i], sigs[i + 1], weight)
    }
  }

  /** The slides the room was surely on, in the order it sang them. */
  order(): number[] {
    return [...this.sungOrder]
  }

  /** The copy of signature `sig` the room comes to from slide `from`: the file's next if it is one, else the first after, else the first. */
  private copyAfter(sig: number, from: number): number {
    const copies = this.sigCopies[sig]
    return copies.find((c) => c > from) ?? copies[0]
  }

  /** One step of time: the room sings on at its tempo, or nearly holds while the gate hears no singing. */
  private advance(d: Float64Array, singing: boolean): Float64Array {
    const n = this.key.length
    const out = new Float64Array(n)
    const slow = this.tempo * (singing ? 1 : 1 / F.QUIET)
    const aWord = Math.min(0.95, F.DT / (F.PACE * slow))
    const aHeld = Math.min(0.95, F.DT / ((F.HOLD / F.HOLD_STEPS) * slow))
    let jumped = 0
    for (let p = 0; p < n; p += 1) {
      const m = d[p]
      if (!m) continue
      const j = m * F.JUMP
      jumped += j
      // The room a line further on than time says: the start of the next line, on the slide or by its ways on.
      const c = F.CATCH_UP ? m * F.CATCH_UP : 0
      if (c) {
        const last = this.lineEnd[p]
        if (this.nextLine[last] >= 0) out[this.nextLine[last]] += c
        else for (const [q, w] of this.exits(this.slideOf[p])) out[q] += c * w
      }
      const stay = m - j - c
      const a = this.held[p] ? aHeld : aWord
      out[p] += stay * (1 - a)
      const go = stay * a
      if (!this.lineLast[p]) out[p + 1] += go
      else if (this.nextLine[p] >= 0) {
        out[this.nextLine[p]] += go * (1 - F.AGAIN)
        out[this.lineFirst[p]] += go * F.AGAIN
      } else {
        out[this.lineFirst[p]] += go * F.AGAIN
        for (const [q, w] of this.exits(this.slideOf[p])) out[q] += go * (1 - F.AGAIN) * w
      }
    }
    if (jumped) {
      if (F.JUMP_LINES) {
        // To the start of any line: a room the follower fell behind (or ran ahead of) is found again mid-slide.
        for (const p of this.starts) out[p] += jumped / this.starts.length
      } else {
        let firsts = 0
        for (let s = 0; s < this.slides; s += 1) if (this.slideFirst[s] >= 0) firsts += 1
        for (let s = 0; s < this.slides; s += 1) if (this.slideFirst[s] >= 0) out[this.slideFirst[s]] += jumped / firsts
      }
    }
    return this.normal(out)
  }

  private normal(d: Float64Array): Float64Array {
    let total = 0
    for (let p = 0; p < d.length; p += 1) total += d[p]
    if (total > 0) for (let p = 0; p < d.length; p += 1) d[p] /= total
    return d
  }

  private singingAt(t: number): boolean {
    return this.singing.get(Math.floor(t / F.DT)) ?? this.lastSinging
  }

  /** Words sung in [t, t + DT): settled ones where the settled words reach, the newest re-read after. */
  private wordsIn(t: number, final: boolean): string[] {
    const end = t + F.DT
    const out: string[] = []
    if (t <= this.settledTo || final) for (const w of this.settledWords) if (w.at >= t && w.at < end) out.push(w.key)
    if (end > this.settledTo) for (const w of this.glimpseWords) if (w.at >= t && w.at < end) out.push(w.key)
    return out
  }

  /** One step from t: time, then the words sung in it. */
  private stepFrom(d: Float64Array, t: number, final: boolean): Float64Array {
    const out = this.advance(d, this.singingAt(t))
    for (const k of this.wordsIn(t, final)) this.hear(out, k)
    return out
  }

  /** The chance of each slide signature in `d`, and the likeliest place. */
  private bySig(d: Float64Array): { mass: Float64Array; best: number } {
    const mass = new Float64Array(this.sigCopies.length)
    let best = 0
    for (let p = 0; p < d.length; p += 1) {
      mass[this.sigOf[this.slideOf[p]]] += d[p]
      if (d[p] > d[best]) best = p
    }
    return { mass, best }
  }

  /** Moves the final place on to `to`, learning the ways on and the tempo as it goes. */
  private commit(to: number): void {
    if (this.t0 === null) return
    while (this.t0 + F.DT <= to) {
      this.dist = this.stepFrom(this.dist, this.t0, true)
      this.t0 += F.DT
      const { mass } = this.bySig(this.dist)
      let top = 0
      for (let g = 1; g < mass.length; g += 1) if (mass[g] > mass[top]) top = g
      if (mass[top] >= 0.7) {
        if (this.committedSig >= 0 && top !== this.committedSig) {
          this.learnWay(this.committedBefore, this.committedSig, top, 1)
          this.committedBefore = this.committedSig
        }
        if (top !== this.committedSig) this.sungOrder.push(this.sigCopies[top][0])
        if (!this.sung.has(top)) {
          this.sung.add(top)
          this.exitsCache.clear()
        }
        this.committedSig = top
      }
      this.learnTempo()
    }
    const keep = this.t0 - 1
    this.settledWords = this.settledWords.filter((w) => w.at >= keep)
    for (const step of this.singing.keys()) if (step * F.DT < keep - 30) this.singing.delete(step)
  }

  /**
   * The song's tempo, from the lines the final place surely went through: each
   * line's length from its start to the next line's, over what it would be at
   * tempo 1. A line surely begun is one the place's line holds 0.6 of.
   */
  private learnTempo(): void {
    const line = new Map<number, number>()
    for (let p = 0; p < this.dist.length; p += 1) if (this.dist[p]) line.set(this.lineFirst[p], (line.get(this.lineFirst[p]) ?? 0) + this.dist[p])
    let top = -1
    let most = 0
    for (const [l, m] of line)
      if (m > most) {
        most = m
        top = l
      }
    if (most < 0.6 || top === this.committedLine || this.t0 === null) return
    const was = this.committedLine
    const words = was >= 0 ? (this.lineWords.get(was) ?? 0) : 0
    // Only from a line straight on to the next one, as sung in order.
    if (was >= 0 && words && (this.nextLine[this.lastOfLine(was)] === top || this.lastOfLine(was) + 1 === top)) {
      const ratio = (this.t0 - this.committedLineAt) / (words * F.PACE + F.HOLD)
      if (ratio > 0.4 && ratio < 3) {
        this.tempos.push(ratio)
        while (this.tempos.length > F.TEMPO_LINES) this.tempos.shift()
        if (this.tempos.length >= 2) {
          const sorted = [...this.tempos].sort((a, b) => a - b)
          this.tempo = Math.min(F.TEMPO_MAX, Math.max(F.TEMPO_MIN, sorted[sorted.length >> 1]))
        }
      }
    }
    this.committedLine = top
    this.committedLineAt = this.t0
  }

  private lastOfLine(first: number): number {
    let p = first
    while (p + 1 < this.key.length && !this.lineLast[p]) p += 1
    return p
  }

  /** The likeliest place now, for a trace or a test: its file slide. */
  estimate(): { slide: number; p: number } | null {
    if (this.t0 === null || !this.key.length) return null
    const { best } = this.bySig(this.lastNow ?? this.dist)
    return { slide: this.slideOf[best], p: best }
  }

  /**
   * The slide that should be up at `now` (engine seconds) with file slide
   * `shown` up, or null to leave it.
   */
  target(now: number, singing: boolean, shown: number): number | null {
    if (!this.key.length) return null
    this.singing.set(Math.floor(now / F.DT), singing)
    this.lastSinging = singing
    if (this.t0 === null) {
      const first = Math.min(this.settledWords[0]?.at ?? Infinity, this.glimpseWords[0]?.at ?? Infinity, now)
      this.t0 = Math.floor(Math.max(first, now - F.BEFORE) / F.DT) * F.DT
      this.runAt = now
    }
    this.commit(Math.max(now - F.FINAL_MOST, Math.min(this.settledTo, now - F.FINAL_LEAST)))
    // Now, on every word heard, and LOOK ahead on time alone; and where the room was when the newest word was sung.
    const newest = Math.max(this.settledTo, this.glimpseWords.length ? this.glimpseWords[this.glimpseWords.length - 1].at : -Infinity)
    let d: Float64Array = this.dist.slice()
    let atNewest: Float64Array = d
    for (let t = this.t0; t + F.DT <= now; t += F.DT) {
      d = this.stepFrom(d, t, false)
      if (t <= newest) atNewest = d
    }
    let ahead: Float64Array = d
    for (let k = 0; k < F.LOOK / F.DT; k += 1) ahead = this.advance(ahead, singing)
    const shownSig = this.sigOf[shown] ?? -1
    const seen = this.perSlide(d)
    const later = this.perSlide(ahead)
    const bySig = (perSlide: Float64Array): Float64Array => {
      const m = new Float64Array(this.sigCopies.length)
      perSlide.forEach((v, s) => (m[this.sigOf[s]] += v))
      return m
    }
    const nowSig = bySig(seen)
    const aheadSig = bySig(later)
    const top = (m: Float64Array): number => {
      let best = 0
      for (let g = 1; g < m.length; g += 1) if (m[g] > m[best]) best = g
      return best
    }
    const a = top(aheadSig)
    const b = top(nowSig)
    /**
     * Leaving slide `g` within LOOK, and to where: the share of its chance now
     * that is gone LOOK from now, and the slide that most of what flows in
     * elsewhere flows into, with its share of that inflow.
     */
    const leaving = (g: number): { share: number; to: number; way: number } => {
      if (g < 0 || nowSig[g] <= 0) return { share: 0, to: -1, way: 0 }
      let to = -1
      let most = 0
      let inflow = 0
      for (let h = 0; h < aheadSig.length; h += 1) {
        if (h === g) continue
        const gain = aheadSig[h] - nowSig[h]
        if (gain <= 0) continue
        inflow += gain
        if (gain > most) {
          most = gain
          to = h
        }
      }
      return { share: Math.max(0, (nowSig[g] - aheadSig[g]) / nowSig[g]), to, way: inflow > 0 ? most / inflow : 0 }
    }
    /**
     * Whether the room is on the last line of slide `g` at least `sure` of the
     * times it is on `g`, where the newest word put it (so by words, not by time
     * running on), with that word a few seconds old at most, singing, and the
     * slide's way on sure.
     */
    const lastLine = (g: number, sure: number): boolean => {
      if (!sure || g < 0 || !singing || now - newest > F.LAST_RECENT) return false
      const last = this.onLastLine(atNewest, g)
      // Not a long last line's first words: the slide's end is due within LAST_LEAD seconds.
      return last.share >= sure && last.way >= 0 && last.wayShare >= F.WAY_SURE && last.left - (now - newest) <= F.LAST_LEAD
    }
    /** A slide put up on the last line of `g` stays while the words leave the room there (held notes say nothing). */
    const stillLast = (g: number): boolean => {
      const last = this.onLastLine(atNewest, g)
      return last.share >= F.LAST_KEEP && last.way === shownSig
    }
    let want = shownSig
    let from: Float64Array | null = null
    let rule = ''
    const off = F.SPLIT_RULE ? leaving(shownSig) : null
    this.heardRun()
    const unsung = F.RUN_HOLD > 0 && now - this.runAt > F.RUN_HOLD
    const stopped = F.RUN_STOP > 0 && now - this.runAt > F.RUN_STOP
    if (F.EVIDENCE) {
      // Only on the room's own words: the slide whose words were last heard in order, in no other slide.
      const g = this.heardSlide(now, shownSig)
      if (g >= 0) {
        want = g
        from = seen
        rule = 'heard'
      }
    } else if (
      !stopped &&
      aheadSig[a] >= (unsung ? F.UNSUNG_SURE : F.AHEAD_SURE) &&
      a !== shownSig &&
      aheadSig[a] - (aheadSig[shownSig] ?? 0) >= F.MARGIN &&
      // Not back by time alone to a slide whose last line the room is on, the next one put up ahead of it.
      !(F.LAST_SURE && a === this.aheadFrom && stillLast(a))
    ) {
      // Where the room will be: the next slide on a slide's last line.
      want = a
      from = later
      rule = 'ahead'
    } else if (off && nowSig[shownSig] >= F.ON_SURE && off.to >= 0 && off.share >= F.LEAVE_SURE && off.way >= F.WAY_SURE) {
      // On the slide up and leaving it within LOOK, for a slide it surely goes to: when and where, judged apart.
      want = off.to
      from = later
      rule = 'split'
      this.aheadFrom = shownSig
    } else if (!unsung && lastLine(shownSig, F.LAST_SURE)) {
      // The room sang words of the last line of the slide up (of two or more), and its way on is sure: the church's rule, as it is.
      want = this.onLastLine(atNewest, shownSig).way
      from = later
      rule = 'last'
      this.aheadFrom = shownSig
    } else if (
      !unsung &&
      nowSig[b] >= F.NOW_SURE &&
      b !== shownSig &&
      nowSig[b] - (nowSig[shownSig] ?? 0) >= F.MARGIN &&
      // Not back from a slide put up ahead while the room is still on its way there.
      (aheadSig[shownSig] ?? 0) < F.AHEAD_KEEP &&
      !(F.SPLIT_RULE && b === this.aheadFrom && leaving(b).to === shownSig && leaving(b).share >= F.LEAVE_KEEP) &&
      !(F.LAST_SURE && b === this.aheadFrom && stillLast(b))
    ) {
      want = b
      from = seen
      rule = 'now'
    }
    if (want !== shownSig && from !== later) this.aheadFrom = -1
    let to: number | null = null
    if (want !== shownSig && from && now - this.movedAt >= F.MIN_DWELL) {
      // The copy the room is likeliest on.
      let pick = this.sigCopies[want][0]
      for (const c of this.sigCopies[want]) if (from[c] > from[pick]) pick = c
      to = pick
      this.movedAt = now
    }
    this.lastNow = d
    this.trace?.({
      now: Math.round(now * 10) / 10,
      shown,
      nowSlide: this.sigCopies[b][0],
      now_p: Math.round(100 * nowSig[b]),
      aheadSlide: this.sigCopies[a][0],
      ahead_p: Math.round(100 * aheadSig[a]),
      tempo: Math.round(100 * this.tempo) / 100,
      rule,
      unsung,
      runAge: Math.round(10 * (now - this.runAt)) / 10,
      singing,
      to
    })
    return to
  }

  /** Seconds since the room was last heard singing three of the song's words in its order (0 before it is followed). */
  unsungFor(now: number): number {
    if (this.t0 === null) return 0
    this.heardRun()
    return now - this.runAt
  }

  /** Whether three of file slide `s`'s own words were heard in order (three of four), sung from engine second `since` on. */
  sangSlide(s: number, since: number): boolean {
    const sig = this.sigOf[s]
    if (sig === undefined) return false
    const words = [...this.runWords, ...this.glimpseWords].filter((w) => w.at >= since)
    const has = (a: number, b: number, c: number): boolean => this.runs.get(`${words[a].key} ${words[b].key} ${words[c].key}`)?.has(sig) ?? false
    for (let i = 0; i + 3 <= words.length; i += 1)
      if (has(i, i + 1, i + 2) || (i + 3 < words.length && (has(i, i + 2, i + 3) || has(i, i + 1, i + 3)))) return true
    return false
  }

  /** When the room was last heard singing three of the song's words in order since it was followed (engine seconds); -Infinity before. */
  lastRunHeard(): number {
    if (this.t0 !== null) this.heardRun()
    return this.lastRun
  }

  /**
   * The slide (signature) other than `shown` whose own words the room was last
   * heard singing in order (three of four, in no other slide of the song), within
   * EVIDENCE_RECENT, and more lately than any of the slide up's own: -1 when none.
   */
  private heardSlide(now: number, shown: number): number {
    const words = [...this.runWords, ...this.glimpseWords].filter((w) => w.at >= now - F.EVIDENCE_RECENT)
    const only = (run: string): number => {
      const sigs = this.runs.get(run)
      return sigs && sigs.size === 1 ? sigs.values().next().value! : -1
    }
    let best = -1
    let bestAt = -Infinity
    let shownAt = -Infinity
    for (let i = 0; i + 3 <= words.length; i += 1) {
      const k = (a: number, b: number, c: number): [string, number] => [`${words[a].key} ${words[b].key} ${words[c].key}`, words[c].at]
      const runs = [k(i, i + 1, i + 2)]
      if (i + 3 < words.length) runs.push(k(i, i + 2, i + 3), k(i, i + 1, i + 3))
      for (const [run, at] of runs) {
        const g = only(run)
        if (g < 0) continue
        if (g === shown) shownAt = Math.max(shownAt, at)
        else if (at >= bestAt) {
          best = g
          bestAt = at
        }
      }
    }
    return best >= 0 && bestAt > shownAt ? best : -1
  }

  /** Moves runAt on to the newest run of the song's words heard (three of four in order). */
  private heardRun(): void {
    const words = [...this.runWords, ...this.glimpseWords]
    for (let i = words.length - 3; i >= 0 && words[i + 2].at > this.runAt; i -= 1) {
      const three = (a: number, b: number, c: number): boolean => {
        const run = `${words[a].key} ${words[b].key} ${words[c].key}`
        return this.runs.has(run) || this.orderRuns.has(run)
      }
      const four = i + 3 < words.length
      if (three(i, i + 1, i + 2) || (four && (three(i, i + 2, i + 3) || three(i, i + 1, i + 3)))) {
        this.runAt = Math.max(this.runAt, words[four && !three(i, i + 1, i + 2) ? i + 3 : i + 2].at)
        this.lastRun = Math.max(this.lastRun, this.runAt)
        return
      }
    }
  }


  /**
   * Of the chance the room is on a slide with signature `sig`, the share on its
   * last line (slides of two lines or more), and the slide it goes on to from the
   * copy it is likeliest on, by the ways on alone (no time), with that way's share.
   */
  private onLastLine(d: Float64Array, sig: number): { share: number; way: number; wayShare: number; left: number } {
    let on = 0
    let onLast = 0
    let copy = -1
    let copyMass = -1
    // Seconds of the slide left, weighed over the places of its last line: each place's own time half gone.
    const word = F.PACE * this.tempo
    const hold = (F.HOLD / F.HOLD_STEPS) * this.tempo
    let leftSum = 0
    for (const s of this.sigCopies[sig]) {
      const first = this.slideFirst[s]
      if (first < 0) continue
      const lastStart = this.lineFirst[this.slideLast[s]]
      if (lastStart === first) return { share: 0, way: -1, wayShare: 0, left: Infinity }
      let m = 0
      let after = 0
      for (let p = this.slideLast[s]; p >= first; p -= 1) {
        m += d[p]
        if (p < lastStart) continue
        const own = this.held[p] ? hold : word
        onLast += d[p]
        leftSum += d[p] * (after + own / 2)
        after += own
      }
      on += m
      if (m > copyMass) {
        copyMass = m
        copy = s
      }
    }
    if (on <= 0 || copy < 0) return { share: 0, way: -1, wayShare: 0, left: Infinity }
    const left = onLast > 0 ? leftSum / onLast : Infinity
    const bySig = new Map<number, number>()
    for (const [q, w] of this.exits(copy)) {
      const g = this.sigOf[this.slideOf[q]]
      if (g !== sig) bySig.set(g, (bySig.get(g) ?? 0) + w)
    }
    let way = -1
    let wayShare = 0
    for (const [g, w] of bySig)
      if (w > wayShare) {
        wayShare = w
        way = g
      }
    return { share: onLast / on, way, wayShare, left }
  }

  /** Per file slide, the chance the room is on it. */
  private perSlide(d: Float64Array): Float64Array {
    const out = new Float64Array(this.slides)
    for (let p = 0; p < d.length; p += 1) out[this.slideOf[p]] += d[p]
    return out
  }
}

/** The lab and the director construct either follower the same way. */
export { SongFollower as SongTracker }

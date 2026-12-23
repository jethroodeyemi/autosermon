/**
 * Where in a song the room is, line by line, and which slide that puts up.
 *
 * The follower before this one matched the last half minute of heard words
 * against whole slides and put up the best. It could not know the room was on
 * a slide's last line, so it could only move once the next slide's own words
 * came back, and in singing they come back late: a sung word reached the
 * director a median 3.3 s after it was sung on 29 Nov 2026, and the next slide
 * went up a median 2.7 s after the room had started it. The church's rule (7
 * Dec 2026) is the other way round: the next slide goes up while the singer is
 * still on the current one, on its last line.
 *
 * So this follows a position, not a slide. Every heard key is lined up with
 * the song's own keys in order (Viterbi over a profile of the song: a step to
 * the next key, words the recogniser dropped, words it added, a line cut
 * short, a line or slide started again, a jump to any line for a chorus), and
 * the slide shown is a function of the position: the slide of the line being
 * sung, or, from the first word of a slide's last line, the slide after it.
 *
 * That is also what keeps the screens still. The order-based advance tried on
 * 12-14 Sep 2026 showed the next slide on the last words and was then pulled
 * back, because the words still arriving were the old slide's and a slide
 * matcher read them as the room going back. Here those words are the last line
 * of the old slide, which is exactly where the position says the room is, and
 * the last line of a slide puts up the next one.
 *
 * Which slide is next is the file's order until the room has shown otherwise:
 * a line that was once followed by another line is expected to be followed by
 * it again (a chorus sung twice, a verse skipped). Time does the rest. Words
 * reach the follower late and a third to a half of sung words are never heard
 * at all, so once the rest of a line should have been sung at the room's own
 * pace, the room is taken to be on the next line: a slide's last line is
 * reached even when none of its words come back.
 */
import type { Id, Slide } from '@shared/types'
import { lyricKeys } from './songs'

/** A heard word, as its sound key and the second (on the engine's clock) it began. */
export interface HeardKey {
  key: string
  at: number
}

const L = Math.log
const P = {
  next: L(0.72),
  /** Skipping 1, 2, 3 and 4 song words. */
  skip: [L(0.08), L(0.03), L(0.012), L(0.005)],
  stay: L(0.03),
  insert: L(0.05),
  insertStay: L(0.4),
  insertBack: L(0.55),
  nextLine: L(0.03),
  restart: L(0.02),
  /** Shared between every line start. */
  anyLine: L(0.04),
  /** From a line's end to the line that followed it last time. */
  remembered: L(0.2),
  hit: L(0.85),
  near: L(0.3),
  miss: L(0.015),
  background: L(0.08)
}

/** Seconds per key, until the room's own pace is known. */
const PACE = 0.55
/** The room's pace is the median of this many recent steps. */
const PACE_SAMPLES = 16
/** Time is trusted to carry the position on only this long after the last word that matched. */
const COAST_SECONDS = 6
/** Slack past a line's expected end before the next line is assumed: a held last note is not the next line. */
const LINE_SLACK = 1.2

/** The printed lines of a slide, as the follower reads them: a cue in brackets is no line, and a disabled slide has none. */
export const slideLines = (slide: Slide): string[] =>
  slide.disabled
    ? []
    : slide.layers
        .filter((layer) => layer.kind === 'text')
        .map((layer) => (layer.kind === 'text' ? layer.text : ''))
        .join('\n')
        .split('\n')
        .map((line) => line.trim())
        .filter((line) => line && !/^\(.*\)$/.test(line))

/** Keys a singer adds between the words of a line ("hey"). */
const INTERJECTIONS = new Set(['hj'])

/**
 * A line's keys as the room hears it, whatever the sheet repeats: "win win win"
 * is "win", "the smoke of my worship the smoke of my worship" is "the smoke of
 * my worship", and a "hey" between the words is nothing.
 */
const plainKeys = (keys: string[]): string[] => {
  const out: string[] = []
  for (const key of keys) if (!INTERJECTIONS.has(key) && key !== out[out.length - 1]) out.push(key)
  for (let period = 1; period <= out.length >> 1; period += 1) {
    if (out.length % period === 0 && out.every((key, i) => key === out[i % period])) return out.slice(0, period)
  }
  return out
}

/**
 * A slide's words as the room sings them, from its lines' keys: two slides
 * with the same signature put the same words in front of the room ("The smoke
 * of my worship / Released upon the earth" and the copy that prints the first
 * line twice), so either is the right one to show.
 */
export const slideSignature = (lines: string[][]): string => {
  const plain: string[] = []
  for (const keys of lines) {
    const line = plainKeys(keys).join(' ')
    if (line && line !== plain[plain.length - 1]) plain.push(line)
  }
  return plain.join('/')
}

const near =(a: string, b: string): boolean => {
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

interface Key {
  key: string
  /** Line index in `lines`. */
  li: number
}

interface Line {
  /** Its slide among the song's distinct slides (`uniq`). */
  u: number
  /** First and last key of the line in `keys`; -1 for a line with no keys. */
  first: number
  last: number
}

/**
 * A slide's words, however many times the file prints them.
 *
 * "Forever and ever / Our God, You are good" is five slides of one file, and
 * Judah's three lines run round two-line slides so that every third slide is
 * the same: to the room these are one slide, and a position split between
 * copies is a position the follower cannot act on. So the song is followed
 * over its distinct slides, joined in the file's order: a slide printed twice
 * leads to whatever follows each copy.
 */
interface Distinct {
  /** The file's slides with these words, in order. */
  copies: number[]
  /** Its lines, in order. */
  lines: number[]
  /** Its last line with keys, or -1. */
  final: number
  /** The distinct slides that follow a copy of it in the file, and how many copies each follows. */
  next: Map<number, number>
}

export interface TrackerEstimate {
  /** Key index of the likeliest place. */
  p: number
  /** When the word placed there began. */
  at: number
  /** Whether that word was the song's own key there, and not one the recogniser added. */
  hit: boolean
}

/** Log of a sum of two logs. */
const addLog = (a: number, b: number): number => {
  if (a === -Infinity) return b
  if (b === -Infinity) return a
  return a > b ? a + Math.log1p(Math.exp(b - a)) : b + Math.log1p(Math.exp(a - b))
}

/**
 * How sure the follower must be that the room is on another slide before it
 * takes it there: on to the slide expected next, or anywhere else; and by how
 * much more than on the slide it was on. Not a majority for the next: two
 * slides that share a line split the room between them, and each is far
 * likelier than the slide it has left.
 */
const MOVE_SURE_NEXT = 0.35
const MOVE_SURE = 0.5
const MOVE_MARGIN = 0.2
/**
 * Seconds a word may still be sung on the line before a slide's last, after
 * the next slide went up on the room's pace alone, before that is taken back:
 * a line's worth late is a wrong guess, not a word heard late.
 */
const AHEAD_GRACE = 3
/** The least seconds a slide the tracker put up stays up. */
const MIN_DWELL = 2
/** A line leads where it led at least this many times, and this share of the times, or the room's next line is not known. */
const AFTER_TIMES = 2
const AFTER_SHARE = 0.75
/** Going round a slide again takes its first line holding this share of the room on the slide. */
const ROUND_AGAIN_SHARE = 0.6
/**
 * Heard words of a slide it takes to move there, or to go round a slide again:
 * one word is a word misheard as often as it is the room ("since" is "smoke"'s
 * key, "fun" is "win"'s; 29 Nov 2026, three slides up for seconds on one word
 * each). The slide expected next needs only one, with the room's pace behind it.
 */
const MOVE_WORDS = 2
/** How far back the words that move the room are counted. */
const MOVE_WINDOW = 8
/**
 * Song words the room is heard to skip in a row, at most, across the end of a
 * line too: a third to a half of sung words never come back, and a line whose
 * first words were all lost must still be found from its third.
 */
const SKIP_MOST = 4

/** The slide the room is on, and how far into it it has been heard. */
interface Visit {
  /** Its distinct slide. */
  u: number
  /** The furthest of its lines heard, as an index into its lines; -1 before any. */
  line: number
  /** The furthest key heard on that line, and the second the newest word there was sung. */
  p: number
  at: number
  /** The slide put up before the last line was heard, on the room's pace, and when. */
  ahead: { to: number; at: number } | null
  /** A slide put up ahead on this visit was wrong: no more guessing until the room moves. */
  wrong: boolean
}

export class SongTracker {
  readonly itemId: Id
  private readonly keys: Key[] = []
  private readonly lines: Line[] = []
  private readonly lineStarts: number[] = []
  private readonly uniq: Distinct[] = []
  /** Per file slide: its distinct slide. */
  readonly canon: number[] = []
  private readonly slideCount: number
  /** Per key: where a step past the end of its line goes, as [key, log weight] pairs. */
  private readonly lineOut: Array<Array<[number, number]>> = []
  /** Per key: where skipping one to SKIP_MOST song words lands, in the song's order, with the log weight of the skip. */
  private readonly skipTo: Array<Array<[number, number]>> = []
  /** Settled keys of the last MOVE_WINDOW seconds and more, for counting the words behind a move. */
  private recent: HeardKey[] = []
  private readonly slideFirst: Int32Array
  private readonly enteredSlide: number

  /**
   * How likely each place is after every settled word so far, as normalised
   * logs per state: match 0..N-1, a word added after that key N..2N-1.
   */
  private settled: Float64Array | null = null
  private settledBest: TrackerEstimate | null = null
  /** Words heard but not settled yet, newer than the last settled one. */
  private tail: HeardKey[] = []
  private lastHitAt = -Infinity
  private readonly paces: number[] = []
  /** Line -> the lines the room sang after it, and how many times each. */
  private readonly after = new Map<number, Map<number, number>>()
  /** The engine second the tracker last moved the screens. */
  private movedAt = -Infinity
  /**
   * The file slide the room is singing: which copy of a slide printed more than
   * once. It follows the room, never the screens: judged from the slide up, a
   * slide's next copy changed with every move the screens made, and they went
   * back and forth between two (29 Nov, "Fragrance to fire", 78 times).
   */
  private anchor: number
  /**
   * Whether the room came to the anchor from the slide before it in the file,
   * or started the song there. A song entered part-way could be on any copy.
   */
  private inOrder: boolean
  /** Whether the room has left the file's order in this song: from then on the file's next slide is no longer taken on trust. */
  private strayed = false
  private visit: Visit
  /** Every decision, for a replay that asks (AUTOSERMON_TRACKER_TRACE). */
  trace: ((row: Record<string, unknown>) => void) | null = null

  constructor(itemId: Id, slides: Slide[], slideIndex: number) {
    this.itemId = itemId
    this.slideCount = slides.length
    const byWords = new Map<string, number>()
    slides.forEach((slide, s) => {
      const texts = slideLines(slide)
      const words = slideSignature(texts.map((t) => lyricKeys(t)))
      const known = byWords.get(words)
      if (known !== undefined) {
        this.canon.push(known)
        this.uniq[known].copies.push(s)
        return
      }
      const u = this.uniq.length
      byWords.set(words, u)
      this.canon.push(u)
      const ids: number[] = []
      for (const text of texts) {
        const keys = lyricKeys(text)
        const li = this.lines.length
        ids.push(li)
        if (!keys.length) {
          this.lines.push({ u, first: -1, last: -1 })
          continue
        }
        this.lineStarts.push(this.keys.length)
        this.lines.push({ u, first: this.keys.length, last: this.keys.length + keys.length - 1 })
        for (const key of keys) this.keys.push({ key, li })
      }
      const keyed = ids.filter((li) => this.lines[li].first >= 0)
      this.uniq.push({ copies: [s], lines: ids, final: keyed.length ? keyed[keyed.length - 1] : -1, next: new Map() })
    })
    for (let s = 0; s + 1 < slides.length; s += 1) {
      const next = this.uniq[this.canon[s]].next
      next.set(this.canon[s + 1], (next.get(this.canon[s + 1]) ?? 0) + 1)
    }
    this.enteredSlide = slideIndex
    this.anchor = slideIndex
    this.inOrder = slideIndex === 0
    this.visit = { u: this.canon[slideIndex], line: -1, p: -1, at: -Infinity, ahead: null, wrong: false }

    const N = this.keys.length
    this.slideFirst = new Int32Array(N).fill(-1)
    for (let p = 0; p < N; p += 1) {
      const li = this.keys[p].li
      const d = this.uniq[this.lines[li].u]
      this.slideFirst[p] = this.firstKeyOf(d)
      // The next line of this slide, or the first of each slide that follows a copy of it.
      const out: Array<[number, number]> = []
      const after = d.lines.slice(d.lines.indexOf(li) + 1).find((lj) => this.lines[lj].first >= 0)
      if (after !== undefined) out.push([this.lines[after].first, 0])
      else {
        const total = [...d.next.values()].reduce((a, b) => a + b, 0)
        for (const [v, count] of d.next) {
          const first = this.firstKeyOf(this.uniq[v])
          if (first >= 0) out.push([first, L(count / total)])
        }
      }
      this.lineOut.push(out)
    }
    // Skips: the key two to SKIP_MOST + 1 steps on, through the ends of lines as the song goes.
    const steps = (p: number): Array<[number, number]> => (p < this.lines[this.keys[p].li].last ? [[p + 1, 0]] : this.lineOut[p])
    for (let p = 0; p < N; p += 1) {
      const land = new Map<number, number>()
      let frontier = steps(p)
      for (let skipped = 1; skipped <= SKIP_MOST; skipped += 1) {
        const further = new Map<number, number>()
        for (const [q, w] of frontier) for (const [r, v] of steps(q)) further.set(r, addLog(further.get(r) ?? -Infinity, w + v))
        frontier = [...further]
        for (const [r, w] of frontier) land.set(r, addLog(land.get(r) ?? -Infinity, w + P.skip[skipped - 1]))
      }
      this.skipTo.push([...land])
    }
  }

  get size(): number {
    return this.keys.length
  }

  private firstKeyOf(d: Distinct): number {
    for (const li of d.lines) if (this.lines[li].first >= 0) return this.lines[li].first
    return -1
  }

  /** The room's seconds per key: the median of its recent steps from one key to the next. */
  pace(): number {
    if (this.paces.length < 3) return PACE
    const sorted = [...this.paces].sort((a, b) => a - b)
    return Math.min(1.5, Math.max(0.25, sorted[sorted.length >> 1]))
  }

  /** The likeliest place on everything heard: settled words, then the newer unsettled ones. */
  estimate(): TrackerEstimate | null {
    return this.belief()?.best ?? null
  }

  /** How likely each place is on everything heard, and the second of the newest word. */
  private belief(): { scores: Float64Array; at: number; best: TrackerEstimate } | null {
    let scores = this.settled
    let best = this.settledBest
    for (const heard of this.tail) {
      scores = this.step(scores, heard.key)
      best = this.bestOf(scores, heard)
    }
    return scores && best ? { scores, at: best.at, best } : null
  }

  /**
   * Settled words, in order. They move the position for good, and teach the
   * pace and the order the room sings the lines in.
   */
  settle(words: HeardKey[]): void {
    for (const heard of words) {
      if (heard.at < (this.settledBest?.at ?? -Infinity) - 0.05) continue
      const before = this.settledBest
      this.settled = this.step(this.settled, heard.key)
      const now = this.bestOf(this.settled, heard)
      this.settledBest = now
      if (now.hit) this.lastHitAt = Math.max(this.lastHitAt, heard.at)
      if (before?.hit && now.hit) this.learn(before, now)
      this.recent.push(heard)
    }
    const newest = this.recent[this.recent.length - 1]?.at ?? 0
    if (this.recent.length > 64) this.recent = this.recent.filter((w) => w.at > newest - 4 * MOVE_WINDOW)
    const to = this.settledBest?.at ?? -Infinity
    this.tail = this.tail.filter((w) => w.at > to + 0.05)
  }

  /** Unsettled words: the newest reading of everything after the last settled word, replacing the one before. */
  glimpse(words: HeardKey[]): void {
    const to = this.settledBest?.at ?? -Infinity
    const from = words.length ? words[0].at : Infinity
    // A reading covers its own stretch: what it does not cover of the old one is kept.
    this.tail = [...this.tail.filter((w) => w.at > to + 0.05 && w.at < from - 0.05), ...words.filter((w) => w.at > to + 0.05)]
    for (const w of this.tail) if (this.keys.some((k) => k.key === w.key)) this.lastHitAt = Math.max(this.lastHitAt, w.at)
  }

  /**
   * The slide that should be up at `now` (engine seconds) with file slide
   * `shown` up, or null to leave it.
   *
   * The room is on one slide at a time (a visit), and only goes forward in it:
   * a word placed on a line it has passed is a word heard late or misheard,
   * never the room going back, unless it has sung the slide's last line and
   * starts the slide again. It moves to another slide when the words say so
   * (MOVE_SURE, or MOVE_SURE_NEXT for the slide expected next) by MOVE_MARGIN
   * over the slide it was on.
   *
   * The screens show the slide of the visit, and from its last line the slide
   * after it. Once the line before the last should be over at the room's pace,
   * while the gate hears singing and a word matched lately, the next slide goes
   * up on time alone; that guess stands until the room is heard on the line
   * before the last AHEAD_GRACE after it was made.
   */
  target(now: number, singing: boolean, shown: number): number | null {
    const belief = this.belief()
    if (!belief) return null
    const { scores, at } = belief
    const N = this.keys.length
    const slideMass = new Float64Array(this.uniq.length).fill(-Infinity)
    const lineMass = new Float64Array(this.lines.length).fill(-Infinity)
    const keyMass = new Float64Array(N).fill(-Infinity)
    let total = -Infinity
    for (let s = 0; s < 2 * N; s += 1) {
      const score = scores[s]
      if (score === -Infinity) continue
      const p = s < N ? s : s - N
      const li = this.keys[p].li
      total = addLog(total, score)
      keyMass[p] = addLog(keyMass[p], score)
      lineMass[li] = addLog(lineMass[li], score)
      slideMass[this.lines[li].u] = addLog(slideMass[this.lines[li].u], score)
    }
    let best = 0
    for (let u = 1; u < this.uniq.length; u += 1) if (slideMass[u] > slideMass[best]) best = u
    const share = (m: number): number => Math.exp(m - total)
    const sure = share(slideMass[best])

    let v = this.visit
    if (best !== v.u) {
      const way = this.nextSlide(v.u, this.here(v.u))
      const expected = way.sure && this.canon[way.to] === best
      if (
        sure >= (expected ? MOVE_SURE_NEXT : MOVE_SURE) &&
        sure - share(slideMass[v.u]) >= MOVE_MARGIN &&
        this.support(this.uniq[best].lines, at - MOVE_WINDOW) >= (expected ? 1 : MOVE_WORDS)
      ) {
        this.follow(best)
        v = this.visit = { u: best, line: -1, p: -1, at: -Infinity, ahead: null, wrong: false }
      }
    }
    const d = this.uniq[v.u]
    const finalK = d.lines.indexOf(d.final)
    if (best === v.u) {
      // Its likeliest line, and the likeliest key on it.
      let k = -1
      d.lines.forEach((li, i) => {
        if (this.lines[li].first >= 0 && (k < 0 || lineMass[li] > lineMass[d.lines[k]])) k = i
      })
      const line = this.lines[d.lines[k]]
      let p = line.first
      for (let q = line.first + 1; q <= line.last; q += 1) if (keyMass[q] > keyMass[p]) p = q
      if (k > v.line || (k === v.line && p >= v.p)) {
        if (k !== v.line || p !== v.p) v.at = at
        else v.at = Math.max(v.at, at)
        v.line = k
        v.p = p
      } else if (
        v.line === finalK &&
        k === d.lines.findIndex((li) => this.lines[li].first >= 0) &&
        at > v.at + 1 &&
        sure >= MOVE_SURE &&
        Math.exp(lineMass[d.lines[k]] - slideMass[v.u]) >= ROUND_AGAIN_SHARE &&
        this.support([d.lines[k]], v.at) >= MOVE_WORDS
      ) {
        // Round the slide again from its first line, after its last.
        v = this.visit = { u: v.u, line: k, p, at, ahead: null, wrong: false }
      }
      if (v.ahead && k === v.line && v.line !== finalK && at > v.ahead.at + AHEAD_GRACE) {
        v.ahead = null
        v.wrong = true
      }
    }

    const here = this.here(v.u)
    let want = here
    if (v.line >= 0 && v.line === finalK) {
      const way = this.nextSlide(v.u, here)
      if (way.sure) want = way.to
    }
    else if (v.ahead) want = v.ahead.to
    else if (v.line >= 0 && !v.wrong && singing && now - this.lastHitAt <= COAST_SECONDS) {
      // The line after this one, in the order the room sings them: on this slide, or where the room went last time.
      const li = d.lines[v.line]
      const following = this.afterOf(li) ?? d.lines.slice(v.line + 1).find((lj) => this.lines[lj].first >= 0)
      const leaves = following !== undefined && this.lines[following].u !== v.u
      // Only where the way on is known: the room came here in the file's order, or has gone this way before.
      const way = this.nextSlide(v.u, here)
      const known = leaves || (following === d.final && way.sure)
      if (following !== undefined && known) {
        const line = this.lines[li]
        if (now >= v.at + (line.last - v.p + 1) * this.pace() + LINE_SLACK) {
          const to = leaves ? this.copyOf(this.lines[following].u, here) : way.to
          if (to !== here) {
            v.ahead = { to, at: now }
            want = to
          }
        }
      }
    }
    let to = this.canon[want] === this.canon[shown] ? null : want
    // A slide stays up long enough to be read: a quicker move is a word in doubt, and is asked again after.
    if (to !== null && now - this.movedAt < MIN_DWELL) to = null
    if (to !== null) this.movedAt = now
    this.trace?.({
      now: Math.round(now * 10) / 10,
      at: Math.round(at * 10) / 10,
      shown,
      anchor: this.anchor,
      line: this.describe(belief.best.p),
      visit: `${d.copies[0]}.${v.line}:${v.p >= 0 ? v.p - this.lines[d.lines[Math.max(0, v.line)]].first : -1}${v.ahead ? ' ahead' : ''}${v.wrong ? ' wrong' : ''}`,
      sure: Math.round(100 * sure),
      final: v.line >= 0 && v.line === finalK,
      known: this.nextSlide(v.u, here).sure,
      here,
      want,
      to
    })
    return to
  }

  /** Heard words since `since` that are words of these lines, each counted at most as often as the lines have it. */
  private support(lines: number[], since: number): number {
    const want = new Map<string, number>()
    for (const li of lines) {
      const line = this.lines[li]
      for (let p = line.first; p >= 0 && p <= line.last; p += 1) want.set(this.keys[p].key, (want.get(this.keys[p].key) ?? 0) + 1)
    }
    let n = 0
    for (const w of [...this.recent, ...this.tail]) {
      const left = w.at > since ? (want.get(w.key) ?? 0) : 0
      if (left > 0) {
        want.set(w.key, left - 1)
        n += 1
      }
    }
    return n
  }

  /** The key, as slide.line:key, for a trace. */
  private describe(p: number): string {
    const li = this.keys[p].li
    const d = this.uniq[this.lines[li].u]
    return `${d.copies[0]}.${d.lines.indexOf(li)}:${p - this.lines[li].first}`
  }

  /**
   * The room has moved to distinct slide u: the copy of it it is on is the
   * file's next slide when that is a copy, else the first copy after, else the
   * first.
   */
  private follow(u: number): void {
    if (this.canon[this.anchor] === u) return
    this.inOrder = this.canon[this.anchor + 1] === u
    if (!this.inOrder) this.strayed = true
    this.anchor = this.inOrder ? this.anchor + 1 : this.copyOf(u, this.anchor)
  }

  /** The copy of distinct slide u the room would be on: the anchor's own, else the next one along. */
  private here(u: number): number {
    if (this.canon[this.anchor] === u) return this.anchor
    return this.canon[this.anchor + 1] === u ? this.anchor + 1 : this.copyOf(u, this.anchor)
  }

  /** The file slide with distinct slide u's words to put up: the first from `from` on, else the first. */
  private copyOf(u: number, from: number): number {
    const copies = this.uniq[u].copies
    return copies.find((s) => s >= from) ?? copies[0]
  }

  /**
   * The file slide after `file` (a copy of u), and whether that is known
   * rather than guessed.
   *
   * Known: the next in the file while the room is singing the file in its
   * order (or has not left it in this song and every copy of u leads the same
   * way), unless the room has a habit that says otherwise; or where the room
   * has gone on from u the same way at least twice. Not known: the file and
   * the room's habit disagree (Fragrance's chorus pair goes round a number of
   * times nobody can tell before the room moves on), or the room has left
   * the file's order and has no habit here. A guess puts the wrong words up as
   * often as the right ones, and taking them down again is a flicker in front
   * of the congregation, so where the way on is not known the slide stays up
   * until the room's own words say where it went.
   */
  private nextSlide(u: number, file: number): { to: number; sure: boolean } {
    const onward = file + 1 < this.slideCount ? file + 1 : file
    const inFile = (this.inOrder && file === this.anchor) || (!this.strayed && this.uniq[u].next.size <= 1)
    const final = this.uniq[u].final
    const remembered = final >= 0 ? this.afterOf(final) : undefined
    if (remembered !== undefined) {
      const habit = this.copyOf(this.lines[remembered].u, file + 1)
      if (inFile && this.canon[onward] !== this.canon[habit]) return { to: file, sure: false }
      return { to: habit, sure: true }
    }
    return inFile ? { to: onward, sure: true } : { to: file, sure: false }
  }


  /** The line the room goes on to after line li, where it has mostly gone one way (AFTER_SHARE of the times). */
  private afterOf(li: number): number | undefined {
    const seen = this.after.get(li)
    if (!seen) return undefined
    let best: number | undefined
    let most = 0
    let times = 0
    for (const [next, n] of seen) {
      times += n
      if (n > most) {
        best = next
        most = n
      }
    }
    return most >= AFTER_TIMES && most / times >= AFTER_SHARE ? best : undefined
  }



  private learn(before: TrackerEstimate, now: TrackerEstimate): void {
    const a = this.keys[before.p].li
    const b = this.keys[now.p].li
    const gap = now.at - before.at
    if (a === b && now.p > before.p && now.p - before.p <= 2 && gap > 0) {
      for (let i = 0; i < now.p - before.p; i += 1) this.paces.push(gap / (now.p - before.p))
      while (this.paces.length > PACE_SAMPLES) this.paces.shift()
      return
    }
    // From the end of one line to the start of another: the order the room sings them in.
    if (a !== b && before.p >= this.lines[a].last - 1 && now.p <= this.lines[b].first + 1 && gap < 8) {
      const seen = this.after.get(a) ?? new Map<number, number>()
      seen.set(b, (seen.get(b) ?? 0) + 1)
      this.after.set(a, seen)
    }
  }

  private emit(p: number, key: string): number {
    const own = this.keys[p].key
    return own === key ? P.hit : near(own, key) ? P.near : P.miss
  }

  /** One heard key: how likely each place is after it (the forward algorithm, summing every way there). */
  private step(prev: Float64Array | null, key: string): Float64Array {
    const N = this.keys.length
    const S = 2 * N
    const cur = new Float64Array(S).fill(-Infinity)
    if (!N) return cur
    if (!prev) {
      // The first word: somewhere in the slide put up, more likely than anywhere else.
      const d = this.uniq[this.canon[this.enteredSlide] ?? 0]
      const inSlide = new Set<number>()
      for (const li of d?.lines ?? []) for (let p = this.lines[li].first; p >= 0 && p <= this.lines[li].last; p += 1) inSlide.add(p)
      const starts = new Set(this.lineStarts)
      for (let p = 0; p < N; p += 1) {
        const prior = inSlide.has(p) ? L(0.6 / inSlide.size) : starts.has(p) ? L(0.3 / this.lineStarts.length) : L(0.1 / N)
        cur[p] = prior + this.emit(p, key)
      }
      return this.normalised(cur)
    }
    let all = -Infinity
    for (let s = 0; s < S; s += 1) all = addLog(all, prev[s])
    const offer = (to: number, score: number): void => {
      cur[to] = addLog(cur[to], score)
    }
    const anyLine = P.anyLine - L(Math.max(1, this.lineStarts.length))
    for (let p = 0; p < N; p += 1) {
      const m = prev[p]
      const ins = prev[N + p]
      const li = this.keys[p].li
      const line = this.lines[li]
      const out = this.lineOut[p]
      if (m > -Infinity) {
        // Inside the line, a key at a time; past its end, wherever the line leads.
        if (p < line.last) offer(p + 1, m + P.next)
        else for (const [to, w] of out) offer(to, m + P.next + w)
        for (const [to, w] of this.skipTo[p]) offer(to, m + w)
        offer(p, m + P.stay)
        offer(N + p, m + P.insert)
        if (p < line.last) for (const [to, w] of out) offer(to, m + P.nextLine + w)
        offer(line.first, m + P.restart)
        if (this.slideFirst[p] >= 0) offer(this.slideFirst[p], m + P.restart)
        if (p >= line.last - 1) {
          const seen = this.after.get(li)
          if (seen) {
            let times = 0
            for (const n of seen.values()) times += n
            for (const [next, n] of seen) offer(this.lines[next].first, m + P.remembered + L(n / times))
          }
        }
      }
      if (ins > -Infinity) {
        offer(N + p, ins + P.insertStay)
        if (p < line.last) offer(p + 1, ins + P.insertBack)
        else for (const [to, w] of out) offer(to, ins + P.insertBack + w)
        if (p < line.last) for (const [to, w] of out) offer(to, ins + P.nextLine + w)
      }
    }
    for (const p of this.lineStarts) offer(p, all + anyLine)
    for (let p = 0; p < N; p += 1) if (cur[p] > -Infinity) cur[p] += this.emit(p, key)
    for (let p = N; p < S; p += 1) if (cur[p] > -Infinity) cur[p] += P.background
    return this.normalised(cur)
  }

  /** Scaled so the states sum to one. */
  private normalised(scores: Float64Array): Float64Array {
    let total = -Infinity
    for (const s of scores) total = addLog(total, s)
    if (total > -Infinity) for (let i = 0; i < scores.length; i += 1) scores[i] -= total
    return scores
  }

  private bestOf(scores: Float64Array, heard: HeardKey): TrackerEstimate {
    const N = this.keys.length
    let at = 0
    for (let s = 1; s < scores.length; s += 1) if (scores[s] > scores[at]) at = s
    const p = at < N ? at : at - N
    return { p, at: heard.at, hit: at < N && this.keys[p].key === heard.key }
  }
}

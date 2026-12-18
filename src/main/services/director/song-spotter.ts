/**
 * Which song the room has just started, from its first few words.
 *
 * Entering a song used to wait for whole lines to agree over time (SongEntry),
 * and a line reaches the director seconds after it is sung, so the first slide
 * of a song went up a median 18 s after its first line on 29 Nov 2026: most of
 * a verse with nothing on the screens. Here every heard word, unsettled ones
 * included, is lined up in order against each song the room might sing, and a
 * song is named as soon as its words, in its order, are far likelier than the
 * same words said at random.
 *
 * The measure is a likelihood ratio. A word the song has where the alignment
 * says the room is scores log(HIT / how common the word is): "thunderings"
 * says a great deal, "Lord" very little, and "Lord God Almighty" in any song
 * that has it says it together. Words that do not fit cost a little each, so a
 * run of the song's words broken by misheard ones still counts, but scattered
 * common words never add up. Only the room's latest words decide: the best
 * alignment must reach the newest heard words.
 */
import type { Id, ServiceItem } from '@shared/types'
import { lyricKeys } from './songs'
import { slideLines, type HeardKey } from './song-tracker'

/** How likely a heard word is the song's own word where the room is. */
const HIT = 0.8
/** A heard word the alignment passes over: misheard, or a word the singer added. */
const PASS = Math.log(0.25)
/** Song words the room is heard to skip, each. */
const SKIP = Math.log(0.5)
/** Moving to the start of another line of the song (a chorus, a verse skipped). */
const JUMP = Math.log(0.05)
/** Two heard words further apart than this are not one run of singing. */
const RUN_GAP = 6
/** How far back the room's words are kept. */
const WINDOW_SECONDS = 16

/** A song as the spotter reads it: every distinct line once, in the file's order. */
interface SpotSong {
  item: ServiceItem
  keys: string[]
  /** Per key: its line. */
  lineOf: number[]
  /** Per line: its first key, and the first file slide that prints it. */
  lineFirst: number[]
  lineSlide: number[]
  /** Key -> the positions it is at. */
  at: Map<string, number[]>
  /** Every three of the song's words in a row on a slide, and every three of four (one missed): what the room singing it sounds like. */
  runs: Set<string>
}

export interface Spot {
  itemId: Id
  /** The file slide of the line the room is on. */
  slideIndex: number
  /** Log-likelihood ratio of the best alignment that reaches the newest words, and how far it beats the next song's. */
  score: number
  margin: number
  /** Distinct song words in that alignment. */
  words: number
  /** The share of the heard words over its stretch that are the song's own. */
  density: number
  /** Whether three of the song's words were heard in its order (three of four: one missed or one extra) in the words read. */
  inOrder: boolean
}

const read = (item: ServiceItem): SpotSong => {
  const song: SpotSong = { item, keys: [], lineOf: [], lineFirst: [], lineSlide: [], at: new Map(), runs: new Set() }
  const seen = new Set<string>()
  item.slides.forEach((slide, s) => {
    const words = slideLines(slide).flatMap((text) => lyricKeys(text))
    for (let i = 0; i + 3 <= words.length; i += 1) song.runs.add(words.slice(i, i + 3).join(' '))
    for (let i = 0; i + 4 <= words.length; i += 1) for (const drop of [1, 2]) song.runs.add(words.filter((_, j) => j >= i && j < i + 4 && j !== i + drop).join(' '))
    for (const text of slideLines(slide)) {
      const keys = lyricKeys(text)
      const sig = keys.join(' ')
      if (!keys.length || seen.has(sig)) continue
      seen.add(sig)
      const line = song.lineFirst.length
      song.lineFirst.push(song.keys.length)
      song.lineSlide.push(s)
      for (const key of keys) {
        const p = song.keys.length
        song.keys.push(key)
        song.lineOf.push(line)
        const list = song.at.get(key) ?? []
        list.push(p)
        song.at.set(key, list)
      }
    }
  })
  return song
}

export class SongSpotter {
  private songs: SpotSong[] = []
  /** Key -> log of how common it is among all lyrics. */
  private common = new Map<string, number>()
  private rare = Math.log(1e-5)
  private settled: HeardKey[] = []
  private tail: HeardKey[] = []

  /**
   * Per song of the list, the songs of it with the same words: the library
   * holds a song twice under two names ("Create In Me A Clean Heart" and
   * "JOV Create in Me a Clean Heart"), 3 orders of service in 28 named both,
   * and two copies scored alike, so neither ever led the other by the margin.
   */
  private twins: number[] = []

  /** The songs the room may sing, and the library that says how common each word is. */
  setSongs(songs: ServiceItem[], library: Iterable<ServiceItem>): void {
    this.songs = songs.filter((s) => s.kind === 'song').map(read)
    // Copies: half of the smaller one's runs shared (three at least); each song is grouped with the first copy of it.
    this.twins = this.songs.map((_, i) => i)
    // Run -> the first copies that have it, so a long list is grouped in one pass.
    const firsts = new Map<string, number[]>()
    for (let i = 0; i < this.songs.length; i += 1) {
      const mine = this.songs[i].runs
      const shared = new Map<number, number>()
      for (const run of mine) for (const j of firsts.get(run) ?? []) shared.set(j, (shared.get(j) ?? 0) + 1)
      let twin = -1
      for (const [j, n] of shared)
        if (n >= 3 && n >= 0.5 * Math.min(mine.size, this.songs[j].runs.size) && (twin < 0 || j < twin)) twin = j
      if (twin >= 0) {
        this.twins[i] = twin
        continue
      }
      for (const run of mine) (firsts.get(run) ?? firsts.set(run, []).get(run)!).push(i)
    }
    const counts = new Map<string, number>()
    let total = 0
    for (const item of library) {
      if (item.kind !== 'song') continue
      for (const slide of item.slides) for (const text of slideLines(slide)) for (const key of lyricKeys(text)) {
        counts.set(key, (counts.get(key) ?? 0) + 1)
        total += 1
      }
    }
    for (const song of this.songs) for (const key of song.keys) if (!counts.has(key)) counts.set(key, 1)
    const all = total + counts.size
    this.common = new Map([...counts].map(([key, n]) => [key, Math.log((n + 1) / all)]))
    this.rare = Math.log(1 / all)
  }

  get size(): number {
    return this.songs.length
  }

  /** Heard words: settled ones are kept, unsettled ones are the newest reading of what follows them. */
  hear(words: HeardKey[], settled: boolean): void {
    if (settled) {
      const to = words.length ? words[words.length - 1].at : -Infinity
      this.settled = [...this.settled, ...words].filter((w) => w.at >= to - WINDOW_SECONDS)
      this.tail = this.tail.filter((w) => w.at > to)
    } else {
      const to = this.settled.length ? this.settled[this.settled.length - 1].at : -Infinity
      this.tail = words.filter((w) => w.at > to)
    }
  }

  forget(): void {
    this.settled = []
    this.tail = []
  }

  /** Whether three of song `itemId`'s words were heard in its order (three of four), the last of them sung at engine second `since` or after. */
  inOrderSince(itemId: Id, since: number): boolean {
    const song = this.songs.find((s) => s.item.id === itemId)
    return !!song && sungInOrder(song, [...this.settled, ...this.tail], since)
  }

  /**
   * The song the newest words are, with its score and margin; null when no song
   * has a word in them. `expected` (the order of service's next song) starts
   * `prior` ahead of the others: the log of how much likelier it is to be next.
   */
  best(expected?: { itemId: Id; prior: number } | null): Spot | null {
    const heard = [...this.settled, ...this.tail]
    if (!heard.length) return null
    const newest = heard[heard.length - 1].at
    const words = heard.filter((w) => w.at >= newest - WINDOW_SECONDS)
    let top: Spot | null = null
    let topSong: SpotSong | null = null
    let topGroup = -1
    // The best score of each group of copies; the margin is over the best other group.
    const groups = new Map<number, number>()
    for (let i = 0; i < this.songs.length; i += 1) {
      const song = this.songs[i]
      const found = this.align(song, words)
      if (!found) continue
      if (expected && song.item.id === expected.itemId) found.score += expected.prior
      const g = this.twins[i] ?? i
      groups.set(g, Math.max(groups.get(g) ?? -Infinity, found.score))
      if (!top || found.score > top.score) {
        top = found
        topSong = song
        topGroup = g
      }
    }
    if (top && topSong) {
      let second = 0
      for (const [g, score] of groups) if (g !== topGroup) second = Math.max(second, score)
      top.margin = top.score - second
      top.inOrder = sungInOrder(topSong, words)
    }
    return top
  }

  /**
   * The best alignment of `words` to `song` that ends on one of the newest
   * words (within RUN_GAP of the last): a Viterbi over the heard words that are
   * the song's own, each joined to an earlier one through the song's order.
   */
  private align(song: SpotSong, words: HeardKey[]): Spot | null {
    const newest = words[words.length - 1].at
    // Per heard word: [position, score, distinct words, previous cell] for each position its key is at.
    const cells: Array<Array<{ p: number; score: number; distinct: Set<string>; start: number; hits: number }>> = []
    let best: { p: number; score: number; distinct: Set<string>; start: number; hits: number; t: number } | null = null
    for (let t = 0; t < words.length; t += 1) {
      const w = words[t]
      const positions = song.at.get(w.key)
      const row: Array<{ p: number; score: number; distinct: Set<string>; start: number; hits: number }> = []
      cells.push(row)
      if (!positions) continue
      const gain = Math.log(HIT) - (this.common.get(w.key) ?? this.rare)
      for (const p of positions) {
        let score = gain
        let distinct = new Set([w.key])
        let start = t
        let hits = 1
        for (let u = t - 1; u >= 0; u -= 1) {
          if (w.at - words[u].at > RUN_GAP) break
          const passed = (t - u - 1) * PASS
          for (const c of cells[u]) {
            const step = p - c.p
            let move: number
            if (step >= 1 && step <= 3) move = (step - 1) * SKIP
            else if (step === 0) move = SKIP
            else if (p === song.lineFirst[song.lineOf[p]]) move = JUMP
            else continue
            const s = c.score + passed + move + gain
            if (s > score) {
              score = s
              distinct = new Set(c.distinct).add(w.key)
              start = c.start
              hits = c.hits + 1
            }
          }
        }
        row.push({ p, score, distinct, start, hits })
        if (newest - w.at <= RUN_GAP / 2 && (!best || score > best.score)) best = { p, score, distinct, start, hits, t }
      }
    }
    if (!best) return null
    return { itemId: song.item.id, slideIndex: song.lineSlide[song.lineOf[best.p]], score: best.score, margin: 0, words: best.distinct.size, density: best.hits / (best.t - best.start + 1), inOrder: false }
  }
}

/**
 * Whether `words` hold three of the song's words in its order, or three of four
 * (one of them missed or one extra heard), the last of them sung at `endsFrom`
 * or after.
 */
const sungInOrder = (song: SpotSong, words: HeardKey[], endsFrom = -Infinity): boolean => {
  const keys = words.map((w) => w.key)
  for (let i = 0; i + 3 <= keys.length; i += 1) {
    if (words[i + 2].at >= endsFrom && song.runs.has(`${keys[i]} ${keys[i + 1]} ${keys[i + 2]}`)) return true
    if (i + 3 < keys.length && words[i + 3].at >= endsFrom && (song.runs.has(`${keys[i]} ${keys[i + 2]} ${keys[i + 3]}`) || song.runs.has(`${keys[i]} ${keys[i + 1]} ${keys[i + 3]}`))) return true
  }
  return false
}

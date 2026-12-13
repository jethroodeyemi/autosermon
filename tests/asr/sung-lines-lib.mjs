/**
 * The pieces of sung-lines.mjs, for the scorers that need the same songs,
 * words and alignment.
 */
import { readFileSync } from 'node:fs'

const { lyricKeys } = await import('../../src/main/services/director/songs.ts')

export const LIBRARY_FILE = '.cache/profiles/dev/library/items.json'

/* ------------------------------------------------------------ the songs --- */

const slideLines = (slide) =>
  (slide.layers ?? [])
    .filter((l) => l.kind === 'text')
    .map((l) => l.text ?? '')
    .join('\n')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l && !/^\(.*\)$/.test(l))

/** Every song in the library, each line with its slide and its sound keys. */
export const loadSongs = (file = LIBRARY_FILE) =>
  JSON.parse(readFileSync(file, 'utf8'))
    .records.filter((r) => r.kind === 'song')
    .map((item) => {
      const lines = []
      item.slides.forEach((slide, s) => slideLines(slide).forEach((text, l) => lines.push({ slide: s, line: l, text, keys: lyricKeys(text) })))
      return { id: item.id, name: item.name, slides: item.slides.length, lines }
    })

/* ------------------------------------------------------------ the words --- */

/** Every settled word with the second it began, in order. Filler carries no key. */
export const heardWords = (rows) => {
  const words = []
  for (const row of rows) {
    if (row.k !== 'settled' || !Array.isArray(row.words)) continue
    for (const [text, at] of row.words) words.push({ text, at, key: lyricKeys(text)[0] ?? null, sung: row.sung === true })
  }
  words.sort((a, b) => a.at - b.at)
  return words
}

/**
 * Settled words and the words of rolling re-reads (glimpse-pass.mjs) together.
 *
 * Each re-read hears the same singing again with other edges, so between them
 * they catch words the one settling read missed. A re-read's own edges are
 * dropped (a word cut by the window is the recogniser guessing), and a word
 * already heard within DEDUPE_SECONDS with the same key is the same word.
 */
const EDGE_TRIM = 0.6
const DEDUPE_SECONDS = 0.35
export const withGlimpses = (words, glimpses, window = 4) => {
  const all = [...words]
  for (const g of glimpses)
    for (const [text, at] of g.words) {
      if (at < g.to - window + EDGE_TRIM || at > g.to - EDGE_TRIM) continue
      all.push({ text, at, key: lyricKeys(text)[0] ?? null, sung: false })
    }
  all.sort((a, b) => a.at - b.at)
  const kept = []
  for (const w of all) {
    // Sorted by time, so a repeat can only be among the last few kept.
    let repeat = false
    for (let i = kept.length - 1; i >= 0 && w.at - kept[i].at <= DEDUPE_SECONDS; i -= 1) if (kept[i].key === w.key) repeat = true
    if (w.key && repeat) continue
    kept.push(w)
  }
  return kept
}

/* ----------------------------------------------------- which song, when --- */

/** Keys a window holds, and how far it moves: about two slides, stepping a line at a time. */
const WINDOW = 24
const STRIDE = 8
/** A song's stretch reaches this far past its first and last window, for a line at either edge. */
export const EDGE_SECONDS = 8

/** Candidates a window offers: the best few by rank that share two word pairs with it. */
const CANDIDATES_PER_WINDOW = 4
/** What the segmentation charges and pays, in units of a key's rarity (see `rarity`). */
const SEG = {
  /** Moving from one song to another, or to or from no song. */
  change: 6,
  /** A heard key the song's alignment did not match. */
  miss: -0.5,
  /** A matched key with no matched key of the song just before it: a coincidence as often as not. */
  alone: 0.2,
  /** A key's weight is its rarity, up to this: "Judah" says more than "Lord", but no one word says it all. */
  most: 4
}
/** A dated running order ("P&W MARCH 16-1") holds a morning's songs together; truth names the songs. */
const RUNNING_ORDER =
  /\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\b.*\d|p&w|praise party|medley|sunday|service|list\b|^choir$|^(?:worship|praise)[- ]?\d|carol|announcement|^call to worship/i
/** A "song" with this many slides is a set list or a whole order of service ("choir", 92 slides), not a song. */
const SET_LIST_SLIDES = 80

/** How rare each key is across the library's songs, as -log of the share of songs holding it. */
const rarity = (songs) => {
  const holders = new Map()
  for (const song of songs) for (const key of new Set(song.lines.flatMap((l) => l.keys))) holders.set(key, (holders.get(key) ?? 0) + 1)
  return (key) => Math.min(SEG.most, Math.log((songs.length + 1) / ((holders.get(key) ?? 0) + 1)))
}

/**
 * Which song was sung when, over the whole file.
 *
 * Asking each window "which song is this" on its own fails on choir audio: the
 * recogniser gets a third to a half of the sung words, and over 3,227 songs a
 * window of them names the right song with "low" confidence, or names another
 * that shares a line. So windows only nominate. Every song among the best few
 * of two windows is lined up, in order, with everything heard from a minute
 * before it was nominated to a minute after (alignToSong), and each heard key
 * then has, for each nominee, a verdict: matched following the song's previous
 * key, matched alone, or not matched. Order is what a coincidence cannot fake:
 * a song sharing "worship" and "fire" with the choir matches a scatter of
 * keys, the song being sung matches them in runs.
 *
 * The verdicts are then read as one path through the file (Viterbi over the
 * nominees and "no song", with a price on every change), which is what a
 * medley needs: two songs taking turns each own their own turns.
 */
export const songStretches = (words, library, songs) => {
  const keyed = words.filter((w) => w.key)
  const weight = rarity(songs)
  const seen = new Map()
  for (let start = 0; start + 6 <= keyed.length; start += STRIDE) {
    const slice = keyed.slice(start, start + WINDOW)
    const from = slice[0].at
    const to = slice[slice.length - 1].at
    // A window spread over more than a minute is speech with a word or two of song in it.
    if (to - from > 60) continue
    const text = words
      .filter((w) => w.at >= from && w.at <= to)
      .map((w) => w.text)
      .join(' ')
    const { scored } = library.shortlist({ title: '', lines: [text] })
    for (const c of scored.slice(0, CANDIDATES_PER_WINDOW)) {
      if (c.pairs < 2 || RUNNING_ORDER.test(songs[c.i].name) || songs[c.i].slides.length > SET_LIST_SLIDES) continue
      const had = seen.get(c.i)
      if (had) {
        had.from = Math.min(had.from, from)
        had.to = Math.max(had.to, to)
        had.hits += 1
        had.pairs += c.pairs
      } else seen.set(c.i, { from, to, hits: 1, pairs: c.pairs })
    }
  }

  // Each nominee's verdict on each heard key of its region: what being in that song gains there.
  const nominees = []
  for (const [i, c] of seen) {
    if (c.hits < 2) continue
    const idx = []
    for (let k = 0; k < keyed.length; k += 1) if (keyed[k].at >= c.from - 60 && keyed[k].at <= c.to + 60) idx.push(k)
    if (!idx.length) continue
    const obs = idx.map((k) => keyed[k])
    const { K, path, N } = alignToSong(songs[i], obs)
    const gain = new Float64Array(keyed.length).fill(-Infinity)
    const inOrder = new Uint8Array(keyed.length)
    let last = null
    path.forEach((state, t) => {
      const k = idx[t]
      const hit = state >= 0 && state < N && K[state].key === obs[t].key
      if (!hit) {
        gain[k] = SEG.miss
        return
      }
      // A word sung again ("winner, winner, winner") follows itself in any song that has it once.
      const follows =
        last !== null && state - last.state >= 1 && state - last.state <= 3 && obs[t].at - last.at <= 6 && obs[t].key !== last.key
      gain[k] = (follows ? 1 : SEG.alone) * weight(obs[t].key)
      if (follows) inOrder[k] = 1
      last = { state, at: obs[t].at, key: obs[t].key }
    })
    nominees.push({ i, gain, inOrder, hits: c.hits, pairs: c.pairs })
  }

  // One path through the file: state 0 is no song, state j + 1 is nominee j.
  const S = nominees.length + 1
  let prev = new Float64Array(S).fill(-Infinity)
  prev[0] = 0
  const back = []
  for (let k = 0; k < keyed.length; k += 1) {
    let best = 0
    for (let s = 1; s < S; s += 1) if (prev[s] > prev[best]) best = s
    const cur = new Float64Array(S)
    const from = new Int32Array(S)
    for (let s = 0; s < S; s += 1) {
      const stay = prev[s]
      const move = prev[best] - SEG.change
      cur[s] = stay >= move ? stay : move
      from[s] = stay >= move ? s : best
      cur[s] += s === 0 ? 0 : nominees[s - 1].gain[k]
    }
    back.push(from)
    prev = cur
  }
  let at = 0
  for (let s = 1; s < S; s += 1) if (prev[s] > prev[at]) at = s
  const state = new Int32Array(keyed.length)
  for (let k = keyed.length - 1; k >= 0; k -= 1) {
    state[k] = at
    at = back[k][at]
  }
  if (process.env.SEG_DEBUG) {
    const [lo, hi] = process.env.SEG_DEBUG.split('-').map(Number)
    const name = (s) => (s ? songs[nominees[s - 1].i].name.slice(0, 18) : '-')
    for (let k = 0; k < keyed.length; k += 1) {
      if (keyed[k].at < lo || keyed[k].at > hi) continue
      const gains = nominees
        .map((n, j) => [j + 1, n.gain[k]])
        .filter(([, g]) => g > -Infinity && g !== SEG.miss)
        .map(([s, g]) => `${name(s)}:${g.toFixed(1)}`)
      console.error(`${keyed[k].at.toFixed(1).padStart(6)} ${keyed[k].text.padEnd(12)} ${keyed[k].key.padEnd(6)} [${name(state[k])}] ${gains.join(' ')}`)
    }
    console.error('nominees:', nominees.map((n) => songs[n.i].name).join(' | '))
  }

  // Runs of one nominee, from its first key matched in order to its last.
  const stretches = []
  for (let k = 0; k < keyed.length; ) {
    const s = state[k]
    let end = k
    while (end + 1 < keyed.length && state[end + 1] === s) end += 1
    if (s > 0) {
      const n = nominees[s - 1]
      let a = k
      let b = end
      while (a <= b && !n.inOrder[a]) a += 1
      while (b >= a && !n.inOrder[b]) b -= 1
      let score = 0
      let matched = 0
      for (let j = k; j <= end; j += 1) {
        score += n.gain[j]
        matched += n.inOrder[j]
      }
      if (a <= b && keyed[b].at - keyed[a].at >= 20 && matched >= 8)
        stretches.push({ id: songs[n.i].id, from: keyed[a].at, to: keyed[b].at, windows: n.hits, pairs: n.pairs, score: Math.round(score), matched })
    }
    k = end + 1
  }
  return stretches
}

/* ---------------------------------------------------- which line, when --- */

const lev1 = (a, b) => {
  if (a === b) return true
  if (Math.abs(a.length - b.length) > 1) return false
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

const L = Math.log
const P = {
  next: L(0.72),
  skip1: L(0.08),
  skip2: L(0.03),
  stay: L(0.03),
  insert: L(0.05),
  insertStay: L(0.4),
  insertBack: L(0.55),
  /** The start of the next line, from anywhere in this one: a line cut short. */
  nextLine: L(0.03),
  /** The start of this line again, or of this slide. */
  restart: L(0.02),
  /** The start of any line at all, shared between them: a chorus, a verse sung out of order. */
  anyLine: L(0.04),
  hit: L(0.85),
  near: L(0.3),
  miss: L(0.015),
  background: L(0.08)
}

/**
 * The heard keys of one stretch lined up with one song, by Viterbi.
 *
 * States 0..N-1 are the song's keys matched (M); N..2N-1 a word inserted after
 * that key (I). Returns the state of each observation, or -1 before the song.
 */
export const alignToSong = (song, obs) => {
  const K = []
  const lineStarts = []
  song.lines.forEach((line, li) => {
    if (!line.keys.length) return
    lineStarts.push(K.length)
    line.keys.forEach((key, k) => K.push({ key, li, k }))
  })
  const N = K.length
  if (!N || !obs.length) return { K, path: [] }
  const startOfLine = new Map()
  for (const p of lineStarts) startOfLine.set(K[p].li, p)
  const slideStart = new Map()
  for (const p of lineStarts) {
    const s = song.lines[K[p].li].slide
    if (!slideStart.has(s)) slideStart.set(s, p)
  }
  const nextLineStart = new Int32Array(N).fill(-1)
  for (let p = 0; p < N; p += 1) {
    const at = lineStarts.findIndex((x) => x > p)
    nextLineStart[p] = at >= 0 ? lineStarts[at] : -1
  }
  const anyLine = P.anyLine - L(lineStarts.length)
  const isStart = new Uint8Array(N)
  for (const p of lineStarts) isStart[p] = 1

  const emitM = (p, key) => (K[p].key === key ? P.hit : lev1(K[p].key, key) && key.length >= 3 ? P.near : P.miss)
  const S = 2 * N
  let prev = new Float64Array(S).fill(-Infinity)
  const back = []
  // Entry: the song may begin on any line.
  for (const p of lineStarts) prev[p] = anyLine + emitM(p, obs[0].key)
  for (let p = 0; p < N; p += 1) if (!isStart[p]) prev[p] = L(0.002) + emitM(p, obs[0].key)
  back.push(new Int32Array(S).fill(-1))

  for (let t = 1; t < obs.length; t += 1) {
    const key = obs[t].key
    const cur = new Float64Array(S).fill(-Infinity)
    const from = new Int32Array(S).fill(-1)
    // The best state anywhere, for a jump to any line.
    let bestAll = -Infinity
    let bestAllAt = -1
    for (let s = 0; s < S; s += 1)
      if (prev[s] > bestAll) {
        bestAll = prev[s]
        bestAllAt = s
      }
    const offer = (to, score, at) => {
      if (score > cur[to]) {
        cur[to] = score
        from[to] = at
      }
    }
    for (let p = 0; p < N; p += 1) {
      const m = prev[p]
      const ins = prev[N + p]
      if (m > -Infinity) {
        if (p + 1 < N) offer(p + 1, m + P.next, p)
        if (p + 2 < N) offer(p + 2, m + P.skip1, p)
        if (p + 3 < N) offer(p + 3, m + P.skip2, p)
        offer(p, m + P.stay, p)
        offer(N + p, m + P.insert, p)
        const nl = nextLineStart[p]
        if (nl >= 0) offer(nl, m + P.nextLine, p)
        const ls = startOfLine.get(K[p].li)
        offer(ls, m + P.restart, p)
        const ss = slideStart.get(song.lines[K[p].li].slide)
        offer(ss, m + P.restart, p)
      }
      if (ins > -Infinity) {
        offer(N + p, ins + P.insertStay, N + p)
        if (p + 1 < N) offer(p + 1, ins + P.insertBack, N + p)
        const nl = nextLineStart[p]
        if (nl >= 0) offer(nl, ins + P.nextLine, N + p)
      }
    }
    for (const p of lineStarts) offer(p, bestAll + anyLine, bestAllAt)
    for (let p = 0; p < N; p += 1) if (cur[p] > -Infinity) cur[p] += emitM(p, key)
    for (let p = N; p < S; p += 1) if (cur[p] > -Infinity) cur[p] += P.background
    back.push(from)
    prev = cur
  }
  let best = -Infinity
  let at = -1
  for (let s = 0; s < S; s += 1)
    if (prev[s] > best) {
      best = prev[s]
      at = s
    }
  const path = new Int32Array(obs.length)
  for (let t = obs.length - 1; t >= 0; t -= 1) {
    path[t] = at
    at = back[t][at]
  }
  return { K, path: [...path], N }
}

/**
 * The lines a path sang, in order: a new line begins where the path enters a
 * line it was not in, or goes back to an earlier key of the one it was in.
 */
export const linesSung = (song, obs, { K, path, N }) => {
  const out = []
  let open = null
  path.forEach((state, t) => {
    if (state < 0 || state >= N) return
    const { li, k } = K[state]
    const hit = K[state].key === obs[t].key
    if (open && open.li === li && k >= open.lastK) {
      open.lastK = k
      open.to = obs[t].at
      if (hit) open.matched.add(k)
      return
    }
    if (open) out.push(open)
    open = { li, firstK: k, lastK: k, heardFrom: obs[t].at, to: obs[t].at, matched: new Set(hit ? [k] : []) }
  })
  if (open) out.push(open)
  return out
}

/** Seconds per key while this song was sung, for a line whose first words went unheard. */
export const paceOf = (lines) => {
  const rates = lines
    .filter((l) => l.lastK > l.firstK && l.to > l.heardFrom)
    .map((l) => (l.to - l.heardFrom) / (l.lastK - l.firstK))
    .sort((a, b) => a - b)
  const median = rates.length ? rates[rates.length >> 1] : 0.45
  return Math.min(1.2, Math.max(0.2, median))
}


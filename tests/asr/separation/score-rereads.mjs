/**
 * Rolling re-reads (glimpse-pass.mjs) of the same clip, scored against the sung
 * truth (sung-lines.mjs), side by side: room against separated voices, or any
 * other variant of the audio.
 *
 * Per truth line: the share of its keys some re-read heard with a word that
 * began in [from - 0.5, to + 1] (keys counted as a multiset, a word heard by
 * several re-reads within DEDUPE seconds is one word); lines with no key heard;
 * and when the re-reads, together, had half the line (the first re-read `to`
 * by which the union of what they heard holds half its keys).
 *
 * Per song stretch (first truth line to last, plus the same margins): the
 * heard keys lined up with the song by the truth's own Viterbi (alignToSong),
 * and the sung lines it finds with at least half their keys. The truth was
 * found from the room's audio, so this is where the other audio can show
 * lines the truth lacks.
 *
 *   npx vite-node --config vitest.config.ts tests/asr/separation/score-rereads.mjs -- <truth.json> <label>=<glimpse.jsonl> ... [--json out.json] [--trim] [--shift s]
 *
 * --trim drops each re-read's words within 0.6 s of its edges (as sung-lines' withGlimpses).
 * --shift s adds s seconds to every time of the files after it (a variant read with a delay).
 */
import { readFileSync, writeFileSync } from 'node:fs'

const { loadSongs, alignToSong, linesSung } = await import('../sung-lines-lib.mjs')
const { lyricKeys } = await import('../../../src/main/services/director/songs.ts')

const args = process.argv.slice(2).filter((a) => a !== '--')
const jsonAt = args.indexOf('--json')
const JSON_OUT = jsonAt >= 0 ? args[jsonAt + 1] : null
const TRIM = args.includes('--trim')
const [truthFile, ...variants] = args.filter((a, i) => !a.startsWith('--') && !(i > 0 && args[i - 1] === '--json'))
if (!truthFile || !variants.length) {
  console.error('usage: score-rereads.mjs <truth.json> <label>=<glimpse.jsonl> ... [--json out.json] [--trim]')
  process.exit(1)
}

const BEFORE = 0.5
const AFTER = 1
const DEDUPE = 0.35
const EDGE_TRIM = 0.6
const WINDOW = 4

const truth = JSON.parse(readFileSync(truthFile, 'utf8'))
const songs = new Map(loadSongs(truth.library ?? undefined).map((s) => [s.id, s]))

/** Every key a re-read heard, with the word's start and the re-read's end; a repeat within DEDUPE of the same key is dropped. */
const heardOf = (file) => {
  const reads = readFileSync(file, 'utf8')
    .split(/\r?\n/)
    .filter(Boolean)
    .map((l) => JSON.parse(l))
    .filter((r) => r.k === 'glimpse')
    .sort((a, b) => a.to - b.to)
  const raw = []
  for (const g of reads)
    for (const [text, at] of g.words) {
      if (TRIM && (at < g.to - WINDOW + EDGE_TRIM || at > g.to - EDGE_TRIM)) continue
      for (const key of lyricKeys(text)) raw.push({ key, at, to: g.to })
    }
  // One occurrence per sung word: the first re-read to hear it (by `to`) gives its time of arrival.
  raw.sort((a, b) => a.at - b.at)
  const kept = []
  for (const w of raw) {
    let same = null
    for (let i = kept.length - 1; i >= 0 && w.at - kept[i].at <= DEDUPE; i -= 1)
      if (kept[i].key === w.key) {
        same = kept[i]
        break
      }
    if (same) {
      same.to = Math.min(same.to, w.to)
      continue
    }
    kept.push({ ...w })
  }
  return { reads, heard: kept }
}

/** How many of `keys` (a multiset) the heard occurrences hold. */
const matchCount = (keys, occ) => {
  const want = new Map()
  for (const k of keys) want.set(k, (want.get(k) ?? 0) + 1)
  let n = 0
  for (const o of occ) {
    const left = want.get(o.key) ?? 0
    if (left > 0) {
      want.set(o.key, left - 1)
      n += 1
    }
  }
  return n
}

const median = (xs) => {
  if (!xs.length) return null
  const s = [...xs].sort((a, b) => a - b)
  return s.length % 2 ? s[s.length >> 1] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2
}
const r2 = (x) => (x === null ? null : Math.round(x * 100) / 100)

const scoreVariant = (label, file) => {
  const { heard } = heardOf(file)
  const perSong = []
  for (const song of truth.songs) {
    const lib = songs.get(song.itemId)
    const lines = []
    for (const l of song.lines) {
      const line = lib.lines.find((x) => x.slide === l.slide && x.line === l.line)
      const keys = line.keys
      const occ = heard.filter((o) => o.at >= l.from - BEFORE && o.at <= l.to + AFTER)
      const matched = matchCount(keys, occ)
      // When the re-reads together first held half the line's keys: walk the occurrences by arrival.
      const half = Math.ceil(keys.length / 2)
      let halfAt = null
      let firstAt = null
      const byArrival = [...occ].sort((a, b) => a.to - b.to)
      for (let i = 0; i < byArrival.length; i += 1) {
        const n = matchCount(keys, byArrival.slice(0, i + 1))
        if (n >= 1 && firstAt === null) firstAt = byArrival[i].to
        if (n >= half) {
          halfAt = byArrival[i].to
          break
        }
      }
      lines.push({ slide: l.slide, line: l.line, from: l.from, to: l.to, keys: keys.length, matched, halfAt, firstAt, text: line.text })
    }
    // The stretch: everything heard from the first truth line to the last, lined up with the song.
    const from = Math.min(...song.lines.map((l) => l.from)) - BEFORE
    const to = Math.max(...song.lines.map((l) => l.to)) + AFTER
    const obs = heard.filter((o) => o.at >= from && o.at <= to)
    const aligned = alignToSong(lib, obs)
    const sung = linesSung(lib, obs, aligned)
    const keyedLines = lib.lines
    const found = sung
      .map((s) => ({ li: s.li, at: s.heardFrom, matched: s.matched.size, keys: keyedLines[s.li].keys.length, slide: keyedLines[s.li].slide, line: keyedLines[s.li].line }))
      .filter((s) => s.keys > 0 && s.matched >= Math.ceil(s.keys / 2))
    // The truth's own rule on top: two of the line's keys, or all of a short one.
    const strict = found.filter((f) => f.matched >= 2 || (f.keys <= 2 && f.matched === f.keys))
    perSong.push({ name: song.name, lines, stretch: { from: r2(from), to: r2(to), found: found.length, strict: strict.length, distinct: new Set(found.map((f) => `${f.slide}.${f.line}`)).size, list: found } })
  }
  return { label, file, perSong }
}

const summarise = (lines) => {
  const keys = lines.reduce((n, l) => n + l.keys, 0)
  const matched = lines.reduce((n, l) => n + l.matched, 0)
  const lags = lines.filter((l) => l.halfAt !== null).map((l) => l.halfAt - l.to)
  return {
    lines: lines.length,
    keys,
    matched,
    keyShare: r2(matched / keys),
    meanLineShare: r2(lines.reduce((n, l) => n + l.matched / l.keys, 0) / lines.length),
    none: lines.filter((l) => l.matched === 0).length,
    half: lines.filter((l) => l.matched >= Math.ceil(l.keys / 2)).length,
    halfLagMedian: r2(median(lags))
  }
}

const results = variants.map((v) => {
  const at = v.indexOf('=')
  return scoreVariant(v.slice(0, at), v.slice(at + 1))
})

const table = []
for (const r of results) {
  const all = r.perSong.flatMap((s) => s.lines)
  const row = {
    label: r.label,
    total: { ...summarise(all), stretchFound: r.perSong.reduce((n, s) => n + s.stretch.found, 0), stretchStrict: r.perSong.reduce((n, s) => n + s.stretch.strict, 0) },
    songs: {}
  }
  for (const s of r.perSong) row.songs[s.name] = { ...summarise(s.lines), stretchFound: s.stretch.found, stretchStrict: s.stretch.strict, stretchDistinct: s.stretch.distinct }
  table.push(row)
}

const fmt = (s) =>
  `keys ${s.matched}/${s.keys} (${Math.round((s.matched / s.keys) * 100)}%)  mean line ${Math.round(s.meanLineShare * 100)}%  half+ ${s.half}/${s.lines}  none ${s.none}  stretch lines ${s.stretchFound} (strict ${s.stretchStrict})${s.halfLagMedian !== null ? `  half-heard lag ${s.halfLagMedian} s` : ''}`
for (const row of table) {
  console.log(`\n== ${row.label}`)
  console.log(`  TOTAL  ${fmt(row.total)}`)
  for (const [name, s] of Object.entries(row.songs)) console.log(`  ${name.padEnd(24)} ${fmt(s)}`)
}

// Line by line, side by side.
if (results.length > 1) {
  console.log('\nline-by-line matched keys (' + results.map((r) => r.label).join(' / ') + ')')
  results[0].perSong.forEach((s, si) => {
    console.log(`  ${s.name}`)
    s.lines.forEach((l, li) => {
      const cells = results.map((r) => `${r.perSong[si].lines[li].matched}`).join(' / ')
      console.log(`    ${String(l.from).padStart(7)}  s${l.slide}.${l.line} ${String(l.keys).padStart(2)} keys: ${cells.padEnd(14)} ${l.text}`)
    })
  })
}

/*
 * The union of what the variants scored together found (strict stretch lines): the same words within
 * UNION_SECONDS are one sung line, whichever copy of a repeated slide the alignment chose. Each variant's
 * share of the union does not favour the audio the truth was found from.
 */
const UNION_SECONDS = 2
const union = {}
results[0].perSong.forEach((s, si) => {
  const lib = songs.get(truth.songs[si].itemId)
  const words = (li) => lib.lines[li].keys.join(' ')
  const clusters = []
  results.forEach((r, ri) => {
    for (const f of r.perSong[si].stretch.list) {
      if (!(f.matched >= 2 || (f.keys <= 2 && f.matched === f.keys))) continue
      const w = words(f.li)
      // A variant's own two lines are never one ("I will never look back" twice in 1.7 s).
      let c = clusters.find((x) => x.words === w && Math.abs(x.at - f.at) <= UNION_SECONDS && !x.by.has(ri))
      if (!c) clusters.push((c = { words: w, at: f.at, by: new Set() }))
      c.by.add(ri)
    }
  })
  union[s.name] = { lines: clusters.length, byVariant: Object.fromEntries(results.map((r, ri) => [r.label, clusters.filter((c) => c.by.has(ri)).length])) }
})
union.TOTAL = {
  lines: Object.values(union).reduce((n, u) => n + u.lines, 0),
  byVariant: Object.fromEntries(results.map((r) => [r.label, Object.values(union).reduce((n, u) => n + u.byVariant[r.label], 0)]))
}
console.log(`\nunion of strict stretch lines (same words within ${UNION_SECONDS} s), found by each`)
for (const [name, u] of Object.entries(union)) console.log(`  ${name.padEnd(24)} ${u.lines} lines: ${results.map((r) => `${r.label} ${u.byVariant[r.label]}`).join(', ')}`)

if (JSON_OUT) writeFileSync(JSON_OUT, JSON.stringify({ truth: truthFile, trim: TRIM, table, union, results }, null, 1))

/**
 * How common each word is in church speech, for the presentation follower.
 *
 * A slide is recognised by the words on it that are being said, and some words
 * are said all morning whatever is on the screens: "God" is in half of all
 * thirty-second stretches of the recorded services, "church" in one in eight,
 * "please" in one in fourteen. A two-word announcement slide, "That We May
 * Please God", was fully covered by a greeting. This measures, over every
 * recorded service's heard lines (the newest run of each), the share of
 * thirty-second stretches each word turns up in, with the follower's own word
 * handling, and writes the ones that turn up in at least one in two hundred.
 *
 *   npx vite-node --config vitest.config.ts tests/asr/speech-words.mjs
 */
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { speechToken } from '../../src/main/services/director/deck'

const RUNS = '.cache/runs'
const OUT = 'src/main/services/director/speech-words.json'
const WINDOW_S = 30
const FLOOR = 0.005

const newest = new Map()
for (const dir of [RUNS, join(RUNS, 'old')]) {
  for (const name of readdirSync(dir)) {
    const m = /^suite-(s\d+)[^/]*\.json$/.exec(name)
    if (!m) continue
    const path = join(dir, name)
    const at = statSync(path).mtimeMs
    if (!newest.has(m[1]) || newest.get(m[1]).at < at) newest.set(m[1], { path, at })
  }
}

const seen = new Map()
let windows = 0
for (const [id, { path }] of [...newest.entries()].sort()) {
  const heard = JSON.parse(readFileSync(path, 'utf8')).heard ?? []
  const byWindow = new Map()
  for (const line of heard) {
    const w = Math.floor(line.t / WINDOW_S)
    const set = byWindow.get(w) ?? new Set()
    for (const raw of line.text.split(/\s+/)) {
      const token = speechToken(raw)
      if (token) set.add(token)
    }
    byWindow.set(w, set)
  }
  for (const set of byWindow.values()) {
    windows += 1
    for (const token of set) seen.set(token, (seen.get(token) ?? 0) + 1)
  }
  console.log(id, heard.length, 'lines,', byWindow.size, 'windows')
}

const share = Object.fromEntries(
  [...seen.entries()]
    .map(([token, n]) => [token, n / windows])
    .filter(([, p]) => p >= FLOOR)
    .sort((a, b) => b[1] - a[1])
    .map(([token, p]) => [token, Number(p.toFixed(4))])
)
writeFileSync(
  OUT,
  `${JSON.stringify({ services: newest.size, windows, windowSeconds: WINDOW_S, share }, null, 1)}\n`
)
console.log(`${Object.keys(share).length} words in at least ${FLOOR * 100}% of ${windows} windows from ${newest.size} services -> ${OUT}`)

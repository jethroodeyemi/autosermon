/**
 * Why the deck follower moved, or did not, over a stretch of a replay.
 *
 * Plays the words a deck-pass.test.ts run handed the director (its follow
 * log's line rows) into a DeckFollower of its own, as followDeck in
 * director/index.ts does — each paragraph's new and revised words, requests first —
 * and prints, for every hearing inside the window, the slides its words
 * scored on, against the moves the director made. Where the screens took the
 * deck elsewhere (the operator, a verse) the follower is put there, as the
 * director's sync does.
 *
 *   npx vite-node --config vitest.config.ts tests/asr/deck-explain.mts -- --follow <follow.jsonl> --deck <item.json>
 *     [--clip <s>] [--from <s>] [--until <s>] [--all] [--chunks]
 */
import { readFileSync } from 'node:fs'
import { DeckFollower } from '../../src/main/services/director/deck'

const args = process.argv.slice(2).filter((a) => a !== '--')
const one = (flag: string): string | undefined => {
  const i = args.indexOf(flag)
  return i >= 0 ? args[i + 1] : undefined
}
const followFile = one('--follow')!
const deckFile = one('--deck')!
const clip = Number(one('--clip') ?? 0)
const from = Number(one('--from') ?? 0)
const until = Number(one('--until') ?? Infinity)
const all = args.includes('--all')
// --chunks: each hearing's words in full, as [minute, second, words] rows for a unit test.
const chunks = args.includes('--chunks')

const item = JSON.parse(readFileSync(deckFile, 'utf8'))
const rows = readFileSync(followFile, 'utf8')
  .split('\n')
  .filter(Boolean)
  .map((l) => JSON.parse(l))
const startWall = rows.find((r) => r.k === 'start')?.wall ?? 0
const when = (r: { at: number; wall?: number }): number => clip + (typeof r.wall === 'number' ? (r.wall - startWall) / 1000 : r.at / 1000)
const clock = (s: number): string => `${Math.floor(Math.round(s) / 60)}:${String(Math.round(s) % 60).padStart(2, '0')}`

const deck = new DeckFollower(item, { inOrder: true })
let up: number | null = null
for (const r of rows) {
  if (r.k === 'program') {
    // What the screens hold, as the director's sync reads it.
    up = r.type === 'slide' && r.name === item.name ? r.slide : null
    if (up !== null && up !== deck.slide) deck.sync(up, r.at)
    continue
  }
  if (r.k === 'deck') {
    const t = when(r)
    if (t >= from && t <= until) console.log(`${clock(t)} DIRECTOR -> ${r.slide + 1} (${r.why})`)
    if (deck.slide !== r.slide) deck.moved(r.slide, r.at)
    continue
  }
  if (r.k !== 'line') continue
  const t = when(r)
  const inside = t >= from && t <= until
  for (const move of deck.requests(r.id, r.text)) {
    if (inside) console.log(`${clock(t)} asked -> ${move.to + 1} (${move.why}): "${r.text.slice(-80)}"`)
  }
  const fresh = deck.fresh(r.id, r.text)
  if (!fresh) continue
  let table = ''
  const on = deck.slide
  const move = deck.hear(fresh, r.at, (scores) => {
    const ranked = [...scores].filter((s) => (s.hits ?? 0) > 0).sort((a, b) => (b.hits ?? 0) - (a.hits ?? 0)).slice(0, 4)
    const of = (i: number | null): string => {
      const s = i === null ? undefined : scores.find((x) => x.i === i)
      return s ? `${(s.hits ?? 0).toFixed(1)}/${s.pairs ?? 0}` : '-'
    }
    const next = on === null ? 0 : on + 1
    table = `here ${of(on)} next ${of(next)} | ` + ranked.map((s) => `${s.i + 1}:${(s.hits ?? 0).toFixed(1)}/${s.pairs ?? 0}`).join(' ')
  })
  if (inside && chunks) console.log(`      [${Math.floor(Math.round(t) / 60)}, ${Math.round(t) % 60}, ${JSON.stringify(fresh).replace(/'/g, "\\'").replace(/^"|"$/g, "'")}],`)
  else if (inside && (all || move || table)) {
    console.log(`${clock(t)} on ${deck.slide === null ? '-' : (move ? '' : '') + ((deck.slide ?? 0) + 1)} heard "${fresh.slice(0, 90)}" | ${table}${move ? `  => ${move.to + 1}` : ''}`)
  }
}

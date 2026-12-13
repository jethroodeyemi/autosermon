/**
 * Which of the operator's slide changes listening could have reached in time.
 *
 * For every change the livestream shows, the first moment the new slide's own
 * words were being said — as much of them, in the last ten seconds, as the
 * follower needs to go on to a next slide (deck.ts NEXT_EVIDENCE, NEXT_PAIRS)
 * — against when the operator made the change and when the app did. A change
 * made before anything on the new slide was said was the operator reading
 * ahead: no follower of the words can be on time for it, and how late the app
 * was after the words is the part that can be worked on.
 *
 *   npx vite-node --config vitest.config.ts tests/asr/deck-reach.mts -- --tag <run tag> [--items deck] [--only id,id]
 *
 * Words are heard as followDeck in director/index.ts hears them (deck.ts
 * `fresh`), from the run's own follow log.
 */
import { readFileSync } from 'node:fs'
import { DeckFollower, speechToken } from '../../src/main/services/director/deck'

const args = process.argv.slice(2).filter((a) => a !== '--')
const one = (flag: string): string | undefined => {
  const i = args.indexOf(flag)
  return i >= 0 ? args[i + 1] : undefined
}
const tag = one('--tag') ?? 'b0'
const items = one('--items') ?? 'deck'
const only = one('--only')?.split(',')
const ROOT = '.cache/campaign/deck'
const LATELY_S = 10
const NEXT_EVIDENCE = 1.5
const NEXT_PAIRS = 1
/** Within this of the operator, a move is on time (deck-ruler.mjs counts 2 s as on time). */
const ON_TIME_S = 2

type Run = { id: string; clip: number; from: number; until: number }
const runs = (JSON.parse(readFileSync(`${ROOT}/runs.json`, 'utf8')) as Run[]).filter((r) => !only || only.includes(r.id))
const clock = (s: number): string => `${Math.floor(Math.round(s) / 60)}:${String(Math.round(s) % 60).padStart(2, '0')}`

const totals = { changes: 0, anticipated: 0, unsaid: 0, reachable: 0, onTime: 0, lagSum: 0, lagN: 0 }
for (const r of runs) {
  const item = JSON.parse(readFileSync(`${ROOT}/${r.id}/${items}/item.json`, 'utf8'))
  const truth = JSON.parse(readFileSync(`${ROOT}/${r.id}/truth.json`, 'utf8')) as { screens: Array<{ at: number; until: number; slide: number }> }
  const rows = readFileSync(`${ROOT}/${r.id}/follow-${tag}.jsonl`, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((l) => JSON.parse(l))
  const startWall = rows.find((x) => x.k === 'start')?.wall ?? null
  const when = (x: { at: number; wall?: number }): number =>
    r.clip + (startWall !== null && typeof x.wall === 'number' ? (x.wall - startWall) / 1000 : x.at / 1000)
  const deck = new DeckFollower(item, { inOrder: true })
  // Each hearing's new words, as the app heard them.
  const heard: Array<{ t: number; words: string[] }> = []
  for (const x of rows) {
    if (x.k !== 'line') continue
    const fresh = deck.fresh(x.id, x.text)
    if (fresh) heard.push({ t: when(x), words: fresh.split(/\s+/).map(speechToken).filter(Boolean) })
  }
  const moves = rows.filter((x) => x.k === 'deck').map((x) => ({ t: r.clip + x.at / 1000, slide: x.slide as number, why: x.why as string }))
  const score = (i: number, words: string[]): { words: number; pairs: number } => {
    const pairs = new Set<string>()
    for (let k = 1; k < words.length; k += 1) pairs.add(`${words[k - 1]} ${words[k]}`)
    return (deck as unknown as { score: (i: number, s: Set<string>, p: Set<string>) => { words: number; pairs: number } }).score(i, new Set(words), pairs)
  }
  const screens = truth.screens.filter((s) => s.at >= r.from && s.at <= r.until)
  console.log(`${r.id} ${item.name}`)
  let before: { at: number; slide: number } | null = null
  for (const s of screens) {
    if (before && s.slide === before.slide) {
      before = s
      continue
    }
    const prevAt = before?.at ?? r.from
    before = s
    if (s.at <= r.from) continue
    totals.changes += 1
    // The first moment, after the slide before went up, that this slide's words were being said.
    let saidAt: number | null = null
    for (const h of heard) {
      if (h.t < prevAt || h.t > s.at + 90) continue
      const lately = heard.filter((g) => g.t > h.t - LATELY_S && g.t <= h.t && g.t >= prevAt).flatMap((g) => g.words)
      const got = score(s.slide, lately)
      if (got.words >= NEXT_EVIDENCE && got.pairs >= NEXT_PAIRS) {
        saidAt = h.t
        break
      }
    }
    const app = moves.find((m) => m.slide === s.slide && m.t > prevAt - 1.5 && m.t <= s.at + 90)
    const appAt = app ? app.t : null
    let verdict: string
    if (saidAt === null) {
      totals.unsaid += 1
      verdict = 'its words never said (picture, or not preached)'
    } else if (saidAt > s.at + ON_TIME_S) {
      totals.anticipated += 1
      verdict = `operator ahead of the words by ${Math.round(saidAt - s.at)} s`
    } else {
      totals.reachable += 1
      const lag = appAt === null ? null : Math.max(0, appAt - Math.max(s.at, saidAt))
      if (appAt !== null && appAt <= s.at + ON_TIME_S && appAt >= s.at - ON_TIME_S) totals.onTime += 1
      if (lag !== null) {
        totals.lagSum += lag
        totals.lagN += 1
      }
      verdict = `words ${Math.round(s.at - saidAt)} s before the operator`
    }
    const appText = appAt === null ? 'app never' : `app ${appAt - s.at >= 0 ? '+' : ''}${Math.round(appAt - s.at)} s (${app!.why})`
    console.log(`  ${clock(s.at)} slide ${s.slide + 1}: ${verdict}; ${appText}`)
  }
}
console.log(
  `changes ${totals.changes}: words said in time ${totals.reachable} (app on time ${totals.onTime}, mean lag after the words ${(totals.lagSum / Math.max(1, totals.lagN)).toFixed(1)} s), operator ahead of the words ${totals.anticipated}, words never said ${totals.unsaid}`
)

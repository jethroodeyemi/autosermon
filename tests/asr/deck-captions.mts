/**
 * A rough check of deck.ts on a service whose audio could not be had: the
 * video's own captions as the words, fed to the follower as the director feeds
 * it (each paragraph's requests, then its fresh words), from the operator
 * putting the deck up. A follow log deck-ruler.mjs can score.
 *
 * Not the ruler. No engine, no detector (so no verse moves), no director gates:
 * the captions' timing and punctuation are not the engine's. Use it only to
 * compare two versions of deck.ts on services nothing was tuned on.
 *
 *   npx vite-node --config tests/asr/deck-frozen.config.ts tests/asr/deck-captions.mts -- \
 *     --id <video id> --deck-ts <path to deck.ts> --tag <name> --operator <slide@seconds> [--until <seconds>]
 *
 * Reads .cache/campaign/deck/captions/<id>.en.srt, <id>/deck/item.json and
 * <id>/truth.json; writes <id>/follow-cap-<tag>.jsonl.
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { ServiceItem } from '../../src/shared/types'

const args = process.argv.slice(2)
const one = (flag: string): string | undefined => {
  const i = args.indexOf(flag)
  return i >= 0 ? args[i + 1] : undefined
}
const id = one('--id')
const deckTs = one('--deck-ts')
const tag = one('--tag') ?? 'run'
const operator = one('--operator')
if (!id || !deckTs || !operator) {
  console.error('usage: deck-captions.mts --id <id> --deck-ts <deck.ts> --tag <name> --operator <slide@seconds> [--until <s>]')
  process.exit(1)
}
const ROOT = '.cache/campaign/deck'
const { DeckFollower } = (await import(pathToFileURL(resolve(deckTs)).href)) as typeof import('../../src/main/services/director/deck')

const item = JSON.parse(readFileSync(`${ROOT}/${id}/deck/item.json`, 'utf8')) as ServiceItem
const truth = JSON.parse(readFileSync(`${ROOT}/${id}/truth.json`, 'utf8')) as { deck: string; to: number }
const until = Number(one('--until') ?? truth.to)
const [startSlide, startAt] = operator.split('@').map(Number) as [number, number]

const clock = (s: string): number => {
  const [h, m, rest] = s.split(':')
  return Number(h) * 3600 + Number(m) * 60 + Number(rest!.replace(',', '.'))
}
// Each cue: when it was said, by its end, and its words without the captioner's [music].
const cues = readFileSync(`${ROOT}/captions/${id}.en.srt`, 'utf8')
  .split(/\r?\n\r?\n/)
  .map((block) => {
    const lines = block.split(/\r?\n/).filter(Boolean)
    const time = lines.find((l) => l.includes(' --> '))
    if (!time) return null
    const text = lines
      .slice(lines.indexOf(time) + 1)
      .join(' ')
      .replace(/\[[^\]]*\]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
    return text ? { at: clock(time.split(' --> ')[1]!), text } : null
  })
  .filter((c): c is { at: number; text: string } => c !== null)
  .filter((c) => c.at >= startAt && c.at <= until)

const rows: object[] = []
const deck = new DeckFollower(item)
const show = (slide: number, at: number, why: string | null): void => {
  deck.moved(slide, at * 1000)
  if (why) rows.push({ k: 'deck', at: at * 1000, slide, why })
  else rows.push({ k: 'operator', at: at * 1000, slide })
  rows.push({ k: 'program', at: at * 1000, type: 'slide', name: truth.deck, slide })
}
show(startSlide, startAt, null)

// A paragraph runs to the end of a sentence, or fifteen seconds, as the engine's do near enough.
let paragraph = { id: 'p0', text: '', from: startAt }
let n = 0
for (const cue of cues) {
  if (paragraph.text && cue.at - paragraph.from > 15) paragraph = { id: `p${++n}`, text: '', from: cue.at }
  paragraph.text = `${paragraph.text} ${cue.text}`.trim()
  rows.push({ k: 'line', at: cue.at * 1000, id: paragraph.id, final: true, text: paragraph.text })
  for (const move of deck.requests(paragraph.id, paragraph.text)) show(move.to, cue.at, move.why)
  const move = deck.hear(cue.text, cue.at * 1000)
  if (move) show(move.to, cue.at, move.why)
  if (/[.!?]$/.test(cue.text)) paragraph = { id: `p${++n}`, text: '', from: cue.at }
}

const out = `${ROOT}/${id}/follow-cap-${tag}.jsonl`
writeFileSync(out, rows.map((r) => JSON.stringify(r)).join('\n') + '\n')
console.log(`${rows.filter((r) => (r as { k: string }).k === 'deck').length} moves over ${cues.length} cues -> ${out}`)

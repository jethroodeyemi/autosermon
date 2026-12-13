/**
 * The 27 Sep sermon and announcements (tests/unit/fixtures/deck-2026-09-27.json)
 * followed with deck.ts as it is, each move against when the livestream showed
 * that slide: the unit test's measure, printed, to compare variants.
 *
 *   npx vite-node --config vitest.config.ts tests/asr/deck-0927.mts
 */
import { readFileSync } from 'node:fs'
import { textSlide } from '../../src/shared/defaults'
import type { ServiceItem } from '../../src/shared/types'
import { DeckFollower } from '../../src/main/services/director/deck'

type Fixture = { slides: Array<{ title: string; text: string }>; lines: Array<{ at: string; text: string }> }
const DAY = JSON.parse(readFileSync('tests/unit/fixtures/deck-2026-09-27.json', 'utf8')) as { announcements: Fixture; sermon: Fixture }
const seconds = (clock: string): number => {
  const [h, m, s] = clock.split(':').map(Number)
  return h! * 3600 + m! * 60 + s!
}
const itemOf = (f: Fixture): ServiceItem => ({
  id: 'deck', kind: 'presentation', name: 'deck', color: '#d97706',
  slides: f.slides.map((s) => textSlide(s.text, { title: s.title, notes: s.text })), tags: [], createdAt: 0, updatedAt: 0
})
const follow = (f: Fixture, inOrder: boolean) => {
  const deck = new DeckFollower(itemOf(f), { inOrder })
  const moves: Array<{ slide: number; at: number; why: string }> = []
  f.lines.forEach((line, n) => {
    const at = seconds(line.at) * 1000
    for (const move of deck.requests(`line-${n}`, line.text)) {
      deck.moved(move.to, at)
      moves.push({ slide: move.to + 1, at: at / 1000, why: move.why })
    }
    const move = deck.hear(line.text, at)
    if (move) {
      deck.moved(move.to, at)
      moves.push({ slide: move.to + 1, at: at / 1000, why: move.why })
    }
  })
  return moves
}
const sermonTruth: Array<[number, string]> = [
  [2, '11:13:41'], [3, '11:14:37'], [4, '11:15:37'], [5, '11:18:51'], [6, '11:23:23'], [7, '11:27:45'],
  [8, '11:34:45'], [9, '11:38:57'], [10, '11:45:01'], [11, '11:50:41'], [12, '11:51:09'], [13, '11:52:57']
]
const clock = (s: number): string => new Date(s * 1000).toISOString().slice(11, 19)
const moves = follow(DAY.sermon, true)
console.log('sermon moves:', moves.map((m) => `${m.slide}@${clock(m.at)}(${m.why})`).join(' '))
let late = 0
for (const [slide, at] of sermonTruth) {
  const move = moves.find((m) => m.slide === slide)
  const off = move ? move.at - seconds(at) : null
  if (off === null || Math.abs(off) > 15) late += 1
  console.log(`  slide ${slide} shown ${at}: app ${move ? clock(move.at) : 'never'} (${off === null ? '-' : off > 0 ? `+${off}` : off} s)`)
}
console.log(`sermon: ${late} of ${sermonTruth.length} beyond 15 s`)
const ann = follow(DAY.announcements, false)
console.log('announcements moves:', ann.map((m) => `${m.slide}@${clock(m.at)}`).join(' '))

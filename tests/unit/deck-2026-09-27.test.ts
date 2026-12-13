/**
 * The presentation follower against a real Sunday: 27 Sep 2026.
 *
 * The decks are the ones the app imports — the Announcements presentation from
 * the church's ProPresenter library, flyers read by OCR, and the sermon's
 * PowerPoint, fifteen pictures of text read by OCR — and the words are what
 * the app heard in the room, settled, at the times it heard them.
 *
 * The truth is the livestream. The operator's screens are in it: the
 * announcements as a lower third, the sermon slides full screen whenever the
 * producer cut to them. Frames every two seconds were matched to the slides —
 * the sermon's by picture, the announcements' by OCR — and put on the room's
 * clock by the announcer's "our year of abundance" (1244 s into the video,
 * 10:31:56 in the room): the room's clock is the video's plus 10:11:15.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { textSlide } from '../../src/shared/defaults'
import type { ServiceItem } from '../../src/shared/types'
import { DeckFollower } from '../../src/main/services/director/deck'

interface Fixture {
  slides: Array<{ title: string; text: string }>
  lines: Array<{ at: string; text: string }>
}
const DAY = JSON.parse(readFileSync(join(__dirname, 'fixtures', 'deck-2026-09-27.json'), 'utf8')) as {
  announcements: Fixture
  sermon: Fixture
}

const seconds = (clock: string): number => {
  const [h, m, s] = clock.split(':').map(Number)
  return h! * 3600 + m! * 60 + s!
}

const itemOf = (fixture: Fixture): ServiceItem => ({
  id: 'deck',
  kind: 'presentation',
  name: 'deck',
  color: '#d97706',
  slides: fixture.slides.map((s) => textSlide(s.text, { title: s.title, notes: s.text })),
  tags: [],
  createdAt: 0,
  updatedAt: 0
})

/** Every move the follower makes over the day's words: slide number (from 1) and the second it made it. */
const follow = (fixture: Fixture, inOrder: boolean): Array<{ slide: number; at: number; why: string }> => {
  const deck = new DeckFollower(itemOf(fixture), { inOrder })
  const moves: Array<{ slide: number; at: number; why: string }> = []
  fixture.lines.forEach((line, n) => {
    const at = seconds(line.at) * 1000
    const id = `line-${n}`
    for (const move of deck.requests(id, line.text)) {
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

/** When the livestream first showed each slide, on the room's clock. */
const shown = (list: Array<[number, string]>): Map<number, number> => new Map(list.map(([slide, at]) => [slide, seconds(at)]))

describe('the announcements, taken in the order the announcer chose', () => {
  const truth = shown([
    [1, '10:31:51'],
    [4, '10:31:55'],
    [2, '10:31:59'],
    [3, '10:32:05'],
    [5, '10:32:09'],
    [6, '10:32:23'],
    [7, '10:32:43'],
    [8, '10:33:23'],
    [19, '10:36:17'],
    [22, '10:36:35'],
    [24, '10:36:51']
  ])
  const moves = follow(DAY.announcements, false)

  it('puts up only slides the operator put up', () => {
    for (const move of moves) expect(truth.has(move.slide), `slide ${move.slide} was never shown`).toBe(true)
  })

  it('reaches eight of them, each within twenty seconds of the operator', () => {
    expect(moves.map((m) => m.slide)).toEqual([4, 3, 5, 6, 7, 8, 19, 22])
    for (const move of moves) {
      expect(Math.abs(move.at - truth.get(move.slide)!), `slide ${move.slide}`).toBeLessThanOrEqual(20)
    }
  })
})

describe('the sermon, preached through in order', () => {
  // Only the slides the producer cut to full screen can be timed from the video.
  const truth = shown([
    [2, '11:13:41'],
    [3, '11:14:37'],
    [4, '11:15:37'],
    [5, '11:18:51'],
    [6, '11:23:23'],
    [7, '11:27:45'],
    [8, '11:34:45'],
    [9, '11:38:57'],
    [10, '11:45:01'],
    [11, '11:50:41'],
    [12, '11:51:09'],
    [13, '11:52:57']
  ])
  const moves = follow(DAY.sermon, true)

  it('walks the deck in order, never leaping ahead', () => {
    const order = moves.map((m) => m.slide)
    for (let i = 1; i < order.length; i += 1) {
      const step = order[i]! - order[i - 1]!
      expect(step === 1 || (step === -1 && moves[i]!.why === 'back'), `from ${order[i - 1]} to ${order[i]}`).toBe(true)
    }
  })

  /*
   * The producer's first cut to a slide is the latest the operator can have
   * put it up, the camera being on the preacher before: a move after the cut
   * is late by that much, and one before it is early by no more. Slide 13 goes
   * up 18 s before its cut, as its story begins: "As we close today, another
   * story. A pastor was driving…"
   */
  it('puts each slide up when the operator did: ten within fifteen seconds of the cut, none later than forty', () => {
    const late: number[] = []
    for (const [slide, at] of truth) {
      const move = moves.find((m) => m.slide === slide)
      expect(move, `slide ${slide} never went up`).toBeDefined()
      const off = move!.at - at
      expect(off, `slide ${slide}`).toBeLessThanOrEqual(40)
      expect(off, `slide ${slide}`).toBeGreaterThanOrEqual(-20)
      if (off > 15) late.push(slide)
    }
    expect(late.length, `late: ${late.join(', ')}`).toBeLessThanOrEqual(2)
  })

  it('goes to a point when the preacher gives its number', () => {
    expect(moves.filter((m) => m.why === 'point').map((m) => m.slide)).toEqual([5, 6, 8, 9])
  })
})

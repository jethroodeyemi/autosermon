/**
 * Going on when the preacher turns to the next point aloud and preaches it in
 * other words than the slide's (deck.ts, TURN): recorded services, their decks
 * as the importer gives them, the words as the recogniser heard them, and what
 * those words mean as the app's own model and runtime work it out
 * (fixtures/deck-turns.json; director/meaning.ts).
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { textSlide } from '../../src/shared/defaults'
import type { ServiceItem } from '../../src/shared/types'
import { DeckFollower, type DeckMeaning } from '../../src/main/services/director/deck'

interface Case {
  imported: boolean
  slides: Array<{ title: string; notes: string; text: string }>
  /** The slide up as the words begin, from 0. */
  start: number
  /** Paragraphs as they arrived, each as it read then, ms from the first. */
  lines: Array<{ id: string; at: number; text: string }>
  /** The slide turned to (from 0), when its point began to be preached and when the words showed it. */
  turn: { slide: number; early: number; at: number }
  /** The headings of the slide up and of the next, as the follower weighs them. */
  heads: { up: string; next: string }
  /** The words end before the next slide is preached: a turn heard in them is to something else. */
  hold?: boolean
}

const FIXTURE = JSON.parse(readFileSync(join(__dirname, 'fixtures', 'deck-turns.json'), 'utf8')) as {
  cases: Record<string, Case>
  meanings: Record<string, string>
}

const meanings = new Map(
  Object.entries(FIXTURE.meanings).map(([text, b64]) => {
    const bytes = Buffer.from(b64, 'base64')
    return [text, new Float32Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength))]
  })
)

/** Every meaning known at once: the app's thread has it a few tens of milliseconds later. */
const KNOWN: DeckMeaning = { prepare: () => undefined, of: (text) => meanings.get(text) }

/** Whatever is said meaning the next slide's heading exactly: the turn alone. */
const turnAlone = (c: Case): DeckMeaning => ({
  prepare: () => undefined,
  of: (text) => meanings.get(text === c.heads.up ? c.heads.up : c.heads.next)
})

const itemOf = (c: Case): ServiceItem => ({
  id: 'deck',
  kind: 'presentation',
  name: 'deck',
  color: '#d97706',
  slides: c.slides.map((s) => textSlide(s.text, { title: s.title || undefined, notes: s.notes || undefined })),
  tags: c.imported ? ['powerpoint'] : [],
  createdAt: 0,
  updatedAt: 0
})

/** The moves the follower makes over the case's words, each one taken: slide (from 0) and ms. */
const follow = (c: Case, meaning?: DeckMeaning): Array<{ to: number; at: number }> => {
  const deck = new DeckFollower(itemOf(c), { inOrder: true, meaning })
  // The slide before the turn has been up a while.
  deck.sync(c.start, -60_000)
  const moves: Array<{ to: number; at: number }> = []
  for (const line of c.lines) {
    const fresh = deck.fresh(line.id, line.text)
    if (!fresh) continue
    const move = deck.hear(fresh, line.at)
    if (!move) continue
    moves.push({ to: move.to, at: line.at })
    deck.moved(move.to, line.at, move.why)
  }
  return moves
}

/** When the follower first went to the turned-to slide, or null. */
const reached = (c: Case, meaning?: DeckMeaning): number | null => follow(c, meaning).find((m) => m.to === c.turn.slide)?.at ?? null

/**
 * The case's words with each meaning worked out `delay` ms after it is asked
 * for, as the app's thread does it: when `meant` took the deck to the slide
 * turned to, or null.
 */
const meantAfter = (c: Case, delay: number): number | null => {
  let ready = false
  let asked = false
  const later: DeckMeaning = {
    prepare: () => undefined,
    of: (text) => {
      if (ready) return meanings.get(text)
      asked = true
      return undefined
    }
  }
  const deck = new DeckFollower(itemOf(c), { inOrder: true, meaning: later })
  deck.sync(c.start, -60_000)
  for (const line of c.lines) {
    const fresh = deck.fresh(line.id, line.text)
    if (!fresh) continue
    asked = false
    const move = deck.hear(fresh, line.at)
    if (move) {
      deck.moved(move.to, line.at, move.why)
      continue
    }
    if (!asked) continue
    ready = true
    const meant = deck.meant(line.at + delay)
    ready = false
    if (meant?.to === c.turn.slide) return line.at + delay
    if (meant) deck.moved(meant.to, line.at + delay, meant.why)
  }
  return null
}

const turns = Object.entries(FIXTURE.cases).filter(([, c]) => !c.hold)
const holds = Object.entries(FIXTURE.cases).filter(([, c]) => c.hold)

describe('a turn to the next point, said aloud', () => {
  for (const [name, c] of turns) {
    it(`goes on to the next slide as it is preached (${name})`, () => {
      const at = reached(c, KNOWN)
      expect(at).not.toBeNull()
      expect(at!).toBeGreaterThanOrEqual(c.turn.early - 1_000)
      expect(at!).toBeLessThanOrEqual(c.turn.at + 1_000)
    })

    it(`is not followed there in time on its words alone (${name})`, () => {
      const at = reached(c)
      expect(at === null || at > c.turn.at + 1_000).toBe(true)
    })
  }

  for (const [name, c] of holds) {
    it(`does not go on at a turn that means something else (${name})`, () => {
      const at = reached(c, KNOWN)
      expect(at === null || at >= c.turn.early - 1_000).toBe(true)
    })

    it(`would have gone early on the turn alone (${name})`, () => {
      const at = reached(c, turnAlone(c))
      expect(at).not.toBeNull()
      expect(at!).toBeLessThan(c.turn.early - 1_000)
    })
  }

  it('waits for a meaning being worked out, and goes on once it is known', () => {
    for (const [, c] of turns) {
      const at = meantAfter(c, 50)
      expect(at).not.toBeNull()
      expect(at!).toBeLessThanOrEqual(c.turn.at + 1_000)
    }
  })

  it('lets a turn go whose meaning comes too late', () => {
    for (const [, c] of turns) expect(meantAfter(c, 5_000)).toBeNull()
  })
})

/**
 * Following a presentation as it is preached.
 *
 * A sermon deck moves two ways. The speaker asks for it — "next slide", "move
 * on", "can you go back", "slide five" — or simply goes on to preach what the
 * next slide says, and whoever is at the desk moves it without being asked.
 * Both are followed here, from the words.
 *
 * Asking is followed at once, from the unsettled words, because the speaker is
 * standing there waiting for it. The same request settling a moment later is
 * the same request: commands are counted per paragraph, so a paragraph that
 * has said "next slide" once moves the deck once however many times it is
 * handed over.
 *
 * Preaching is followed from settled words only, and cautiously. The next
 * slide is where a deck nearly always goes, so a few of its words in the right
 * order are enough to go there; anywhere else takes much more, and the slide
 * already up keeps its place while its own words are still being said. A
 * slide with nothing on it to recognise — a picture, no notes — is reached by
 * asking or by the operator, and never guessed at.
 *
 * What a slide says is its notes: an imported slide's notes are its words and
 * its speaker's notes, and an operator can add to them. A slide with no notes
 * is read from its text boxes.
 */
import type { ServiceItem, Slide } from '@shared/types'
import { comparable } from '../transcription/detect'

export interface DeckMove {
  to: number
  why: 'next' | 'back' | 'goto' | 'words'
}

interface Known {
  words: Set<string>
  pairs: Set<string>
}

/** How long preached words count towards a slide. */
const WORDS_WINDOW_MS = 25_000
/** After a move, the words before it belong to the slide it left. */
const SETTLE_AFTER_MOVE_MS = 6_000

/** Going on to the next slide: this many of its words, some of them in its order. */
const NEXT_WORDS = 3
const NEXT_PAIRS = 1
/** Going anywhere else: much more, and clearly more than any other slide. */
const JUMP_WORDS = 5
const JUMP_PAIRS = 2
const JUMP_MARGIN = 2

const slideText = (slide: Slide): string =>
  slide.notes?.trim() ||
  slide.layers
    .map((l) => (l.kind === 'text' ? l.text : ''))
    .filter(Boolean)
    .join('\n')

/*
 * Words the shared comparison stems before it checks them against its
 * stopwords, so they arrive as content: "this" is "thi" by then. Harmless
 * against a verse; here "this mountain" matched a slide's "this mountain" as a
 * pair of its words.
 */
const RAW_STOPWORDS = new Set(['this', 'his', 'is', 'was', 'has', 'does', 'us', 'thus', 'as', 'yes'])

const tokens = (text: string): string[] =>
  text
    .split(/\s+/)
    .map((raw) => (RAW_STOPWORDS.has(raw.toLowerCase().replace(/[^a-z]/g, '')) ? '' : comparable(raw)))
    .filter(Boolean)

const pairsOf = (words: string[]): Set<string> => {
  const out = new Set<string>()
  for (let i = 1; i < words.length; i += 1) out.add(`${words[i - 1]} ${words[i]}`)
  return out
}

const know = (slide: Slide): Known => {
  const words = tokens(slideText(slide))
  return { words: new Set(words), pairs: pairsOf(words) }
}

/*
 * What asking for a slide sounds like.
 *
 * "Move on" and "go back" are ordinary English too — "move on from your past",
 * "go back to Genesis" — so they count only as a whole request, closing the
 * clause they are in. "Next slide" and "previous slide" are never anything
 * else, and neither is "next point", which is how a sermon deck is paced.
 */
const NEXT = [
  /\bnext (?:slide|page)\b/g,
  /\b(?:my |the |our )?next point\b/g,
  /\bslide,? please\b/g,
  /\b(?:go|move) (?:on )?to the next(?: one| slide)?\b/g,
  /\b(?:let'?s |we )?move on(?: please| now)?(?=\s*(?:[.,!?;]|$))/g,
  /\b(?:go|move) forward(?: one| a slide)?(?=\s*(?:[.,!?;]|$))/g
]
const BACK = [
  /\b(?:previous|last) slide\b/g,
  /\b(?:one|a) slide back\b/g,
  /\bthe slide before\b/g,
  /\bback (?:one|a) slide\b/g,
  /\bgo back(?: one| a slide| please)?(?=\s*(?:[.,!?;]|$))/g
]
const GOTO = /\b(?:go to |back to |show )?slide (?:number )?(\d{1,3})\b/g
const FIRST = /\b(?:go to|back to) the first slide\b/g

const NUMBERS: Record<string, string> = {
  one: '1', two: '2', three: '3', four: '4', five: '5', six: '6', seven: '7', eight: '8', nine: '9', ten: '10',
  eleven: '11', twelve: '12', thirteen: '13', fourteen: '14', fifteen: '15', sixteen: '16', seventeen: '17',
  eighteen: '18', nineteen: '19', twenty: '20'
}

/** Every request for a slide in `text`, in the order they were made. */
export const slideRequests = (text: string): Array<{ at: number; kind: 'next' | 'back' | 'goto'; slide?: number }> => {
  const said = text.toLowerCase().replace(/\bslide (?:number )?([a-z]+)\b/g, (whole, w: string) =>
    NUMBERS[w] ? `slide ${NUMBERS[w]}` : whole
  )
  type Request = { at: number; end: number; kind: 'next' | 'back' | 'goto'; slide?: number }
  const candidates: Request[] = []
  const collect = (re: RegExp, kind: Request['kind'], slide?: (m: RegExpMatchArray) => number): void => {
    for (const m of said.matchAll(re)) {
      const at = m.index ?? 0
      candidates.push({ at, end: at + m[0].length, kind, ...(slide ? { slide: slide(m) } : {}) })
    }
  }
  for (const re of NEXT) collect(re, 'next')
  for (const re of BACK) collect(re, 'back')
  collect(GOTO, 'goto', (m) => Number(m[1]))
  collect(FIRST, 'goto', () => 1)
  /*
   * One stretch of words is one request, however many patterns it matches:
   * the earliest, and the longest where two start together. "The previous
   * slide please" is going back, not "slide please".
   */
  const found: Request[] = []
  for (const c of candidates.sort((a, b) => a.at - b.at || b.end - a.end)) {
    if (found.some((f) => c.at < f.end && c.end > f.at)) continue
    found.push(c)
  }
  return found.map(({ at, kind, slide }) => ({ at, kind, ...(slide !== undefined ? { slide } : {}) }))
}

export class DeckFollower {
  readonly itemId: string
  private readonly known: Known[]
  private readonly count: number
  private place: number | null = null
  private heard: Array<{ at: number; words: string[] }> = []
  private movedAt = -Infinity
  /** Requests already acted on, per transcript paragraph. */
  private asked = new Map<string, number>()

  constructor(item: ServiceItem) {
    this.itemId = item.id
    this.count = item.slides.length
    this.known = item.slides.map(know)
  }

  get slide(): number | null {
    return this.place
  }

  /**
   * Where the deck is, when something other than this moved it.
   *
   * The operator clicking a slide is the strongest statement there is about
   * where the sermon has got to, and the follower carries on from there.
   */
  sync(index: number | null, at: number): void {
    if (index === this.place) return
    this.place = index
    this.movedAt = at
    this.heard = []
  }

  /** Records a move this follower made, once the screens have taken it. */
  moved(index: number, at: number): void {
    this.sync(index, at)
  }

  /**
   * The slides a paragraph has asked for since it was last read.
   *
   * `text` is the whole paragraph so far, unsettled or settled; `line` is its
   * id. Only requests beyond those already acted on for it are returned.
   */
  requests(line: string, text: string): DeckMove[] {
    const all = slideRequests(text)
    const done = this.asked.get(line) ?? 0
    if (all.length > done) this.asked.set(line, all.length)
    if (this.asked.size > 200) {
      for (const key of [...this.asked.keys()].slice(0, 100)) this.asked.delete(key)
    }
    const moves: DeckMove[] = []
    let place = this.place
    for (const request of all.slice(done)) {
      let to: number | null = null
      if (request.kind === 'next') to = place === null ? 0 : place + 1
      else if (request.kind === 'back') to = place === null ? null : place - 1
      else if (request.slide !== undefined) to = request.slide - 1
      if (to === null || to < 0 || to >= this.count || to === place) continue
      moves.push({ to, why: request.kind })
      place = to
    }
    return moves
  }

  /**
   * Settled words the speaker has just said; a move when they have gone on
   * to preach another slide, or null.
   */
  hear(text: string, at: number): DeckMove | null {
    const words = tokens(text)
    if (words.length) this.heard.push({ at, words })
    this.heard = this.heard.filter((h) => at - h.at <= WORDS_WINDOW_MS && h.at >= this.movedAt)
    if (at - this.movedAt < SETTLE_AFTER_MOVE_MS) return null

    const said = this.heard.flatMap((h) => h.words)
    if (said.length < NEXT_WORDS) return null
    const saidPairs = pairsOf(said)
    const saidWords = new Set(said)
    const score = (i: number): { words: number; pairs: number } => {
      const k = this.known[i]
      if (!k || k.words.size === 0) return { words: 0, pairs: 0 }
      let words = 0
      for (const w of k.words) if (saidWords.has(w)) words += 1
      let pairs = 0
      for (const p of k.pairs) if (saidPairs.has(p)) pairs += 1
      return { words, pairs }
    }

    const here = this.place === null ? { words: 0, pairs: 0 } : score(this.place)
    const scores = this.known.map((_, i) => ({ i, ...score(i) }))
    const next = this.place === null ? 0 : this.place + 1

    // The next slide, on a little evidence, if it is ahead of where we are.
    const ahead = scores[next]
    if (
      ahead &&
      ahead.words >= NEXT_WORDS &&
      ahead.pairs >= NEXT_PAIRS &&
      ahead.words > here.words &&
      !scores.some((s) => s.i !== next && s.i !== this.place && s.words > ahead.words)
    ) {
      return { to: next, why: 'words' }
    }

    // Anywhere else, only on a lot, and clearly more than any other slide.
    const ranked = scores.filter((s) => s.i !== this.place).sort((a, b) => b.words - a.words || b.pairs - a.pairs)
    const best = ranked[0]
    const second = ranked[1]
    if (
      best &&
      best.words >= JUMP_WORDS &&
      best.pairs >= JUMP_PAIRS &&
      best.words >= here.words + JUMP_MARGIN &&
      (!second || best.words >= second.words + JUMP_MARGIN)
    ) {
      return { to: best.i, why: 'words' }
    }
    return null
  }
}

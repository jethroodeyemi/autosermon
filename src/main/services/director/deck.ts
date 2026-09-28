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
import { formatRef, parseReferences } from '../bible/parser'
import SPEECH from './speech-words.json'

export interface DeckMove {
  to: number
  why: 'next' | 'back' | 'goto' | 'point' | 'words' | 'verse'
}

interface Known {
  words: Set<string>
  pairs: Set<string>
}

/** How long preached words count towards a slide. */
const WORDS_WINDOW_MS = 25_000
/** After a move, the words before it belong to the slide it left. */
const SETTLE_AFTER_MOVE_MS = 6_000

/**
 * Going on to the next slide: this much of its words, counted by their rarity
 * in church speech (see `rarity`) — about three uncommon ones — with a pair of
 * them in its order.
 */
const NEXT_WORDS = 3
const NEXT_EVIDENCE = 1.5
const NEXT_PAIRS = 1
/** Going anywhere else: about twice that, and clearly more than any other slide. */
const JUMP_EVIDENCE = 3
const JUMP_PAIRS = 2
const JUMP_LEAD = 1.2
/** And this much more for every slide beyond the next. */
const FAR_LEAD = 0.25
/** A word pair counts only if one of its words is this uncommon: "Jesus' name" is not evidence. */
const PAIR_RARITY = 0.45
/** How many slides on a spoken point number may reach. */
const POINT_REACH = 4

/*
 * A slide's chapter and verse, however its designer, or the reader of its
 * picture, separated them. The 27 Sep sermon's fifth slide ends "Psalm
 * 103.•1-2": a full stop, as British style writes it, and a speck the reader
 * took for a bullet. Read as a chapter it quotes nothing, and when the
 * preacher read it the verse went up over the very slide that carries it.
 */
const verseSeparators = (text: string): string => text.replace(/(\b\d{1,3})\s*[.•·]+\s*(?=\d{1,3}\b)/g, '$1:')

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

/** One spoken or written word as the follower compares it, or '' for one it ignores. */
export const speechToken = (raw: string): string =>
  RAW_STOPWORDS.has(raw.toLowerCase().replace(/[^a-z]/g, '')) ? '' : comparable(raw)

const tokens = (text: string): string[] => text.split(/\s+/).map(speechToken).filter(Boolean)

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
 * "go back to Genesis" — so they count only as a whole request, a sentence of
 * their own. Not a clause: on 27 Sep "before I move forward, is there anybody
 * watching for the first time" moved the announcements on, so "move forward"
 * is not a request at all. "Next slide" and "previous slide" are never
 * anything else, and neither is "next point", which is how a sermon deck is
 * paced.
 */
const NEXT = [
  /\bnext (?:slide|page)\b/g,
  /\b(?:my |the |our )?next point\b/g,
  /\bslide,? please\b/g,
  /\b(?:go|move) (?:on )?to the next(?: one| slide)?\b/g,
  /\b(?:let'?s |we )?move on(?: please| now)?(?=\s*(?:[.!?]|$))/g
]
const BACK = [
  /\b(?:previous|last) slide\b/g,
  /\b(?:one|a) slide back\b/g,
  /\bthe slide before\b/g,
  /\bback (?:one|a) slide\b/g,
  /\bgo back(?: one| a slide| please)?(?=\s*(?:[.!?]|$))/g
]
const GOTO = /\b(?:go to |back to |show )?slide (?:number )?(\d{1,3})\b/g
const FIRST = /\b(?:go to|back to) the first slide\b/g
/*
 * A sermon's points, by number. Its slides are headed "1. Appreciation Before
 * Evaluation", "2. Shift from Park to Drive", and the preacher moves between
 * them saying so: on 27 Sep "Number two now. Number two. After the Lord has
 * ignited you, you must shift from park to…" is a minute and a half before
 * the words alone moved the deck. See `DeckFollower.requests` for where it
 * may go.
 */
const POINT = /\b(?:point|number) (?:number )?(\d{1,2})\b/g
const POINT_ORDINAL = /\b(?:my|the|our) (first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth) point\b/g
const ORDINALS: Record<string, number> = {
  first: 1, second: 2, third: 3, fourth: 4, fifth: 5, sixth: 6, seventh: 7, eighth: 8, ninth: 9, tenth: 10
}

const NUMBERS: Record<string, string> = {
  one: '1', two: '2', three: '3', four: '4', five: '5', six: '6', seven: '7', eight: '8', nine: '9', ten: '10',
  eleven: '11', twelve: '12', thirteen: '13', fourteen: '14', fifteen: '15', sixteen: '16', seventeen: '17',
  eighteen: '18', nineteen: '19', twenty: '20'
}

export type SlideRequest = { at: number; kind: 'next' | 'back' | 'goto' | 'point'; slide?: number }

/** Every request for a slide in `text`, in the order they were made. */
export const slideRequests = (text: string): SlideRequest[] => {
  const said = text
    .toLowerCase()
    .replace(/\b(slide|point|number) (?:number )?([a-z]+)\b/g, (whole, lead: string, w: string) =>
      NUMBERS[w] ? `${lead} ${NUMBERS[w]}` : whole
    )
  type Request = SlideRequest & { end: number }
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
  collect(POINT, 'point', (m) => Number(m[1]))
  collect(POINT_ORDINAL, 'point', (m) => ORDINALS[m[1] ?? ''] ?? 0)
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

/*
 * A deck shown in any order: how much of a slide has been said.
 *
 * Announcements are the case. They are short — "Bible Study", "Every
 * Wednesday at 7:00pm" — so no run of five words ever names one, and they are
 * taken in whatever order the announcer likes: on 27 Sep the abundance theme,
 * then the Lord's return, the motto, first-timers, the donations address and
 * soul-winning, nowhere near the order of the slides. So a slide is judged by
 * the words of it that have just been said: at least two, and either half of
 * what it says (each word counted by how rarely the deck uses it) or a clear
 * run of its rarer words with some of them in its order — a flyer carries a
 * QR code, an address and a bank transit number nobody reads out, so "the
 * Legacy Building project" is a fifth of it and plainly it, while a page of
 * small print shares a scatter of ordinary words with any welcome. It
 * goes up when its evidence is half as much again as any other slide's and
 * the slide showing is not still being talked about.
 *
 * Measured against the 27 Sep announcements as the livestream showed them:
 * see tests/unit/deck-2026-09-27.test.ts.
 */
const COVER_SHARE = 0.5
const COVER_HITS = 2
const RUN_EVIDENCE = 1.8
const RUN_HITS = 3
const RUN_PAIRS = 1
const COVER_LEAD = 1.5
/** And the words said have to be ones church speech does not say all morning; see `rarity`. */
const COVER_EVIDENCE = 1.2

/*
 * How common each word is in church speech, measured over the recorded
 * services by tests/asr/speech-words.mjs. "God" is in 42% of thirty-second
 * stretches; "abundance" in under one in two hundred.
 */
const SPOKEN = SPEECH.share as Record<string, number>

/**
 * What hearing a word says about which slide is meant: 1 for a word church
 * speech seldom uses, a tenth for "God". A word the measure never saw counts
 * as seldom used.
 */
const rarity = (word: string): number => {
  const share = Math.max(SPOKEN[word] ?? 0.001, 0.001)
  return Math.min(1, Math.max(0.1, Math.log(1 / share) / Math.log(1000)))
}

export interface DeckOptions {
  /**
   * Whether the deck is preached from front to back, as a sermon is. Out of
   * order, a slide is reached by how much of it has been said; in order, the
   * next slide is expected and anywhere else needs much more.
   */
  inOrder?: boolean
}

export class DeckFollower {
  readonly itemId: string
  readonly inOrder: boolean
  private readonly known: Known[]
  /** How rarely the deck uses each word: a word on every slide names none of them. */
  private readonly weight = new Map<string, number>()
  private readonly count: number
  /** Point number to the slide headed with it. */
  private readonly points = new Map<number, number>()
  /** Each verse a slide quotes, as "book|chapter|verse", to the slides quoting it. */
  private readonly carries = new Map<string, number[]>()
  private place: number | null = null
  private heard: Array<{ at: number; words: string[] }> = []
  private movedAt = -Infinity
  /** Requests already acted on, per transcript paragraph. */
  private asked = new Map<string, number>()

  constructor(item: ServiceItem, options: DeckOptions = {}) {
    this.itemId = item.id
    this.inOrder = options.inOrder ?? true
    this.count = item.slides.length
    this.known = item.slides.map(know)
    /*
     * The verses the slides quote, by reference. A chapter named without a
     * verse ("Isaiah 60") is a pointer, not a quotation, and quotes nothing.
     */
    item.slides.forEach((slide, i) => {
      for (const ref of parseReferences(verseSeparators(slideText(slide)))) {
        if (!formatRef(ref).includes(':') || ref.endChapter !== undefined) continue
        const last = Math.min(ref.endVerse ?? ref.verse, ref.verse + 40)
        for (let v = ref.verse; v <= last; v += 1) {
          const key = `${ref.bookIndex}|${ref.chapter}|${v}`
          const on = this.carries.get(key) ?? []
          if (!on.includes(i)) on.push(i)
          this.carries.set(key, on)
        }
      }
    })
    // The slides headed with a point's number, "2. Shift from Park to Drive": the first of each.
    item.slides.forEach((slide, i) => {
      const heading = (slide.title || slideText(slide).split('\n')[0] || '').trim()
      const n = /^(\d{1,2})\s*[.):]\s/.exec(heading)?.[1]
      if (n && !this.points.has(Number(n))) this.points.set(Number(n), i)
    })
    const slidesWith = new Map<string, number>()
    for (const k of this.known) for (const w of k.words) slidesWith.set(w, (slidesWith.get(w) ?? 0) + 1)
    // Rare in the deck and rare in church speech: "Wednesday" on one slide, not "God" on most.
    for (const [w, n] of slidesWith) this.weight.set(w, Math.log(1 + this.count / n) * rarity(w))
  }

  /**
   * The share of slide `i`'s words, by weight, in `said`; how many of them;
   * and how much those words say at all, by their rarity in church speech.
   */
  private cover(
    i: number,
    said: Set<string>,
    saidPairs: Set<string>
  ): { share: number; hits: number; evidence: number; pairs: number } {
    const k = this.known[i]
    if (!k || k.words.size === 0) return { share: 0, hits: 0, evidence: 0, pairs: 0 }
    let all = 0
    let got = 0
    let hits = 0
    let evidence = 0
    for (const w of k.words) {
      const weight = this.weight.get(w) ?? 0
      all += weight
      if (said.has(w)) {
        got += weight
        hits += 1
        evidence += rarity(w)
      }
    }
    let pairs = 0
    for (const p of k.pairs) if (saidPairs.has(p)) pairs += 1
    return { share: all ? got / all : 0, hits, evidence, pairs }
  }

  /** Every verse the deck's slides quote, as "book|chapter|verse". */
  get verses(): string[] {
    return [...this.carries.keys()]
  }

  /**
   * The slide quoting any of these verses: the nearest one onward from where
   * the deck is, or failing that the nearest one before it. Null when the
   * deck quotes none of them.
   *
   * A preacher reading a verse their own slide carries wants that slide, which
   * is what the operator put up on 27 Sep every time: Leviticus 6, Psalm 103,
   * 2 Timothy 1, Acts 1 and Genesis 49 were all read, and all shown as the
   * sermon's slides, never as scripture.
   */
  slideQuoting(verses: Array<{ bookIndex: number; chapter: number; verse: number }>): number | null {
    const on = new Set<number>()
    for (const v of verses) for (const i of this.carries.get(`${v.bookIndex}|${v.chapter}|${v.verse}`) ?? []) on.add(i)
    if (!on.size) return null
    if (this.place !== null && on.has(this.place)) return this.place
    const from = this.place ?? -1
    const ahead = [...on].filter((i) => i > from).sort((a, b) => a - b)
    /*
     * A deck preached in order goes onward, and not far: its title slide
     * lists the sermon's text ("Mark 11:22-24"), and reading verse 23 an hour
     * later is not a return to the title.
     */
    if (this.inOrder) return ahead[0] !== undefined && ahead[0] - from <= POINT_REACH ? ahead[0] : null
    if (ahead.length) return ahead[0]!
    return [...on].sort((a, b) => b - a)[0]!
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
      else if (request.kind === 'point') {
        /*
         * Only onward, and not far: "Jesus is number one" is not the first
         * point again, and a point four slides away is not the one being
         * started.
         */
        const headed = request.slide === undefined ? undefined : this.points.get(request.slide)
        to = headed !== undefined && (place === null || (headed > place && headed - place <= POINT_REACH)) ? headed : null
      } else if (request.slide !== undefined) to = request.slide - 1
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
  hear(text: string, at: number, explain?: (rows: Array<{ i: number; share?: number; hits: number; evidence?: number; pairs?: number }>) => void): DeckMove | null {
    const words = tokens(text)
    if (words.length) this.heard.push({ at, words })
    // Strictly after the move: the words that made it belong to the slide it went to, and keep that slide up.
    this.heard = this.heard.filter((h) => at - h.at <= WORDS_WINDOW_MS && h.at > this.movedAt)
    if (at - this.movedAt < SETTLE_AFTER_MOVE_MS) return null

    const said = this.heard.flatMap((h) => h.words)
    if (said.length < NEXT_WORDS) return null
    const saidPairs = pairsOf(said)
    const saidWords = new Set(said)
    /*
     * A slide's words that are being said, each by how seldom church speech
     * uses it, and its word pairs said in order where at least one of the two
     * is not an everyday one. On 27 Sep the prayers before the sermon —
     * "in Jesus' name… the Holy Spirit… I decree and declare" — matched the
     * closing altar-prayers slide six words and three pairs to nothing, all of
     * them words every sermon says, and put the last slide up before the first.
     */
    const score = (i: number): { words: number; pairs: number } => {
      const k = this.known[i]
      if (!k || k.words.size === 0) return { words: 0, pairs: 0 }
      let words = 0
      for (const w of k.words) if (saidWords.has(w)) words += rarity(w)
      let pairs = 0
      for (const p of k.pairs) {
        if (!saidPairs.has(p)) continue
        const [a = '', b = ''] = p.split(' ')
        if (Math.max(rarity(a), rarity(b)) >= PAIR_RARITY) pairs += 1
      }
      return { words, pairs }
    }

    if (!this.inOrder) {
      const covers = this.known.map((_, i) => ({ i, ...this.cover(i, saidWords, saidPairs) }))
      explain?.(covers)
      const hereEvidence = this.place === null ? 0 : (covers[this.place]?.evidence ?? 0)
      const ranked = covers
        .filter(
          (c) =>
            c.i !== this.place &&
            c.hits >= COVER_HITS &&
            c.evidence >= COVER_EVIDENCE &&
            (c.share >= COVER_SHARE || (c.evidence >= RUN_EVIDENCE && c.hits >= RUN_HITS && c.pairs >= RUN_PAIRS))
        )
        .sort((a, b) => b.evidence - a.evidence || b.share - a.share)
      const best = ranked[0]
      const second = ranked[1]
      /*
       * Two neighbouring slides are usually one announcement said in one
       * breath — "our year of abundance… you are born to shine" — and either
       * is right; they do not stand in each other's way.
       */
      const rival = second && Math.abs(second.i - best!.i) > 1 ? second.evidence : 0
      if (best && best.evidence >= hereEvidence * COVER_LEAD && best.evidence >= rival * COVER_LEAD) {
        return { to: best.i, why: 'words' }
      }
      return null
    }

    const here = this.place === null ? { words: 0, pairs: 0 } : score(this.place)
    const scores = this.known.map((_, i) => ({ i, ...score(i) }))
    explain?.(scores.map((x) => ({ i: x.i, hits: x.words, pairs: x.pairs })))
    const next = this.place === null ? 0 : this.place + 1

    /*
     * The next slide, on a little evidence, if it is ahead of where we are —
     * and ahead of any other slide unless that one clearly leads it. A deck
     * repeats itself: the 27 Sep sermon opened on Leviticus 6:12-13 in the
     * NKJV and closed on 6:13 in the King James, and the reading at the start
     * matched the closing slide a little better, word for word, than the
     * slide that came next.
     */
    /*
     * And the further a slide is from where the sermon has got to, the more it
     * has to lead by: a deck preached in order skips a slide now and then, not
     * thirteen. The closing slide is long, so it gathers more of any passage's
     * words than a short one does, which is not the same as being preached.
     */
    const lead = (i: number): number => JUMP_LEAD + FAR_LEAD * Math.max(0, Math.abs(i - next) - 1)
    const ahead = scores[next]
    const rivals = scores.filter((s) => s.i !== next && s.i !== this.place)
    if (
      ahead &&
      ahead.words >= NEXT_EVIDENCE &&
      ahead.pairs >= NEXT_PAIRS &&
      ahead.words > here.words &&
      !rivals.some((s) => s.words >= ahead.words + lead(s.i))
    ) {
      return { to: next, why: 'words' }
    }

    // Anywhere else, only on a lot, and clearly more than any other slide.
    const ranked = scores.filter((s) => s.i !== this.place).sort((a, b) => b.words - a.words || b.pairs - a.pairs)
    const best = ranked[0]
    const second = ranked[1]
    if (
      best &&
      best.words >= JUMP_EVIDENCE &&
      best.pairs >= JUMP_PAIRS &&
      best.words >= here.words + lead(best.i) &&
      (!second || best.words >= second.words + JUMP_LEAD)
    ) {
      return { to: best.i, why: 'words' }
    }
    return null
  }
}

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
 * A speaker who turns to the next point aloud — "the second lesson", "let's
 * look at" — and goes on to preach it in other words than the slide's is
 * followed there by what the words mean, when the app has the model for it
 * (see TURN).
 *
 * What a slide says is its notes: an imported slide's notes are its words and
 * then its speaker's notes, which count for less (see `sayings`), and an
 * operator can add to them. A slide with no notes is read from its text boxes.
 */
import { folded, isUnspaced, letters, paired, spaced } from '@shared/words'
import { namedLanguage } from '../bible/names'
import { heardLanguage, writtenInEnglish } from '../bible/spoken'
import type { ServiceItem, Slide } from '@shared/types'
import { asAsked } from '../transcription/asked'
import { comparable } from '../transcription/detect'
import { formatRef, parseReferences } from '../bible/parser'
import BIBLE_WORDS from './bible-words.json'
import SPEECH from './speech-words.json'

export interface DeckMove {
  to: number
  why: 'next' | 'back' | 'goto' | 'point' | 'words' | 'verse' | 'again'
}

interface Known {
  /** Each word the slide says, by how much it counts: its own words in full, what only its speaker's notes say less. */
  words: Map<string, number>
  pairs: Map<string, number>
}

/** How long preached words count towards a slide. */
const WORDS_WINDOW_MS = 25_000
/** After a move, the words before it belong to the slide it left. */
const SETTLE_AFTER_MOVE_MS = 6_000
/**
 * A sermon's slide, once up, stays up a while. On the livestreams of eight
 * services the operator kept every sermon slide up for twelve seconds or more,
 * but for a slip put right at once; over six of them the follower put up six
 * slides that its words carried on from within ten seconds. So in a sermon
 * the words wait this long after any move. Asking is still followed at once.
 *
 * Twelve, not fifteen: over 21 recorded sermons (18 Dec) the last three
 * seconds held back only slides the preacher had already gone on to (6 May's
 * second, 8 Nov's ninth, 11 Oct's fourth), and no slide went up early.
 */
const SERMON_SLIDE_MS = 12_000
/**
 * Whether the slide up is still being preached is a matter of the last ten
 * seconds: its words in them, against the next slide's in the same ten. Over
 * the whole window the slide just finished keeps its lead long after the
 * preacher has gone on: on 12 Apr the operator put the fourth slide up as its
 * words began and the follower took 15 s more, until the third slide's words
 * from twenty seconds before had aged out.
 */
const STILL_PREACHED_MS = 10_000
/** Unless the next slide's own words, with a pair, are this far past the bar (see `hear`). */
const LATELY_SPARE = 2.5

/**
 * Going on to the next slide: this much of its words, counted by their rarity
 * in church speech (see `rarity`) — about three uncommon ones — with a pair of
 * them in its order.
 *
 * 1.7, not 1.5: over 21 recorded sermons (12 Dec), three of the twelve moves
 * made on words between the two were the next slide previewed, minutes before
 * it was preached. At 1.7 two of those wait, 301 s of the wrong slide gone,
 * and the changes on time stay 136 of 209; at 2.0 one more change was late,
 * and one sermon's late changes a median 49 s.
 */
const NEXT_WORDS = 3
const NEXT_EVIDENCE = 1.7
const NEXT_PAIRS = 1
/**
 * Once the slide up has been said, every line of it (COVERED_SHARE of each
 * line's words heard since it went up), the next slide needs less: the
 * preacher has nothing left on this one to say.
 */
const COVERED_SHARE = 0.6
const COVERED_EVIDENCE = 1.2
/**
 * Or, with no pair of them in its order, a lot more of them: about four
 * uncommon words the slide up does not say. Over 21 recorded sermons (18 Dec)
 * no preview of a next slide reached 3.5 without a pair, and the next slide
 * being preached in other words than its own order reached 4 on four slides.
 */
const NEXT_ALONE = 4
/** Going anywhere else: about twice that, and clearly more than any other slide. */
const JUMP_EVIDENCE = 3
const JUMP_PAIRS = 2
const JUMP_LEAD = 1.2
/** And this much more for every slide beyond the next. */
const FAR_LEAD = 0.25

/*
 * A turn to the next point, said aloud — "the second lesson", "another way",
 * "let's look at", "moving on", "so finally" — with a word of the next slide
 * said since the deck moved, goes on to it when what is being said means the
 * next slide's heading more than the heading of the slide up (`means`), by
 * TURN_LEAD. The words of the next slide alone were not enough, or came late:
 * on 19 Jul "let's look at" began the fourth slide's point in other words, and
 * the words took the deck there 103 s later; on 30 Aug "let's see" began the
 * fifth's 4 s before them.
 *
 * Over the 21 services the deck rules were measured on, the changes up within
 * a second of the preacher went 129 -> 133 of 209, and no slide went up early
 * or wrong that had not before. Without the meaning, the turn and a word of
 * the next slide put 8 more slides up early and 52 more wrong (7,654 s
 * against 835), with 8 fewer on time. The meaning without the turn is no
 * better: a sermon means much the same from one slide to the next, and in a
 * study of every decision over the same services it put 32 more slides up
 * early for 14 more on time. The lead is narrow: in that study 0.05 let four
 * slides up early, one eight minutes early, and 0.15 kept one turn of the four.
 *
 * A sequence word before a word of the next slide ("the third enemy") is not
 * a turn: on 11 Oct one took the deck to the seventh point at a preview of it,
 * nearly five minutes early, and each "next slide" after it then put up the
 * slide after the one asked for.
 */
const TURN =
  /\b(?:first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|next|another|last|final|finally|lastly)\b(?:\W+\w+){0,3}?\W+(?:one|point|thing|lesson|reason|step|key|way|part|aspect|area|principle|truth|question|sign|word)s?\b|\b(?:let'?s|let us|we'll|we will|we're going to|we are going to|we want to|we need to|i want (?:us )?to|i'?d like (?:us )?to|i'?m going to|i will)\b(?:\W+\w+){0,3}?\W+(?:look at|talk about|consider|start|move on|move to|focus on|see|examine|turn to|go to)\b|\bmoving on\b|\bso finally\b|\b(?:lesson|reason|point|step|key|number) (?:number )?(?:one|two|three|four|five|six|seven|eight|nine|ten|\d+)\b/i
/** The last few seconds of speech, whose meaning is weighed (see `lastSaid`). */
const TURN_WINDOW_MS = 6_000
/** The next slide's own words heard since the deck moved, at the least (see `score`): a word or so. */
const TURN_WORDS = 0.25
/** How much what is said must mean the next slide's heading: the most of the values tried that changed nothing. */
const TURN_MEANS = 0.7
/** And how much more than the heading of the slide up (see TURN). */
const TURN_LEAD = 0.1
/** How long a turn waits for its meaning to be worked out (see `meant`). */
const TURN_WAIT_MS = 2_000
/** A word pair counts only if one of its words is this uncommon: "Jesus' name" is not evidence. */
const PAIR_RARITY = 0.45
/** How many slides on a verse the deck quotes may take it (see `slideQuoting`). */
const VERSE_REACH = 4
/** How lately a slide must have been left for the words to take the deck back to it (see `hear`). */
const BACK_WITHIN_MS = 180_000

/*
 * A line of the next slide said as it is written takes the deck there.
 *
 * A heading is few words, often everyday ones, so the evidence the words
 * rule asks for ("about three uncommon ones" and a pair) comes only once the
 * preacher is well into the point: over six recorded sermons "by way of
 * introduction" was 20 s before the words moved the deck, "it is your turn to
 * shine" 56 s, "remaining connected to him" 10 s and "prepare for life's
 * tests" 11 s, and in every one the livestream's operator moved as it was
 * said. Said in full and in its order, though, a line is the preacher reading
 * the slide. So: a line of two words or more, or the heading alone when it is
 * one word church speech seldom says and no other slide has ("Introduction"),
 * or three words in a row of a longer line; worth at least a word's worth of
 * rarity in all, and saying something the slide up does not — the outline
 * that lists every point is not each point's slide.
 *
 * Three, not four: over 21 recorded sermons (18 Dec) a line's words came three
 * at a time before the fourth, and three in a row put six changes up sooner,
 * one of them 81 s sooner (7 Oct), with no slide up early.
 */
const LINE_RUN = 3
/**
 * A line that holds the slide it moved the deck to (see `lined`): the whole
 * line, or this many of its words in a row. Three of a longer line move the
 * deck, but in one of the 21 sermons three of the tenth slide's line came
 * while the ninth was preached, 85 s early, and the ninth slide's verse, 6 s
 * later, was what put the deck right.
 */
const LINE_HELD_RUN = 4
/**
 * A verse heard before words this much newer than the ones that moved the
 * deck was said before them, or with them: the detector waits for settled
 * words, a median 2.5 s after they are said. On 7 Oct three words of the
 * seventh slide's line moved the deck as its point began, and a verse of the
 * sixth, said before them, came the same second and took it back for 81 s.
 */
const SAID_WITH_MS = 2_000
const LINE_EVIDENCE = 1
const HEADING_ALONE = 0.9
/** How close together a line's words must be heard. */
const LINE_WITHIN_MS = 6_000

/*
 * A passage being read is not the next slide being preached.
 *
 * A slide quoting "1 Corinthians 3:11-13" is up while the preacher reads it,
 * and the passage's words — gold, silver, precious stones, wood, hay, stubble,
 * fire — are the next two slides' headings: on 19 Jul the reading took the
 * deck two slides on, and the operator one, after it ended. So from
 * a verse the preacher names until its words stop coming, words do not move
 * the deck, and what was heard during the reading is not counted after it.
 * Asking still does.
 */
/** The reading is over when this long passes without its words. */
const READ_GAP_MS = 8_000
const READ_MAX_MS = 120_000
/** How many verses past the one named a reading may run on into. */
export const READ_ON_VERSES = 4
/*
 * And a slide that carries scripture keeps the screens a while for it to be
 * read. On 8 Nov the slide with Jeremiah 29:13 and Isaiah 43:2 went up, the
 * preacher said the next slide's opening line, then read both verses and only
 * then went on: the operator kept the verses' slide up through it. Over six
 * recorded sermons the first verse of such a slide was named from a second to
 * two and a half minutes after it went up, and five such slides were left with
 * none read; the deck stays on one this long, or until one of its verses is
 * named.
 */
const UNREAD_HOLD_MS = 60_000
/** How soon after "next slide" a "back to that slide" takes the move back (see `requests`). */
const AGAIN_UNDO_MS = 10_000
/** How long words alone do not go on to a slide a verse took the deck back from (see `hear`). */
const VERSE_BACK_HOLD_MS = 60_000
/** How soon after a verse took the deck to a slide "next slide" asks for that slide (see `requests`). */
const VERSE_ASKED_MS = 15_000
/*
 * A request the recogniser takes out of one paragraph as it settles, to begin
 * the next with, is the one already acted on, for this long. On 2 Sep "…in the
 * mighty name of Jesus. Praise God. The Lord, the next slide, please" settled
 * as "…Praise God." and a paragraph of its own, "Praise the Lord. The next
 * slide, please."; on 2 Aug "Next slide" did the same, and so did "we'll
 * just go to our next slide" on 3 Jun. Each time the deck went on
 * twice, and stayed a slide ahead of the sermon for minutes.
 */
const CARRIED_MS = 10_000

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

/*
 * A possessive is its word. The comparison keeps a straight apostrophe and
 * drops a curly one, so the recogniser's "life's" was "life'" and the slide's
 * "Life’s" was "life": on 19 Jul "prepare for life's tests", the sixth slide's
 * heading said as written, matched two of its three words. "Don't" and "I'm"
 * are left as they are; church speech is measured with them.
 */
const plainWord = (raw: string): string =>
  raw.replace(/[’‘]/g, "'").replace(/'s\b/gi, '').replace(/(?<=[a-z])'(?![a-z])/gi, '')

/** One spoken or written word as the follower compares it, or '' for one it ignores. */
export const speechToken = (raw: string): string => {
  const word = plainWord(raw)
  return RAW_STOPWORDS.has(letters(word)) ? '' : comparable(word)
}

const WORDS = /\s+/
const tokens = (text: string): string[] => paired(spaced(text).split(WORDS)).map(speechToken).filter(Boolean)

/** The words of `text` as the follower compares them: a verse's, to leave out of a slide's evidence. */
export const wordsOf = (text: string): Set<string> => new Set(tokens(text))

const pairsOf = (words: string[]): Set<string> => {
  const out = new Set<string>()
  for (let i = 1; i < words.length; i += 1) {
    const w = words[i]!
    const before = words[i - 1]!
    // Two that share a character are one word and a bit: the pair is with the one before that.
    if (isHalf(w) && isHalf(before) && before[1] === w[0]) {
      if (i > 1) out.add(`${words[i - 2]} ${w}`)
    } else out.add(`${before} ${w}`)
  }
  return out
}

/*
 * What an imported slide shows, apart from what its speaker's notes say.
 *
 * The importer writes a slide's notes as its own words, then a blank line,
 * then the speaker's notes (docs/pptx.ts `notesFor`), and neither part ever
 * holds a blank line of its own. The speaker's notes are often a manuscript,
 * and not always of the slide they sit under: the 8 Nov deck's ninth slide
 * carried the notes for its seventh, and with every word counted alike the
 * notes took the deck to the eighth and ninth slides while the seventh was
 * being preached. So a slide's own words count in full and the words only
 * its notes say count half: over the 8 Nov sermon that took the follower's
 * slips from 16 to 10 and its time on the operator's slide from 69% to 78%;
 * leaving the notes out altogether, to 10 and 73%.
 *
 * A slide with nothing of its own — a picture the reader found no words on —
 * is known by its notes alone, in full. Notes an operator typed into a slide
 * that was not imported are that slide's words.
 */
const NOTES_WEIGHT = 0.5

/** What an imported slide shows, and what only its speaker's notes say. */
const sayings = (slide: Slide, imported: boolean): { own: string; notes: string } => {
  const notes = slide.notes?.trim() ?? ''
  const split = imported ? notes.indexOf('\n\n') : -1
  if (split < 0) return { own: slideText(slide), notes: '' }
  return { own: notes.slice(0, split), notes: notes.slice(split + 2) }
}

const know = (slide: Slide, imported: boolean): Known => {
  const { own, notes } = sayings(slide, imported)
  const words = new Map<string, number>()
  const pairs = new Map<string, number>()
  const ownWords = tokens(own)
  for (const w of ownWords) words.set(w, 1)
  for (const p of pairsOf(ownWords)) pairs.set(p, 1)
  const noted = tokens(notes)
  for (const w of noted) if (!words.has(w)) words.set(w, NOTES_WEIGHT)
  for (const p of pairsOf(noted)) if (!pairs.has(p)) pairs.set(p, NOTES_WEIGHT)
  return { words, pairs }
}

/*
 * What asking for a slide sounds like.
 *
 * "Move on" and "go back" are ordinary English too — "move on from your past",
 * "go back to Genesis" — so they count only as a whole request, a sentence of
 * their own. Not a clause: on 27 Sep "before I move forward, is there anybody
 * watching for the first time" moved the announcements on, so "move forward"
 * is not a request at all. "Previous slide" is never anything else, and
 * neither is "next point", which is how a sermon deck is paced.
 *
 * "Next slide" asks for one at the start of its sentence or clause ("Next
 * slide.", "Okay, next slide"), where the preacher goes ("let me quickly
 * move to our next slide", "give me the next slide") or as a sentence of its
 * own ("That's the next slide.", "So on the next slide."). In a sentence
 * that carries on it is the sermon talking about a slide: on 2 Sep,
 * with the third slide up, "we're going to go into that the next slide. Work
 * is good." came a minute and a half before the fourth was asked for, and on
 * 12 Jul "now the next slide needs for foundation to be strong" read out the
 * heading of the slide just asked for; each took the deck a slide too far.
 * And "let's go back to the slide, please" asks for the slides again after a
 * verse, not for the next one.
 *
 * A sentence of their own has ended: a full stop or a question mark after
 * them, not merely the end of the words so far, which stop wherever the
 * recogniser has got to. Over six recorded sermons the deck went back five
 * times on "go back" and every one was the end of the words so far, in the
 * middle of a sentence — "after service they go back…", "and when he decided
 * to go back…" — while the operator kept the slide where it was. And it is a
 * short sentence: "Can you go back?", "All right, let's move on." — not "God
 * is telling you to go back."
 */
const ENDED = String.raw`(?=\s*[.!?])`
/** No more than three words into its sentence, or the clause after a comma. */
const OPENING = String.raw`(?<=(?:^|[.!?,]\s*)(?:[\p{L}\p{M}\p{N}_'’-]+\s+){0,3})`
const NEXT = [
  // At the start of its sentence or clause, on its own: at once.
  new RegExp(String.raw`(?<=(?:^|[.!?,]\s*)(?:(?:okay|ok|so|yes|and|now|please),?\s+)?)next (?:slide|page)\b`, 'g'),
  // After a word or three, "the next slide", "that's the next slide": once its sentence or clause has ended.
  new RegExp(String.raw`${OPENING}next (?:slide|page)(?:,? (?:please|again|now))*(?=\s*[.!?,])`, 'gu'),
  /\b(?:my |the |our )?next point\b/g,
  /(?<!back to (?:the|that|our) )\bslide,? please\b/g,
  /\b(?:go|move|turn) (?:on )?(?:quickly )?to (?:the|our|my) next(?: one| slide| page| point)?\b/g,
  /\b(?:give me|can (?:i|we) (?:have|get)|show (?:me|us)) the next (?:slide|page)\b/g,
  new RegExp(`${OPENING}(?:let'?s |we )?move on(?: please| now)?${ENDED}`, 'gu')
]
const BACK = [
  /\b(?:previous|last) slide\b/g,
  /\b(?:one|a) slide back\b/g,
  /\bthe slide before\b/g,
  /\bback (?:one|a) slide\b/g,
  new RegExp(`${OPENING}go back(?: one| a slide| please)?${ENDED}`, 'gu')
]
const GOTO = /\b(?:go to |back to |show )?slide (?:number )?(\d{1,3})\b/g
/*
 * "Back to the slide": the slides again, after a verse. On 2 Sep, a verse on
 * the livestream, "yes, next slide, please. Quickly, let's go back to that
 * slide" asked for the slide that was up, not the next one, which came seven
 * minutes later; "let's go back to the slide, please" did the same at 72:56.
 */
const AGAIN = /\b(?:go )?back to (?:the|that|our) slides?\b/g
const FIRST = /\b(?:go to|back to) (?:the )?first slide\b/g
/*
 * A sermon's points, by number. Its slides are headed "1. Appreciation Before
 * Evaluation", "2. Shift from Park to Drive", and the preacher moves between
 * them saying so: on 27 Sep "Number two now. Number two. After the Lord has
 * ignited you, you must shift from park to…" is a minute and a half before
 * the words alone moved the deck. Slides headed "Lesson 3" or "REASON TWO"
 * are moved between the same way, "lesson number three": over 21 recorded
 * sermons 3 more slide changes came within 1 s, and nothing else changed.
 * See `DeckFollower.requests` for where it may go.
 */
// Not a number's decimal point: on 20 May "minimum two hour, twenty two point four hours" took the deck to the fourth point.
const POINT = new RegExp(String.raw`(?<!\b(?:\d+|zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred)\s)\b(?:point|number|lesson|reason|step|principle) (?:number )?(\d{1,2})\b`, 'g')
const POINT_ORDINAL = /\b(?:my|the|our) (first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth) point\b/g
const ORDINALS: Record<string, number> = {
  first: 1, second: 2, third: 3, fourth: 4, fifth: 5, sixth: 6, seventh: 7, eighth: 8, ninth: 9, tenth: 10
}

const NUMBERS: Record<string, string> = {
  one: '1', two: '2', three: '3', four: '4', five: '5', six: '6', seven: '7', eight: '8', nine: '9', ten: '10',
  eleven: '11', twelve: '12', thirteen: '13', fourteen: '14', fifteen: '15', sixteen: '16', seventeen: '17',
  eighteen: '18', nineteen: '19', twenty: '20'
}

/** "Lesson 3", "REASON TWO", "Point 1:" heading a slide, or "Lección 3" in a service in Spanish: the point's number, as a string of digits. */
const headedPoint = (heading: string): string | undefined => {
  const asked = asAsked(heading)
  const nth = asked === heading ? undefined : /^my ([a-z]+) point\b/.exec(asked)?.[1]
  if (nth !== undefined) return String(ORDINALS[nth])
  const m = /^(?:lesson|reason|point|step|principle)\s+(?:no\.?\s*|number\s+|#\s*)?(\d{1,2}|[a-z]+)\b/i.exec(asked)
  const n = m?.[1]?.toLowerCase()
  return n === undefined ? undefined : /^\d+$/.test(n) ? n : NUMBERS[n]
}

export type SlideRequest = { at: number; kind: 'next' | 'back' | 'goto' | 'point' | 'again'; slide?: number }

/** Every request for a slide in `text`, in the order they were made. */
export const slideRequests = (text: string): SlideRequest[] => {
  const said = text
    .toLowerCase()
    .replace(/\b(slide|point|number|lesson|reason|step|principle) (?:number )?([a-z]+)\b/g, (whole, lead: string, w: string) =>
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
  collect(AGAIN, 'again')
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
  const known = inOtherWords()
  if (known) return known.get(word) ?? 1
  const share = Math.max(SPOKEN[word] ?? 0.001, 0.001)
  return Math.min(1, Math.max(0.1, Math.log(1 / share) / Math.log(1000)))
}

/*
 * The same for a service in another language, where no services were measured:
 * from how often its Bible uses each word (tests/asr/bible-words.mjs, which
 * has how nearly as good that was in English). Read when the first is needed.
 */
let others: { language: string; says: Map<string, number> | null } = { language: '', says: null }
const inOtherWords = (): Map<string, number> | null => {
  const language = heardLanguage() ?? ''
  if (language === others.language) return others.says
  const named = namedLanguage(language)
  const lines = named ? (BIBLE_WORDS as Record<string, Record<string, string>>)[named === 'zh-hant' ? 'zh' : named] : undefined
  const says = lines ? new Map(Object.entries(lines).flatMap(([n, words]) => words.split(' ').map((w): [string, number] => [w, Math.max(0.1, Number(n))]))) : null
  others = { language, says }
  return says
}

/**
 * Chinese and Japanese are compared two characters at a time, each with the
 * next (shared/words.ts `paired`): a word of theirs is about two characters,
 * so of these as many again as there would be words.
 */
const isHalf = (word: string): boolean => word.length === 2 && isUnspaced(word)
/** How much hearing a word says, as a part of all that is heard of a slide. */
const evidenceOf = (word: string): number => (isHalf(word) ? rarity(word) / 2 : rarity(word))
/** As many words in a row, counted as these are. */
const inRow = (count: number, words: string[]): number => (words.some(isHalf) ? count * 2 - 1 : count)

export interface DeckOptions {
  /**
   * Whether the deck is preached from front to back, as a sermon is. Out of
   * order, a slide is reached by how much of it has been said; in order, the
   * next slide is expected and anywhere else needs much more.
   */
  inOrder?: boolean
  /** What words mean, for a turn to the next point (see TURN); without it the deck goes on by words alone. */
  meaning?: DeckMeaning
}

/**
 * What a few words mean: a sentence model's vector for them, of length one
 * (director/meaning.ts). Worked out elsewhere and not at once, so a meaning not
 * known yet is asked for, and the follower is told when it is (`meant`).
 */
export interface DeckMeaning {
  /** The meanings of `texts`, worked out ahead of their need, after any wanted now. */
  prepare(texts: string[]): void
  /** The meaning of `text` if it is known; if not, it is worked out next. */
  of(text: string): Float32Array | undefined
}

const dot = (a: Float32Array, b: Float32Array): number => {
  let sum = 0
  for (let d = 0; d < a.length; d += 1) sum += a[d]! * b[d]!
  return sum
}

/** A word as heard, to match a paragraph's words again as it is put right (see `fresh`). */
const heardWord = (w: string): string => folded(w).replace(/[’‘]/g, "'").replace(/[^\p{L}\p{M}\p{N}']/gu, '')

/*
 * A verse the app put up over the sermon's slides, and the slides taking the
 * screens back.
 *
 * Auto live puts up a verse the preacher reads that no slide quotes, ranked
 * above a slide so that nothing automatic covers a congregation's reading.
 * Over a sermon followed from its deck that rank held the screens for the
 * whole of "Clear after", two minutes, refusing every move of the deck, and
 * then left them empty until the deck next moved: over six recorded sermons
 * the app had a verse up for 1,203 of the 4,939 seconds the livestream showed
 * the deck, and nothing at all for 533 more. The operators on those streams
 * put a verse up while it was read and went back to the sermon's slide as
 * soon as the preacher did.
 *
 * So the verse gives way to the deck once the preacher has gone back to it:
 * at once to a slide asked for ("next slide") or to one quoting the verse now
 * being read, and to a slide being preached once the verse has been up long
 * enough to be read (VERSE_FIRST_MS).
 */
export const VERSE_FIRST_MS = 10_000

/** Whether a move of the deck may take the screens from a verse the app put up `upMs` ago. */
export const takesFromVerse = (why: string, upMs: number): boolean => {
  if (why === 'words') return upMs >= VERSE_FIRST_MS
  return true
}

/**
 * The words of a paragraph not heard before, as it grows and as its words are
 * revised.
 *
 * The recogniser's first pass at a paragraph is rewritten when it settles, and
 * a word it cut off or misheard is put right: on 12 Apr "this message is
 * titled Umili and obedience" settled as "…titled Humility and obedience".
 * Counting the words heard by their place, as the follower did, never heard
 * the word put right, nor any settled word that landed on a place the first
 * pass had already filled. Here the new text is lined up with what was heard
 * of it — the same opening, then word for word in order — and only the words
 * that were not there before are new.
 */
const reheard = (was: string[], now: string[]): number[] => aligned(was, now).flatMap((old, k) => (old < 0 ? [k] : []))

/** For each word of `now`, where it was in `was`, or -1 for a word not heard before (see `reheard`). */
const aligned = (was: string[], now: string[]): number[] => {
  let same = 0
  while (same < was.length && same < now.length && was[same] === now[same]) same += 1
  const out = now.map((_, k) => (k < same ? k : -1))
  const a = was.slice(same)
  const b = now.slice(same)
  if (!a.length) return out
  // The longest run of the old tail's words kept in order in the new one; the new words are the rest.
  const lcs: number[][] = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0))
  for (let i = a.length - 1; i >= 0; i -= 1) {
    for (let j = b.length - 1; j >= 0; j -= 1) {
      lcs[i]![j] = a[i] === b[j] ? lcs[i + 1]![j + 1]! + 1 : Math.max(lcs[i + 1]![j]!, lcs[i]![j + 1]!)
    }
  }
  let i = 0
  let j = 0
  while (j < b.length) {
    if (i < a.length && a[i] === b[j]) {
      out[same + j] = same + i
      i += 1
      j += 1
    } else if (i < a.length && lcs[i + 1]![j]! >= lcs[i]![j + 1]!) i += 1
    else j += 1
  }
  return out
}

/**
 * The lines of a slide the preacher may be heard saying as written (see
 * LINE_RUN): its heading, and its other lines, each as the follower compares
 * its words.
 */
const lineCues = (title: string, own: string, alone: (word: string) => boolean, inLine = LINE_RUN): string[][] => {
  const worth = (run: string[]): number => run.reduce((sum, w) => sum + evidenceOf(w), 0)
  const cues = new Map<string, string[]>()
  const heading = tokens(title)
  if (heading.length === 1 && rarity(heading[0]!) >= HEADING_ALONE && alone(heading[0]!)) cues.set(heading[0]!, heading)
  for (const line of [title, ...own.split('\n')]) {
    const words = tokens(line)
    const run = inRow(inLine, words)
    // A line that names scripture is the verse's to follow (see `slideQuoting`), not words to listen for.
    if (words.length < 2 || (words.length <= run && parseReferences(writtenInEnglish(line)).length > 0)) continue
    const runs = words.length <= run ? [words] : Array.from({ length: words.length - run + 1 }, (_, k) => words.slice(k, k + run))
    for (const run of runs) if (worth(run) >= LINE_EVIDENCE) cues.set(run.join(' '), run)
  }
  return [...cues.values()]
}

type Quoted = { bookIndex: number; chapter: number; verse: number; text?: string }

export class DeckFollower {
  readonly itemId: string
  readonly inOrder: boolean
  private readonly known: Known[]
  /** How rarely the deck uses each word: a word on every slide names none of them. */
  private readonly weight = new Map<string, number>()
  private readonly count: number
  /** Point number to the slide headed with it. */
  private readonly points = new Map<number, number>()
  /** The points each slide has a line for, "Point 1: Activated by Uncompromising Faith" (see `requests`). */
  private readonly pointLines: Array<Set<number>> = []
  /** Each verse a slide quotes, as "book|chapter|verse", to the slides quoting it. */
  private readonly carries = new Map<string, number[]>()
  /** The slides that quote any verse. */
  private readonly carrying = new Set<number>()
  /** Each slide's own words, in order. */
  private readonly shows: string[][]
  private readonly ownWords: Array<Set<string>>
  /** Each slide's lines, to hear said as written (see LINE_RUN). */
  private readonly cues: string[][][]
  /** Each slide's lines of its own words, two words or more (see COVERED_SHARE). */
  private readonly lineSets: Array<Array<Set<string>>>
  /** The words heard since the slide up went up, and in the few seconds before (see COVERED_SHARE). */
  private since = new Set<string>()
  /** And as they hold the slide when said (see LINE_HELD_RUN). */
  private readonly heldCues: string[][][]
  private place: number | null = null
  /** The slide the deck was at before `place`. */
  private cameFrom: number | null = null
  private heard: Array<{ at: number; words: string[] }> = []
  /** The last few seconds' words, through moves: a line said as the deck moves is still one line. */
  private recent: Array<{ at: number; words: string[] }> = []
  private movedAt = -Infinity
  /** Requests already acted on, per transcript paragraph. */
  private asked = new Map<string, number>()
  /** Each paragraph's words as last heard, compared as the follower compares them. */
  private paragraphs = new Map<string, string[]>()
  /** When each slide was last left. */
  private left = new Map<number, number>()
  /**
   * Whether the slide up is known to be the one being preached: the operator
   * put it there, it was asked for, or its words have been said since the
   * words took the deck to it. See `hear` on going back.
   */
  private confirmed = true
  /**
   * Whether the words took the deck to the slide up on a line of it said as
   * written (see LINE_RUN): the preacher read it out, so it is the slide being
   * preached, and neither the words nor a verse of the slide before take the
   * deck back from it. Over 21 recorded sermons (18 Dec) three moves back came
   * after such a move, all three from the slide being preached (12 Jul, 2 Aug,
   * 13 Sep); the moves back that put an early move right came after moves on
   * other words. Three words in a row of a longer line hold it less: only
   * against a verse said with them (`linedFully` false; see SAID_WITH_MS).
   */
  private lined = false
  /** Whether that line was said in full (see LINE_HELD_RUN). */
  private linedFully = false
  /** The slide a line said as written is taking the deck to, until the move is taken (see `moved`), and whether in full. */
  private lineTo: number | null = null
  private lineFully = false
  /** When words were last heard (see SAID_WITH_MS). */
  private wordsAt = -Infinity
  /** A passage being read (see READ_GAP_MS): since when, its words in order, and when they were last heard. */
  private readingAt: number | null = null
  private readLast = -Infinity
  private passage = new Set<string>()
  /** Whether a verse the slide up carries has been named since it went up (see UNREAD_HOLD_MS). */
  private readHere = false
  /** The paragraph `fresh` last read, as it now reads, and which of its words were new (see `saysLine`). */
  private paragraph: { tokens: string[]; fresh: Set<number> } | null = null
  /** The words the recogniser has just taken back, which the words heard no longer say (see `hear`). */
  private retracted: string[] = []
  /** When requests left their paragraph as it settled (see CARRIED_MS). */
  private carried: number[] = []
  /** Whether the last move was a verse's, and not yet asked for (see `requests`). */
  private cameVerse = false
  /** The slide a verse took the deck back from, and when (see `hear`). */
  private backFrom: { slide: number; at: number } | null = null
  /** The last request acted on (see AGAIN_UNDO_MS). */
  private lastAsked: { kind: string; from: number | null; to: number; at: number } | null = null
  private readonly meaning?: DeckMeaning
  /** Each slide's heading, which a turn's meaning is weighed against (see `means`). */
  private readonly heads: string[] = []
  /** The last few paragraphs' words as heard, every one, with when each was first heard (see `lastSaid`). */
  private spoken = new Map<string, Array<{ w: string; at: number | null }>>()
  private spokenOrder: string[] = []
  /** A turn heard before its meaning was known: what was said, and where the deck was (see `meant`). */
  private turn: { text: string; next: number; place: number | null; movedAt: number; at: number } | null = null

  constructor(item: ServiceItem, options: DeckOptions = {}) {
    this.itemId = item.id
    this.inOrder = options.inOrder ?? true
    this.meaning = this.inOrder ? options.meaning : undefined
    this.count = item.slides.length
    const imported = item.tags?.includes('powerpoint') === true
    this.known = item.slides.map((slide) => know(slide, imported))
    this.shows = item.slides.map((slide) => tokens(sayings(slide, imported).own))
    this.ownWords = this.shows.map((words) => new Set(words))
    this.lineSets = item.slides.map((slide) =>
      sayings(slide, imported)
        .own.split('\n')
        .map((line) => new Set(tokens(line)))
        .filter((set) => set.size >= 2)
    )
    const cuesOf = (run: number): string[][][] =>
      item.slides.map((slide, i) => {
        const own = sayings(slide, imported).own
        const title = slide.title?.trim() || own.split('\n')[0] || ''
        return lineCues(title, own, (w) => this.ownWords.every((words, k) => k === i || !words.has(w)), run)
      })
    this.cues = cuesOf(LINE_RUN)
    this.heldCues = cuesOf(LINE_HELD_RUN)
    /*
     * The verses the slides quote, by reference. A chapter named without a
     * verse ("Isaiah 60") is a pointer, not a quotation, and quotes nothing.
     */
    item.slides.forEach((slide, i) => {
      for (const ref of parseReferences(verseSeparators(writtenInEnglish(slideText(slide))))) {
        if (!formatRef(ref).includes(':') || ref.endChapter !== undefined) continue
        const last = Math.min(ref.endVerse ?? ref.verse, ref.verse + 40)
        for (let v = ref.verse; v <= last; v += 1) {
          const key = `${ref.bookIndex}|${ref.chapter}|${v}`
          const on = this.carries.get(key) ?? []
          if (!on.includes(i)) on.push(i)
          this.carries.set(key, on)
          this.carrying.add(i)
        }
      }
    })
    // The slides headed with a point's number, "2. Shift from Park to Drive" or "Lesson 3": the first of each.
    item.slides.forEach((slide, i) => {
      const heading = (slide.title || slideText(slide).split('\n')[0] || '').trim()
      const n = /^(\d{1,2})\s*[.):]\s/.exec(heading)?.[1] ?? headedPoint(heading)
      if (n && !this.points.has(Number(n))) this.points.set(Number(n), i)
      this.pointLines[i] = new Set(slideText(slide).split('\n').flatMap((line) => /^\s*point\s*(\d{1,2})\b/i.exec(asAsked(line))?.[1] ?? []).map(Number))
    })
    const slidesWith = new Map<string, number>()
    for (const k of this.known) for (const w of k.words.keys()) slidesWith.set(w, (slidesWith.get(w) ?? 0) + 1)
    // Rare in the deck and rare in church speech: "Wednesday" on one slide, not "God" on most.
    for (const [w, n] of slidesWith) this.weight.set(w, Math.log(1 + this.count / n) * rarity(w))
    if (this.meaning) {
      item.slides.forEach((slide, i) => {
        const own = sayings(slide, imported).own
        const title = slide.title?.trim() || own.split('\n')[0] || ''
        this.heads[i] = title.replace(/\s+/g, ' ').trim()
      })
      this.meaning.prepare([...new Set(this.heads.filter(Boolean))])
    }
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
    for (const [w, counts] of k.words) {
      const weight = (this.weight.get(w) ?? 0) * counts
      all += weight
      if (said.has(w)) {
        got += weight
        hits += 1
        evidence += evidenceOf(w) * counts
      }
    }
    let pairs = 0
    for (const [p, counts] of k.pairs) if (saidPairs.has(p)) pairs += counts
    return { share: all ? got / all : 0, hits, evidence, pairs }
  }

  /** The words heard in the last TURN_WINDOW_MS, in their order. */
  private lastSaid(at: number): string {
    const out: string[] = []
    for (const id of this.spokenOrder) for (const x of this.spoken.get(id) ?? []) if (x.at !== null && x.at > at - TURN_WINDOW_MS && x.at <= at) out.push(x.w)
    return out.join(' ')
  }

  /**
   * Whether the speaker has just turned to slide `next` (see TURN): a turn in
   * the last few seconds, a word of the next slide said, no other slide's
   * words well ahead of the next's (as a jump would need), and what is being
   * said meaning the next slide's heading. A turn whose meaning is not known
   * yet waits for it (see `meant`).
   */
  private turnsTo(next: number, at: number, saidWords: Set<string>, saidPairs: Set<string>): boolean {
    if (!this.meaning || !this.heads[next]) return false
    if (this.backFrom && this.backFrom.slide === next && at - this.backFrom.at < VERSE_BACK_HOLD_MS) return false
    const text = this.lastSaid(at)
    if (!TURN.test(text)) return false
    const up = this.place === null ? undefined : this.known[this.place]
    const ahead = this.score(next, saidWords, saidPairs).words
    if ((up ? this.score(next, saidWords, saidPairs, up).words : ahead) < TURN_WORDS) return false
    for (let i = 0; i < this.count; i += 1) {
      if (i === next || i === this.place) continue
      if (this.score(i, saidWords, saidPairs).words >= ahead + JUMP_LEAD + FAR_LEAD * Math.max(0, Math.abs(i - next) - 1)) return false
    }
    const means = this.means(next, text)
    if (means === null) this.turn = { text, next, place: this.place, movedAt: this.movedAt, at }
    return means === true
  }

  /** Whether `text` means slide `next`'s heading, and more than the slide up's (TURN_MEANS, TURN_LEAD); null until all three meanings are known. */
  private means(next: number, text: string): boolean | null {
    const meaning = this.meaning!
    const v = meaning.of(text)
    const there = meaning.of(this.heads[next]!)
    const hereHead = this.place === null ? '' : (this.heads[this.place] ?? '')
    const here = hereHead ? meaning.of(hereHead) : undefined
    if (!v || !there || (hereHead && !here)) return null
    const to = dot(v, there)
    return to >= TURN_MEANS && to - (here ? dot(v, here) : 0) >= TURN_LEAD
  }

  /**
   * A turn whose meaning has been worked out since it was heard: the move it
   * makes, if the deck is still where it was then and nothing is being read.
   */
  meant(at: number): DeckMove | null {
    const turn = this.turn
    if (!turn) return null
    if (this.place !== turn.place || this.movedAt !== turn.movedAt || this.readingAt !== null || at - turn.at > TURN_WAIT_MS) {
      this.turn = null
      return null
    }
    const means = this.means(turn.next, turn.text)
    if (means === null) return null
    this.turn = null
    return means ? { to: turn.next, why: 'words' } : null
  }

  /*
   * A slide's words that are being said, each by how seldom church speech
   * uses it, and its word pairs said in order where at least one of the two
   * is not an everyday one. On 27 Sep the prayers before the sermon —
   * "in Jesus' name… the Holy Spirit… I decree and declare" — matched the
   * closing altar-prayers slide six words and three pairs to nothing, all of
   * them words every sermon says, and put the last slide up before the first.
   *
   * `apart`: words and pairs that do not count, because another slide says
   * them too (see `hear`).
   */
  private score(i: number, said: Set<string>, saidPairs: Set<string>, apart?: Known): { words: number; pairs: number } {
    const k = this.known[i]
    if (!k || k.words.size === 0) return { words: 0, pairs: 0 }
    let words = 0
    for (const [w, counts] of k.words) if (said.has(w) && !apart?.words.has(w)) words += evidenceOf(w) * counts
    let pairs = 0
    for (const [p, counts] of k.pairs) {
      if (!saidPairs.has(p) || apart?.pairs.has(p)) continue
      const [a = '', b = ''] = p.split(' ')
      if (Math.max(rarity(a), rarity(b)) >= PAIR_RARITY) pairs += counts
    }
    return { words, pairs }
  }

  /**
   * Whether the preacher is back on the slide the deck is at, after a verse:
   * as much of its words in the last few seconds (STILL_PREACHED_MS) as going
   * on to the next slide takes. Over six recorded sermons, less put the slide
   * back over verses the operator still had up, and more kept verses up
   * after the operator had the slide back.
   *
   * Leaving out any word the verse up shares with the slide. A slide often
   * puts the verse it cites in its own words, and reading or explaining the
   * verse is not going back to the slide: on 6 May "…that can cause that new
   * heart" after 2 Corinthians 4:6 ("…shined in our hearts") took the
   * screens back to "Paul's Journey to a New Heart" 22 s before the
   * operator, who waited for the next point. A word left out is a gap in
   * what was said, not closed up over: "new heart so that the desires" holds
   * no "new desires".
   */
  backOnSlide(at: number, verse: Set<string> = new Set()): boolean {
    if (this.place === null) return false
    const lately = this.heard.filter((h) => at - h.at <= STILL_PREACHED_MS && h.at > this.movedAt).flatMap((h) => h.words)
    const words = new Set(lately.filter((w) => !verse.has(w)))
    const pairs = new Set([...pairsOf(lately)].filter((p) => !p.split(' ').some((w) => verse.has(w))))
    const here = this.score(this.place, words, pairs)
    return here.words >= NEXT_EVIDENCE && here.pairs >= NEXT_PAIRS
  }

  /** Every verse the deck's slides quote, as "book|chapter|verse". */
  get verses(): string[] {
    return [...this.carries.keys()]
  }

  /** Whether slide `i` has a run of four of the words read, in order. */
  private quotes(i: number, read: string[]): boolean {
    const shown = this.shows[i] ?? []
    const runs = new Set<string>()
    const run = inRow(4, read)
    for (let k = 0; k + run <= shown.length; k += 1) runs.add(shown.slice(k, k + run).join(' '))
    for (let k = 0; k + run <= read.length; k += 1) if (runs.has(read.slice(k, k + run).join(' '))) return true
    return false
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
  slideQuoting(verses: Quoted[]): number | null {
    const on = new Set<number>()
    for (const v of verses) for (const i of this.carries.get(`${v.bookIndex}|${v.chapter}|${v.verse}`) ?? []) on.add(i)
    if (!on.size) return null
    if (this.place !== null && on.has(this.place)) {
      /*
       * Unless the slide up only names the passage and one just after it
       * prints it: then the passage being read is that slide. On 13 Sep the
       * title slide gave "Isaiah 60:1-3" under the sermon's name and the next
       * slide its words, and the operator put the words up as the preacher
       * began to read.
       */
      const read = tokens(verses.map((v) => v.text ?? '').join(' '))
      if (read.length && !this.quotes(this.place, read)) {
        const from = this.place
        const printing = from + 1 < this.count && on.has(from + 1) && this.quotes(from + 1, read) ? from + 1 : undefined
        if (printing !== undefined) return printing
      }
      return this.place
    }
    const from = this.place ?? -1
    /*
     * Back to the slide just left, when the words alone took the deck on and
     * its own words have not borne the move out, for a verse that slide carries
     * and the next one does not. On 13 May the fourth slide's Romans 8:9-11 was
     * read, and "that was where we ended last week ... this new heart" took the
     * deck on to the fifth, a review of last week; the fourth's other text, 1
     * Corinthians 6:19, read half a minute later, took it on to the seventh,
     * which quotes it too, and the deck stayed ahead of the sermon from there.
     */
    if (this.inOrder && this.place !== null && !this.confirmed && this.cameFrom === this.place - 1 && on.has(this.cameFrom) && !on.has(this.place + 1)) {
      /*
       * Not from a slide reached on a line of it said as written (see
       * `lined`): the preacher has gone on and is looking back. Nor on to
       * another slide quoting the verse: on 12 Jul the seventh slide's line
       * was read, then a verse the sixth and the ninth both carry, and the
       * deck went on to the ninth ten minutes early. It stays where it is.
       */
      return this.lined && (this.linedFully || this.wordsAt - this.movedAt <= SAID_WITH_MS) ? null : this.cameFrom
    }
    const ahead = [...on].filter((i) => i > from).sort((a, b) => a - b)
    /*
     * A deck preached in order goes onward, and not far: its title slide
     * lists the sermon's text ("Mark 11:22-24"), and reading verse 23 an hour
     * later is not a return to the title.
     */
    if (this.inOrder) return ahead[0] !== undefined && ahead[0] - from <= VERSE_REACH ? ahead[0] : null
    if (ahead.length) return ahead[0]!
    return [...on].sort((a, b) => b - a)[0]!
  }

  /**
   * A verse the preacher named, with the verses after it: while its words are
   * being read, words do not move the deck (see READ_GAP_MS). Called after the
   * deck has gone to any slide quoting it.
   */
  reading(verses: Quoted[], at: number): void {
    if (this.place !== null && verses.some((v) => this.carries.get(`${v.bookIndex}|${v.chapter}|${v.verse}`)?.includes(this.place!))) {
      this.readHere = true
    }
    const read = tokens(verses.map((v) => v.text ?? '').join(' '))
    if (read.length < 2) return
    if (this.readingAt === null) {
      this.readingAt = at
      this.passage = new Set()
    }
    for (const p of pairsOf(read)) this.passage.add(p)
    this.readLast = at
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
    this.goTo(index, at)
  }

  private goTo(index: number | null, at: number): void {
    if (index === this.place) return
    if (this.place !== null) this.left.set(this.place, at)
    this.cameFrom = this.place
    this.place = index
    this.movedAt = at
    this.since = new Set(this.recent.filter((h) => at - h.at <= 3_000).flatMap((h) => h.words))
    this.heard = []
    this.confirmed = true
    this.lined = false
    this.linedFully = false
    this.readHere = false
    this.cameVerse = false
  }

  /** Records a move this follower made, once the screens have taken it, and what it was made on. */
  moved(index: number, at: number, why: string = 'words'): void {
    const from = this.place
    this.goTo(index, at)
    if (why === 'words') this.confirmed = false
    this.lined = why === 'words' && index === this.lineTo
    this.linedFully = this.lined && this.lineFully
    this.lineTo = null
    this.lineFully = false
    this.cameVerse = why === 'verse'
    // A verse that took the deck back from a slide the words had taken it to (see `hear`).
    if (why === 'verse' && from !== null && index === from - 1) this.backFrom = { slide: from, at }
  }

  /**
   * The words of paragraph `line` to hear now, given its whole text so far:
   * the ones not heard before, and any the recogniser has since put right
   * (see `reheard`). Empty when there is nothing new.
   */
  fresh(line: string, text: string): string {
    const raw = spaced(text).split(WORDS).filter(Boolean)
    const kept = paired(raw)
      .map((w, at) => ({ w: raw[at]!, at, t: speechToken(w) }))
      .filter((x) => x.t)
    const now = kept.map((x) => x.t)
    const was = this.paragraphs.get(line)
    this.paragraphs.delete(line)
    this.paragraphs.set(line, now)
    if (this.paragraphs.size > 200) for (const key of [...this.paragraphs.keys()].slice(0, 100)) this.paragraphs.delete(key)
    const map = was ? aligned(was, now) : now.map(() => -1)
    const fresh = map.flatMap((old, k) => (old < 0 ? [k] : []))
    this.paragraph = { tokens: now, fresh: new Set(fresh) }
    const still = new Set(map.filter((old) => old >= 0))
    this.retracted = was ? was.filter((_, old) => !still.has(old)) : []
    if (this.meaning) {
      // Every word, the small ones too, for what they mean together; when each was first heard is set in `hear`.
      const raw = text.split(WORDS).filter(Boolean)
      const before = this.spoken.get(line)
      const same = before ? aligned(before.map((x) => heardWord(x.w)), raw.map(heardWord)) : raw.map(() => -1)
      if (!before) {
        this.spokenOrder.push(line)
        if (this.spokenOrder.length > 6) this.spoken.delete(this.spokenOrder.shift()!)
      }
      this.spoken.set(line, raw.map((w, k) => ({ w, at: same[k]! >= 0 ? before![same[k]!]!.at : null })))
    }
    if (!isUnspaced(text)) return fresh.map((k) => kept[k]!.w).join(' ')
    // Each of these is a character and the one after it: the stretches they make up, kept apart.
    const on = new Set(fresh.flatMap((k) => (isHalf(kept[k]!.t) ? [kept[k]!.at, kept[k]!.at + 1] : [kept[k]!.at])))
    return raw
      .map((w, at) => (on.has(at) ? w : on.has(at - 1) ? '|' : ''))
      .filter(Boolean)
      .join(' ')
  }

  /**
   * The slides a paragraph has asked for since it was last read.
   *
   * `text` is the whole paragraph so far, unsettled or settled; `line` is its
   * id. Only requests beyond those already acted on for it are returned.
   */
  requests(line: string, text: string, at: number = Date.now()): DeckMove[] {
    const all = slideRequests(asAsked(text))
    const done = this.asked.get(line) ?? 0
    if (all.length > done) this.asked.set(line, all.length)
    // Requests the recogniser took out of this paragraph as it settled, to begin the next one with (see CARRIED_MS).
    if (all.length < done) {
      for (let k = all.length; k < done; k += 1) this.carried.push(at)
      this.asked.set(line, all.length)
    }
    this.carried = this.carried.filter((t) => at - t <= CARRIED_MS)
    if (this.asked.size > 200) {
      for (const key of [...this.asked.keys()].slice(0, 100)) this.asked.delete(key)
    }
    const moves: DeckMove[] = []
    let place = this.place
    for (const request of all.slice(done)) {
      // One carried over from the paragraph before is the request already acted on.
      if (this.carried.length) {
        this.carried.shift()
        continue
      }
      /*
       * The next slide asked for after the words took the deck on, before the
       * slide's own words have borne the move out, is the slide they took it
       * to: the screens are asked to catch up with the sermon. On 12 Jul the
       * words took the deck to the fourth slide at 46:15 and "Next slide." at
       * 46:39 asked for it; on 11 Oct the seventh slide's heading,
       * said as the fifth ended, took the deck there three and a half minutes
       * early, and each "next slide" after it, the sermon's own, put up the
       * slide after the one it asked for.
       */
      if (request.kind === 'next' && place === this.place && this.place !== null && !this.confirmed) {
        this.confirmed = true
        continue
      }
      /*
       * And just after a verse took the deck there: on 2 Aug the key text's
       * Zechariah 4:6-10, named, put the second slide up at 39:22, and "So on
       * the next slide." at 39:31 asked for that slide, and took the deck on
       * to the third.
       */
      if (request.kind === 'next' && place === this.place && this.place !== null && this.cameVerse && at - this.movedAt <= VERSE_ASKED_MS) {
        this.cameVerse = false
        continue
      }
      let to: number | null = null
      if (request.kind === 'next') to = place === null ? 0 : place + 1
      else if (request.kind === 'back') to = place === null ? null : place - 1
      else if (request.kind === 'point') {
        /*
         * Only onward, and no further than the next slide: "Jesus is number
         * one" is not the first point again, and a point a slide or more
         * ahead is not the one being begun. On 30 Aug "lesson number one", an
         * aside while the fourth slide was preached, took the deck past the
         * fifth to the sixth, the first lesson's, which came two and a half
         * minutes later; over 20 recorded sermons no point named went further
         * than the next slide.
         */
        const headed = request.slide === undefined ? undefined : this.points.get(request.slide)
        to = headed !== undefined && (place === null || headed === place + 1) ? headed : null
        /*
         * Or the next slide, when a line of it is that point and no line of the
         * slide up is: on 8 Nov the seventh slide's points were its lines under
         * "Outline 2 Focus", "Point 1: Activated by Uncompromising Faith" the
         * first, and "…from that fourth man in the fire, point number one" began
         * it twelve seconds before its words took the deck there.
         */
        const n = request.slide
        if (to === null && place !== null && n !== undefined && this.pointLines[place + 1]?.has(n) && !this.pointLines[place]?.has(n)) to = place + 1
      } else if (request.slide !== undefined) to = this.numbered(request.slide)
      // "Back to that slide" just after a "next slide" takes it back; otherwise it is the slide up, again.
      if (request.kind === 'again') {
        const last = this.lastAsked
        if (last && last.kind === 'next' && last.to === place && at - last.at <= AGAIN_UNDO_MS) {
          to = last.from
          if (to === null) continue
          moves.push({ to, why: 'back' })
          place = to
          this.lastAsked = null
        } else if (place !== null) moves.push({ to: place, why: 'again' })
        continue
      }
      if (to === null || to < 0 || to >= this.count || to === place) continue
      moves.push({ to, why: request.kind })
      this.lastAsked = { kind: request.kind, from: place, to, at }
      place = to
    }
    return moves
  }

  /** The place of the slide numbered `n`, for "go to slide five"; null or -1 for none to go to. */
  protected numbered(n: number): number | null {
    return n - 1
  }

  /** Whether every line of the slide up has been said since it went up (see COVERED_SHARE). */
  private covered(): boolean {
    if (this.place === null) return false
    const lines = this.lineSets[this.place] ?? []
    if (!lines.length) return [...(this.ownWords[this.place] ?? [])].some((w) => this.since.has(w))
    return lines.every((set) => [...set].filter((w) => this.since.has(w)).length >= Math.ceil(COVERED_SHARE * set.size))
  }

  /** Whether a line of slide `i` (see LINE_RUN) ends in the words just heard. */
  private saysLine(i: number, fresh: number, paragraph: { tokens: string[]; fresh: Set<number> } | null, cues = this.cues): boolean {
    const said = this.recent.flatMap((h) => h.words)
    const up = this.place === null ? undefined : this.ownWords[this.place]
    for (const cue of cues[i] ?? []) {
      if (up && cue.every((w) => up.has(w))) continue
      for (let s = Math.max(0, said.length - fresh - cue.length + 1); s + cue.length <= said.length; s += 1) {
        if (cue.every((w, k) => said[s + k] === w)) return true
      }
      // Or in the paragraph as it now reads, taking in a word just heard: the recogniser puts words right in their places.
      if (!paragraph) continue
      const t = paragraph.tokens
      for (let s = 0; s + cue.length <= t.length; s += 1) {
        if (cue.every((w, k) => t[s + k] === w) && cue.some((_, k) => paragraph.fresh.has(s + k))) return true
      }
    }
    return false
  }

  /**
   * Settled words the speaker has just said; a move when they have gone on
   * to preach another slide, or null.
   */
  hear(text: string, at: number, explain?: (rows: Array<{ i: number; share?: number; hits: number; evidence?: number; pairs?: number }>) => void): DeckMove | null {
    const words = tokens(text)
    const paragraph = this.paragraph
    this.wordsAt = at
    this.paragraph = null
    for (const id of this.spokenOrder) for (const x of this.spoken.get(id) ?? []) if (x.at === null) x.at = at
    /*
     * A word the recogniser puts right replaces the one it corrects. On 13 Sep
     * "talk about the prodigal song" settled as "will we talk about the
     * prodigal son?", the eighth slide's last line as written; heard as they
     * arrived, "son" came after "song", the line never read as written, and the
     * words took the deck there a minute late. On 8 Nov "activ", "uncomprom"
     * and "fate" stood among "activated by an uncompromising faith", the
     * seventh slide's first point, until each was put right.
     */
    const retracted = this.retracted
    this.retracted = []
    for (const gone of retracted) {
      for (const list of [this.heard, this.recent]) {
        for (let e = list.length - 1; e >= 0; e -= 1) {
          const k = list[e]!.words.lastIndexOf(gone)
          if (k < 0) continue
          list[e] = { at: list[e]!.at, words: list[e]!.words.filter((_, j) => j !== k) }
          break
        }
      }
    }
    if (words.length) {
      this.heard.push({ at, words })
      this.recent.push({ at, words })
      for (const w of words) this.since.add(w)
    }
    // Strictly after the move: the words that made it belong to the slide it went to, and keep that slide up.
    this.heard = this.heard.filter((h) => at - h.at <= WORDS_WINDOW_MS && h.at > this.movedAt)
    this.recent = this.recent.filter((h) => at - h.at <= LINE_WITHIN_MS)

    if (this.readingAt !== null) {
      // A pair of the passage's words heard across two arrivals: on 13 May Romans 8:11 came a word or two at a time, "Spirit", "who dwells in you".
      const tail = this.recent.flatMap((h) => h.words).slice(-(words.length + 1))
      if ([...pairsOf(tail)].some((p) => this.passage.has(p))) this.readLast = at
      if (at - this.readLast <= READ_GAP_MS && at - this.readingAt <= READ_MAX_MS) {
        return null
      }
      // Read: what was heard during it is not preaching.
      this.heard = this.heard.filter((h) => h.at > this.readLast)
      this.recent = this.recent.filter((h) => h.at > this.readLast)
      this.readingAt = null
    }

    const said = this.heard.flatMap((h) => h.words)
    const saidPairs = pairsOf(said)
    const saidWords = new Set(said)
    const score = (i: number, ws = saidWords, ps = saidPairs): { words: number; pairs: number } => this.score(i, ws, ps)

    /*
     * A slide the words took the deck to is confirmed by its own words: what
     * it says that the slide before it does not, as much as going on to it
     * takes.
     */
    if (this.inOrder && !this.confirmed && this.place !== null) {
      const before = this.cameFrom === null ? undefined : this.known[this.cameFrom]
      const mine = this.score(this.place, saidWords, saidPairs, before)
      if (mine.words >= NEXT_EVIDENCE && mine.pairs >= NEXT_PAIRS) this.confirmed = true
    }

    if (at - this.movedAt < (this.inOrder ? SERMON_SLIDE_MS : SETTLE_AFTER_MOVE_MS)) return null
    if (!this.inOrder) {
      if (said.length < NEXT_WORDS) return null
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

    // A slide whose verses have not been read yet keeps the screens a while for them (UNREAD_HOLD_MS).
    if (this.place !== null && this.place > 0 && this.carrying.has(this.place) && !this.readHere && at - this.movedAt < UNREAD_HOLD_MS) {
      return null
    }
    const next = this.place === null ? 0 : this.place + 1
    this.lineTo = null
    if (next < this.count && words.length && this.saysLine(next, words.length, paragraph)) {
      this.lineTo = next
      this.lineFully = this.saysLine(next, words.length, paragraph, this.heldCues)
      return { to: next, why: 'words' }
    }
    if (next < this.count && this.turnsTo(next, at, saidWords, saidPairs)) return { to: next, why: 'words' }
    /*
     * Nor, on its words alone, to a slide a verse took the deck back from a
     * minute ago: those words were not its, and the same talk goes on. On 13
     * May 1 Corinthians 6:19 took the deck back to the fourth slide from the
     * review the recap's words had put up, and at 25:24 the same talk of last
     * week's new heart took it there again, 22 s before the review was begun.
     */
    if (this.backFrom && this.backFrom.slide === next && at - this.backFrom.at < VERSE_BACK_HOLD_MS) return null
    if (said.length < NEXT_WORDS) return null

    const here = this.place === null ? { words: 0, pairs: 0 } : score(this.place)
    const scores = this.known.map((_, i) => ({ i, ...score(i) }))
    explain?.(scores.map((x) => ({ i: x.i, hits: x.words, pairs: x.pairs })))
    const lately = this.heard.filter((h) => at - h.at <= STILL_PREACHED_MS).flatMap((h) => h.words)
    const latelySaid = new Set(lately)
    const latelyPairs = pairsOf(lately)
    const hereLately = this.place === null ? 0 : score(this.place, latelySaid, latelyPairs).words
    const nextLately = next < this.count ? score(next, latelySaid, latelyPairs).words : 0

    /*
     * The next slide, on a little evidence, if it is ahead of where we are
     * over the last few seconds (see STILL_PREACHED_MS) — and ahead of any
     * other slide unless that one clearly leads it. A deck repeats itself: the
     * 27 Sep sermon opened on Leviticus 6:12-13 in the NKJV and closed on 6:13
     * in the King James, and the reading at the start matched the closing
     * slide a little better, word for word, than the slide that came next.
     *
     * And the further a slide is from where the sermon has got to, the more it
     * has to lead by: a deck preached in order skips a slide now and then, not
     * thirteen. The closing slide is long, so it gathers more of any passage's
     * words than a short one does, which is not the same as being preached.
     *
     * The evidence for the next slide is what it says that the slide up does
     * not. Neighbouring slides share their subject: on 8 Nov "Getting His
     * Help" was the sixth slide's heading and the seventh's, and the sixth's
     * own words — getting help, obey — took the deck on 27 s before the
     * seventh's first line; on 13 Sep the reading of Isaiah 60 on the second
     * slide took it to the third, whose "covered with darkness" the passage
     * says, two minutes before its point was begun.
     */
    const lead = (i: number): number => JUMP_LEAD + FAR_LEAD * Math.max(0, Math.abs(i - next) - 1)
    const ahead = scores[next]
    /*
     * A slide further on is no rival: the words never take the deck past the
     * next slide (see below), so one further on that leads only kept the next
     * one back. Over 21 recorded sermons (18 Dec) it did twice, both times
     * with the next slide being preached (3 Jun's second, 8 Nov's fourth).
     */
    const rivals = scores.filter((s) => s.i !== next && s.i !== this.place && s.i < next)
    const up = this.place === null ? undefined : this.known[this.place]
    const told = up && next < this.count ? this.score(next, saidWords, saidPairs, up) : ahead
    if (
      ahead &&
      told &&
      ((told.words >= (this.covered() ? COVERED_EVIDENCE : NEXT_EVIDENCE) && told.pairs >= NEXT_PAIRS) || told.words >= NEXT_ALONE) &&
      (nextLately > hereLately || (told.words >= LATELY_SPARE && told.pairs >= NEXT_PAIRS)) &&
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
      /*
       * Never onward past the next slide. A sermon is preached through its
       * deck in order: on the livestreams of six services the operator went
       * on one slide at a time, the one exception coming back from the title
       * after a prayer. Nor are words that lead further on a sign of the next
       * slide: as often they are the slide up, preached in words a later one
       * says again. On 13 Sep, with the seventh slide up, its picture's
       * message, "obscurity may be a result of wrong choices", which the
       * ninth slide's first takeaway repeats, took the deck on to the eighth
       * four minutes before the operator; on 19 Jul "God's building", the
       * seventh slide's heading, took it from the fifth to the sixth 87 s
       * early. The next slide is reached on its own words, its lines, a verse
       * it carries or a request.
       */
      if (best.i > next) return null
      /*
       * Back, as far as the words say, to a slide left lately: that is how a
       * wrong move is put right. Not to one left minutes ago, which a sermon
       * looks back on: on 12 Apr, with the fifth slide up, the preacher summed
       * up the third, left five minutes before — "we are created by this
       * excellency for his excellency" — and the deck went back to it while
       * the operator stayed on the fifth.
       *
       * And only from a slide the words took the deck to and its own words
       * have not borne out since. A preacher looks back on the slide before
       * all the time — on 8 Nov the eighth slide's Isaiah 26:3 was read again
       * twice over the ninth, and the deck went back for it twice — and a
       * slide the operator put up, or one its own words have kept up, is where
       * the sermon is.
       */
      if (best.i < (this.place ?? 0)) {
        if (this.confirmed || this.linedFully) return null
        if (![...this.left].some(([k, t]) => k <= best.i && at - t <= BACK_WITHIN_MS)) return null
      }
      return { to: best.i, why: 'words' }
    }
    return null
  }
}

/**
 * A deck with disabled slides, followed as the deck without them.
 *
 * Its places are the enabled slides', so "next slide" and the words of the
 * sermon reach only those. To everything outside, a slide is its index in the
 * item, as everywhere else.
 */
class EnabledDeck extends DeckFollower {
  /** Each place's slide index. */
  private readonly at: number[]

  constructor(item: ServiceItem, options: DeckOptions = {}) {
    const at = item.slides.flatMap((slide, i) => (slide.disabled ? [] : [i]))
    super({ ...item, slides: at.map((i) => item.slides[i]!) }, options)
    this.at = at
  }

  /** The place a slide is at: for a disabled one the operator put up, that of the slide before it, so the next follows it. */
  private placeOf(index: number): number | null {
    const after = this.at.findIndex((i) => i > index)
    const place = (after < 0 ? this.at.length : after) - 1
    return place < 0 ? null : place
  }

  private out(move: DeckMove | null): DeckMove | null {
    return move && { ...move, to: this.at[move.to]! }
  }

  override get slide(): number | null {
    const place = super.slide
    return place === null ? null : this.at[place]!
  }

  override sync(index: number | null, at: number): void {
    super.sync(index === null ? null : this.placeOf(index), at)
  }

  override moved(index: number, at: number, why?: string): void {
    super.moved(this.at.indexOf(index), at, why)
  }

  override requests(line: string, text: string, at?: number): DeckMove[] {
    return super.requests(line, text, at).map((move) => this.out(move)!)
  }

  override hear(...said: Parameters<DeckFollower['hear']>): DeckMove | null {
    return this.out(super.hear(...said))
  }

  override meant(at: number): DeckMove | null {
    return this.out(super.meant(at))
  }

  override slideQuoting(verses: Quoted[]): number | null {
    const place = super.slideQuoting(verses)
    return place === null ? null : this.at[place]!
  }

  protected override numbered(n: number): number | null {
    return this.at.indexOf(n - 1)
  }
}

/** The follower of a presentation: of its enabled slides only, when some are disabled. */
export const followerOf = (item: ServiceItem, options?: DeckOptions): DeckFollower =>
  item.slides.some((slide) => slide.disabled) ? new EnabledDeck(item, options) : new DeckFollower(item, options)

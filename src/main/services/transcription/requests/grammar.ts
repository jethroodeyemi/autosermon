/**
 * What the room asked the desk for, read out of settled words.
 *
 * A congregation's screens are driven by an operator who is being spoken to:
 * "media, can you please give us Zechariah chapter 4", "next verse please",
 * "bring it back, please". Fifteen recorded services were read end to end to
 * find out what that really sounds like — 83 requests among 23,288
 * utterances, about one every sixteen minutes, 59 of them aimed at the desk.
 * This module turns such a window of words into one intent, or into nothing.
 *
 * It is pure, and separate from the wiring beside it, for the reason
 * `screen-rank.ts` is separate from `program.ts`: the part a congregation
 * experiences has to be testable without Electron.
 *
 * Three findings shape every rule here, each of them measured rather than
 * imagined:
 *
 * 1. The dangerous rules are the ones that name nothing. "Verse 7." is an
 *    instruction in one service and the middle of a sermon in another — the
 *    same words. So a number only moves the screens when something else in
 *    the same breath addresses the desk, and only inside the passage already
 *    up. What cannot be resolved against real state is refused, never
 *    guessed.
 * 2. The app re-reads a settled paragraph as it grows, so a phrase that
 *    matched once is offered again and again. One "the next verse" walked a
 *    congregation from Psalm 24:3 to 24:10 in seventeen seconds in a replay
 *    of a real service. Every trigger must therefore begin in the words that
 *    have just arrived, and the caller consumes it (see `index.ts`).
 * 3. Unsettled words are not read at all. Every wrong screen found in the
 *    replays came from a half-heard pass: Psalm 13:6 for a Psalm 138:8
 *    request, Mark 11:20 for Mark 11:23. A citation still reaches the
 *    screens in under a second through the detector's own provisional path;
 *    a request waits for the settled line, a median of nought seconds later
 *    and 1.3 s on average, on an utterance where the room is already waiting.
 */
import { normaliseForDetection, normaliseNumberWords, overlapScore } from '../detect'
import { parseReferences } from '../../bible/parser'
import type { Id, ProgramContent, RequestSettings, Verse, VerseRef } from '../../../../shared/types'

/** What is on the screens, and everything else a rule may resolve against. */
export interface World {
  live:
    /** `reading`: the passage a verse up a verse at a time belongs to (shared/passage.ts). */
    | { kind: 'scripture'; ref: VerseRef; verses: Verse[]; translation: string; reading?: VerseRef }
    | { kind: 'slide'; itemId: Id; index: number; count: number }
    | { kind: 'other' }
    | null
  /** The app is holding the screen, rather than an operator's own choice. */
  liveIsOurs: boolean
  liveAt: number
  /** The last few things the app put up, newest first. */
  history: Array<{ content: ProgramContent; at: number }>
  /** Every reference parsed lately, whether or not it reached a screen. */
  recentRefs: Array<{ ref: VerseRef; at: number }>
  installed: Array<{ id: string; name: string }>
  defaultTranslation: string
  /** Whether this passage exists in the bible that is loaded. */
  chapterHas: (ref: VerseRef) => boolean
  /** The words of one verse, for a request that can be checked against them. */
  verseText: (ref: VerseRef) => string
  singing: boolean
  now: number
  settings: RequestSettings
}

export type Intent =
  | { do: 'show-ref'; ref: VerseRef; translation?: string }
  | { do: 'verse-step'; delta: 1 | -1; from: number }
  | { do: 'verse-goto'; verse: number }
  | { do: 'chapter-step'; delta: 1 | -1 }
  | { do: 'slide-step'; delta: 1 | -1 }
  | { do: 'slide-goto'; index: number }
  | { do: 'restore' }
  | { do: 'hold' }
  | { do: 'release' }
  | { do: 'take-down' }
  | { do: 'translation'; id: string; sticky: boolean }
  | { do: 'stand-by'; book?: string }
  | { do: 'song'; title: string }
  | { do: 'notice'; why: string }

export interface Reading {
  intent: Intent
  /** Which rule read it, for the operator's strip and for support. */
  rule: string
  /** The words that triggered it, so the caller can consume exactly them. */
  span: string
  /** The clause it was heard in, verbatim enough to show an operator. */
  heard: string
}

/* ------------------------------------------------------------- the words */

/**
 * The window as the rules read it: spoken numbers as digits, lower case, and
 * only the punctuation a reference needs. A colon belongs to "4:7"; an
 * apostrophe to "ma'am"; everything else is a word boundary.
 */
const clean = (text: string): string =>
  normaliseNumberWords(text)
    .toLowerCase()
    .replace(/[^\w\s:']/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()

/**
 * Sentences, not comma-separated fragments.
 *
 * A comma is where a request and its politeness get separated ("Bring it
 * back, please") and where preaching pretends to finish an instruction ("And
 * the next verse, we see that the Lord is good"). Cutting there makes the
 * first two words of a sentence look like a whole utterance, and it lets a
 * quotation escape the words that introduced it: "Last Sunday I told them,
 * media, can you give us Isaiah 60 verse 1?" is one sentence and not a
 * request. Full stops, question marks and semicolons only.
 */
const clausesOf = (raw: string): string[] =>
  normaliseNumberWords(raw)
    .split(/[.;!?]+/)
    .map((part) => clean(part))
    .filter(Boolean)

const words = (text: string): string[] => text.split(' ').filter(Boolean)

/* ------------------------------------------------- who is being spoken to */

/**
 * The desk, by the names this church calls it — and not by the two that are
 * about something else entirely. "That is social media" is not a request,
 * and neither is "our media page".
 */
const deskIn = (clause: string, deskWords: string[]): string | null => {
  if (/\bsocial media\b|\bmedia (page|platform|handle|post|house|team is)\b/.test(clause)) return null
  for (const word of deskWords) {
    const at = new RegExp(`\\b${word}\\b`).exec(clause)
    if (at) return at[0]
  }
  return /\bthe booth\b|\bprojectionist\b/.exec(clause)?.[0] ?? null
}

/** The verbs a request is made with, as they were actually said. */
const ASK_VERBS = 'give|have|get|put|show|help|open|move|go|bring|project|read|look|find|pull|take'

const ASKS: RegExp[] = [
  // "can you please give us", "could we get", "can the technical please"
  new RegExp(`\\b(?:can|could|would|will|shall|may)\\s+(?:you|we|i|somebody|someone|anyone|the\\s+\\w+)\\b[^.]{0,24}?\\b(?:${ASK_VERBS})\\b`),
  // "if anyone can open", "if you could give"
  new RegExp(`\\bif\\s+(?:you|they|anyone|somebody|someone|we)\\s+(?:can|could|finds?)\\b[^.]{0,24}?\\b(?:${ASK_VERBS})\\b`),
  // "give me", "show us", "get me"
  new RegExp(`\\b(?:${ASK_VERBS})\\s+(?:me|us)\\b`),
  // "help me with Psalm 125"
  /\bhelp\s+(?:me|us)\b/,
  /\bdo\s+we\s+have\b/,
  new RegExp(`\\bcan\\s+the\\s+\\w+\\s+please\\b`)
]

/**
 * A prayer is not an instruction, however much it sounds like one.
 *
 * Scoped to the head and the tail of the clause, plus the phrase every prayer
 * here ends with. Anything looser reads "the Lord has done great things for
 * us" — Psalm 126:3, which a preacher was asking for — as prayer, and
 * switches the layer off through half a sermon.
 */
const PRAYER =
  /^(?:oh\s+)?(?:father|lord|god|jesus|holy spirit|almighty|my father)\b|\b(?:father|lord|jesus|holy spirit)\s*$|\bin (?:the (?:mighty )?name of jesus|jesus'? (?:mighty )?name)\b|\bwe (?:pray|ask|thank you)\b/

/** Somebody else's words, quoted. The desk is not being addressed. */
const REPORTED = /\b(?:he|she|they|i|we|you)\s+(?:said|says|told|asked|whispers?|whispered|replied)\b|\bsaying\b/

/** The object of the ask is God, so the ask is a prayer. */
const ASKS_GOD = /\b(?:give|show|ask|bring|say)\w*\s+(?:it\s+)?(?:to\s+)?(?:god|the lord|him|jesus|the father)\b/

const framed = (clause: string, world: World): string | null => {
  if (PRAYER.test(clause) || REPORTED.test(clause) || ASKS_GOD.test(clause)) return null
  const desk = deskIn(clause, world.settings.deskWords)
  if (desk) return desk
  for (const ask of ASKS) {
    const hit = ask.exec(clause)
    if (hit) return hit[0]
  }
  return null
}

/** "…very quickly please", "…sir" — the desk addressed by manner alone. */
const POLITE_END = /\b(?:please|quickly|sir|ma'am|ma)\s*$/

/**
 * Politeness travels with the request even when the recogniser puts a comma
 * in front of it: "Bring it back, please." is two clauses and one request.
 */
/** "please" within four words of the numbers, either side of them. */
const politeNear = (clause: string, refText: string): boolean => {
  const at = clause.indexOf(refText)
  if (at < 0) return false
  const before = words(clause.slice(0, at)).slice(-4).join(' ')
  const after = words(clause.slice(at + refText.length)).slice(0, 4).join(' ')
  return /\b(?:please|quickly|sir|ma'am)\b/.test(`${before} ${after}`)
}

const politeAfter = (window: string, span: string): boolean => {
  const at = window.indexOf(span)
  if (at < 0) return false
  const after = words(window.slice(at + span.length)).slice(0, 3).join(' ')
  return /\b(?:please|quickly|sir|ma'am|ma)\b/.test(after)
}

/* ----------------------------------------------------------- the targets */

const refsOf = (text: string): VerseRef[] => {
  try {
    return parseReferences(normaliseForDetection(text))
  } catch {
    return []
  }
}

const sameRef = (a: VerseRef, b: VerseRef): boolean =>
  a.bookIndex === b.bookIndex && a.chapter === b.chapter && (a.verse ?? 0) === (b.verse ?? 0)

/** The spoken forms of one translation: "kjv", "k j v", "king james". */
export const spokenForms = (id: string, name: string): string[] => {
  const lower = id.toLowerCase()
  const forms = new Set<string>([lower, name.toLowerCase()])
  forms.add(lower.split('').join(' '))
  const said: Record<string, string> = { k: 'kay', j: 'jay', v: 'vee', w: 'double u' }
  forms.add(
    lower
      .split('')
      .map((c) => said[c] ?? c)
      .join(' ')
  )
  const trimmed = name.toLowerCase().replace(/\s+(version|bible|translation|testament)$/i, '').trim()
  if (trimmed) {
    forms.add(trimmed)
    forms.add(trimmed.replace(/'s\b/g, ''))
  }
  return [...forms].filter(Boolean)
}

/* --------------------------------------------------------- the rules */

/** Whether a trigger begins in the words that have just arrived. */
const isFresh = (span: string, fresh: string): boolean => {
  if (!fresh) return false
  const head = words(span).slice(0, 3).join(' ')
  return head ? fresh.includes(head) : false
}

/**
 * The trigger among the words that have just arrived, not the first one in
 * the window.
 *
 * "...from verse 6. I think we should start from verse 9 because of our
 * time." is two cues of one service, and the window holds both numbers. The
 * rule took the first, found it was not new, and said nothing — so a man
 * moving his own reading from verse 6 to verse 9 was heard as nothing at all.
 */
const freshHit = (pattern: RegExp, window: string, fresh: string): RegExpExecArray | null => {
  const all = new RegExp(pattern.source, pattern.flags.includes('g') ? pattern.flags : `${pattern.flags}g`)
  for (let found = all.exec(window); found; found = all.exec(window)) if (isFresh(found[0], fresh)) return found
  return null
}

interface Ctx {
  window: string
  fresh: string
  clauses: string[]
  world: World
}

type Rule = (ctx: Ctx) => Reading | null

/**
 * K. A correction, which is said in a hurry and must overtake what it
 * corrects: "Jeremiah 23:29, 23:29, not 6". No frame is required — nobody
 * says "media" twice — and the wiring lets it past the rate limit.
 */
const correction: Rule = ({ window, fresh, world }) => {
  const hit = /\b(?:not\s+(?:that one|\d{1,3})|wrong\s+(?:verse|slide|chapter|scripture|one))\b/.exec(window)
  if (!hit || !isFresh(hit[0], fresh)) return null
  if (!world.liveIsOurs || world.live?.kind !== 'scripture') return null
  const wrong = /not\s+(\d{1,3})/.exec(hit[0])?.[1]
  const candidates = refsOf(window).filter(
    (ref) => !sameRef(ref, (world.live as { ref: VerseRef }).ref) && String(ref.verse ?? '') !== wrong
  )
  const ref = candidates[candidates.length - 1]
  if (!ref) return null
  if (!world.chapterHas(ref)) return { intent: { do: 'notice', why: `that passage is not in ${world.defaultTranslation}` }, rule: 'correction', span: hit[0], heard: window }
  return { intent: { do: 'show-ref', ref }, rule: 'correction', span: hit[0], heard: window }
}

/**
 * A. A reference wrapped in a request. The commonest thing anybody asks for:
 * sixteen of the eighty-three, and never once a bare citation — the frame is
 * always there, or the clause ends in "please".
 */
const showRef: Rule = ({ window, fresh, clauses, world }) => {
  if (!world.settings.scripture) return null
  const refs = refsOf(window)
  if (!refs.length) return null
  const ref = refs[refs.length - 1]
  const asked = clauses.find((clause) => framed(clause, world))
  const refText = new RegExp(`\\b${ref.chapter}\\b`).exec(window)?.[0] ?? String(ref.chapter)
  /*
   * Politeness beside the reference is a request too: "Psalm 126 verse two
   * please", "Song of Solomon chapter 3 please let's start from verse one",
   * "Mark 11:23 very quickly please". It has to be near the numbers — a
   * "please" at the other end of a sermon sentence is not an instruction.
   */
  /*
   * And on the politeness path the citation has to be a citation: a verse
   * said out loud, or a colon. "Letters that Jesus wrote to the church in
   * Revelation chapter 1, 2, 3, please take note" is a preacher listing
   * chapters, and it was the one sermon sentence this path put on a screen
   * across fifteen services.
   */
  const cites = /\bverse\b/.test(window) || /\d\s*:\s*\d/.test(window)
  const polite = cites
    ? clauses.find((clause) => /\d/.test(clause) && (POLITE_END.test(clause) || politeNear(clause, refText)))
    : undefined
  const frame = asked ? framed(asked, world) : null
  const span = frame ?? (polite ? refText : '')
  if (!span) return null
  // The frame and the reference must be one request, not two thoughts.
  if (!isFresh(span, fresh) && !isFresh(refText, fresh)) return null
  const heard = asked ?? polite ?? window
  if (!world.chapterHas(ref)) {
    return { intent: { do: 'notice', why: 'that passage is not in this bible' }, rule: 'show-ref', span, heard }
  }
  /*
   * Never re-show what is already up.
   *
   * A request is discussed after it is carried out — "I can run it through
   * here if we don't have it", "thank you my dear", "you don't have it okay"
   * — and each of those breaths still holds the reference. Showing it again
   * restarts the card the congregation is reading; giving it more time is
   * what the room actually wants.
   */
  if (world.live?.kind === 'scripture' && sameRef(world.live.ref, ref) && world.liveIsOurs) {
    return { intent: { do: 'hold' }, rule: 'already-up', span, heard }
  }
  const named = world.settings.translation ? translationNamed(window, world) : null
  return { intent: { do: 'show-ref', ref, translation: named?.id }, rule: 'show-ref', span, heard }
}

const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/**
 * A version named where a version is named: "in the Amplified", "GNT please".
 *
 * `said` is the words that named it, which is what has to be fresh. It used to
 * be the version's full name, so "switch to the New King James" was never
 * fresh — nobody says "New King James Version" — and was dropped. The longest
 * name that matches wins, so "the New King James" is not read as the KJV.
 */
const translationNamed = (window: string, world: World): { id: string; name: string; said: string } | null => {
  let best: { id: string; name: string; said: string; length: number } | null = null
  for (const t of world.installed) {
    for (const form of spokenForms(t.id, t.name)) {
      const f = escapeRe(form)
      const naming = new RegExp(
        `\\b(?:in|into|using|to|give me|give us|have|want|read|the)\\s+(?:the\\s+)?${f}\\b|\\b${f}\\s+(?:version|translation|testament|bible)\\b`
      ).exec(window)
      if (naming && (!best || form.length > best.length)) best = { ...t, said: naming[0], length: form.length }
    }
  }
  return best ? { id: best.id, name: best.name, said: best.said } : null
}

/**
 * A version asked for with nothing else in the sentence: "In the Amplified.",
 * "In the King James, please." A sentence of its own that is only a version is
 * an instruction; "I read in the NLT translation" and "in the Amplified it
 * says…" carry more, and stay rule G's to refuse unless the desk was asked.
 */
const bareVersion = (clause: string, world: World): boolean => {
  const core = clause
    .replace(/^(?:(?:and|now|okay|ok|so|sorry|um|uh|er|please)\s+)+/, '')
    .replace(/(?:\s+(?:please|sir|ma'am|ma|quickly|now))+$/, '')
    .trim()
  const m = /^(?:in|into)\s+(?:the\s+)?(.+)$/.exec(core)
  if (!m) return false
  const said = m[1]
  const bare = said.replace(/\s+(?:version|translation|bible)$/, '')
  // The whole of what is left has to be the version, not merely contain one.
  const candidates = [said, bare, `the ${said}`, `the ${bare}`]
  return (
    world.installed.some((t) => {
      const forms = spokenForms(t.id, t.name)
      return forms.includes(said) || forms.includes(bare)
    }) ||
    OTHER_VERSIONS.some(([, pattern]) => candidates.some((s) => pattern.exec(s)?.[0].trim() === s))
  )
}

/** Any version name at all, installed or not, for the "not installed" notice. */
const OTHER_VERSIONS: Array<[string, RegExp]> = [
  ['GNT', /\bgood news\s+(?:bible|translation|testament|version)?\b|\bg n t\b|\bgnt\b/],
  ['NLT', /\bnew living\s+(?:translation|bible)?\b|\bn l t\b|\bnlt\b/],
  ['AMP', /\bamplified\b/],
  ['NIV', /\bnew international\b|\bn i v\b|\bniv\b/],
  ['ESV', /\benglish standard\b|\be s v\b|\besv\b/],
  ['MSG', /\bthe message\b/]
]

/**
 * G. The same passage in another version. Twice in these recordings the desk
 * answered out loud that it did not have the one asked for, so "not
 * installed" is a real outcome and it must reach the operator rather than a
 * screen.
 */
const translation: Rule = ({ window, fresh, clauses, world }) => {
  if (!world.settings.translation) return null
  const asked = clauses.find(
    (clause) =>
      framed(clause, world) || /\bhow does the\b|\b(?:switch|change|use)\b/.test(clause) || bareVersion(clause, world)
  )
  if (!asked) return null
  const named = translationNamed(window, world)
  if (named) {
    const span = named.said
    if (!isFresh(span, fresh)) return null
    if (named.id.toLowerCase() === world.defaultTranslation.toLowerCase() && !refsOf(window).length) return null
    // A reference in the same breath is rule A's, and the version is for that
    // reading only — the regression that once kept a version for a morning.
    if (refsOf(window).length) return null
    if (world.live?.kind !== 'scripture') {
      return { intent: { do: 'notice', why: 'no verse is up' }, rule: 'translation', span, heard: asked }
    }
    return { intent: { do: 'translation', id: named.id, sticky: true }, rule: 'translation', span, heard: asked }
  }
  for (const [id, pattern] of OTHER_VERSIONS) {
    const hit = pattern.exec(window)
    if (!hit) continue
    if (world.installed.some((t) => t.id.toLowerCase() === id.toLowerCase())) continue
    if (!isFresh(hit[0], fresh)) continue
    return { intent: { do: 'notice', why: `${id} is not installed` }, rule: 'translation', span: hit[0], heard: asked }
  }
  return null
}

/**
 * E. The deck. The noun is what makes this safe: "the next one" is how a
 * preacher counts points, and it appears twenty-four times in the negatives.
 */
const deck: Rule = ({ window, fresh, clauses, world }) => {
  if (!world.settings.deck) return null
  const hit =
    /\b(?:next|previous|last|first)\s+slide\b/.exec(window) ??
    /\bmove on to the (?:next|first) slide\b/.exec(window) ??
    /\bgo back to (?:that|the) slide\b/.exec(window)
  if (!hit || !isFresh(hit[0], fresh)) return null
  const clause = clauses.find((c) => c.includes(hit[0])) ?? window
  if (PRAYER.test(clause) || REPORTED.test(clause)) return null
  if (world.live?.kind !== 'slide') {
    return { intent: { do: 'notice', why: 'no deck is loaded' }, rule: 'deck', span: hit[0], heard: clause }
  }
  if (/\bfirst slide\b/.test(hit[0])) return { intent: { do: 'slide-goto', index: 0 }, rule: 'deck', span: hit[0], heard: clause }
  const back = /\bprevious|last\b/.test(hit[0]) || hit[0].startsWith('go back')
  return { intent: { do: 'slide-step', delta: back ? -1 : 1 }, rule: 'deck', span: hit[0], heard: clause }
}

/**
 * F. Putting back what the screens moved off. The only restore language in
 * fifteen services is "bring it back, please" and "project it again" — and
 * what comes back is the whole card, in the version it was in.
 */
const RESTORE_MS = 180_000
const restore: Rule = ({ window, fresh, clauses, world }) => {
  if (!world.settings.scripture) return null
  const hit =
    /\b(?:bring|put|pull)\s+(?:it|that|them)\s+back\b/.exec(window) ??
    /\b(?:project|show|put|display)\s+(?:it|that)\s+(?:up\s+)?again\b/.exec(window) ??
    /\bgo back to (?:that|the)\s+(?:slide|verse|scripture|passage|one|screen)\b/.exec(window) ??
    /\b(?:show|give)\s+(?:me|us)\s+the\s+(?:last|previous)\s+(?:verse|slide|one|scripture)\b/.exec(window)
  if (!hit || !isFresh(hit[0], fresh)) return null
  const clause = clauses.find((c) => c.includes(hit[0])) ?? window
  const screenNoun = /\b(?:slide|verse|scripture|passage|screen)\b/.test(hit[0])
  if (!framed(clause, world) && !POLITE_END.test(clause) && !politeAfter(window, hit[0]) && !screenNoun) return null
  if (PRAYER.test(clause) || REPORTED.test(clause)) return null
  if (/\bslide\b/.test(hit[0]) && world.live?.kind === 'slide') {
    return { intent: { do: 'slide-step', delta: -1 }, rule: 'restore', span: hit[0], heard: clause }
  }
  const fresher = world.history.filter((h) => world.now - h.at < RESTORE_MS)
  if (!fresher.length) {
    return { intent: { do: 'notice', why: 'nothing to put back' }, rule: 'restore', span: hit[0], heard: clause }
  }
  return { intent: { do: 'restore' }, rule: 'restore', span: hit[0], heard: clause }
}

/**
 * B. "The next verse", which names nothing and so may only step inside the
 * passage that is up. The phrase has to end its clause: "the next verse says
 * you can't receive anything from God" is preaching, and it is the one false
 * fire the looser reading makes in fifteen services.
 */
const verseStep: Rule = ({ window, fresh, clauses, world }) => {
  if (!world.settings.scripture) return null
  const hit =
    /\b(?:the\s+)?(?:next|previous|preceding|following)\s+verse\b/.exec(window) ??
    /\b(?:go\s+)?back\s+(?:one|a)\s+verse\b/.exec(window) ??
    /\bthe\s+verse\s+before\b/.exec(window)
  if (!hit || !isFresh(hit[0], fresh)) return null
  const clause = clauses.find((c) => c.includes(hit[0])) ?? ''
  const after = clause.slice(clause.indexOf(hit[0]) + hit[0].length).trim()
  const ends = after === '' || /^(?:please|sir|ma|ma'am|quickly|now|for us|media|technical|\d{1,3})$/.test(after)
  if (!ends) return null
  if (PRAYER.test(clause) || REPORTED.test(clause)) return null
  if (world.live?.kind !== 'scripture') {
    return { intent: { do: 'notice', why: 'no verse is up' }, rule: 'verse-step', span: hit[0], heard: clause }
  }
  const back = /previous|preceding|back|before/.test(hit[0])
  const verses = world.live.verses
  const from = back ? (verses[0]?.verse ?? 1) : (verses[verses.length - 1]?.verse ?? 1)
  return { intent: { do: 'verse-step', delta: back ? -1 : 1, from }, rule: 'verse-step', span: hit[0], heard: clause }
}

/**
 * The verses of the chapter up that the passage being read covers: the
 * reading a verse up a verse at a time belongs to, or the verses on the
 * screen. `last` is null where the reading runs on to the chapter's end.
 */
const passageSpan = (live: Extract<NonNullable<World['live']>, { kind: 'scripture' }>): { first: number; last: number | null } => {
  const onScreen = { first: live.verses[0]?.verse ?? 1, last: live.verses[live.verses.length - 1]?.verse ?? live.verses[0]?.verse ?? 1 }
  const reading = live.reading
  if (!reading || reading.bookIndex !== live.ref.bookIndex) return onScreen
  const chapter = live.ref.chapter
  const lastChapter = reading.endChapter ?? reading.chapter
  if (chapter < reading.chapter || chapter > lastChapter) return onScreen
  const first = Math.min(chapter === reading.chapter ? reading.verse : 1, onScreen.first)
  if (chapter < lastChapter || (reading.endVerse === undefined && reading.endChapter !== undefined)) return { first, last: null }
  return { first, last: Math.max(reading.endVerse ?? reading.verse, onScreen.last) }
}

/**
 * The words that make a bare number an instruction rather than a reading: the
 * desk addressed, or a move asked for ("go on to verse 20", "skip down to",
 * "back to"). Not "look at verse 2", which in fifteen services is a preacher
 * pointing the room at a verse three times and never a request; the reading
 * follower (bible/read-along.ts) puts it up if it is then read.
 */
const MARKERS =
  /\b(?:please|sir|ma'am|ma|brother|let'?s|let us|we should|start|go to|take|read|on to|onto|move to|skip to|skip down to|jump to|down to|back to|turn to|show|put up)\b/
const NUMBER_IS_READ = /\bverse\s+\d{1,3}\s+(?:says|said|reads|tells|is|was|talks|there)\b/

/**
 * C. "Verse 24, sir" — a number with somebody addressed within four words of
 * it. Thirty-one of the negatives are a preacher reading a verse number out
 * loud, so the marker is the whole rule, and a full reference anywhere in the
 * window hands the number back to rule A.
 */
const verseGoto: Rule = ({ window, fresh, clauses, world }) => {
  if (!world.settings.scripture) return null
  const hit = freshHit(/\b(?:from\s+)?verse\s+(\d{1,3})\b/, window, fresh)
  if (!hit) return null
  if (NUMBER_IS_READ.test(window)) return null
  /*
   * A reference in the words that have just arrived belongs to rule A, which
   * reads the book with it. One said earlier does not: "we're reading Joshua
   * 14 verse 6 to 14" and then, a breath later, "I think we should start from
   * verse 9 because of our time" is a man moving inside the passage that is
   * already up, and the reference behind him in the window was taking the
   * number away from both rules.
   */
  if (refsOf(fresh).length) return null
  const clause = clauses.find((c) => c.includes(hit[0])) ?? window
  if (PRAYER.test(clause) || REPORTED.test(clause)) return null
  const at = clause.indexOf(hit[0])
  const before = words(clause.slice(0, at)).slice(-4).join(' ')
  const after = words(clause.slice(at + hit[0].length)).slice(0, 4).join(' ')
  /*
   * The marker has to be beside the number, not merely somewhere in the
   * clause. "How can you get rid of all this world is reading in verse 32"
   * carries an ask ten words away and is a sermon; "Verse 24, sir" is an
   * instruction. Four words either side is what separates them.
   */
  const marked =
    MARKERS.test(before) ||
    MARKERS.test(after) ||
    Boolean(deskIn(before, world.settings.deskWords)) ||
    Boolean(deskIn(after, world.settings.deskWords)) ||
    ASKS.some((ask) => ask.test(`${before} verse ${hit[1] ?? ''} ${after}`))
  if (!marked && !world.settings.followReader) return null
  if (world.live?.kind !== 'scripture') {
    return { intent: { do: 'notice', why: 'no passage is up' }, rule: 'verse-goto', span: hit[0], heard: clause }
  }
  const verse = hit[1] ? Number(hit[1]) : 1
  if (!Number.isFinite(verse) || verse < 1) return null
  /*
   * Inside the passage being read, or just past it. A number outside that
   * belongs to something else entirely — and when somebody plainly asked for
   * it, saying so is better than moving the screens or staying silent.
   */
  const span = passageSpan(world.live)
  const chapter = world.live.ref.chapter
  if (verse < span.first - 3 || (span.last !== null && verse > span.last + 6)) {
    return {
      intent: { do: 'notice', why: `verse ${verse} is outside the passage that is up` },
      rule: 'verse-goto',
      span: hit[0],
      heard: clause
    }
  }
  if (!world.chapterHas({ ...world.live.ref, verse, endVerse: undefined })) {
    return {
      intent: { do: 'notice', why: `${world.live.ref.book} ${chapter} has no verse ${verse}` },
      rule: 'verse-goto',
      span: hit[0],
      heard: clause
    }
  }
  return { intent: { do: 'verse-goto', verse }, rule: 'verse-goto', span: hit[0], heard: clause }
}

/**
 * The last verse of a chapter, asked of the bible that is loaded rather than
 * kept in a table: eight questions, and no second list of verse counts to go
 * stale. 176 is Psalm 119, the longest chapter in the canon.
 */
const lastVerseOf = (world: World, ref: VerseRef): number | null => {
  const has = (verse: number): boolean => world.chapterHas({ ...ref, verse, endVerse: undefined })
  if (!has(1)) return null
  let low = 1
  let high = 176
  while (low < high) {
    const mid = Math.ceil((low + high) / 2)
    if (has(mid)) low = mid
    else high = mid - 1
  }
  return low
}

/**
 * E. A verse by where it sits rather than by its number: "from the first
 * verse", "show the last verse".
 *
 * Two of these are in the corpus, both of them the same ask — "and technical
 * if you can help us from the first verse quickly", "from the first verse." —
 * and the user asked for the other end of it. What keeps it off a sermon is
 * the shape rule B is held to: the phrase has to finish the clause, or be
 * asked for in the four words in front of it. "The last verse in the book of
 * Psalms" is a sermon, and it finishes nothing.
 */
const POSITION_TAIL = /^(?:please|sir|ma|ma'am|quickly|now|for us|media|technical|of it|of that|there)?$/
const versePosition: Rule = ({ window, fresh, clauses, world }) => {
  if (!world.settings.scripture) return null
  const hit = freshHit(/\b(?:the\s+)?(?:first|last|final)\s+verse\b/, window, fresh)
  if (!hit) return null
  if (refsOf(fresh).length) return null
  const clause = clauses.find((c) => c.includes(hit[0])) ?? window
  if (PRAYER.test(clause) || REPORTED.test(clause)) return null
  const at = clause.indexOf(hit[0])
  const before = words(clause.slice(0, at)).slice(-4).join(' ')
  const after = clause.slice(at + hit[0].length).trim()
  /*
   * Not MARKERS, which carries "read": "we read from the first verse last
   * week" is the commonest thing a preacher says about a passage, and it is
   * about last week. What is left is the words that only ask.
   */
  const asked =
    POSITION_TAIL.test(after) ||
    /\b(?:please|sir|ma'am|ma|let'?s|let us|we should|start from|go to|back to)\b/.test(before) ||
    Boolean(deskIn(before, world.settings.deskWords)) ||
    ASKS.some((ask) => ask.test(clause))
  if (!asked) return null
  if (world.live?.kind !== 'scripture') {
    return { intent: { do: 'notice', why: 'no passage is up' }, rule: 'verse-position', span: hit[0], heard: clause }
  }
  const first = /first/.test(hit[0])
  const verse = first ? 1 : lastVerseOf(world, world.live.ref)
  if (!verse) return null
  if (world.live.verses.length === 1 && world.live.verses[0]?.verse === verse) return null
  return { intent: { do: 'verse-goto', verse }, rule: 'verse-position', span: hit[0], heard: clause }
}

/**
 * D. A verse number with that verse's own words behind it.
 *
 * "Verse three, the Lord has done great things for us whereof we are glad"
 * is the hardest shape in the corpus and the safest to act on: the
 * instruction is two words wide, nothing in it addresses the desk, and the
 * rest of the utterance is the verse. Rule C cannot have it, because there is
 * no marker to find; nothing here is guessed either, because the words that
 * follow either are that verse or they are not, and the bible that is loaded
 * settles it. Where a reader reads on, this follows them.
 *
 * Inside the chapter that is up, never onto the verse already standing there
 * by itself — a congregation reading along with the screen has asked for
 * nothing — and never where the newly arrived words name a reference, which
 * belongs to rule A.
 */
const READ_ALONG = 0.5
const READ_ALONG_WORDS = 4
const verseRead: Rule = ({ window, fresh, clauses, world }) => {
  if (!world.settings.scripture) return null
  const hit = freshHit(/\bverse\s+(\d{1,3})\b/, window, fresh)
  if (!hit) return null
  if (refsOf(fresh).length) return null
  const live = world.live
  if (live?.kind !== 'scripture') return null
  const clause = clauses.find((c) => c.includes(hit[0])) ?? window
  if (PRAYER.test(clause) || REPORTED.test(clause)) return null
  const verse = Number(hit[1])
  if (!Number.isFinite(verse) || verse < 1) return null
  if (live.verses.length === 1 && live.verses[0]?.verse === verse) return null
  const said = words(window.slice(window.indexOf(hit[0]) + hit[0].length)).slice(0, 14).join(' ')
  if (words(said).length < READ_ALONG_WORDS) return null
  const text = world.verseText({ ...live.ref, verse, endVerse: undefined })
  if (!text) return null
  if (overlapScore(said, text) < READ_ALONG) return null
  return { intent: { do: 'verse-goto', verse }, rule: 'verse-read', span: hit[0], heard: clause }
}

/**
 * H. Keeping a verse up. Nobody says this in fifteen services, and the user
 * asked for it, so it ships with the particle mandatory: "don't take it for
 * granted" fired a hold in an earlier design, and it is preaching.
 */
const hold: Rule = ({ window, fresh, clauses, world }) => {
  if (!world.settings.holdTimer) return null
  const object = '(?:it|that|this|the verse|the scripture|that scripture|the passage|the word|the screen)'
  const hit =
    new RegExp(`\\b(?:keep|leave|hold)\\s+${object}\\s+(?:on|up|there|where it is|on the screen|up there)\\b`).exec(window) ??
    new RegExp(`\\blet\\s+${object}\\s+(?:stay|remain|sit)\\b`).exec(window) ??
    new RegExp(`\\bdon'?t\\s+(?:take|clear|remove|pull)\\s+${object}\\s+(?:off|down|away)\\b`).exec(window)
  if (!hit || !isFresh(hit[0], fresh)) return null
  const clause = clauses.find((c) => c.includes(hit[0])) ?? window
  if (PRAYER.test(clause) || REPORTED.test(clause)) return null
  if (!world.liveIsOurs || !world.live) {
    return { intent: { do: 'notice', why: 'nothing to hold' }, rule: 'hold', span: hit[0], heard: clause }
  }
  return { intent: { do: 'hold' }, rule: 'hold', span: hit[0], heard: clause }
}

const release: Rule = ({ window, fresh, clauses, world }) => {
  if (!world.settings.holdTimer) return null
  const hit =
    /\byou can take (?:it|that) (?:off|down) now\b/.exec(window) ?? /\bwe'?re done with (?:it|that)\b/.exec(window)
  if (!hit || !isFresh(hit[0], fresh)) return null
  const clause = clauses.find((c) => c.includes(hit[0])) ?? window
  if (REPORTED.test(clause)) return null
  return { intent: { do: 'release' }, rule: 'release', span: hit[0], heard: clause }
}

/**
 * I. Clearing the screens, which is off by default. It is the one action a
 * whole congregation sees fail, and in fifteen services nobody asked for it.
 */
const takeDown: Rule = ({ window, fresh, clauses, world }) => {
  if (!world.settings.takeDown) return null
  const object = '(?:it|that|the verse|the scripture|the slide)'
  const hit =
    new RegExp(`\\b(?:take|put|pull)\\s+${object}\\s+(?:off|down|away)\\b`).exec(window) ??
    /\b(?:clear|blank|kill)\s+the\s+(?:screen|display|output)\b/.exec(window)
  if (!hit || !isFresh(hit[0], fresh)) return null
  const clause = clauses.find((c) => c.includes(hit[0])) ?? window
  if (/\bdon'?t\b|\bnot\b|\bnever\b/.test(clause)) return null
  if (/\boff (?:from )?(?:you|your|me|my|us|our|him|her|them)\b/.test(clause)) return null
  if (PRAYER.test(clause) || REPORTED.test(clause)) return null
  const screenNoun = /\b(?:verse|scripture|slide|screen|display|output)\b/.test(hit[0])
  if (!framed(clause, world) && !POLITE_END.test(clause) && !screenNoun) return null
  if (!world.liveIsOurs || !world.live) return null
  return { intent: { do: 'take-down' }, rule: 'take-down', span: hit[0], heard: clause }
}

/**
 * J. A request with nothing in it: "Can we have that scripture?", with the
 * reference arriving twenty-five seconds later. It shows what was named
 * recently, or it shows nothing and waits — it is the most dangerous rule
 * here and it is built so that by itself it cannot put anything on a screen.
 */
const STAND_BY_MS = 20_000
const SCREEN_NOUNS = /\b(?:scripture|passage|verse|reference|slide|screen|deck|one|word|text|reading|chapter)\b/
const standBy: Rule = ({ window, fresh, clauses, world }) => {
  if (!world.settings.scripture) return null
  if (refsOf(window).length) return null
  // A divine vocative anywhere in the window, not just the clause it sits in:
  // a prayer two breaths earlier was supplying the frame in an earlier
  // design, and "lift your voice and say, Father, I thank you" is a prayer
  // the congregation is being led in, not a request to the desk.
  if (clauses.some((c) => PRAYER.test(c))) return null
  const clause = clauses.find((c) => {
    if (words(c).length > 14) return false
    if (!framed(c, world)) return false
    return isFresh(c, fresh) || isFresh(words(c).slice(-4).join(' '), fresh)
  })
  if (!clause) return null
  const verb = new RegExp(`\\b(?:${ASK_VERBS})\\b(?!.*\\b(?:${ASK_VERBS})\\b)`).exec(clause)
  if (!verb) return null
  const rest = words(clause.slice(clause.indexOf(verb[0]) + verb[0].length))
    .filter((w) => !/^(?:me|us|them|to|the|media|technical|graphics|please|just|quickly)$/.test(w))
    .slice(0, 4)
  const object = rest.find((w) => SCREEN_NOUNS.test(w) || /^(?:it|that|this|them|these|those)$/.test(w))
  if (!object) return null
  // A bare pronoun only: "help me push this car" names a car.
  if (/^(?:it|that|this|them|these|those)$/.test(object)) {
    const next = rest[rest.indexOf(object) + 1]
    if (next && !SCREEN_NOUNS.test(next)) return null
  }
  const recent = world.recentRefs.filter((r) => world.now - r.at < STAND_BY_MS)
  const named = recent[recent.length - 1]
  if (named && !(world.live?.kind === 'scripture' && sameRef(world.live.ref, named.ref))) {
    if (world.chapterHas(named.ref)) {
      return { intent: { do: 'show-ref', ref: named.ref }, rule: 'stand-by', span: clause, heard: clause }
    }
  }
  return { intent: { do: 'stand-by' }, rule: 'stand-by', span: clause, heard: clause }
}

/**
 * A song is the band's to start. This only ever reaches the operator's strip,
 * in any mode: a song acting on its own wiped a live verse three times in a
 * rebuild of an earlier design.
 */
const MUSICIANS = /\b(?:choir|band|singers|worship team|minstrels)\b/g
/** The musicians asked to sing or play: "can the choir sing…", "could the band play…". */
const ASKS_MUSICIANS = /\b(?:can|could|would|will)\s+(?:you|we|the\s+\w+)\b[^.]{0,24}?\b(?:sing|play|lead)\b/
const SONG_VERBS =
  /\b(?:sing(?:ing)?|play(?:ing)?|give (?:us|me)|lead us(?: in(?:to)?| with| through)?|take us (?:into|through)|do|start|minister)\b/g

/**
 * The song's title: the words after the last verb that asks for it, without
 * the musicians, the frame or the politeness. "Can the choir please give us
 * Way Maker" is "way maker". It used to be the whole clause less the word
 * "choir", which no song in a library is called.
 */
export const songTitle = (clause: string): string => {
  const rest = clause.replace(MUSICIANS, ' ')
  let last: RegExpExecArray | null = null
  SONG_VERBS.lastIndex = 0
  for (let m = SONG_VERBS.exec(rest); m; m = SONG_VERBS.exec(rest)) last = m
  const after = last ? rest.slice(last.index + last[0].length) : ''
  return after
    .replace(/^(?:\s*\b(?:us|me|for us|the song|a song|that song|the hymn|song|hymn|please|again|now)\b)+/, '')
    .replace(/(?:\s*\b(?:please|for us|now|again|quickly|sir|ma'am|ma|thank you)\b)+\s*$/, '')
    .replace(/\s+/g, ' ')
    .trim()
}

const song: Rule = ({ window, fresh, clauses, world }) => {
  if (world.settings.song === 'off') return null
  const hit = new RegExp(MUSICIANS.source).exec(window)
  if (!hit || !isFresh(hit[0], fresh)) return null
  const clause = clauses.find((c) => c.includes(hit[0])) ?? window
  if (!framed(clause, world) && !ASKS_MUSICIANS.test(clause)) return null
  if (PRAYER.test(clause) || REPORTED.test(clause)) return null
  // Asked to sing with no song named leaves the operator nothing to find.
  const title = songTitle(clause)
  if (!title) return null
  return { intent: { do: 'song', title }, rule: 'song', span: hit[0], heard: clause }
}

/*
 * Order matters, and it is the order of certainty. A correction overtakes the
 * thing it corrects; a named reference beats a bare number; a deictic with
 * nothing in it is read last, and shows nothing by itself.
 */
const RULES: Rule[] = [correction, showRef, translation, deck, restore, verseStep, verseGoto, versePosition, verseRead, hold, release, takeDown, standBy, song]

/**
 * Reads one settled window. `fresh` is the words that have just arrived, and
 * every trigger must begin inside it — the caller re-reads a growing
 * paragraph on every pass, and a phrase must not fire twice.
 */
export const read = (window: string, fresh: string, world: World): Reading | null => {
  if (world.settings.mode === 'off') return null
  const cleaned = clean(window)
  if (!cleaned) return null
  const ctx: Ctx = { window: cleaned, fresh: clean(fresh), clauses: clausesOf(window), world }
  for (const rule of RULES) {
    const reading = rule(ctx)
    if (reading) return reading
  }
  return null
}

/**
 * Catching the prayer points as they are prayed.
 *
 * During a prayer session somebody leads and the congregation follows, and what
 * the screen is for is the point everybody is meant to be praying.
 *
 * A point is not a sentence lifted out of the transcript. The leader says
 * "Father we just ask you this morning that you would touch every sick body in
 * this place in the mighty name of Jesus"; what belongs on the wall is "Pray
 * for healing over every sick body". Turning one into the other is rewriting,
 * and rewriting needs a language model — no amount of pattern matching will
 * phrase a point, only quote one.
 *
 * So the work is split by what each half is good at:
 *
 *   - The patterns here decide *when*. They are cheap, instant and offline, and
 *     they recognise the shape of a petition — addressed upward, asking for
 *     something — which is what says a model is worth calling. Without this
 *     gate the model would be asked to make points out of "Amen" and "let us
 *     all stand".
 *   - The model decides *what*, phrasing the point the congregation reads.
 *
 * Which of the two runs is not a decision of its own: it follows the paraphrase
 * mode in Settings › Bible & AI, the switch that already says whether heard
 * speech is turned into something worth showing online or offline. Offline, the
 * leader's own sentence goes up — a quotation rather than a point, and the best
 * that can be done without a model, but better than a blank screen.
 */

import { folded, spaced, wordCount } from '@shared/words'
import { heardWords, wordsHeard } from './heard-words'

/** How God is addressed. The petition usually opens with one of these. */
const ADDRESS =
  /\b(?:father|lord|god|jesus|christ|holy spirit|almighty|jehovah|yahweh|adonai|el shaddai|abba)\b/i

/** Asking for something, as opposed to saying something. */
const PETITION =
  /\b(?:we (?:ask|pray|declare|decree|receive|reject|cancel|command|thank)|i (?:ask|pray|declare|decree|receive))\b|\b(?:let|may|grant|give|send|heal|deliver|restore|open|close|destroy|break|release|visit|remember|forgive|bless|protect|provide|establish|scatter|silence)\b/i

/** Instruction to the room, which looks like a petition and is not one. */
const INSTRUCTION =
  /\b(?:let us|let's|please|everybody|somebody|shall we)\s+(?:all\s+)?(?:stand|sit|rise|be seated|be upstanding|turn|look|say|shout|clap|lift|raise|come|go|open your)\b|\bon the count of\b|\brepeat after me\b/i

/** Nothing but agreement: the room answering, not the point being made. */
const RESPONSE = /^(?:amen|hallelujah|halleluyah|alleluia|yes lord|thank you jesus|glory|so shall it be)[\s,.!]*$/i

/**
 * The petitions in a heard line.
 *
 * A leader prays several sentences in one breath and the transcript arrives as
 * one paragraph, so the line is cut into sentences first and each is judged on
 * its own — otherwise a paragraph is accepted or rejected whole and the screen
 * shows a wall of text nobody can read.
 */
export const prayerPoints = (text: string): string[] => {
  // The same shapes in another language are in heard-words.ts.
  const said = heardWords()
  const sentences = text
    .replace(/\s+/g, ' ')
    .split(said ? /(?<=[.!?;。！？；])\s*/ : /(?<=[.!?;])\s+|\s+(?=(?:father|lord|god|jesus|holy spirit)\b[, ])/i)
    .map((s) => s.trim())
    .filter(Boolean)

  const out: string[] = []
  for (const sentence of sentences) {
    if (said ? said.response(sentence) : RESPONSE.test(sentence)) continue
    if (said ? said.instruction(sentence) : INSTRUCTION.test(sentence)) continue

    const words = wordsHeard(sentence)
    // Too short to be a point anybody can pray; too long to read off a wall
    // before it changes.
    if (words < 4 || words > 34) continue
    if (said) {
      if (said.petition(sentence) && said.address(sentence)) out.push(sentence.replace(/^[,;，；\s]+/, '').replace(/[,;，；\s]+$/, ''))
      continue
    }
    if (!PETITION.test(sentence)) continue
    // Either God is addressed, or the petition is plainly aimed upward.
    if (!ADDRESS.test(sentence) && !/\bwe (?:ask|pray|declare|decree)\b/i.test(sentence)) continue

    out.push(sentence.replace(/^[,;\s]+/, '').replace(/[,;\s]+$/, ''))
  }
  return out
}

/**
 * Whether two points are the same point.
 *
 * A leader repeats a petition to give the room time to pray it, and the
 * transcript grows the same sentence a word at a time as the recogniser refines
 * it. Both arrive as near-identical text, and putting the same point up three
 * times is worse than putting it up once.
 */
export const samePoint = (a: string, b: string): boolean => {
  const words = (s: string): string[] =>
    folded(spaced(s))
      .replace(/[^\p{L}\p{M}\s]/gu, '')
      .split(/\s+/)
      .filter(Boolean)
  const x = words(a)
  const y = words(b)
  if (!x.length || !y.length) return false

  const xs = x.join(' ')
  const ys = y.join(' ')
  if (xs === ys || xs.startsWith(ys) || ys.startsWith(xs)) return true

  /*
   * Two phrasings of one petition.
   *
   * The model is asked twice about overlapping windows of the same prayer and
   * will not word the answer identically both times — "Pray for healing over
   * the sick" and "Ask God for healing for every sick body" are one point. A
   * prefix test misses that; how much of the shorter one the longer contains
   * catches it.
   */
  const short = x.length <= y.length ? x : y
  const long = new Set(x.length <= y.length ? y : x)
  const shared = short.filter((word) => long.has(word)).length
  return shared / short.length >= 0.7
}

/** The model's answer, kept only when it is usable on a screen. */
export const readPoints = (value: unknown): string[] => {
  const list = (value as { points?: unknown })?.points
  if (!Array.isArray(list)) return []
  const out: string[] = []
  for (const entry of list) {
    const text = typeof entry === 'string' ? entry : typeof (entry as { text?: unknown })?.text === 'string' ? (entry as { text: string }).text : ''
    const trimmed = text.replace(/\s+/g, ' ').trim()
    if (!trimmed) continue
    const words = wordCount(trimmed)
    // A point is a line, not a paragraph: anything longer cannot be read off a
    // wall in the time the room has to pray it.
    if (words < 2 || words > 16) continue
    if (out.some((seen) => samePoint(seen, trimmed))) continue
    out.push(trimmed)
    if (out.length >= 4) break
  }
  return out
}

/** The JSON the model is held to. */
export const POINTS_SCHEMA: Record<string, unknown> = {
  type: 'object',
  additionalProperties: false,
  required: ['points'],
  properties: {
    points: {
      type: 'array',
      items: { type: 'string' }
    }
  }
}

/**
 * What the model is told a prayer point is.
 *
 * Written against the failure modes rather than in the abstract: told only to
 * "summarise", a model returns the leader's sentence with the filler removed,
 * which is the thing this exists to avoid. It is told to write the instruction
 * the congregation acts on, in their voice, and to say nothing when the leader
 * was not actually asking for anything.
 */
export const POINTS_SYSTEM = [
  'You are reading a live transcript of somebody leading a church in prayer.',
  'It arrives mid-sentence and contains speech-recognition errors.',
  '',
  'Return the prayer points: the short instructions a congregation reads off a screen and prays.',
  'Write each as a phrased point, not as a quotation of the leader.',
  '  Heard: "Father we just ask you this morning that you would touch every sick body in this place"',
  '  Point: "Pray for healing over every sick body"',
  '  Heard: "Lord we thank you for your faithfulness over this family all through the year"',
  '  Point: "Thank God for His faithfulness this year"',
  '',
  'Rules:',
  '- Between 0 and 3 points. Return none when the leader is greeting, instructing the room,',
  '  or saying amen rather than asking for something.',
  '- Under twelve words each. Imperative, in the congregation\'s voice.',
  '- Never invent a subject the leader did not pray for.',
  '- Do not repeat a point already captured.',
  'Reply with strict JSON only: {"points":["..."]}.'
].join('\n')

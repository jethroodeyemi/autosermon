/**
 * Deciding whether anybody actually spoke.
 *
 * Handing a window of room tone to Whisper does not produce silence, it
 * produces invention: "you", "Thank you.", "1. 1. 1. 1." — sentences the model
 * has seen a million times under quiet audio. They land in the transcript, they
 * reach the verse detector, and the operator watches the app talk to itself
 * while nobody is saying anything.
 *
 * The gate this replaces compared the window's level against a constant, which
 * cannot work: it has no idea how loud the room is. Measured against four
 * realistic room tones, a quiet hall fell under the constant while a projector
 * fan sailed three times over it — and both came back from the model as "you".
 *
 * What separates them is not level but shape. Speech moves: syllables tower
 * over the gaps between them. A fan, a hum, an air conditioner sit flat. So
 * the test is the window's own dynamic range — the ninetieth percentile frame
 * against the median — which needs no reference level at all and therefore
 * works the same in a silent chapel and a loud hall. Measured over those same
 * fixtures:
 *
 *   room tone, all four levels    1.14 - 1.20
 *   speech, all four conditions   3.92 - 27.3
 *
 * including speech buried under an air conditioner louder than the speaker.
 */

/** 30 ms: about the length of one speech sound. */
const FRAME_MS = 30
/**
 * How far the loud parts must stand over the middle before a window counts as
 * speech. The two populations above are separated by a factor of three; this
 * sits between them, nearer the noise.
 */
const MIN_DYNAMIC_RANGE = 1.8
/** Under this there is no sound at all, whatever its shape. */
const ABSOLUTE_FLOOR = 0.0015
/**
 * And how much of the window has to be loud.
 *
 * Range alone is not enough in a real room. A chair creaking, a page turning,
 * somebody breathing on the microphone — any one of those is a couple of loud
 * frames in an otherwise flat window, which is a wide range and no speech, and
 * the model answers such windows with "Oh, oh, oh.", "Mmm.", "Music". Speech
 * is not two loud frames; a quarter of a second of it is eight.
 */
const MIN_SPEECH_MS = 150

const frameRms = (pcm: Buffer, from: number, to: number): number => {
  let sum = 0
  let count = 0
  for (let at = from; at + 1 < to; at += 2) {
    const v = pcm.readInt16LE(at) / 32768
    sum += v * v
    count += 1
  }
  return count ? Math.sqrt(sum / count) : 0
}

const percentile = (sorted: number[], p: number): number =>
  sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))] ?? 0

export interface GateVerdict {
  /** Whether the window is worth transcribing. */
  speech: boolean
  /** The window's dynamic range: how far the loud parts stand over the middle. */
  range: number
  /** The level of its loud parts, for reporting. */
  peak: number
  /** Milliseconds of it that stood above the room. */
  speechMs: number
}

/**
 * Whether a window of 16 kHz mono PCM contains speech.
 *
 * Stateless on purpose. An earlier attempt learned the room level across
 * windows, which added a warm-up period and a way to be wrong for the rest of
 * a service if the first thing it heard was a cough. Comparing a window
 * against itself needs no history and cannot drift.
 */
export const examineWindow = (pcm: Buffer, rate = 16_000): GateVerdict => {
  const frameBytes = Math.max(2, Math.floor((rate * 2 * FRAME_MS) / 1000 / 2) * 2)
  const frames: number[] = []
  for (let at = 0; at + frameBytes <= pcm.length; at += frameBytes) {
    frames.push(frameRms(pcm, at, at + frameBytes))
  }
  if (frames.length < 4) return { speech: false, range: 0, peak: 0, speechMs: 0 }

  const sorted = [...frames].sort((a, b) => a - b)
  const median = percentile(sorted, 0.5)
  const peak = percentile(sorted, 0.9)
  if (peak < ABSOLUTE_FLOOR) return { speech: false, range: 0, peak, speechMs: 0 }

  const range = peak / Math.max(median, 1e-6)
  /*
   * Loud compared to the quiet part of the window, not to its middle.
   *
   * When somebody talks for the whole window the middle is already speech, so
   * measuring against it asks the speaker to be twice as loud as themselves and
   * throws the window away. The floor is the twentieth percentile — the gaps
   * between words, or the room if there are no words.
   */
  const quiet = percentile(sorted, 0.2)
  const threshold = Math.max(quiet * MIN_DYNAMIC_RANGE, ABSOLUTE_FLOOR)
  let loud = 0
  for (const frame of frames) if (frame > threshold) loud += 1
  const speechMs = loud * FRAME_MS

  return { speech: range >= MIN_DYNAMIC_RANGE && speechMs >= MIN_SPEECH_MS, range, peak, speechMs }
}

/**
 * A line the model produced out of nothing.
 *
 * Whisper's stock answers to quiet audio are short and very common, and it
 * gives them with no hesitation. The gate above stops most windows that would
 * provoke one; this catches the rest, and only ever discards a line that is
 * both this short and this predictable.
 */
const INVENTED = new Set([
  'you',
  'thank you',
  'thanks for watching',
  'bye',
  'okay',
  'ok',
  'so',
  'oh',
  'hmm',
  'mm',
  'yeah',
  'the'
])

/**
 * Words that carry no content on their own.
 *
 * A line made only of these is not something anybody said into a microphone —
 * it is what the model offers when it has been handed a room. Tested against
 * the whole line, never against a word inside one, so "and God said" is safe
 * and a line that is only "And" is not.
 */
const FILLER = new Set([
  'a', 'ah', 'am', 'and', 'bye', 'eh', 'er', 'for', 'h', 'hm', 'hmm', 'huh', 'i', 'im', 'is', 'it',
  'm', 'mm', 'mmm', 'mhm', 'music', 'no', 'oh', 'ok', 'okay', 'so', 'thank', 'thanks', 'the', 'to',
  'uh', 'um', 'watching', 'well', 'yeah', 'yep', 'you', 'your'
])

/** Whether a line is one of the model's stock answers to silence. */
export const looksInvented = (text: string): boolean => {
  const clean = text
    .toLowerCase()
    .replace(/[^a-z0-9\s']/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  if (!clean) return true
  if (INVENTED.has(clean)) return true
  /*
   * A single token repeated — "1. 1. 1. 1." — which is what a run of quiet
   * audio produces when the model latches onto a number. Four is enough to be
   * certain: nobody says the same word four times with nothing between.
   */
  const words = clean.split(' ')
  if (words.length >= 4 && new Set(words).size === 1) return true

  /*
   * Nothing but filler. Short enough to be certain: a long sentence of small
   * words is still a sentence, and this only ever discards a handful of them.
   */
  if (words.length <= 6 && words.every((word) => FILLER.has(word.replace(/'/g, '')))) return true

  return false
}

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
  if (frames.length < 4) return { speech: false, range: 0, peak: 0 }

  const sorted = [...frames].sort((a, b) => a - b)
  const median = percentile(sorted, 0.5)
  const peak = percentile(sorted, 0.9)
  if (peak < ABSOLUTE_FLOOR) return { speech: false, range: 0, peak }

  const range = peak / Math.max(median, 1e-6)
  return { speech: range >= MIN_DYNAMIC_RANGE, range, peak }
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
  return words.length >= 4 && new Set(words).size === 1
}

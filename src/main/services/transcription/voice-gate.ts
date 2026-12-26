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
import { folded, spaced } from '../../../shared/words'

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

/*
 * Singing is not shaped like speech, and the test above cannot hear it.
 *
 * A congregation singing over a band is continuous — held vowels over a
 * continuous instrumental bed, with none of the gaps that make speech spiky.
 * Measured over a recorded service its dynamic range sits at 1.20, which is
 * where room tone sits, so the gate threw away praise and worship entirely: of
 * five and a half minutes of singing it passed one window in a hundred, and
 * the thanksgiving none at all. The app was deaf for exactly the part of the
 * service it is meant to follow.
 *
 * Level cannot rescue it — that was the constant this gate replaced. What
 * separates a voice from a room is what the sound is made of, and two cheap
 * measurements say it between them:
 *
 *   how much of the energy is above the rumble       hum 0.14 · voice 0.43-0.63 · hiss 1.41
 *   how periodic it is                               hiss 0.09 · voice 0.46-0.58 · hum 0.65
 *
 * Neither alone is enough. Hum is low-passed, so it correlates with itself and
 * looks periodic; hiss is flat, so it has plenty of high frequency. A voice —
 * spoken or sung — is the only thing that is both.
 */
/*
 * Where the bar sits, from the recording rather than from taste.
 *
 * Over ninety minutes of a service, three seconds at a time:
 *
 *   room tone                       0.14
 *   praise, worst window            0.21
 *   praise, one window in twenty    0.31
 *   praise, typical                 0.46
 *   the sermon, worst window        0.35
 *
 * A quarter sits below all but the worst of the singing and well above the
 * room, which is what a threshold with margin on both sides looks like. The
 * ceiling is for the other kind of noise: hiss measures 1.41, higher than any
 * voice, because a voice is not flat.
 */
const VOICED_HF_MIN = 0.25
const VOICED_HF_MAX = 1.0
const VOICED_PERIODICITY = 0.25

/** The pitch range a human voice or a bass line lives in, as sample lags. */
const LAG_MIN = 40 // 400 Hz
const LAG_MAX = 228 // 70 Hz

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

/**
 * How much of the window's energy sits above the rumble.
 *
 * The first difference of the signal is a one-line high-pass, so the ratio of
 * its level to the plain level says whether this is a fan — nearly all of it
 * low — or something with a voice in it. A ratio, so it says the same thing in
 * a quiet chapel and a loud hall.
 */
const highFrequencyShare = (pcm: Buffer): number => {
  let energy = 0
  let difference = 0
  let previous = 0
  let count = 0
  for (let at = 0; at + 1 < pcm.length; at += 2) {
    const v = pcm.readInt16LE(at) / 32768
    energy += v * v
    const d = v - previous
    difference += d * d
    previous = v
    count += 1
  }
  if (!count) return 0
  const rms = Math.sqrt(energy / count)
  return rms > 1e-9 ? Math.sqrt(difference / count) / rms : 0
}

/**
 * How periodic the window is: the best normalised autocorrelation in the
 * pitch range, taken at a few places and reduced to their median.
 *
 * A voice repeats itself every few milliseconds and noise does not. Sampled at
 * a handful of positions rather than every frame — this runs on every window
 * of a live service, and the answer is the same either way.
 */
const periodicity = (pcm: Buffer): number => {
  const samples = Math.floor(pcm.length / 2)
  const window = 512
  if (samples < window + LAG_MAX + 1) return 0

  const peaks: number[] = []
  const places = 4
  const stride = Math.floor((samples - window - LAG_MAX) / places) || 1

  for (let p = 0; p < places; p += 1) {
    const start = p * stride
    const x = new Float32Array(window + LAG_MAX)
    for (let i = 0; i < x.length; i += 1) x[i] = pcm.readInt16LE((start + i) * 2) / 32768

    let energy = 0
    for (let i = 0; i < window; i += 1) energy += x[i] * x[i]
    if (energy < 1e-9) {
      peaks.push(0)
      continue
    }

    let best = 0
    for (let lag = LAG_MIN; lag <= LAG_MAX; lag += 1) {
      let dot = 0
      let lagEnergy = 0
      for (let i = 0; i < window; i += 1) {
        dot += x[i] * x[i + lag]
        lagEnergy += x[i + lag] * x[i + lag]
      }
      const r = dot / Math.sqrt(energy * lagEnergy + 1e-12)
      if (r > best) best = r
    }
    peaks.push(best)
  }

  peaks.sort((a, b) => a - b)
  return peaks[Math.floor(peaks.length / 2)] ?? 0
}

export interface GateVerdict {
  /** Whether the window is worth transcribing. */
  speech: boolean
  /** The window's dynamic range: how far the loud parts stand over the middle. */
  range: number
  /** The level of its loud parts, for reporting. */
  peak: number
  /** Milliseconds of it that stood above the room. */
  speechMs: number
  /** Why it was let through: spiky like speech, or voiced like singing. */
  reason: 'silence' | 'flat' | 'speech' | 'voiced'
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
  if (frames.length < 4) return { speech: false, range: 0, peak: 0, speechMs: 0, reason: 'silence' }

  const sorted = [...frames].sort((a, b) => a - b)
  const median = percentile(sorted, 0.5)
  const peak = percentile(sorted, 0.9)
  if (peak < ABSOLUTE_FLOOR) return { speech: false, range: 0, peak, speechMs: 0, reason: 'silence' }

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

  // Speech: syllables towering over the gaps between them.
  if (range >= MIN_DYNAMIC_RANGE && speechMs >= MIN_SPEECH_MS) {
    return { speech: true, range, peak, speechMs, reason: 'speech' }
  }

  /*
   * Or a voice with no gaps in it, which is what singing is.
   *
   * Only asked once the shape test has said no, so nothing that already passes
   * pays for the measurement, and a service spends most of its time in speech.
   */
  const share = highFrequencyShare(pcm)
  if (share >= VOICED_HF_MIN && share <= VOICED_HF_MAX && periodicity(pcm) >= VOICED_PERIODICITY) {
    return { speech: true, range, peak, speechMs, reason: 'voiced' }
  }

  return { speech: false, range, peak, speechMs, reason: 'flat' }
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
  const clean = folded(spaced(text))
    .replace(/[^\p{L}\p{M}\p{N}\s']/gu, ' ')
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

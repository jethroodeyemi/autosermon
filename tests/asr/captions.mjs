/**
 * YouTube's own captions, as a timed transcript.
 *
 * The recordings are public and YouTube has already transcribed every one of
 * them, with a timestamp on each line. That is worth more than it sounds: the
 * transcript ground truth used until now is asked of a model five minutes at a
 * time, which costs money, drifts within a chunk, and has to be trusted not to
 * invent. These are free, dense, and cover the whole recording.
 *
 * The catch is the format. Auto-captions scroll, so each line is published two
 * or three times as the window moves down the screen — a cue reading "want to
 * honor the king he's your friend" appears in three consecutive cues, and a
 * naive read of the file counts every word three times. The overlap is what
 * has to be taken out, not the repetition of a preacher who really did say a
 * thing twice.
 *
 *   node tests/asr/captions.mjs <file.srt>            print what it holds
 */
import { readFileSync } from 'node:fs'

/** Cues out of an SRT or a VTT, in seconds. */
export const readCues = (file) => {
  const raw = readFileSync(file, 'utf8')
  const out = []
  for (const block of raw.split(/\r?\n\r?\n/)) {
    const lines = block.split(/\r?\n/).filter(Boolean)
    const timing = lines.find((l) => l.includes('-->'))
    if (!timing) continue
    const [from] = timing.split('-->')
    const parts = from.trim().replace(',', '.').split(':').map(Number)
    if (parts.some((n) => !Number.isFinite(n))) continue
    const at = parts.reduce((total, n) => total * 60 + n, 0)
    const text = lines
      .slice(lines.indexOf(timing) + 1)
      .join(' ')
      // Position and karaoke tags YouTube leaves in.
      .replace(/<[^>]*>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
    if (text) out.push({ at, text })
  }
  return out
}

/** Sound effects, not speech. */
const NOISE = /^\[(?:music|applause|laughter|inaudible|foreign|silence)\]$/i

/**
 * The words actually said, each kept once, with the time it was first shown.
 *
 * A scrolling caption republishes the tail of the previous cue before adding
 * to it, so consecutive cues overlap. Each new cue is matched against what has
 * just been said and only its new tail is taken — by words rather than by
 * whole cues, because the overlap is usually partial.
 */
export const readTranscript = (file) => {
  const cues = readCues(file)
  const out = []
  /** The last words taken, for finding where a new cue stops repeating. */
  let recent = []
  for (const cue of cues) {
    const words = cue.text.split(/\s+/).filter((w) => w && !NOISE.test(w))
    if (!words.length) continue
    // The longest tail of `recent` that this cue begins with, is the overlap.
    let overlap = 0
    const most = Math.min(recent.length, words.length)
    for (let n = most; n > 0; n -= 1) {
      if (recent.slice(-n).join(' ').toLowerCase() === words.slice(0, n).join(' ').toLowerCase()) {
        overlap = n
        break
      }
    }
    const fresh = words.slice(overlap)
    if (!fresh.length) continue
    out.push({ at: cue.at, text: fresh.join(' ') })
    recent = [...recent, ...fresh].slice(-40)
  }
  return out
}

if (process.argv[1]?.endsWith('captions.mjs')) {
  const file = process.argv[2]
  if (!file) {
    console.error('usage: captions.mjs <file.srt>')
    process.exit(1)
  }
  const cues = readCues(file)
  const said = readTranscript(file)
  const rawWords = cues.reduce((a, c) => a + c.text.split(/\s+/).length, 0)
  const words = said.reduce((a, c) => a + c.text.split(/\s+/).length, 0)
  console.log(`cues in the file      : ${cues.length}`)
  console.log(`words counting repeats: ${rawWords}`)
  console.log(`words once each       : ${words}   (${Math.round((1 - words / rawWords) * 100)}% was the scroll)`)
  console.log(`covers                : 0s to ${Math.round(said[said.length - 1]?.at ?? 0)}s`)
  for (const at of [1300, 2400, 3400]) {
    const window = said.filter((c) => c.at >= at && c.at < at + 90).map((c) => c.text).join(' ')
    console.log(`\n--- ${at}s ---\n${window.slice(0, 300)}`)
  }
}

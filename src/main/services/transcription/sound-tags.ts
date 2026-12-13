/**
 * What the room sounds like to an AudioSet tagger: CED-small (Dinkel et al.,
 * 2023, 22 MB in int8) through sherpa-onnx's AudioTagging, in the engine's
 * voice thread (nvidia/worker.ts), every two seconds of sound from second 0,
 * the same blocks the speaker embeddings are made of: 36 to 39 ms of one core
 * each in the voice thread on this laptop, 44 to 75 ms with the processor
 * busy (tests/asr/tag-pass.mjs), 2 to 4% of one core. It gives the chance of
 * each of AudioSet's 527 sound classes; the session model reads two groups,
 * speech and singing.
 *
 * The voice gate (voice-gate.ts) hears a voice and calls it sung or spoken by
 * how it moves, and it is wrong both ways: some sung seconds it calls spoken,
 * and over a keyboard a prayer moves like singing (on 28 recorded services it
 * called 340 of the 1,480 ten-second windows of prayer mostly sung). The
 * tagger was trained on two million clips of speech, singing and music and
 * hears more of the difference. So (session-model.ts):
 *
 *   - a block the gate called spoken counts for who is speaking only when the
 *     tagger heard more speech than singing in it: a singer is not somebody
 *     new taking the microphone (RoomWindows);
 *   - out of a sung item, somebody new speaking where the tagger hears speech
 *     and no singing moves the screen without waiting for the belief
 *     (tagQuick): a prayer over the keyboard has begun.
 *
 * On those 28 services (each of 20 scored with tables trained on the others,
 * 8 held out), switches within 30 s went from 98 to 106 of 173, within 60 s
 * from 121 to 124, and wrong moves from 23 to 21; praise into prayer within
 * 30 s from 8 to 14 of 26 (tests/asr/sessions, 12 Dec). Replayed through
 * the director (tests/asr/director-pass.test.ts), the same 28 went from 92
 * to 101 within 30 s, 116 to 120 within 60 s and 23 to 20 wrong moves (the 8
 * held out: 26 to 33, 37 and 37, 9 and 9); with these tables and no tagger,
 * as an app before its model is fetched, 96, 118 and 24. Read as the
 * classifier's own features the tags added wrong moves: a song inside a
 * sermon was heard more surely as singing, and a prayer without music sounded
 * like preaching.
 *
 * The voice thread reports the probabilities of TAG_LABELS; the director's
 * RoomWindows gathers them into groups (`tagBlock`) and windows (`tagWindow`),
 * as the study does (tests/asr/sessions/tags.mjs, proved the same by
 * room-parity.mjs).
 */

/** Per two seconds, each group is the largest probability among its labels (AudioSet display names). */
export const TAG_GROUPS = {
  speech: ['Speech'],
  sing: ['Singing', 'Choir', 'Chant', 'Male singing', 'Female singing', 'Child singing']
} as const satisfies Record<string, readonly string[]>

export type TagGroup = keyof typeof TAG_GROUPS
const GROUPS = Object.keys(TAG_GROUPS) as TagGroup[]

/** The labels the voice thread reports for each two seconds, in this order. */
export const TAG_LABELS: readonly string[] = [...new Set(Object.values(TAG_GROUPS).flat())]

/** Two seconds of the room, by group. */
export type TagBlock = Record<TagGroup, number>

/** The groups of one block, from the probabilities of TAG_LABELS in their order. */
export const tagBlock = (probs: ArrayLike<number>): TagBlock => {
  const out = {} as TagBlock
  for (const group of GROUPS) {
    let best = 0
    for (const label of TAG_GROUPS[group]) best = Math.max(best, probs[TAG_LABELS.indexOf(label)] ?? 0)
    out[group] = best
  }
  return out
}

/** Ten seconds of the room as the session model reads it: each group's mean over the window's blocks. */
export interface TagWindow extends TagBlock {
  /** Blocks gathered. */
  n: number
}

/** A window's blocks (oldest first) as the model reads them; null with none. */
export const tagWindow = (blocks: readonly TagBlock[]): TagWindow | null => {
  if (!blocks.length) return null
  const out = { n: blocks.length } as TagWindow
  for (const group of GROUPS) out[group] = blocks.reduce((a, b) => a + b[group], 0) / blocks.length
  return out
}

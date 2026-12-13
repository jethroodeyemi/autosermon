/**
 * What an AudioSet tagger hears in the room (tests/asr/tag-pass.mjs: CED-small
 * through sherpa-onnx, each two seconds [2k, 2k+2) from the start, as the
 * engine's voice thread tags them live), read into what the session model
 * uses: per block, a few groups of labels (the largest probability among each
 * group's labels), and per ten-second window the mean of its blocks.
 *
 * The app reads the same groups (src/main/services/transcription/sound-tags.ts
 * TAG_GROUPS) and gathers the same windows (session-model.ts RoomWindows);
 * room-parity.mjs proves they match.
 */
import { existsSync, readFileSync } from 'node:fs'

/** Per block: each group is the largest probability among its labels (AudioSet display names). */
export const TAG_GROUPS = {
  speech: ['Speech'],
  narration: ['Narration, monologue'],
  sing: ['Singing', 'Choir', 'Chant', 'Male singing', 'Female singing', 'Child singing'],
  music: ['Music'],
  keys: ['Piano', 'Keyboard (musical)', 'Electric piano', 'Organ', 'Electronic organ', 'Hammond organ', 'Synthesizer'],
  drums: ['Drum kit', 'Drum', 'Snare drum', 'Bass drum', 'Drum machine', 'Cymbal', 'Percussion'],
  crowd: ['Applause', 'Cheering', 'Clapping', 'Crowd'],
  chatter: ['Chatter', 'Hubbub, speech noise, speech babble', 'Conversation'],
  media: ['Television', 'Radio'],
  silence: ['Silence']
}
export const GROUP_NAMES = Object.keys(TAG_GROUPS)

/**
 * A window's blocks (each { group: probability }) as the model reads them: the
 * mean of each group, and of speech heard over music (the smaller of the two,
 * block by block: a prayer or a blessing over the keyboard); null with no block.
 */
export const tagWindow = (blocks) => {
  if (!blocks.length) return null
  const out = { n: blocks.length }
  for (const g of GROUP_NAMES) out[g] = blocks.reduce((a, b) => a + b[g], 0) / blocks.length
  out.spokenMusic = blocks.reduce((a, b) => a + Math.min(b.speech, b.music), 0) / blocks.length
  // Blocks where the singing is heard over the speech: a share of the window.
  out.sungShare = blocks.filter((b) => b.sing > b.speech).length / blocks.length
  return out
}

/**
 * A service's blocks from the tag pass (.cache/corpus/tags/<id>.u16, every
 * label at 1/65535), by the second each began: { group: probability }.
 * Null when the service has not been tagged.
 */
export const loadTags = (id) => {
  const meta = `.cache/corpus/tags/${id}.json`
  const file = `.cache/corpus/tags/${id}.u16`
  if (!existsSync(meta) || !existsSync(file)) return null
  const { all, blocks: count, blockSeconds } = JSON.parse(readFileSync(meta, 'utf8'))
  const index = Object.fromEntries(Object.entries(TAG_GROUPS).map(([g, labels]) => [g, labels.map((l) => all.indexOf(l))]))
  for (const [g, ix] of Object.entries(index)) if (ix.some((i) => i < 0)) throw new Error(`tags: a label of ${g} is not in the model`)
  const buf = readFileSync(file)
  const u16 = new Uint16Array(buf.buffer, buf.byteOffset, buf.length >> 1)
  const C = all.length
  const out = new Map()
  for (let b = 0; b < count; b += 1) {
    const row = {}
    for (const [g, ix] of Object.entries(index)) {
      let best = 0
      for (const i of ix) best = Math.max(best, u16[b * C + i] / 65535)
      row[g] = best
    }
    out.set(b * blockSeconds, row)
  }
  return out
}

/** Window t's blocks (those that begin in [t, t + 10)), as tagWindow reads them; null when there are none. */
export const tagsAt = (tags, t, seconds = 10) => {
  if (!tags) return null
  const blocks = []
  for (let a = t; a < t + seconds; a += 1) {
    const b = tags.get(a)
    if (b) blocks.push(b)
  }
  return tagWindow(blocks)
}

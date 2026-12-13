/**
 * The app's RoomWindows (src/main/services/director/session-model.ts) against
 * the study's features (common.mjs): fed each second's gate verdict and each
 * two-second speaker embedding as the engine reports them live, every window
 * must carry the same voice similarity, the same own voice and the same turn
 * (who is speaking against who spoke last); fed the tag pass's blocks as the
 * voice thread reports them, the same tags (sound-tags.ts against tags.mjs)
 * and the turn the study gets with TURN_TAGS=more.
 *
 *   npx vite-node --config vitest.config.ts tests/asr/sessions/room-parity.mjs [id ...]
 *   TAGS=0 TURN_TAGS=0 ...   without the tagger, as an app without its model
 */
import { existsSync, readFileSync } from 'node:fs'
import { STARTS, load } from './common.mjs'

const { RoomWindows } = await import('../../../src/main/services/director/session-model.ts')
const { TAG_LABELS } = await import('../../../src/main/services/transcription/sound-tags.ts')
/** The tag numbers the app's windows carry (sound-tags.ts tagWindow), each compared with the study's (tags.mjs). */
const TAG_KEYS = ['speech', 'sing']
/** The tag pass's blocks as the voice thread reports them: the probabilities of TAG_LABELS, by the second each began. */
const tagFeed = (id) => {
  // TAGS=0 (with TURN_TAGS=0): as an app without the tagger model.
  if (process.env.TAGS === '0' || !existsSync(`.cache/corpus/tags/${id}.json`)) return null
  const { all, blocks, blockSeconds } = JSON.parse(readFileSync(`.cache/corpus/tags/${id}.json`, 'utf8'))
  const index = TAG_LABELS.map((l) => all.indexOf(l))
  const buf = readFileSync(`.cache/corpus/tags/${id}.u16`)
  const u16 = new Uint16Array(buf.buffer, buf.byteOffset, buf.length >> 1)
  const out = new Map()
  for (let b = 0; b < blocks; b += 1) out.set(b * blockSeconds, Float32Array.from(index, (i) => u16[b * all.length + i] / 65535))
  return out
}

const ids = process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(STARTS)
let failed = 0
for (const id of ids) {
  const s = load(id)
  if (!s.truth || !existsSync(`.cache/corpus/spk/${id}.f32.json`)) continue
  const { dim, seconds } = JSON.parse(readFileSync(`.cache/corpus/spk/${id}.f32.json`, 'utf8'))
  const buf = readFileSync(`.cache/corpus/spk/${id}.f32`)
  const all = new Float32Array(buf.buffer, buf.byteOffset, seconds * dim)
  const gate = readFileSync(`.cache/corpus/audiofeat/${id}.jsonl`, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((l) => JSON.parse(l).reason)
  const room = new RoomWindows()
  const tags = tagFeed(id)
  const got = new Map()
  for (let t = 0; t < gate.length; t += 1) {
    const r = gate[t]
    room.sound(t, 1, r === 'voiced' || r === 'speech' ? r : r === 'silence' ? 'silence' : 'flat', null)
    // The engine embeds [a, a+2) once it has heard to a+2: row a+1 of the file.
    if (t % 2 === 1 && t < seconds) {
      const e = all.subarray(t * dim, (t + 1) * dim)
      if (e.some((x) => x !== 0)) room.voice(t - 1, e)
    }
    // And tags the same two seconds, quiet or not.
    if (t % 2 === 1 && tags?.has(t - 1)) room.tags(t - 1, tags.get(t - 1))
    for (const { t: w, window } of room.close(t + 1)) got.set(w, window)
  }
  let worst = 0
  let nulls = 0
  let sums = 0
  let turns = 0
  let tagged = 0
  for (const f of s.features) {
    const w = got.get(f.t)
    if (!w) continue
    const a = f.voice ?? null
    const b = w.voice ?? null
    if ((a === null) !== (b === null)) nulls += 1
    else if (a !== null) worst = Math.max(worst, Math.abs(a - b))
    const sa = f.voiceSum ?? null
    const sb = w.voiceSum ?? null
    if ((sa === null) !== (sb === null)) sums += 1
    else if (sa) for (let i = 0; i < sa.length; i += 1) worst = Math.max(worst, Math.abs(sa[i] - sb[i]))
    // Who is speaking against who spoke last (common.mjs turn).
    const ta = f.turn ?? null
    const tb = w.turn ?? null
    if ((ta === null) !== (tb === null)) turns += 1
    else if (ta !== null) worst = Math.max(worst, Math.abs(ta - tb))
    // What the tagger heard (tags.mjs tagWindow against sound-tags.ts tagWindow), when the service was tagged.
    if (tags) {
      const ga = f.tags ?? null
      const gb = w.tags ?? null
      if ((ga === null) !== (gb === null) || (ga && ga.n !== gb.n)) tagged += 1
      else if (ga) for (const k of TAG_KEYS) worst = Math.max(worst, Math.abs(ga[k] - gb[k]))
    }
  }
  const ok = worst < 1e-4 && !nulls && !sums && !turns && !tagged
  if (!ok) failed += 1
  console.log(`${id.padEnd(12)} ${ok ? 'same' : 'DIFFER'}: largest difference ${worst.toExponential(1)}, voice known/unknown mismatches ${nulls}, own-voice ${sums}, turn ${turns}, tags ${tags ? tagged : 'not tagged'}`)
}
console.log(failed ? `${failed} services differ` : 'all the same')
process.exit(failed ? 1 : 0)

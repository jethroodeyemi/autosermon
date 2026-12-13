/**
 * What the room sounds like, two seconds at a time, as an AudioSet tagger
 * hears it (CED through sherpa-onnx's AudioTagging): speech, singing, choir,
 * music, instruments, applause, silence, ... For the session study's room
 * features (tests/asr/sessions/common.mjs tagsOf) and the app's voice thread,
 * which tags the same two-second blocks live (nvidia/worker.ts).
 *
 *   node tests/asr/tag-pass.mjs <audio> <out-stem> [modelDir] [threads]
 *
 * Blocks are [2k, 2k+2) seconds from the start, as the voice thread cuts them.
 * Writes <out-stem>.jsonl, one line per block: { t, rms, p: [probabilities of
 * LABELS, 3 decimals] }, and <out-stem>.u16: every block's 527 probabilities,
 * each round(p * 65535) as little-endian uint16, so a label not kept in the
 * JSONL needs no second pass. The label order goes to <out-stem>.json.
 */
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { closeSync, openSync, readFileSync, writeFileSync, writeSync } from 'node:fs'
import path from 'node:path'

const require = createRequire(import.meta.url)
const [audio, stem, modelDir = '.cache/models-x/sherpa-onnx-ced-small-audio-tagging-2024-04-19', threads = '1'] = process.argv.slice(2)
if (!audio || !stem) {
  console.error('usage: tag-pass.mjs <audio> <out-stem> [modelDir] [threads]')
  process.exit(1)
}
// The app's own addon (1.13.8), so the study reads what the app will compute.
const sherpa = require(path.resolve('.cache/profiles/dev/models/nvidia/engine/sherpa-onnx-node'))
const labelsFile = path.resolve(modelDir, 'class_labels_indices.csv')
const names = readFileSync(labelsFile, 'utf8')
  .split('\n')
  .slice(1)
  .filter(Boolean)
  .map((l) => /^(\d+),[^,]+,"?(.*?)"?\s*$/.exec(l))
  .filter(Boolean)
  .map((m) => m[2])
const CLASSES = names.length
const tagger = new sherpa.AudioTagging({
  model: { ced: path.resolve(modelDir, 'model.int8.onnx'), numThreads: Number(threads), debug: 0, provider: 'cpu' },
  labels: labelsFile,
  topK: CLASSES
})
/** The labels kept in the JSONL, by AudioSet display name. */
const LABELS = [
  'Speech',
  'Male speech, man speaking',
  'Female speech, woman speaking',
  'Child speech, kid speaking',
  'Conversation',
  'Narration, monologue',
  'Babbling',
  'Speech synthesizer',
  'Shout',
  'Laughter',
  'Singing',
  'Choir',
  'Chant',
  'Mantra',
  'Male singing',
  'Female singing',
  'Child singing',
  'Synthetic singing',
  'Rapping',
  'Humming',
  'Clapping',
  'Cheering',
  'Applause',
  'Chatter',
  'Crowd',
  'Hubbub, speech noise, speech babble',
  'Music',
  'Musical instrument',
  'Guitar',
  'Electric guitar',
  'Bass guitar',
  'Acoustic guitar',
  'Keyboard (musical)',
  'Piano',
  'Electric piano',
  'Organ',
  'Electronic organ',
  'Hammond organ',
  'Synthesizer',
  'Drum kit',
  'Drum machine',
  'Drum',
  'Snare drum',
  'Bass drum',
  'Cymbal',
  'Tambourine',
  'Percussion',
  'Brass instrument',
  'Bowed string instrument',
  'Pop music',
  'Soul music',
  'Electronic music',
  'Ambient music',
  'Vocal music',
  'A capella',
  'Music of Africa',
  'Christian music',
  'Gospel music',
  'Background music',
  'Theme music',
  'Jingle (music)',
  'Soundtrack music',
  'Christmas music',
  'Dance music',
  'Happy music',
  'Tender music',
  'Sad music',
  'Exciting music',
  'Silence',
  'Hum',
  'Noise',
  'Static',
  'Echo',
  'Reverberation',
  'Inside, small room',
  'Inside, large room or hall',
  'Inside, public space',
  'Sound effect',
  'Television',
  'Radio',
  'Field recording'
]
const keep = LABELS.map((n) => names.indexOf(n))
const missing = LABELS.filter((_, i) => keep[i] < 0)
if (missing.length) {
  console.error(`labels not in the model: ${missing.join('; ')}`)
  process.exit(1)
}
const RATE = 16000
const BLOCK = 2 * RATE
const fd = openSync(`${stem}.u16`, 'w')
const lines = []
let block = new Float32Array(BLOCK)
let filled = 0
let t = 0
let pending = Buffer.alloc(0)
let busy = 0
const started = Date.now()
const tag = () => {
  let sq = 0
  for (let i = 0; i < BLOCK; i += 1) sq += block[i] * block[i]
  const a = process.hrtime.bigint()
  const s = tagger.createStream()
  s.acceptWaveform({ sampleRate: RATE, samples: block })
  const events = tagger.compute(s, CLASSES)
  busy += Number(process.hrtime.bigint() - a) / 1e6
  const probs = new Float64Array(CLASSES)
  for (const e of events) probs[e.index] = e.prob
  const row = new Uint16Array(CLASSES)
  for (let i = 0; i < CLASSES; i += 1) row[i] = Math.round(Math.min(1, Math.max(0, probs[i])) * 65535)
  writeSync(fd, Buffer.from(row.buffer))
  lines.push(JSON.stringify({ t, rms: Math.round(Math.sqrt(sq / BLOCK) * 1e5) / 1e5, p: keep.map((k) => Math.round(probs[k] * 1000) / 1000) }))
  t += 2
  block = new Float32Array(BLOCK)
  filled = 0
}
const ff = spawn('ffmpeg', ['-v', 'error', '-i', audio, '-ac', '1', '-ar', String(RATE), '-f', 's16le', '-'], { stdio: ['ignore', 'pipe', 'inherit'] })
ff.stdout.on('data', (d) => {
  pending = pending.length ? Buffer.concat([pending, d]) : d
  const n = pending.length >> 1
  let i = 0
  while (i < n) {
    const take = Math.min(BLOCK - filled, n - i)
    for (let j = 0; j < take; j += 1) block[filled + j] = pending.readInt16LE((i + j) * 2) / 32768
    filled += take
    i += take
    if (filled === BLOCK) tag()
  }
  pending = pending.subarray(n * 2)
})
ff.on('close', () => {
  closeSync(fd)
  writeFileSync(`${stem}.jsonl`, lines.length ? `${lines.join('\n')}\n` : '')
  writeFileSync(`${stem}.json`, JSON.stringify({ blockSeconds: 2, blocks: lines.length, model: path.basename(modelDir), labels: LABELS, all: names }))
  const wall = (Date.now() - started) / 1000
  console.log(`${path.basename(audio)}: ${lines.length} blocks (${t} s) in ${wall.toFixed(0)} s, ${(busy / Math.max(1, lines.length)).toFixed(1)} ms a block, ${((busy / 1000 / Math.max(1, t)) * 100).toFixed(2)}% of real time`)
})

/**
 * Who is at the microphone, second by second: a speaker embedding (sherpa-onnx's
 * SpeakerEmbeddingExtractor) of the two seconds ending at each second of a
 * recording, for the session study's "a new voice took over" signal.
 *
 *   node tests/asr/speaker-pass.mjs <audio> <out.f32> [model.onnx] [threads]
 *
 * Writes raw little-endian float32: per second, `dim` numbers (a row of zeros
 * for a second too quiet to judge). The dimension goes to <out>.json.
 */
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { writeFileSync, openSync, writeSync, closeSync } from 'node:fs'
import path from 'node:path'

const require = createRequire(import.meta.url)
const [audio, out, model = '.cache/models/speaker/3dspeaker_speech_campplus_sv_en_voxceleb_16k.onnx', threads = '2'] = process.argv.slice(2)
const sherpa = require(path.resolve('.cache/profiles/dev/models/nvidia/engine/sherpa-onnx-node'))
const extractor = new sherpa.SpeakerEmbeddingExtractor({ model: path.resolve(model), numThreads: Number(threads), debug: 0, provider: 'cpu' })
const RATE = 16000
const WIN = 2 * RATE
const dim = extractor.dim
const fd = openSync(out, 'w')
let ring = new Float32Array(0)
let t = 0
let pending = Buffer.alloc(0)
const started = Date.now()
const zero = Buffer.alloc(dim * 4)
const take = (second) => {
  const merged = new Float32Array(ring.length + second.length)
  merged.set(ring)
  merged.set(second, ring.length)
  ring = merged.length > WIN ? merged.subarray(merged.length - WIN) : merged
  t += 1
  let rms = 0
  for (const x of ring) rms += x * x
  rms = Math.sqrt(rms / Math.max(1, ring.length))
  if (ring.length < WIN || rms < 0.003) {
    writeSync(fd, zero)
    return
  }
  const stream = extractor.createStream()
  stream.acceptWaveform({ sampleRate: RATE, samples: ring.slice() })
  stream.inputFinished()
  const e = extractor.compute(stream)
  writeSync(fd, Buffer.from(new Float32Array(e).buffer))
}
const ff = spawn('ffmpeg', ['-v', 'error', '-i', audio, '-ac', '1', '-ar', String(RATE), '-f', 's16le', '-'], { stdio: ['ignore', 'pipe', 'inherit'] })
ff.stdout.on('data', (d) => {
  pending = Buffer.concat([pending, d])
  while (pending.length >= RATE * 2) {
    const s16 = new Int16Array(pending.buffer.slice(pending.byteOffset, pending.byteOffset + RATE * 2))
    const f = new Float32Array(RATE)
    for (let i = 0; i < RATE; i += 1) f[i] = s16[i] / 32768
    take(f)
    pending = pending.subarray(RATE * 2)
  }
})
ff.on('close', () => {
  closeSync(fd)
  writeFileSync(`${out}.json`, JSON.stringify({ dim, seconds: t, model: path.basename(model) }))
  console.log(`${path.basename(audio)}: ${t} s in ${((Date.now() - started) / 1000).toFixed(0)} s, dim ${dim}`)
})

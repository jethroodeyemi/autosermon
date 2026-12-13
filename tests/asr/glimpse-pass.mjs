/**
 * Parakeet read over the last few seconds, again and again: what a rolling
 * re-read of the newest audio would tell a follower, and how soon.
 *
 * The settling pass reads a sentence once it closes, and in singing the
 * streaming model closes one every 2.8 s or so and hears little of it, so a
 * sung word reaches the director a median 3.3 s after it was sung (29 Nov
 * worship, measured 7 Dec). A song's lines last about as long. This reads the
 * last WINDOW seconds every STEP seconds instead, and writes each read's words
 * with the second each began, and how long the read took.
 *
 * One JSON line each: { k: 'glimpse', to, ms, words: [[word, began], ...] }, in
 * seconds of the whole file even when only a stretch of it (--from) is read.
 *
 *   node tests/asr/glimpse-pass.mjs <audio> <out.jsonl> [--from s] [--seconds s] [--window 4] [--step 1] [--threads 4]
 */
import { spawn } from 'node:child_process'
import { createWriteStream, existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'

const args = process.argv.slice(2).filter((a) => a !== '--')
const flag = (name, fallback) => {
  const at = args.indexOf(`--${name}`)
  return at >= 0 ? Number(args[at + 1]) : fallback
}
const [audio, outFile] = args.filter((a, i) => !a.startsWith('--') && !(i > 0 && args[i - 1].startsWith('--')))
if (!audio || !outFile) {
  console.error('usage: glimpse-pass.mjs <audio> <out.jsonl> [--from s] [--seconds s] [--window 4] [--step 1] [--threads 4]')
  process.exit(1)
}
const FROM = flag('from', 0)
const SECONDS = flag('seconds', 0)
const WINDOW = flag('window', 4)
const STEP = flag('step', 1)
const THREADS = flag('threads', 4)

const ROOT = resolve('.')
const MODELS = process.env.AUTOSERMON_MODELS ?? join(ROOT, '.cache', 'profiles', 'dev', 'models')
const NVIDIA = join(MODELS, 'nvidia')
const SETTLE = join(NVIDIA, 'sherpa-onnx-nemo-parakeet-tdt-0.6b-v2-int8')
const ADDON = join(NVIDIA, 'engine', 'sherpa-onnx-node')
for (const need of [SETTLE, ADDON]) {
  if (!existsSync(need)) {
    console.error(`missing: ${need}`)
    process.exit(1)
  }
}
const RATE = 16_000

const sherpa = createRequire(import.meta.url)(ADDON)
const offline = await sherpa.OfflineRecognizer.createAsync({
  featConfig: { sampleRate: RATE, featureDim: 80 },
  modelConfig: {
    transducer: {
      encoder: join(SETTLE, 'encoder.int8.onnx'),
      decoder: join(SETTLE, 'decoder.int8.onnx'),
      joiner: join(SETTLE, 'joiner.int8.onnx')
    },
    tokens: join(SETTLE, 'tokens.txt'),
    numThreads: THREADS,
    provider: 'cpu',
    modelType: 'nemo_transducer'
  }
})

// The whole stretch, decoded once.
const ffArgs = ['-v', 'error', ...(FROM ? ['-ss', String(FROM)] : []), '-i', audio, ...(SECONDS ? ['-t', String(SECONDS)] : []), '-ac', '1', '-ar', String(RATE), '-f', 's16le', '-']
const ff = spawn('ffmpeg', ffArgs, { stdio: ['ignore', 'pipe', 'inherit'] })
const parts = []
for await (const chunk of ff.stdout) parts.push(chunk)
const pcm = Buffer.concat(parts)
const samples = new Float32Array(pcm.length >> 1)
for (let i = 0; i < samples.length; i += 1) samples[i] = pcm.readInt16LE(i * 2) / 32768
const total = samples.length / RATE
console.error(`${Math.round(total)} s of audio`)

const out = createWriteStream(outFile)
const started = Date.now()
for (let to = STEP; to <= total; to += STEP) {
  const from = Math.max(0, to - WINDOW)
  const t0 = Date.now()
  const s = offline.createStream()
  s.acceptWaveform({ samples: samples.subarray(Math.floor(from * RATE), Math.floor(to * RATE)), sampleRate: RATE })
  await offline.decodeAsync(s)
  const result = offline.getResult(s)
  const ms = Date.now() - t0
  const words = []
  const tokens = result.tokens ?? []
  const times = result.timestamps ?? []
  // Seconds of the whole file, so a stretch read alone lines up with an engine pass over all of it.
  tokens.forEach((token, i) => {
    const word = words[words.length - 1]
    if (token.startsWith(' ') || !word) words.push([token.trim(), Math.round((FROM + from + times[i]) * 100) / 100])
    else word[0] += token
  })
  out.write(`${JSON.stringify({ k: 'glimpse', to: Math.round((FROM + to) * 100) / 100, ms, words: words.filter((w) => w[0]) })}\n`)
  if (Math.round(to) % 60 === 0) console.error(`${Math.round(to / 60)} min, ${((to - STEP) / ((Date.now() - started) / 1000)).toFixed(1)}x`)
}
await new Promise((done) => out.end(done))
console.error(`done in ${Math.round((Date.now() - started) / 1000)} s`)

/**
 * What a longer re-read costs: Parakeet on the last 4 s and on the last 6 s of
 * the same moments, alternating in one process so the machine's load falls on
 * both alike.
 *
 *   npx vite-node --config vitest.config.ts tests/asr/separation/window-cost.mjs -- <audio16k.wav> [--from 20] [--count 60] [--threads 4] [--windows 4,6]
 */
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'

const args = process.argv.slice(2).filter((a) => a !== '--')
const flag = (name, fallback) => {
  const at = args.indexOf(`--${name}`)
  return at >= 0 ? args[at + 1] : fallback
}
const audio = args.find((a, i) => !a.startsWith('--') && !(i > 0 && args[i - 1].startsWith('--')))
const FROM = Number(flag('from', 20))
const COUNT = Number(flag('count', 60))
const THREADS = Number(flag('threads', 4))
const WINDOWS = flag('windows', '4,6').split(',').map(Number)

const MODELS = process.env.AUTOSERMON_MODELS ?? join(resolve('.'), '.cache', 'profiles', 'dev', 'models')
const SETTLE = join(MODELS, 'nvidia', 'sherpa-onnx-nemo-parakeet-tdt-0.6b-v2-int8')
const sherpa = createRequire(import.meta.url)(join(MODELS, 'nvidia', 'engine', 'sherpa-onnx-node'))
const offline = await sherpa.OfflineRecognizer.createAsync({
  featConfig: { sampleRate: 16000, featureDim: 80 },
  modelConfig: {
    transducer: { encoder: join(SETTLE, 'encoder.int8.onnx'), decoder: join(SETTLE, 'decoder.int8.onnx'), joiner: join(SETTLE, 'joiner.int8.onnx') },
    tokens: join(SETTLE, 'tokens.txt'),
    numThreads: THREADS,
    provider: 'cpu',
    modelType: 'nemo_transducer'
  }
})

const wav = readFileSync(audio)
const pcm = wav.subarray(44)
const samples = new Float32Array(pcm.length >> 1)
for (let i = 0; i < samples.length; i += 1) samples[i] = pcm.readInt16LE(i * 2) / 32768

const read = async (from, to) => {
  const t0 = performance.now()
  const s = offline.createStream()
  s.acceptWaveform({ samples: samples.subarray(Math.floor(from * 16000), Math.floor(to * 16000)), sampleRate: 16000 })
  await offline.decodeAsync(s)
  offline.getResult(s)
  return performance.now() - t0
}
await read(FROM - 4, FROM) // warm-up
const ms = Object.fromEntries(WINDOWS.map((w) => [w, []]))
for (let k = 0; k < COUNT; k += 1) {
  const to = FROM + k
  // Alternate which goes first, so neither always follows the other.
  const order = k % 2 ? [...WINDOWS].reverse() : WINDOWS
  for (const w of order) ms[w].push(await read(to - w, to))
}
const q = (xs, p) => [...xs].sort((a, b) => a - b)[Math.floor(p * (xs.length - 1))]
for (const w of WINDOWS) console.log(`${w} s window: median ${Math.round(q(ms[w], 0.5))} ms, p90 ${Math.round(q(ms[w], 0.9))} ms (${COUNT} reads)`)
const ratio = ms[WINDOWS[1]].map((x, i) => x / ms[WINDOWS[0]][i])
console.log(`paired ratio ${WINDOWS[1]}/${WINDOWS[0]}: median ${q(ratio, 0.5).toFixed(2)}`)

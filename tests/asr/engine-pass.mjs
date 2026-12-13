/**
 * The NVIDIA pair read over a whole service once, faster than life.
 *
 * A replay through the app costs the service's own length, and repeats exactly
 * only at 1x. The models do not read the wall clock: fed the same 100 ms
 * pieces in the same order, with the same singing switches, they say the same
 * words. So a service is read here as fast as the processor goes, with the
 * driver's own settings and voice gate (nvidia/driver.ts), and everything the
 * engine says is written down against the audio it had been given. The layers
 * above it (songs, scripture, sessions) are then replayed over this file in
 * seconds, as often as a rule needs.
 *
 * One JSON line each:
 *   { k: 'gate', at, reason }                  the one-second voice gate verdict, as the director hears it
 *   { k: 'sung', from } / { k: 'spoken', from } the singing switch, as the driver tells the worker
 *   { k: 'partial'|'closed', seq, text, from, to, fed }
 *   { k: 'settled', seq, text, from, to, ms, sung, fed, words: [[word, began], ...] }
 * `fed` is the audio (seconds) given to the engine when the line came back: in
 * the app, live, it comes back that soon after that point of the service, plus
 * `ms` for a settled line.
 *
 *   npm run build   (from PowerShell: the worker is out/main/nvidia-worker.js)
 *   npx vite-node --config vitest.config.ts tests/asr/engine-pass.mjs -- <audio> <out.jsonl> [--threads 2] [--settle-threads 4]
 */
import { spawn } from 'node:child_process'
import { createWriteStream, existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { Worker } from 'node:worker_threads'

const { examineWindow } = await import('../../src/main/services/transcription/voice-gate.ts')
const { SINGING_BACKFILL, SingingSwitch } = await import('../../src/main/services/transcription/singing-switch.ts')

const args = process.argv.slice(2).filter((a) => a !== '--')
const flag = (name, fallback) => {
  const at = args.indexOf(`--${name}`)
  return at >= 0 ? Number(args[at + 1]) : fallback
}
const [audio, outFile] = args.filter((a, i) => !a.startsWith('--') && !(i > 0 && args[i - 1].startsWith('--')))
if (!audio || !outFile) {
  console.error('usage: engine-pass.mjs <audio> <out.jsonl> [--threads 2] [--settle-threads 4]')
  process.exit(1)
}

const ROOT = resolve('.')
const MODELS = process.env.AUTOSERMON_MODELS ?? join(ROOT, '.cache', 'profiles', 'dev', 'models')
const NVIDIA = join(MODELS, 'nvidia')
const WORKER = join(ROOT, 'out', 'main', 'nvidia-worker.js')
const STREAM = join(NVIDIA, 'sherpa-onnx-nemotron-speech-streaming-en-0.6b-560ms-int8-2026-04-25')
const SETTLE = join(NVIDIA, 'sherpa-onnx-nemo-parakeet-tdt-0.6b-v2-int8')
for (const need of [WORKER, STREAM, SETTLE, join(NVIDIA, 'engine', 'sherpa-onnx-node')]) {
  if (!existsSync(need)) {
    console.error(`missing: ${need}`)
    process.exit(1)
  }
}

const RATE = 16_000
const PUSH = RATE / 10 // 100 ms, as the capture pushes (captureDsp)
const GATE = RATE // one second per verdict, as the driver
/** Marks in flight before feeding waits: keeps the queue, and memory, short. */
const AHEAD = 50

const out = createWriteStream(outFile)
const write = (row) => out.write(`${JSON.stringify(row)}\n`)

// The driver's own settings (nvidia/driver.ts), so the words are the app's.
const worker = new Worker(WORKER, {
  workerData: {
    addonDir: join(NVIDIA, 'engine', 'sherpa-onnx-node'),
    stream: { dir: STREAM },
    settle: { dir: SETTLE },
    threads: flag('threads', 2),
    settleThreads: flag('settle-threads', 4),
    trailing: 0.8,
    maxLine: 20,
    context: 0,
    singingContext: 1,
    pad: 0.3,
    // Each settled word's start, to line the words up with a song's lines afterwards.
    wordTimes: true
  }
})

let fed = 0
let marked = 0
let answered = 0
/**
 * Sentences closed and not yet read again, by where they end. Feeding waits
 * once the oldest is BEHIND seconds back: read faster than life with nothing
 * holding it, the streaming pass ran minutes ahead of the settling one, whose
 * audio had then left the worker's 90 s buffer (empty reads, "Invalid input
 * shape {0,128}"). Waiting on every sentence instead kept the two passes from
 * ever running at once, at half of real time. A settled row's `ms` includes
 * any wait in line here, so a replay should not read it as the app's.
 */
const unread = new Map()
const BEHIND = 20
const oldestUnread = () => Math.min(Infinity, ...unread.values())
let wake = null
let finished = null
const started = Date.now()

worker.on('message', (m) => {
  switch (m.type) {
    case 'ready':
      console.error(`engine ready in ${m.loadMs} ms`)
      wake?.()
      break
    case 'mark':
      answered = m.id
      wake?.()
      break
    case 'partial':
    case 'closed':
      if (m.type === 'closed') unread.set(m.seq, m.to)
      write({ k: m.type, seq: m.seq, text: m.text, from: round(m.from), to: round(m.to), fed: reading() })
      break
    case 'settled':
      unread.delete(m.seq)
      wake?.()
      write({ k: 'settled', seq: m.seq, text: m.text, from: round(m.from), to: round(m.to), ms: m.ms, sung: m.sung, fed: reading(), words: m.words })
      break
    case 'finished':
      finished?.()
      break
    case 'error':
      console.error(`engine: ${m.message}`)
      if (m.fatal) process.exit(1)
      break
  }
})
worker.on('error', (err) => {
  console.error('engine stopped', err)
  process.exit(1)
})

const round = (n) => Math.round(n * 1000) / 1000
/**
 * Where the engine was reading when a line came back: the piece after the
 * last one marked done. Exact, as the worker answers in order — the feed
 * itself runs up to AHEAD pieces in front.
 */
const reading = () => round(Math.min(fed, ((answered + 1) * PUSH) / RATE))
const until = (test) =>
  new Promise((done) => {
    if (test()) return done()
    wake = () => {
      if (!test()) return
      wake = null
      done()
    }
  })

// The service as 16 kHz mono PCM, from whatever it was saved as.
const ffmpeg = spawn('ffmpeg', ['-v', 'error', '-i', audio, '-ac', '1', '-ar', String(RATE), '-f', 's16le', '-'], { stdio: ['ignore', 'pipe', 'inherit'] })

const singing = new SingingSwitch()
let gated = 0
let gateTail = Buffer.alloc(0)
let pending = Buffer.alloc(0)
let reported = 0

const toFloat = (pcm) => {
  const f = new Float32Array(pcm.length / 2)
  for (let i = 0; i < f.length; i += 1) f[i] = pcm.readInt16LE(i * 2) / 32768
  return f
}

/** The driver's gate (nvidia/driver.ts gate()): verdicts per second, and the singing switch the worker is told. */
const gate = (pcm) => {
  gateTail = gateTail.length ? Buffer.concat([gateTail, pcm]) : pcm
  while (gateTail.length >= GATE * 2) {
    const slice = gateTail.subarray(0, GATE * 2)
    gateTail = gateTail.subarray(GATE * 2)
    const verdict = examineWindow(slice)
    write({ k: 'gate', at: gated, reason: verdict.reason })
    const change = singing.observe(verdict.reason === 'voiced')
    const at = gated + 1
    if (change === 'start') {
      const from = Math.max(0, at - SINGING_BACKFILL)
      worker.postMessage({ type: 'sung', from })
      write({ k: 'sung', from })
    } else if (change === 'stop') {
      worker.postMessage({ type: 'spoken', from: at })
      write({ k: 'spoken', from: at })
    }
    gated += 1
  }
}

const push = async (pcm) => {
  const samples = toFloat(pcm)
  worker.postMessage({ type: 'audio', samples }, [samples.buffer])
  gate(pcm)
  fed += pcm.length / 2 / RATE
  marked += 1
  worker.postMessage({ type: 'mark', id: marked })
  if (marked - answered > AHEAD) await until(() => marked - answered <= AHEAD / 2)
  if (fed - oldestUnread() > BEHIND) await until(() => fed - oldestUnread() <= BEHIND / 2)
}

for await (const chunk of ffmpeg.stdout) {
  pending = pending.length ? Buffer.concat([pending, chunk]) : chunk
  while (pending.length >= PUSH * 2) {
    const piece = Buffer.from(pending.subarray(0, PUSH * 2))
    pending = pending.subarray(PUSH * 2)
    await push(piece)
  }
  if (fed - reported >= 600) {
    reported = fed
    const took = (Date.now() - started) / 1000
    console.error(`${Math.round(fed / 60)} min read, ${(fed / took).toFixed(1)}x`)
  }
}
if (pending.length >= 2) await push(Buffer.from(pending.subarray(0, pending.length - (pending.length % 2))))

await until(() => answered === marked)
await new Promise((done) => {
  finished = done
  worker.postMessage({ type: 'finish' })
})
await worker.terminate()
await new Promise((done) => out.end(done))
const took = (Date.now() - started) / 1000
console.error(`done: ${Math.round(fed)} s of audio in ${Math.round(took)} s (${(fed / took).toFixed(1)}x)`)

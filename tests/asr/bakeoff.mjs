/**
 * Which local engine and which settings actually hear this church.
 *
 * Every configuration is run over the same slices of the same recording and
 * scored against the Gemini ground truth beside it, so "better" is a number
 * rather than an impression. What it simulates is the driver, not the command
 * line: audio is handed over in buffers of the length the driver would use,
 * each buffer is decoded once, and the results are joined — so the cost and
 * the errors are the ones a service would actually get.
 *
 *   node tests/asr/bakeoff.mjs <wav> <truth.json> [--only=name,name] [--slices=60:60,330:60]
 */
import { execFileSync, spawn } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { basename, join } from 'node:path'

const args = process.argv.slice(2)
const wav = args[0]
const truthFile = args[1]
const only = (args.find((a) => a.startsWith('--only=')) ?? '').replace('--only=', '').split(',').filter(Boolean)
const pickSlices = (args.find((a) => a.startsWith('--slices=')) ?? '').replace('--slices=', '').split(',').filter(Boolean)

const MODELS = join(process.env.APPDATA ?? '', 'autosermon', 'models')
/** ENGINE names the engine folder, so an accelerated build can be scored too. */
const SERVER = join(MODELS, process.env.ENGINE ?? 'bin', 'whisper-server.exe')
const WORK = '.cache/bakeoff2'
mkdirSync(WORK, { recursive: true })

/* ------------------------------------------------------------ scoring */

/** What two transcripts have in common, once spelling conventions are set aside. */
const normalise = (text) =>
  text
    .toLowerCase()
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/[‘’]/g, "'")
    .replace(/[^a-z0-9'\s]/g, ' ')
    .replace(/\b(\d+)\b/g, (m) => m)
    .replace(/\s+/g, ' ')
    .trim()

const words = (text) => normalise(text).split(' ').filter(Boolean)

/** Levenshtein over words, which is what word error rate counts. */
const wer = (ref, hyp) => {
  const r = words(ref)
  const h = words(hyp)
  if (!r.length) return { wer: h.length ? 1 : 0, ref: 0, hyp: h.length }
  let prev = Array.from({ length: h.length + 1 }, (_, i) => i)
  for (let i = 1; i <= r.length; i += 1) {
    const cur = [i]
    for (let j = 1; j <= h.length; j += 1) {
      cur[j] = r[i - 1] === h[j - 1] ? prev[j - 1] : 1 + Math.min(prev[j - 1], prev[j], cur[j - 1])
    }
    prev = cur
  }
  return { wer: prev[h.length] / r.length, ref: r.length, hyp: h.length }
}

/* ------------------------------------------------- the whisper server */

const freePortBase = 19100
let portAt = 0

class Server {
  /*
   * Threads are a setting, not a constant.
   *
   * This used to launch every engine with eight of them while the app launched
   * its own with fourteen, so the bakeoff's numbers described a machine the
   * app was not running on: turbo timed here at 3.1 seconds a window cost 5.2
   * in the running app on the same laptop.
   */
  constructor(model, extra = [], threads = 8) {
    this.model = model
    this.extra = extra
    this.threads = threads
  }
  async start() {
    this.port = freePortBase + portAt++
    this.child = spawn(SERVER, ['-m', join(MODELS, this.model), '--host', '127.0.0.1', '--port', String(this.port), '-t', String(this.threads), '-l', 'en', ...this.extra], {
      stdio: ['ignore', 'ignore', 'ignore'],
      windowsHide: true
    })
    const deadline = Date.now() + 120_000
    while (Date.now() < deadline) {
      try {
        const res = await fetch(`http://127.0.0.1:${this.port}/`)
        if (res.status > 0) return true
      } catch {
        /* not up */
      }
      await new Promise((r) => setTimeout(r, 200))
    }
    this.stop()
    return false
  }
  async decode(file, { audioCtx, beamSize, prompt }) {
    const form = new FormData()
    form.append('file', new Blob([readFileSync(file)], { type: 'audio/wav' }), 'w.wav')
    form.append('response_format', 'json')
    form.append('temperature', '0')
    if (audioCtx) form.append('audio_ctx', String(audioCtx))
    if (beamSize) form.append('beam_size', String(beamSize))
    if (prompt) form.append('prompt', prompt)
    const began = Date.now()
    const res = await fetch(`http://127.0.0.1:${this.port}/inference`, { method: 'POST', body: form })
    const body = await res.json().catch(() => ({}))
    return { text: typeof body.text === 'string' ? body.text : '', ms: Date.now() - began }
  }
  stop() {
    try {
      this.child?.kill()
    } catch {
      /* gone */
    }
  }
}

/* --------------------------------------------------- configurations */

const PROMPT =
  'A Sunday service at a Pentecostal church in Nigeria. Hallelujah, Jehovah, anointing, testimony, ' +
  'the Lord, Jesus Christ. Psalm, Romans, Isaiah, Ephesians, Philippians.'

/**
 * Each entry decodes one slice its own way and returns the text.
 * `buffer` is how much audio the model is shown at once; `ctx` is 0 for the
 * full thirty-second encoder or 'fit' to size it to the buffer.
 */
/*
 * What the running app actually costs per window, and which setting owns it.
 *
 * These decode the window the driver decodes — seven seconds at 384 encoder
 * frames — and vary one thing at a time. The app takes 5.2 seconds over a
 * seven-second window on an eight-core laptop, against 3.1 measured here, and
 * the difference has to be one of: the thread count (the app asks for
 * fourteen on eight physical cores), the beam (five, on a window holding
 * about twenty-five tokens), or whisper's temperature fallback, which decodes
 * a window it dislikes up to five more times and dislikes short windows.
 */
const LIVE = 'ggml-large-v3-turbo-q5_0.bin'
const CONFIGS = [
  { name: 'live-t14-b5', model: LIVE, buffer: 7, ctx: 384, beam: 5, threads: 14, prompt: false },
  { name: 'live-t8-b5', model: LIVE, buffer: 7, ctx: 384, beam: 5, threads: 8, prompt: false },
  { name: 'live-t6-b5', model: LIVE, buffer: 7, ctx: 384, beam: 5, threads: 6, prompt: false },
  { name: 'live-t8-b1', model: LIVE, buffer: 7, ctx: 384, beam: 1, threads: 8, prompt: false },
  { name: 'live-t8-b2', model: LIVE, buffer: 7, ctx: 384, beam: 2, threads: 8, prompt: false },
  { name: 'live-t8-b1-nf', model: LIVE, buffer: 7, ctx: 384, beam: 1, threads: 8, prompt: false, extra: ['-nf'] },
  { name: 'live-t8-b5-nf', model: LIVE, buffer: 7, ctx: 384, beam: 5, threads: 8, prompt: false, extra: ['-nf'] },
  { name: 'live-t8-b1-ac256', model: LIVE, buffer: 5, ctx: 256, beam: 1, threads: 8, prompt: false },
  { name: 'live-small-t8-b1', model: 'ggml-small.bin', buffer: 7, ctx: 384, beam: 1, threads: 8, prompt: false },
  /*
   * At fourteen threads, which measured fastest of 6, 8 and 14 on this
   * eight-core laptop: RTF 0.56, 0.47 and 0.41 over the same windows. The
   * oversubscription that looked like the obvious culprit for the app's 5.2
   * seconds a window is not one, so the remaining candidates are the beam and
   * the temperature fallback.
   */
  { name: 'live-t14-b1', model: LIVE, buffer: 7, ctx: 384, beam: 1, threads: 14, prompt: false },
  { name: 'live-t14-b2', model: LIVE, buffer: 7, ctx: 384, beam: 2, threads: 14, prompt: false },
  { name: 'live-t14-b5-nf', model: LIVE, buffer: 7, ctx: 384, beam: 5, threads: 14, prompt: false, extra: ['-nf'] },
  { name: 'live-t14-b1-nf', model: LIVE, buffer: 7, ctx: 384, beam: 1, threads: 14, prompt: false, extra: ['-nf'] },
  { name: 'live-t14-b5-ac256', model: LIVE, buffer: 5, ctx: 256, beam: 5, threads: 14, prompt: false },
  { name: 'live-t14-small-b5', model: 'ggml-small.bin', buffer: 7, ctx: 384, beam: 5, threads: 14, prompt: false },
  { name: 'live-t14-small-b1', model: 'ggml-small.bin', buffer: 7, ctx: 384, beam: 1, threads: 14, prompt: false },
  { name: 'live-t14-small-b2', model: 'ggml-small.bin', buffer: 7, ctx: 384, beam: 2, threads: 14, prompt: false },
  { name: 'live-t14-small-b3', model: 'ggml-small.bin', buffer: 7, ctx: 384, beam: 3, threads: 14, prompt: false },
  { name: 'live-t14-medium-b1', model: 'ggml-medium.bin', buffer: 7, ctx: 384, beam: 1, threads: 14, prompt: false },
  { name: 'turbo-20s', model: 'ggml-large-v3-turbo-q5_0.bin', buffer: 20, ctx: 0, beam: 5 },
  { name: 'turbo-30s', model: 'ggml-large-v3-turbo-q5_0.bin', buffer: 30, ctx: 0, beam: 5 },
  { name: 'smallML-20s', model: 'ggml-small.bin', buffer: 20, ctx: 0, beam: 5 },
  { name: 'smallML-30s', model: 'ggml-small.bin', buffer: 30, ctx: 0, beam: 5 },
  { name: 'baseML-20s', model: 'ggml-base.bin', buffer: 20, ctx: 0, beam: 5 },
  { name: 'small-20s-carry', model: 'ggml-small.en.bin', buffer: 20, ctx: 0, beam: 5, carry: true },
  { name: 'small-12s-carry', model: 'ggml-small.en.bin', buffer: 12, ctx: 0, beam: 5, carry: true },
  { name: 'small-8s-full', model: 'ggml-small.en.bin', buffer: 8, ctx: 0, beam: 5, prompt: false },
  { name: 'small-10s-full', model: 'ggml-small.en.bin', buffer: 10, ctx: 0, beam: 5, prompt: false },
  { name: 'small-12s-full', model: 'ggml-small.en.bin', buffer: 12, ctx: 0, beam: 5, prompt: false },
  { name: 'small-20s-full', model: 'ggml-small.en.bin', buffer: 20, ctx: 0, beam: 5, prompt: false },
  { name: 'small-15s-noprompt', model: 'ggml-small.en.bin', buffer: 15, ctx: 0, beam: 5, prompt: false },
  { name: 'turbo-10s-full', model: 'ggml-large-v3-turbo-q5_0.bin', buffer: 10, ctx: 0, beam: 5, prompt: false },
  { name: 'turbo-30s-noprompt', model: 'ggml-large-v3-turbo-q5_0.bin', buffer: 30, ctx: 0, beam: 5, prompt: false },
  { name: 'small-30s-full', model: 'ggml-small.en.bin', buffer: 30, ctx: 0, beam: 5, prompt: true },
  { name: 'small-15s-full', model: 'ggml-small.en.bin', buffer: 15, ctx: 0, beam: 5, prompt: true },
  { name: 'small-8s-fit', model: 'ggml-small.en.bin', buffer: 8, ctx: 'fit', beam: 5, prompt: true },
  { name: 'small-30s-greedy', model: 'ggml-small.en.bin', buffer: 30, ctx: 0, beam: 1, prompt: true },
  { name: 'small-30s-noprompt', model: 'ggml-small.en.bin', buffer: 30, ctx: 0, beam: 5, prompt: false },
  { name: 'base-30s-full', model: 'ggml-base.en.bin', buffer: 30, ctx: 0, beam: 5, prompt: true },
  { name: 'medium-30s-full', model: 'ggml-medium.en.bin', buffer: 30, ctx: 0, beam: 5, prompt: true },
  { name: 'turbo-30s-full', model: 'ggml-large-v3-turbo-q5_0.bin', buffer: 30, ctx: 0, beam: 5, prompt: true },
  { name: 'turbo-15s-full', model: 'ggml-large-v3-turbo-q5_0.bin', buffer: 15, ctx: 0, beam: 5, prompt: true }
]

const truth = JSON.parse(readFileSync(truthFile, 'utf8'))
const slices = Object.values(truth).filter((s) => {
  if (pickSlices.length && !pickSlices.includes(`${s.from}:${s.len}`)) return false
  // A ground truth that ran away is no yardstick.
  const n = s.text.split(/\s+/).length
  return n > 20 && n < s.len * 5
})

console.log(`${slices.length} slices, ${CONFIGS.filter((c) => !only.length || only.includes(c.name)).length} configs\n`)

const results = []
for (const cfg of CONFIGS) {
  if (only.length && !only.includes(cfg.name)) continue
  if (!existsSync(join(MODELS, cfg.model))) {
    console.log(`${cfg.name.padEnd(20)} model not installed, skipped`)
    continue
  }
  /*
   * The encoder context is set where the app sets it: on the engine.
   *
   * It was only ever sent as a request field, and a server that ignores that
   * field decodes at its own default — the full thirty seconds — so every
   * configuration measured the same encoder and the comparison said nothing.
   * Eight windows took minutes rather than the five seconds a window costs in
   * the running app, which is what gave it away.
   */
  const ctxArgs = typeof cfg.ctx === 'number' && cfg.ctx > 0 ? ['-ac', String(cfg.ctx)] : []
  const server = new Server(cfg.model, [...(cfg.extra ?? []), ...ctxArgs], cfg.threads ?? 8)
  if (!(await server.start())) {
    console.log(`${cfg.name.padEnd(20)} server would not start`)
    continue
  }
  let totalMs = 0
  let totalAudio = 0
  const perSlice = []
  for (const slice of slices) {
    const parts = []
    for (let at = 0; at < slice.len; at += cfg.buffer) {
      const len = Math.min(cfg.buffer, slice.len - at)
      if (len < 1) break
      // Named for the recording as well as the span: a cache keyed on the span
      // alone hands one service's audio to another service's scoring run.
      const clip = join(WORK, `${basename(wav).replace(/\.[^.]+$/, '')}-${slice.from}-${at}-${len}.wav`)
      if (!existsSync(clip)) {
        execFileSync('ffmpeg', ['-v', 'error', '-y', '-ss', String(slice.from + at), '-t', String(len), '-i', wav, clip])
      }
      const got = await server.decode(clip, {
        audioCtx:
          cfg.ctx === 'fit' ? Math.min(1500, Math.ceil(len * 50) + 64) : typeof cfg.ctx === 'number' ? cfg.ctx : 0,
        beamSize: cfg.beam,
        prompt: cfg.carry ? parts.join(' ').trim().slice(-220) : cfg.prompt ? PROMPT : ''
      })
      parts.push(got.text)
      totalMs += got.ms
      totalAudio += len
    }
    const hyp = parts.join(' ')
    const score = wer(slice.text, hyp)
    perSlice.push({ at: `${slice.from}:${slice.len}`, wer: score.wer, hyp })
  }
  server.stop()
  const mean = perSlice.reduce((a, b) => a + b.wer, 0) / Math.max(1, perSlice.length)
  const rtf = totalMs / 1000 / totalAudio
  results.push({ name: cfg.name, wer: mean, rtf, perSlice })
  console.log(
    `${cfg.name.padEnd(20)} WER ${(mean * 100).toFixed(1).padStart(5)}%   RTF ${rtf.toFixed(2)}   ` +
      perSlice.map((p) => `${p.at.split(':')[0]}s:${(p.wer * 100).toFixed(0)}%`).join(' ')
  )
}

results.sort((a, b) => a.wer - b.wer)
console.log('\n=== ranked by word error rate ===')
for (const r of results) {
  console.log(`${(r.wer * 100).toFixed(1).padStart(6)}%  RTF ${r.rtf.toFixed(2)}  ${r.name}`)
}
writeFileSync(join(WORK, 'results.json'), JSON.stringify(results, null, 1))
console.log(`\nfull output in ${join(WORK, 'results.json')}`)

/**
 * The whole recording, transcribed once, with times.
 *
 * A map of a service: what was said or sung, and when. Used to find where the
 * choir's set actually is before validating the song follower against it, and
 * to try the follower over a whole morning without replaying the audio through
 * the app every time.
 *
 *   node tests/asr/sweep.mjs <wav> <out.json> [model] [buffer-seconds]
 */
import { execFileSync, spawn } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const [wav, out, model = 'ggml-small.bin', bufferArg = '20'] = process.argv.slice(2)
const BUFFER = Number(bufferArg)
const MODELS = join(process.env.APPDATA ?? '', 'autosermon', 'models')
const WORK = '.cache/sweep'
mkdirSync(WORK, { recursive: true })

const duration = Number(
  execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', wav]).toString().trim()
)

const port = 19400 + Math.floor(Math.random() * 200)
const child = spawn(
  join(MODELS, 'bin', 'whisper-server.exe'),
  ['-m', join(MODELS, model), '--host', '127.0.0.1', '--port', String(port), '-t', '8', '-l', 'en'],
  { stdio: ['ignore', 'ignore', 'ignore'], windowsHide: true }
)
const base = `http://127.0.0.1:${port}`
const deadline = Date.now() + 120_000
let up = false
while (Date.now() < deadline && !up) {
  try {
    up = (await fetch(`${base}/`)).status > 0
  } catch {
    await new Promise((r) => setTimeout(r, 250))
  }
}
if (!up) {
  child.kill()
  throw new Error('the whisper server would not start')
}

const done = existsSync(out) ? JSON.parse(readFileSync(out, 'utf8')) : { model, buffer: BUFFER, chunks: [] }
const seen = new Set(done.chunks.map((c) => c.at))
const began = Date.now()

for (let at = 0; at < duration; at += BUFFER) {
  if (seen.has(at)) continue
  const len = Math.min(BUFFER, duration - at)
  if (len < 2) break
  const clip = join(WORK, 'chunk.wav')
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-ss', String(at), '-t', String(len), '-i', wav, clip])
  const form = new FormData()
  form.append('file', new Blob([readFileSync(clip)], { type: 'audio/wav' }), 'c.wav')
  form.append('response_format', 'json')
  form.append('temperature', '0')
  form.append('beam_size', '5')
  const res = await fetch(`${base}/inference`, { method: 'POST', body: form })
  const body = await res.json().catch(() => ({}))
  const text = (typeof body.text === 'string' ? body.text : '').replace(/\s+/g, ' ').trim()
  done.chunks.push({ at, len, text })
  done.chunks.sort((a, b) => a.at - b.at)
  if (done.chunks.length % 15 === 0) {
    writeFileSync(out, JSON.stringify(done, null, 1))
    const pct = ((at / duration) * 100).toFixed(0)
    const rate = (at + len) / ((Date.now() - began) / 1000)
    console.log(`${pct}% · ${Math.round(at)}s of ${Math.round(duration)}s · ${rate.toFixed(1)}x real time`)
  }
}
writeFileSync(out, JSON.stringify(done, null, 1))
child.kill()
console.log(`done: ${done.chunks.length} chunks -> ${out}`)

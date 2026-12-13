/**
 * What a service sounds like second by second, without any words: the voice
 * gate's own measurements (its verdict, the dynamic range it judges speech
 * by, the level) and the shape of the sound, 20 log-mel bands averaged over
 * the second. The bands say who or what is at the microphone — one speaker
 * against another, a voice over a keyboard against a voice alone — which is
 * what changes when one part of a service hands over to the next.
 *
 *   npx vite-node --config vitest.config.ts tests/asr/audio-features.mjs -- <audio> <out.jsonl>
 *
 * One JSON line per second: { t, reason, range, peak, mel: [20 numbers] }.
 */
import { spawn } from 'node:child_process'
import { writeFileSync } from 'node:fs'

const { examineWindow } = await import('../../src/main/services/transcription/voice-gate.ts')
// The app's own: the director's session model reads the same numbers live (sound-shape.ts).
const { soundShape } = await import('../../src/main/services/transcription/sound-shape.ts')

const args = process.argv.slice(2).filter((a) => a !== '--')
const [audio, outFile] = args
if (!audio || !outFile) {
  console.error('usage: audio-features.mjs <audio> <out.jsonl>')
  process.exit(1)
}
const RATE = 16_000

const ff = spawn('ffmpeg', ['-v', 'error', '-i', audio, '-ac', '1', '-ar', String(RATE), '-f', 's16le', '-'], { stdio: ['ignore', 'pipe', 'inherit'] })
const chunks = []
let pending = Buffer.alloc(0)
let t = 0
const second = RATE * 2
const lines = []
const take = (buf) => {
  const verdict = examineWindow(buf, RATE)
  lines.push(
    JSON.stringify({ t, reason: verdict.reason, range: Math.round(verdict.range * 100) / 100, peak: Math.round(verdict.peak * 10000) / 10000, mel: soundShape(buf, RATE).map((x) => Math.round(x * 100) / 100) })
  )
  t += 1
}
ff.stdout.on('data', (d) => {
  pending = Buffer.concat([pending, d])
  while (pending.length >= second) {
    take(pending.subarray(0, second))
    pending = pending.subarray(second)
  }
})
ff.on('close', () => {
  void chunks
  writeFileSync(outFile, `${lines.join('\n')}\n`)
  console.log(`${lines.length} s -> ${outFile}`)
})

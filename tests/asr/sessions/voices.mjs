/**
 * Does a new voice take the microphone when a part begins? For each true
 * hand-over, how alike the voice of the minute before (spoken seconds only) is
 * to the voice of the half minute after, by speaker embedding
 * (speaker-pass.mjs), against the same measure at every other moment of the
 * service. Read only: prints the separation.
 *
 *   node tests/asr/sessions/voices.mjs [before=60,10] [after=3,30] [reasons=speech]
 */
import { existsSync, readFileSync } from 'node:fs'
import { STARTS } from './common.mjs'

const opt = Object.fromEntries(process.argv.slice(2).map((a) => a.split('=')))
const [b0, b1] = (opt.before ?? '60,10').split(',').map(Number)
const [a0, a1] = (opt.after ?? '3,30').split(',').map(Number)
const REASONS = new Set((opt.reasons ?? 'speech').split(','))

export const loadVoices = (id) => {
  const file = `.cache/corpus/spk/${id}.f32`
  if (!existsSync(`${file}.json`)) return null
  const { dim, seconds } = JSON.parse(readFileSync(`${file}.json`, 'utf8'))
  const buf = readFileSync(file)
  const all = new Float32Array(buf.buffer, buf.byteOffset, seconds * dim)
  const gate = readFileSync(`.cache/corpus/audiofeat/${id}.jsonl`, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l).reason)
  const rows = []
  /*
   * VOICE_HOP=2 (the default) reads it as the app does: one embedding of each
   * two seconds [a, a+2) from a = 0, kept at index a (odd indexes empty), and
   * counted as spoken when either second was, else sung when either was.
   * VOICE_HOP=1: every second, the two seconds ending with it, judged by that second.
   */
  const hop = Number(process.env.VOICE_HOP ?? 2)
  for (let t = 0; t < seconds; t += 1) {
    if (hop === 2 && t % 2 === 1) {
      rows.push(null)
      continue
    }
    // Row r of the file is the two seconds ending at r+1: [a, a+2) is row a+1.
    const r = hop === 2 ? t + 1 : t
    if (r >= seconds) {
      rows.push(null)
      continue
    }
    const e = all.subarray(r * dim, (r + 1) * dim)
    let n = 0
    for (const x of e) n += x * x
    n = Math.sqrt(n)
    const why = hop === 2 ? ([gate[t], gate[t + 1]].includes('speech') ? 'speech' : [gate[t], gate[t + 1]].includes('voiced') ? 'voiced' : (gate[t] ?? null)) : (gate[t] ?? null)
    rows.push(n > 0 ? { e: e.map((x) => x / n), why } : null)
  }
  return { dim, rows }
}
export const meanVoice = (v, from, to, reasons) => {
  const acc = new Float64Array(v.dim)
  let k = 0
  for (let t = Math.max(0, Math.floor(from)); t < Math.min(v.rows.length, to); t += 1) {
    const r = v.rows[t]
    if (!r || !reasons.has(r.why)) continue
    for (let i = 0; i < v.dim; i += 1) acc[i] += r.e[i]
    k += 1
  }
  if (k < 3) return null
  let n = 0
  for (const x of acc) n += x * x
  n = Math.sqrt(n)
  return { e: acc.map((x) => x / n), k }
}
export const cos = (a, b) => a.e.reduce((s, x, i) => s + x * b.e[i], 0)

if (process.argv[1]?.endsWith('voices.mjs')) {
  const at = []
  const other = []
  for (const id of Object.keys(STARTS)) {
    const v = loadVoices(id)
    if (!v) continue
    const truth = JSON.parse(readFileSync(`.cache/corpus/sessions/${id}.json`, 'utf8'))
    const starts = truth.actual.map((a) => a.from).filter((x) => x > 30)
    const sim = (t) => {
      const before = meanVoice(v, t - b0, t - b1, REASONS)
      const after = meanVoice(v, t + a0, t + a1, REASONS)
      return before && after ? cos(before, after) : null
    }
    const line = []
    for (const a of truth.actual) {
      if (a.from <= 30) continue
      const s = sim(a.from)
      line.push(s === null ? '  -  ' : s.toFixed(2))
      if (s !== null) at.push(s)
    }
    for (let t = 90; t < v.rows.length - 60; t += 10) {
      if (starts.some((s) => Math.abs(s - t) < 90)) continue
      const s = sim(t)
      if (s !== null) other.push(s)
    }
    console.log(`${id.padEnd(12)} ${line.join(' ')}`)
  }
  const q = (arr, p) => [...arr].sort((x, y) => x - y)[Math.floor(p * (arr.length - 1))]
  console.log(`hand-overs n=${at.length}: median ${q(at, 0.5).toFixed(2)}, 90th pct ${q(at, 0.9).toFixed(2)}`)
  console.log(`elsewhere  n=${other.length}: 5th pct ${q(other, 0.05).toFixed(2)}, 10th ${q(other, 0.1).toFixed(2)}, median ${q(other, 0.5).toFixed(2)}`)
  for (const th of [0.5, 0.6, 0.7, 0.8]) console.log(`  below ${th}: hand-overs ${at.filter((x) => x < th).length}/${at.length}, elsewhere ${other.filter((x) => x < th).length}/${other.length}`)
}

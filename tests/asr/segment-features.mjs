/**
 * What each stretch of a service sounds like, for finding and learning where
 * its parts begin: per window, the voice gate's verdicts, the settled words,
 * the hand-over phrases the director listens for (segments.ts cueKinds), and
 * the Bible references read out (parser.ts parseReferences).
 *
 *   npx vite-node --config vitest.config.ts tests/asr/segment-features.mjs -- <engine.jsonl> <out.jsonl> [--every 10] [--text]
 *
 * One JSON line per window: { t, voiced, speech, flat, words, cues: {kind: n}, refs: ['John 3:16'], text? }
 * With --text each line also carries the window's settled text (for reading by eye).
 */
import { readFileSync, writeFileSync } from 'node:fs'

const { cueKinds } = await import('../../src/main/services/director/segments.ts')
const { parseReferences, formatRef } = await import('../../src/main/services/bible/parser.ts')

const args = process.argv.slice(2).filter((a) => a !== '--')
const [engineFile, outFile] = args.filter((a, i) => !a.startsWith('--') && !(i > 0 && args[i - 1] === '--every'))
const everyAt = args.indexOf('--every')
const EVERY = everyAt >= 0 ? Number(args[everyAt + 1]) : 10
const TEXT = args.includes('--text')

const rows = readFileSync(engineFile, 'utf8')
  .split(/\r?\n/)
  .filter(Boolean)
  .map((l) => JSON.parse(l))
const windows = new Map()
const at = (t) => {
  const k = Math.floor(t / EVERY)
  if (!windows.has(k)) windows.set(k, { t: k * EVERY, voiced: 0, speech: 0, flat: 0, words: 0, cues: {}, refs: [], text: [] })
  return windows.get(k)
}
for (const r of rows) {
  if (r.k === 'gate') {
    const w = at(r.at)
    if (r.reason === 'voiced') w.voiced += 1
    else if (r.reason === 'speech') w.speech += 1
    else w.flat += 1
  } else if (r.k === 'settled' && r.text?.trim()) {
    const text = r.text.trim()
    /*
     * Each word in the window it was said in, when the engine timed them (the
     * app does the same: session-model.ts RoomWindows.timedWords); the cues
     * and references of the stretch go where its last word is, once they are
     * complete. Untimed, the whole stretch goes where it began.
     */
    const timed = Array.isArray(r.words) && r.words.length ? r.words : null
    const groups = new Map()
    if (timed) for (const [word, began] of timed) groups.set(Math.floor(began / EVERY), [...(groups.get(Math.floor(began / EVERY)) ?? []), word])
    else groups.set(Math.floor(r.from / EVERY), text.split(/\s+/))
    for (const [k, words] of groups) {
      const w = at(k * EVERY)
      w.words += words.length
      w.text.push(words.join(' '))
    }
    const last = at(timed ? timed[timed.length - 1][1] : r.from)
    for (const c of cueKinds(text)) last.cues[c.kind] = (last.cues[c.kind] ?? 0) + 1
    for (const ref of parseReferences(text)) last.refs.push(formatRef(ref))
  }
}
const out = [...windows.keys()]
  .sort((a, b) => a - b)
  .map((k) => {
    const w = windows.get(k)
    const row = { t: w.t, voiced: w.voiced, speech: w.speech, flat: w.flat, words: w.words, cues: w.cues, refs: w.refs }
    if (TEXT) row.text = w.text.join(' ')
    return JSON.stringify(row)
  })
writeFileSync(outFile, `${out.join('\n')}\n`)
console.log(`${out.length} windows of ${EVERY} s -> ${outFile}`)

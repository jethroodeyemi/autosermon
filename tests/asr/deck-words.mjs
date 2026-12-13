/**
 * What the preacher said around a slide change, word by word against the
 * clock, to judge by hand when the words that show a slide were said.
 *
 * The engine pass's settled words (each with the second it began), in lines of
 * about five seconds, with the words of the slides named marked: [n] after a
 * word the n-th slide's own words have (notes not counted), and the
 * livestream's sightings and the app's moves (from a follow log) between them.
 *
 *   node tests/asr/deck-words.mjs --id <video> --at <s of the video> [--span 60] [--slides 3,4] [--tag <run tag>]
 *
 * Reads .cache/campaign/deck/runs.json for the engine file and its clip.
 */
import { existsSync, readFileSync } from 'node:fs'

const args = process.argv.slice(2)
const one = (flag) => {
  const i = args.indexOf(flag)
  return i >= 0 ? args[i + 1] : undefined
}
const id = one('--id')
const at = Number(one('--at'))
const span = Number(one('--span') ?? 60)
const tag = one('--tag')
const ROOT = '.cache/campaign/deck'
const runs = JSON.parse(readFileSync(`${ROOT}/runs.json`, 'utf8'))
const run = runs.find((r) => r.id === id)
if (!run || !Number.isFinite(at)) {
  console.error('usage: deck-words.mjs --id <video in runs.json> --at <s> [--span 60] [--slides 3,4] [--tag <run tag>]')
  process.exit(1)
}
const clock = (s) => `${Math.floor(Math.round(s) / 60)}:${String(Math.round(s) % 60).padStart(2, '0')}`
const item = JSON.parse(readFileSync(`${ROOT}/${id}/deck/item.json`, 'utf8'))
const STOP = new Set(
  'the a an and or but of to in on at for with by from as is are was were be been being this that these those it its his her their our your my me you we they he she him them us i not no so do does did has have had will shall can may let all any every there here what which who whom whose when where why how than then into unto upon also just very more most such only own same too out up down over under again once about'.split(' ')
)
const token = (raw) => {
  const w = raw.toLowerCase().replace(/[’']/g, '').replace(/[^a-z0-9]/g, '')
  if (w.length < 3 || STOP.has(w) || /^\d+$/.test(w)) return ''
  return w.replace(/(?:ing|ed|es|s)$/, '')
}
const own = item.slides.map((s) => {
  const notes = s.notes?.trim() ?? ''
  const split = notes.indexOf('\n\n')
  const text = split >= 0 ? notes.slice(0, split) : notes || s.layers.map((l) => (l.kind === 'text' ? l.text : '')).join(' ')
  return new Set(text.split(/[\s\-–—/|•·,.;:!?()"“”[\]]+/).map(token).filter(Boolean))
})
const truth = JSON.parse(readFileSync(`${ROOT}/${id}/truth.json`, 'utf8'))
const near = truth.screens.filter((s) => s.until >= at - span && s.at <= at + span)
const slides = (one('--slides') ?? [...new Set(near.map((s) => s.slide + 1))].join(',')).split(',').map(Number).filter(Boolean)
for (const n of slides) {
  const s = item.slides[n - 1]
  const text = (s?.notes ?? '').split('\n\n')[0].replace(/\s+/g, ' ').slice(0, 260)
  console.log(`slide ${n}: ${text}`)
}
const events = []
for (const s of near) events.push({ t: s.at, text: `    == stream slide ${s.slide + 1} ${clock(s.at)}-${clock(s.until)} (${s.by}, ${s.frames})` })
if (tag && existsSync(`${ROOT}/${id}/follow-${tag}.jsonl`)) {
  for (const l of readFileSync(`${ROOT}/${id}/follow-${tag}.jsonl`, 'utf8').split('\n')) {
    if (!l.includes('"k":"deck') && !l.includes('"k":"verse-live"') && !l.includes('"k":"program"')) continue
    const r = JSON.parse(l)
    const t = run.clip + r.at / 1000
    if (t < at - span || t > at + span) continue
    if (r.k === 'deck') events.push({ t, text: `    >> app -> slide ${r.slide + 1} (${r.why}) ${clock(t)}` })
    else if (r.k === 'deck-back') events.push({ t, text: `    >> app back to slide ${r.slide + 1} ${clock(t)}` })
    else if (r.k === 'verse-live') events.push({ t, text: `    >> verse up ${r.ref} ${clock(t)}` })
    else if (r.k === 'program' && r.type !== 'slide') events.push({ t, text: `    >> screens: ${r.type}${r.ref ? ` ${r.ref}` : ''} ${clock(t)}` })
  }
}
const words = []
for (const l of readFileSync(run.engine, 'utf8').split('\n')) {
  if (!l.includes('"k":"settled"')) continue
  const r = JSON.parse(l)
  for (const [w, began] of r.words ?? []) {
    const t = run.clip + began
    if (t >= at - span && t <= at + span) words.push({ t, w })
  }
}
words.sort((a, b) => a.t - b.t)
let line = []
let lineAt = null
const flush = () => {
  if (line.length) events.push({ t: lineAt, text: `${clock(lineAt)} ${line.join(' ')}` })
  line = []
  lineAt = null
}
for (const { t, w } of words) {
  if (lineAt !== null && t - lineAt >= 5) flush()
  if (lineAt === null) lineAt = t
  const k = token(w)
  const marks = k ? slides.filter((n) => own[n - 1]?.has(k)) : []
  line.push(marks.length ? `${w}[${marks.join(',')}]` : w)
}
flush()
events.sort((a, b) => a.t - b.t)
for (const e of events) console.log(e.text)

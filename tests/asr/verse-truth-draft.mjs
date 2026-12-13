/**
 * A first draft of a service's readings for verse-readings.mjs, to be checked by hand.
 *
 * From a verse-pass.sh run (<dir>/<id>.jsonl rows and <dir>/<id>.audit.json):
 * every verse Auto live put up, at the settled time its reference was said;
 * every verse the follower moved to, at the time its reading began (KJV
 * aligned); every reference an Auto live gate held; and the operator's
 * readings the app did not show. Each line is printed with the settled words
 * around it, so the draft can be corrected against what was said. Nothing is
 * written: the checked file is .cache/campaign/verses/truth/<id>.json.
 *
 *   node tests/asr/verse-truth-draft.mjs <id> [--dir <dir>]
 *
 * The words printed are the church's: read them here, never copy names out.
 */
import { existsSync, readFileSync } from 'node:fs'

const args = process.argv.slice(2).filter((a) => a !== '--')
const opt = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : null)
const id = args.find((a, i) => !a.startsWith('--') && args[i - 1] !== '--dir')
const DIR = opt('--dir') ?? '.cache/campaign/verses'
const mmss = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`
const r1 = (x) => Math.round(x * 10) / 10
const rows = readFileSync(`${DIR}/${id}.jsonl`, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l))
const audit = JSON.parse(readFileSync(`${DIR}/${id}.audit.json`, 'utf8'))
const engine = readFileSync(`.cache/corpus/engine/${id}.jsonl`, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l))
const settled = engine.filter((r) => r.k === 'settled' && r.text)
const firstVerse = (ref) => String(ref).replace(/^Psalm\s/, 'Psalms ').replace(/-\d+(?::\d+)?$/, '')

const draft = []
for (const l of audit.lives) draft.push({ ref: firstVerse(l.ref), at: l.said ?? l.at, how: 'named', src: `live ${mmss(l.at)} ${l.ref}${l.said === null ? ' (said not found)' : ''}` })
for (const f of audit.follows)
  for (const m of f.moves) {
    const v = Number(m.ref.split(':')[1])
    const aligned = f.verses.find((x) => x.v === v)
    draft.push({ ref: m.ref, at: aligned?.from ?? m.at, how: 'read', src: `move ${m.why} ${mmss(m.at)}${aligned?.from ? ` (aligned ${aligned.share}%)` : ''}` })
  }
const seenHeld = new Map()
for (const r of rows.filter((x) => x.k === 'held')) {
  const v = firstVerse(r.ref)
  if (seenHeld.has(v) && r.at - seenHeld.get(v) < 60) continue
  seenHeld.set(v, r.at)
  draft.push({ ref: v, at: r.at, how: 'named?', src: `HELD ${r.why} ${r.ref}` })
}
const scoreFile = `${DIR}/${id}.score.txt`
if (existsSync(scoreFile))
  for (const line of readFileSync(scoreFile, 'utf8').split('\n')) {
    const m = /^\s+(\d+):(\d+)\s+(.+?)\s{2,}(missed|wrong|held|replaced)/.exec(line)
    if (m) draft.push({ ref: firstVerse(m[3].trim()), at: Number(m[1]) * 60 + Number(m[2]), how: 'named?', src: `OCR ${m[4]}` })
  }
draft.sort((a, b) => a.at - b.at)
const timeline = existsSync(`${DIR}/${id}.timeline.txt`) ? readFileSync(`${DIR}/${id}.timeline.txt`, 'utf8') : ''
const unraised = (/-- Said with a number, and nothing raised within 30 s\n([\s\S]*?)\n\n/.exec(timeline)?.[1] ?? '').split('\n').filter(Boolean)
for (const d of draft) {
  console.log(`${mmss(d.at).padStart(6)} ${String(r1(d.at)).padStart(7)} ${d.how.padEnd(6)} ${d.ref.padEnd(20)} ${d.src}`)
  if (d.how === 'read') continue
  for (const s of settled.filter((x) => x.to >= d.at - 8 && x.from <= d.at + 2)) console.log(`           | [${r1(s.from)}] ${s.text.slice(0, 220)}`)
}
console.log('-- unraised')
for (const u of unraised) console.log(u.slice(0, 260))
/*
 * --words: each passage followed, its settled words with their times (a stamp
 * every few words) from when it went up until it came down or a minute and a
 * half had passed, with the follower's moves, to place where each verse began.
 */
if (args.includes('--words')) {
  const words = []
  for (const r of settled) for (const [w, at] of r.words ?? []) words.push({ w: String(w), at: Number(at) })
  words.sort((a, b) => a.at - b.at)
  for (const f of audit.follows) {
    if (!f.moves.length && f.first === f.last) continue
    const to = Math.min(f.endAt, f.shownAt + 90)
    console.log(`== ${mmss(f.shownAt)} ${f.ref} [${f.range}] until ${mmss(f.endAt)}; moves: ${f.moves.map((m) => `${m.ref.split(':')[1]}@${r1(m.at)}${m.why === 'next' ? 'n' : m.why === 'jump' ? 'j' : ''}`).join(' ')}`)
    let line = ''
    let stamp = -Infinity
    for (const w of words.filter((x) => x.at >= f.shownAt - 12 && x.at <= to)) {
      if (w.at - stamp >= 2.5) {
        line += ` [${r1(w.at)}]`
        stamp = w.at
      }
      line += ` ${w.w}`
    }
    for (let i = 0; i < line.length; i += 200) console.log(`   ${line.slice(i, i + 200)}`)
  }
}

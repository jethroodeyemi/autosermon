/**
 * The scriptures the church's operator put up, from the operator timeline
 * (operator-timeline.mjs): each slide of verse text matched to its verse in
 * the KJV by shared word triples.
 *
 * Out: .cache/corpus/scripture/<id>.json, { id, passages: [{ from, to, ref, b, c, v, text }] }
 * with consecutive slides of one verse merged. Text that reads like a verse
 * ("12 And ...") but matches none is listed with ref null: another
 * translation, or OCR too poor.
 *
 *   node tests/asr/operator-scripture.mjs <id>
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'

const id = process.argv.slice(2).find((a) => a !== '--' && !a.startsWith('--'))
if (!id) {
  console.error('usage: operator-scripture.mjs <id>')
  process.exit(1)
}
const operator = JSON.parse(readFileSync(`.cache/corpus/operator/${id}.json`, 'utf8'))
const bible = JSON.parse(readFileSync('.cache/profiles/dev/bibles/KJV.json', 'utf8'))
const bookName = new Map(bible.books.map((b) => [b.index, b.name]))

const words = (text) =>
  text
    .toLowerCase()
    .replace(/[^a-z\s']/g, ' ')
    .replace(/'/g, '')
    .split(/\s+/)
    .filter(Boolean)
const triples = (ws) => {
  const out = []
  for (let i = 0; i + 2 < ws.length; i += 1) out.push(`${ws[i]} ${ws[i + 1]} ${ws[i + 2]}`)
  return out
}
/** Word triple -> the verses that have it (a common triple is skipped: it says nothing). */
const index = new Map()
bible.verses.forEach((verse, i) => {
  for (const t of new Set(triples(words(verse.t)))) {
    const list = index.get(t)
    if (!list) index.set(t, [i])
    else if (list.length < 40) list.push(i)
  }
})

const match = (text) => {
  const mine = [...new Set(triples(words(text)))]
  if (mine.length < 3) return null
  const counts = new Map()
  for (const t of mine) {
    const list = index.get(t)
    if (!list || list.length >= 40) continue
    for (const i of list) counts.set(i, (counts.get(i) ?? 0) + 1)
  }
  let best = -1
  let n = 0
  for (const [i, c] of counts) if (c > n || (c === n && i < best)) [best, n] = [i, c]
  // A slide may hold a verse and the start of the next: the first verse with most of its triples is it.
  return best >= 0 && n >= Math.max(3, mine.length * 0.3) ? best : null
}

const passages = []
for (const seg of operator.segments) {
  if (seg.itemId) continue
  const text = seg.text
  const i = match(text)
  // Unmatched text is kept only when it reads like a verse: notices carry the church's private details.
  if (i === null && !/^\W*\d{1,3}\s+[A-Z][a-z]+ [a-z]+/.test(text)) continue
  const verse = i === null ? null : bible.verses[i]
  const ref = verse ? `${bookName.get(verse.b)} ${verse.c}:${verse.v}` : null
  const last = passages[passages.length - 1]
  if (last && last.ref === ref && (ref !== null || last.text === text) && seg.from - last.to <= 3) {
    last.to = seg.to
    continue
  }
  passages.push({ from: seg.from, to: seg.to, ref, b: verse?.b ?? null, c: verse?.c ?? null, v: verse?.v ?? null, text: i === null ? '' : text.slice(0, 120) })
}
mkdirSync('.cache/corpus/scripture', { recursive: true })
writeFileSync(`.cache/corpus/scripture/${id}.json`, JSON.stringify({ id, passages }, null, 1))
const clock = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`
for (const p of passages) console.log(`${clock(p.from).padStart(6)} ${String(Math.round(p.to - p.from)).padStart(4)} s  ${p.ref ?? '? (verse-like text, no KJV match)'}`)
console.error(`${id}: ${passages.length} scripture slides, ${passages.filter((p) => p.ref).length} matched to KJV verses`)

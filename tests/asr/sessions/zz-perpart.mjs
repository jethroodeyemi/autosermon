/**
 * Which of the service's songs were heard (word triples of their lyric lines)
 * in each window around a time, and which part of the plan each belongs to by
 * the church's plan (.cache/pst/catalog.json song sections: hymn, praise,
 * worship -> the praise; ministration -> the choir special; thanksgiving).
 * Song titles and counts only, no words heard.
 *
 *   SESSION_FEATURES=room ROOM_TAG=start node tests/asr/sessions/zz-perpart.mjs id@mm:ss[-mm:ss] ...
 */
import { readFileSync } from 'node:fs'
import { load } from './common.mjs'

const triples = (text) => {
  const ws = String(text ?? '').toLowerCase().replace(/[^a-z' ]+/g, ' ').replace(/'/g, '').split(/\s+/).filter(Boolean)
  const out = []
  for (let i = 0; i + 3 <= ws.length; i += 1) out.push(ws.slice(i, i + 3).join(' '))
  return out
}
const library = JSON.parse(readFileSync('.cache/profiles/dev/library/items.json', 'utf8')).records.filter((r) => r.kind === 'song')
const catalog = JSON.parse(readFileSync('.cache/pst/catalog.json', 'utf8'))
const toSec = (s) => s.split(':').map(Number).reduce((a, n) => a * 60 + n, 0)
for (const arg of process.argv.slice(2)) {
  const [id, range] = arg.split('@')
  const [a, b] = range.includes('-') ? range.split('-').map(toSec) : [toSec(range) - 180, toSec(range) + 60]
  const ids = new Set(JSON.parse(readFileSync(`.cache/campaign/${id}/songs.json`, 'utf8')))
  const plan = catalog.find((x) => x.video === id)
  const sectionOf = new Map((plan?.songs ?? []).filter((g) => g.libraryId).map((g) => [g.libraryId, g.part ?? g.section ?? '-']))
  const songs = library.filter((r) => ids.has(r.id)).map((r) => {
    const set = new Set()
    for (const slide of r.slides ?? []) for (const layer of slide.layers ?? []) for (const line of String(layer.text ?? '').split('\n')) for (const g of triples(line)) set.add(g)
    return { id: r.id, name: String(r.name ?? r.id).slice(0, 34), section: sectionOf.get(r.id) ?? '(not in plan)', set }
  })
  // Triples shared by more than one song say nothing about which.
  const count = new Map()
  for (const s of songs) for (const g of s.set) count.set(g, (count.get(g) ?? 0) + 1)
  console.log(`== ${id} ${range}`)
  for (const f of load(id).features.filter((g) => g.t >= a && g.t < b)) {
    const heard = triples(f.text)
    const hits = songs.map((s) => ({ s, n: heard.filter((g) => s.set.has(g)).length, own: heard.filter((g) => s.set.has(g) && count.get(g) === 1).length })).filter((x) => x.n > 0)
    if (!hits.length) continue
    const c = `${Math.floor(f.t / 60)}:${String(f.t % 60).padStart(2, '0')}`
    console.log(`  ${c.padStart(6)} s${String(f.voiced).padStart(2)} p${String(f.speech).padStart(2)} ` + hits.map((x) => `${x.s.name} [${x.s.section}] ${x.n}${x.own < x.n ? ` (${x.own} its own)` : ''}`).join('; '))
  }
}

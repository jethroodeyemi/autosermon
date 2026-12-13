// node tests/asr/sessions/zz-songup-moves.mjs [tag]: each director move into another part, with the song up then and how long since the follower last moved its slide; marked wrong as score() does
import { existsSync, readFileSync } from 'node:fs'
import { HELD_OUT, STARTS } from './common.mjs'
const tag = process.argv[2] ?? 'snight'
const SUNG = new Set(['praise', 'thanksgiving', 'specials', 'worship', 'choir'])
const rows = []
for (const id of [...Object.keys(STARTS), ...Object.keys(HELD_OUT)]) {
  const tf = `.cache/corpus/sessions/${id}.json`
  const sf = `.cache/campaign/${id}/shows-${tag}.jsonl`
  if (!existsSync(tf) || !existsSync(sf)) continue
  const truth = JSON.parse(readFileSync(tf, 'utf8'))
  const sheet = JSON.parse(readFileSync(`.cache/campaign/${id}/sheet.json`, 'utf8'))
  const ev = readFileSync(sf, 'utf8').trim().split('\n').map(JSON.parse)
  const actual = [...truth.actual].sort((a, b) => a.from - b.from)
  const onAt = (t) => { let r = null; for (const a of actual) if (a.from <= t) r = a; return r }
  const firstIndex = actual.find((a) => a.index >= 0)?.index
  const allowed = (row) => {
    if (!row) return new Set([-1, -2, firstIndex])
    if (row.index >= 0) return new Set([row.index])
    const i = actual.indexOf(row)
    const before = [...actual.slice(0, i)].reverse().find((a) => a.index >= 0)
    const after = actual.slice(i + 1).find((a) => a.index >= 0)
    return new Set([before?.index, after?.index].filter((x) => x !== undefined))
  }
  let up = null
  let lastShow = -Infinity
  let shownPart = -1
  for (const e of ev) {
    if (e.k === 'show') { if (!up || up.itemId !== e.itemId || up.slide !== e.slide) lastShow = e.at; up = { itemId: e.itemId, name: e.name, slide: e.slide } }
    if (e.k === 'clear') up = null
    if (e.k !== 'segment' || e.index < 0) continue
    const from = shownPart
    shownPart = e.index
    if (from < 0) continue
    const wrong = ![e.at, e.at + 60].some((t) => allowed(onAt(t)).has(e.index))
    const kindTo = sheet[e.index]?.kind ?? 'other'
    const kindFrom = sheet[from]?.kind ?? 'other'
    rows.push({ id, at: e.at, from, to: e.index, kindFrom, kindTo, wrong, up: up ? up.name.slice(0, 22) : null, since: up ? Math.round(e.at - lastShow) : null })
  }
}
const fmt = (s) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`
for (const r of rows.filter((r) => r.up)) console.log(`${r.wrong ? 'WRONG' : 'right'} ${r.id} ${fmt(r.at)} ${r.kindFrom}->${r.kindTo} up "${r.up}" slide moved ${r.since}s before`)
const sungToSpoken = rows.filter((r) => SUNG.has(r.kindFrom) && !SUNG.has(r.kindTo))
console.log(`moves ${rows.length}, wrong ${rows.filter((r) => r.wrong).length}; with a song up ${rows.filter((r) => r.up).length} (wrong ${rows.filter((r) => r.up && r.wrong).length}); sung->not sung ${sungToSpoken.length} (wrong ${sungToSpoken.filter((r) => r.wrong).length}, song up ${sungToSpoken.filter((r) => r.up).length})`)

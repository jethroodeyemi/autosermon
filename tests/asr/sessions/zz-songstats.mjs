// SESSION_FEATURES=room ROOM_TAG=song1 node tests/asr/sessions/zz-songstats.mjs: windows with the song up heard in order (songRun <= 10 s) and the plan's next song heard (nextSong), by the kind of the true part
import { existsSync } from 'node:fs'
import { HELD_OUT, STARTS, load } from './common.mjs'
const by = {}
for (const id of [...Object.keys(STARTS), ...Object.keys(HELD_OUT)]) {
  if (!existsSync(`.cache/corpus/sessions/${id}.json`)) continue
  const s = load(id)
  if (!s.truth) continue
  const actual = [...s.truth.actual].sort((a, b) => a.from - b.from)
  for (const f of s.features) {
    let row = null
    for (const a of actual) if (a.from <= f.t) row = a
    const kind = !row ? 'before' : row.index < 0 ? 'unplanned' : s.sheet[row.index]?.kind ?? 'other'
    const b = (by[kind] ??= { n: 0, up: 0, run10: 0, next: 0 })
    b.n += 1
    if (f.songRun !== null && f.songRun !== undefined) b.up += 1
    if (f.songRun !== null && f.songRun !== undefined && f.songRun <= 10) b.run10 += 1
    if (f.nextSong > 0) b.next += 1
  }
}
const pc = (x, n) => `${String(x).padStart(5)} (${((100 * x) / n).toFixed(1)}%)`
for (const [k, b] of Object.entries(by).sort((a, b) => b[1].n - a[1].n)) console.log(k.padEnd(13), 'windows', String(b.n).padStart(5), 'song up', pc(b.up, b.n), 'heard <=10 s', pc(b.run10, b.n), 'next song', pc(b.next, b.n))

// SESSION_FEATURES=room ROOM_TAG=room node tests/asr/sessions/zz-lyricstats.mjs: windows with a planned song's words (lyric >= 1, >= 2) by the kind of the true part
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
    const b = (by[kind] ??= { n: 0, l1: 0, l2: 0, sung: 0 })
    b.n += 1
    if ((f.lyric ?? 0) >= 1) b.l1 += 1
    if ((f.lyric ?? 0) >= 2) b.l2 += 1
    if (f.voiced > f.speech) b.sung += 1
  }
}
for (const [k, b] of Object.entries(by).sort((a, b) => b[1].n - a[1].n)) console.log(k.padEnd(14), 'windows', String(b.n).padStart(5), 'lyric>=1', String(b.l1).padStart(5), `(${((100 * b.l1) / b.n).toFixed(1)}%)`, 'lyric>=2', String(b.l2).padStart(5), `(${((100 * b.l2) / b.n).toFixed(1)}%)`, 'mostly sung', `${((100 * b.sung) / b.n).toFixed(1)}%`)

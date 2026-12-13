// SESSION_FEATURES=room ROOM_TAG=room node lyricat.mjs id@mm:ss ...: windows around each time with sung/spoken, lyric, turn, and the song up in the director replay (shows-snight)
import { readFileSync, existsSync } from 'node:fs'
import { load } from './common.mjs'
for (const arg of process.argv.slice(2)) {
  const [id, mmss] = arg.split('@')
  const [m, s] = mmss.split(':').map(Number)
  const at = m * 60 + s
  const svc = load(id)
  const shows = existsSync(`.cache/campaign/${id}/shows-snight.jsonl`) ? readFileSync(`.cache/campaign/${id}/shows-snight.jsonl`, 'utf8').trim().split('\n').map(JSON.parse).filter((r) => r.k === 'show' || r.k === 'clear') : []
  const upAt = (t) => { let u = null; for (const r of shows) if (r.at <= t) u = r.k === 'show' ? r.name.slice(0, 18) + '#' + r.slide : null; return u }
  console.log(`== ${id} @ ${mmss}`)
  for (const f of svc.features.filter((f) => f.t >= at - 90 && f.t <= at + 20)) {
    const c = `${Math.floor(f.t / 60)}:${String(f.t % 60).padStart(2, '0')}`
    console.log(`  ${c.padStart(6)} s${String(f.voiced).padStart(2)} p${String(f.speech).padStart(2)} lyric ${f.lyric ?? '-'} turn ${f.turn == null ? '-' : f.turn.toFixed(2)} up ${upAt(f.t + 10) ?? '-'}`)
  }
}

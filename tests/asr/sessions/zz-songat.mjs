// SESSION_FEATURES=room ROOM_TAG=song1 node tests/asr/sessions/zz-songat.mjs id@mm:ss ...: over the minute before each move, windows with a song up (songRun known), heard in order within 10 s, the plan's next song, and a planned song's words (lyric)
import { load } from './common.mjs'
for (const arg of process.argv.slice(2)) {
  const [id, mmss] = arg.split('@')
  const [m, s] = mmss.split(':').map(Number)
  const at = m * 60 + s
  const w = load(id).features.filter((f) => f.t >= at - 60 && f.t < at)
  const up = w.filter((f) => f.songRun !== null && f.songRun !== undefined).length
  const run10 = w.filter((f) => f.songRun !== null && f.songRun !== undefined && f.songRun <= 10).length
  const next = w.filter((f) => f.nextSong > 0).length
  const lyric = w.filter((f) => (f.lyric ?? 0) > 0).length
  console.log(`${id} ${mmss}: of ${w.length} windows before it, song up ${up}, heard in order <= 10 s ${run10}, plan's next song ${next}, planned song words ${lyric}`)
}

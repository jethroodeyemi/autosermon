/**
 * The app's session model (src/main/services/director/session-model.ts)
 * against the study's (model3.mjs): the same tables and the same windows must
 * give the same moves, and the same belief to three decimals.
 *
 *   npx vite-node --config vitest.config.ts tests/asr/sessions/parity.mjs [key=value ...]
 *   SESSION_FEATURES=room ...   on the app's own windows (room.mjs)
 *
 * Each service runs twice: with what the AudioSet tagger heard in each window
 * (sound-tags.ts, read by tagQuick), and with none, as an app whose tagger
 * model is not fetched yet.
 */
import { HELD_OUT, STARTS, load, minutesOf, wallMinutes } from './common.mjs'
import { DEFAULTS, train } from './model2.mjs'
import { DEFAULTS3, run } from './model3.mjs'
import { toTrained } from './export.mjs'

const { SessionModel } = await import('../../../src/main/services/director/session-model.ts')

const p = { ...DEFAULTS, ...DEFAULTS3 }
// key=value settings over the defaults, to prove a setting before it becomes one (under vite-node argv has no script path).
for (const a of process.argv) {
  const m = /^(\w+)=(.+)$/.exec(a)
  if (m) p[m[1]] = Number.isNaN(Number(m[2])) ? m[2] : Number(m[2])
}
const services = Object.keys(STARTS)
  .map(load)
  .filter((s) => s.truth)
const tables = train(services, p)
const trained = toTrained(tables, p, services.length)
// Run on the services kept out of training too: the same tables, more windows.
const held = Object.keys(HELD_OUT)
  .map(load)
  .filter((s) => s.truth)
let failed = 0
// Services whose moves the tags changed: the tagged runs prove the tagger's move only where there are some.
let tagMoved = 0
for (const s of [...services, ...held]) {
  const movesOf = {}
  for (const mode of ['tagged', 'untagged']) {
    const wall = (t) => (s.start ? wallMinutes(s.start, t) : null)
    const features = mode === 'untagged' ? s.features.map((f) => ({ ...f, tags: null })) : s.features
    const study = run(tables, s.sheet, features, wall, p)
    const model = new SessionModel(
      s.sheet.map((x) => ({ kind: x.kind, begin: x.start ? minutesOf(x.start) : null, seconds: x.duration ?? 0 })),
      trained
    )
    const moves = []
    let worst = 0
    features.forEach((f, i) => {
      const before = model.shown
      const shown = model.hear(
        {
          voiced: f.voiced,
          speech: f.speech,
          flat: f.flat ?? 0,
          words: f.words ?? 0,
          text: f.text ?? '',
          refs: f.refs?.length ?? 0,
          lyric: f.lyric ?? 0,
          followed: f.followed ?? 0,
          shift: f.shift ?? null,
          voice: f.voice ?? null,
          voiceSum: f.voiceSum ?? null,
          turn: f.turn ?? null,
          tags: f.tags ?? null
        },
        wall(f.t)
      )
      // Timed as the study times them: when the window closed (the app's own windows carry it, room.mjs), else its end.
      if (shown !== before) moves.push({ at: moves.length ? (f.at ?? f.t + 10) : 0, index: shown })
      const a = study.posts[i].post
      const b = model.belief.parts
      for (let k = 0; k < a.length; k += 1) worst = Math.max(worst, Math.abs(a[k] - b[k]))
    })
    const same = JSON.stringify(moves) === JSON.stringify(study.moves)
    // The exported weights are rounded to five places, which moves the belief by up to about 1e-4.
    if (!same || worst > 1e-3) failed += 1
    console.log(`${s.id.padEnd(12)} ${mode.padEnd(8)} moves ${same ? 'same' : 'DIFFER'} (${moves.length}), largest belief difference ${worst.toExponential(1)}`)
    if (!same) {
      console.log('  study', JSON.stringify(study.moves))
      console.log('  app  ', JSON.stringify(moves))
    }
    movesOf[mode] = JSON.stringify(moves)
  }
  if (movesOf.tagged !== movesOf.untagged) tagMoved += 1
}
console.log(`the tags changed the moves of ${tagMoved} of ${services.length + held.length} services`)
console.log(failed ? `${failed} services differ` : 'all the same')
process.exit(failed ? 1 : 0)

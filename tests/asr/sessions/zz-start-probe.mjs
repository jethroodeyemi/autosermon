import { STARTS, load, minutesOf, wallMinutes, clock } from './common.mjs'
import { DEFAULTS, train } from './model2.mjs'
import { DEFAULTS3 } from './model3.mjs'
import { toTrained } from './export.mjs'
const { SessionModel } = await import('../../../src/main/services/director/session-model.ts')
const p = { ...DEFAULTS, ...DEFAULTS3 }
const services = Object.keys(STARTS).map(load).filter((s) => s.truth)
const trained = toTrained(train(services, p), p, services.length)
const ids = (process.env.IDS ?? 'h3KwPzRu3pc').split(',')
for (const s of services.filter((x) => ids.includes(x.id))) {
  const wall = (t) => wallMinutes(s.start, t)
  console.log(`== ${s.id} rec starts ${wall(0).toFixed(2)} min; sheet ${s.sheet.slice(0, 4).map((x) => `${x.name.slice(0, 12)}@${x.start}`).join(', ')}`)
  const model = new SessionModel(s.sheet.map((x) => ({ kind: x.kind, begin: x.start ? minutesOf(x.start) : null, seconds: x.duration ?? 0 })), trained)
  for (const f of s.features.slice(0, 24)) {
    const shown = model.hear({ voiced: f.voiced, speech: f.speech, flat: f.flat ?? 0, words: f.words ?? 0, text: f.text ?? '', refs: f.refs?.length ?? 0, lyric: f.lyric ?? 0, followed: 0, shift: f.shift ?? null, voice: f.voice ?? null, voiceSum: f.voiceSum ?? null }, wall(f.t))
    const b = model.belief
    console.log(`  ${clock(f.t).padStart(5)} v${f.voiced} s${f.speech} w${f.words} lyr${f.lyric} shown ${shown} pre ${b.pre?.toFixed(2)} parts ${b.parts.slice(0, 4).map((x) => x.toFixed(2)).join(' ')}  ${String(f.text ?? '').slice(0, 50)}`)
  }
}

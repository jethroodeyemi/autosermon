/**
 * Trains the session model on every service with truth and writes what the app
 * reads: src/main/services/director/session-model.json (the classifier's
 * weights, the hand-over tables and the filter's numbers).
 *
 *   node tests/asr/sessions/export.mjs [key=value ...]   (parameters, see model2.mjs DEFAULTS and model3.mjs DEFAULTS3)
 *
 * Only numbers leave the study: no transcript, no name, nothing said.
 */
import { writeFileSync } from 'node:fs'
import { STARTS, load } from './common.mjs'
import { CLASSES, DEFAULTS, train } from './model2.mjs'
import { DEFAULTS3 } from './model3.mjs'

/** The numbers the app's filter runs on (session-model.ts reads exactly these). */
const RUNTIME = [
  'temper',
  'floor',
  'otherPenalty',
  'sigma',
  'minWindows',
  'startSeconds',
  'greetWeight',
  'shiftWeight',
  'silenceNeutral',
  'silencePre',
  'skip',
  'skipOther',
  'hold',
  'enter',
  'clockWeight',
  'clockSlack',
  'preStay',
  'defaultLength',
  'slipMin',
  'slipMax',
  'slipStep',
  'slipSd',
  'slipDrift',
  'entryScale',
  'untimedEntry',
  'boundaryWeight',
  'quick',
  'voiceBelow',
  'ownerSim',
  'ownerWindows',
  'sure',
  'placeBest',
  'turnBelow',
  'turnGate',
  'gateSure',
  'turnWeight',
  'tagQuick',
  'tagSpeech',
  'tagSing',
  'soundsAs',
  'skipWait',
  'skipCap'
]

const round = (x) => Math.round(x * 1e5) / 1e5

/** Trained tables and parameters in the form the app reads. */
export const toTrained = (tables, p, trainedOn) => ({
  trainedOn,
  classes: CLASSES,
  features: tables.names,
  weights: tables.W.map((row) => row.map(round)),
  greet: { start: tables.greet.start.map(round), later: tables.greet.later.map(round) },
  shift: { start: tables.shift.start.map(round), later: tables.shift.later.map(round) },
  boundary: { start: tables.boundary.start.map(round), later: tables.boundary.later.map(round) },
  turnEdge: { start: tables.turnEdge.start.map(round), later: tables.turnEdge.later.map(round) },
  turnStart: { start: tables.turnStart.start.map(round), later: tables.turnStart.later.map(round) },
  params: {
    ...Object.fromEntries(RUNTIME.map((k) => [k, p[k]])),
    // model3.mjs edgeKey and quickKey, as the numbers the app reads.
    edgeVoice: p.edgeKey === 'turn' ? 0 : 1,
    edgeTurn: p.edgeKey === 'turn' || p.edgeKey === 'both' ? 1 : 0,
    quickTurn: (p.quickKey ?? (p.quickSpoken ? 'voiceSpoken' : 'voice')) === 'turn' ? 1 : 0,
    // model2.mjs greetMode ('all' or 'spoken'; the app does not run 'distinct').
    greetSpoken: p.greetMode === 'spoken' ? 1 : 0
  }
})

if (import.meta.url === `file:///${process.argv[1].replace(/\\/g, '/')}` || process.argv[1]?.endsWith('export.mjs')) {
  const p = { ...DEFAULTS, ...DEFAULTS3 }
  for (const a of process.argv.slice(2)) {
    const m = /^(\w+)=(.+)$/.exec(a)
    if (m) p[m[1]] = Number.isNaN(Number(m[2])) ? m[2] : Number(m[2])
  }
  const services = Object.keys(STARTS)
    .map(load)
    .filter((s) => s.truth)
  // Live, the song follower's moves are always there; trained on the services replayed with one, the others without.
  const tables = train(services, p)
  const out = 'src/main/services/director/session-model.json'
  writeFileSync(out, `${JSON.stringify(toTrained(tables, p, services.length), null, 1)}\n`)
  console.log(`trained on ${services.length} services -> ${out}`)
}

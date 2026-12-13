/**
 * Where in the order of service the room is: a left-to-right model over the
 * sheet's items, read off the recording ten seconds at a time.
 *
 * The sheet gives the order, which is nearly always kept, and the times, which
 * are a plan. Each item is a state; the room stays in it for a while (its
 * printed length, loosely) and then moves to the next, or now and then skips
 * one. What each ten seconds sounds like — sung or spoken, and the words —
 * says which kind of item it is: singing, prayer, talk (welcome, notices,
 * offering, testimonies, specials), the sermon, the closing. The clock adds a
 * soft pull towards the item printed for now. The filter's belief decides the
 * item shown, moving on only when the next item is clearly ahead.
 */

/** The class of evidence an item's kind gives off. */
export const CLASS_OF = {
  praise: 'sing',
  thanksgiving: 'sing',
  prayer: 'pray',
  welcome: 'talk',
  testimony: 'talk',
  offering: 'talk',
  specials: 'talk',
  word: 'word',
  closing: 'close',
  other: 'other'
}
export const CLASSES = ['sing', 'pray', 'talk', 'word', 'close', 'other']

const WORD = /[a-z']+/g
export const wordsOf = (text) => (String(text ?? '').toLowerCase().match(WORD) ?? []).map((w) => w.replace(/'s$/, '').replace(/'/g, ''))
const bucket = (n) => (n <= 1 ? 0 : n <= 4 ? 1 : n <= 7 ? 2 : 3)

/** Emission tables from services with truth: per class, word counts and the sung/spoken buckets. */
export const train = (services) => {
  const words = Object.fromEntries(CLASSES.map((c) => [c, new Map()]))
  const totals = Object.fromEntries(CLASSES.map((c) => [c, 0]))
  const sung = Object.fromEntries(CLASSES.map((c) => [c, [1, 1, 1, 1]]))
  const speech = Object.fromEntries(CLASSES.map((c) => [c, [1, 1, 1, 1]]))
  const vocab = new Set()
  for (const s of services) {
    const actual = [...s.truth.actual].sort((a, b) => a.from - b.from)
    for (const f of s.features) {
      let row = null
      for (const a of actual) if (a.from <= f.t) row = a
      if (!row) continue
      const kind = row.index >= 0 ? s.sheet[row.index]?.kind : kindOfUnplanned(row.name)
      const c = CLASS_OF[kind] ?? 'other'
      sung[c][bucket(f.voiced)] += 1
      speech[c][bucket(f.speech)] += 1
      for (const w of wordsOf(f.text)) {
        words[c].set(w, (words[c].get(w) ?? 0) + 1)
        totals[c] += 1
        vocab.add(w)
      }
    }
  }
  const norm = (arr) => {
    const sum = arr.reduce((a, b) => a + b, 0)
    return arr.map((x) => Math.log(x / sum))
  }
  return {
    words,
    totals,
    vocab: vocab.size,
    sung: Object.fromEntries(CLASSES.map((c) => [c, norm(sung[c])])),
    speech: Object.fromEntries(CLASSES.map((c) => [c, norm(speech[c])]))
  }
}

const kindOfUnplanned = (name) => {
  const n = String(name).toLowerCase()
  if (/testimon|announce|welcome|offering|birthday|dedication|anniversar/.test(n)) return 'welcome'
  if (/song|choir|praise|worship|thanksgiving|hymn|special number/.test(n)) return 'praise'
  if (/pray|altar/.test(n)) return 'prayer'
  return 'other'
}

/** Log-likelihood of one window under each class. */
export const emission = (tables, f, p) => {
  const out = {}
  const ws = wordsOf(f.text)
  for (const c of CLASSES) {
    let ll = p.acoustic * (tables.sung[c][bucket(f.voiced)] + tables.speech[c][bucket(f.speech)])
    if (ws.length) {
      let t = 0
      for (const w of ws) t += Math.log(((tables.words[c].get(w) ?? 0) + p.alpha) / (tables.totals[c] + p.alpha * (tables.vocab + 1)))
      ll += p.text * t
    }
    out[c] = ll
  }
  // Relative to the best class, so a silent window says nothing either way.
  const best = Math.max(...Object.values(out))
  for (const c of CLASSES) out[c] = Math.max(out[c] - best, -p.floor)
  return out
}

export const DEFAULTS = {
  alpha: 0.5, // word smoothing
  text: 0.25, // tempering of the words (naive Bayes is overconfident)
  acoustic: 1,
  floor: 12, // the most one window can say against a class
  stay: 0.995, // per-window chance of staying, before durations
  skip: 0.03, // share of moves that skip an item
  durationWeight: 1, // how much an item past its printed length wants to move on
  clockWeight: 0.15, // per window, per minute outside the printed time (log)
  clockSlack: 10, // minutes either side of the printed time with no pull
  enter: 0.7, // belief the next item needs before the screen moves
  lag: 0 // windows of hindsight before deciding
}

/**
 * Run the filter over a service; returns the app's moves [{ at, index }].
 * `wall(t)` gives minutes after midnight for recording second t, or null.
 */
export const run = (tables, sheet, features, wall, p = DEFAULTS) => {
  const K = sheet.length
  const classes = sheet.map((s) => CLASS_OF[s.kind] ?? 'other')
  const begins = sheet.map((s) => (s.start ? minutesOfSheet(s.start) : null))
  const ends = sheet.map((s, i) => (begins[i] !== null ? begins[i] + (s.duration ?? 600) / 60 : null))
  // State: item index; the time in it is tracked as the expected minutes since entry.
  let belief = new Array(K).fill(-Infinity)
  // Start where the clock says, softly.
  const w0 = wall(0)
  for (let k = 0; k < K; k += 1) belief[k] = w0 === null ? (k === 0 ? 0 : -5) : -p.clockWeight * outside(w0, begins[k], ends[k], p.clockSlack) * 6
  normalise(belief)
  let since = new Array(K).fill(0) // expected windows in item k
  const moves = []
  let shown = argmax(belief)
  moves.push({ at: 0, index: shown })
  for (const f of features) {
    const e = emission(tables, f, p)
    const wm = wall(f.t)
    // Predict: stay or move on, the chance of moving growing once past the printed length.
    const next = new Array(K).fill(-Infinity)
    for (let k = 0; k < K; k += 1) {
      if (belief[k] === -Infinity) continue
      const planned = (sheet[k].duration ?? 600) / 10
      const over = Math.max(0, since[k] - planned) / planned
      const leave = Math.min(0.5, (1 - p.stay) * (1 + p.durationWeight * over * 4))
      next[k] = logAdd(next[k], belief[k] + Math.log(1 - leave))
      if (k + 1 < K) next[k + 1] = logAdd(next[k + 1], belief[k] + Math.log(leave * (1 - p.skip)))
      if (k + 2 < K) next[k + 2] = logAdd(next[k + 2], belief[k] + Math.log(leave * p.skip))
    }
    // Update with what was heard and the clock.
    for (let k = 0; k < K; k += 1) {
      if (next[k] === -Infinity) continue
      next[k] += e[classes[k]]
      if (wm !== null && begins[k] !== null) next[k] -= p.clockWeight * outside(wm, begins[k], ends[k], p.clockSlack)
    }
    normalise(next)
    // Time in item: expected, from where the mass came.
    const nextSince = new Array(K).fill(0)
    for (let k = 0; k < K; k += 1) {
      const stayed = belief[k] === -Infinity ? 0 : Math.exp(belief[k])
      const total = Math.exp(next[k])
      nextSince[k] = total > 0 ? (since[k] + 1) * Math.min(1, stayed / Math.max(total, 1e-12)) : 0
    }
    belief = next
    since = nextSince
    const best = argmax(belief)
    if (best > shown && Math.exp(belief[best]) >= p.enter) {
      shown = best
      moves.push({ at: f.t + 10, index: shown })
    }
  }
  return moves
}

const minutesOfSheet = (clock) => {
  const [h, m] = String(clock).split(':').map(Number)
  return h * 60 + m
}
const outside = (m, begin, end, slack) => (begin === null ? 0 : Math.max(0, begin - slack - m, m - (end + slack * 2)))
const argmax = (xs) => xs.reduce((best, x, i) => (x > xs[best] ? i : best), 0)
const logAdd = (a, b) => (a === -Infinity ? b : b === -Infinity ? a : Math.max(a, b) + Math.log1p(Math.exp(-Math.abs(a - b))))
const normalise = (xs) => {
  const total = xs.reduce((a, x) => logAdd(a, x), -Infinity)
  for (let i = 0; i < xs.length; i += 1) xs[i] -= total
}

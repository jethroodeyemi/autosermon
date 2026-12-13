/**
 * Where in the order of service the room is, second version: a semi-Markov
 * filter over the sheet's items, read off the recording ten seconds at a time.
 *
 * The order is kept; how long each part runs is its printed length, loosely
 * (log-normal around it); the clock pulls only when the room is far from the
 * printed times. What each window sounds like is read through a few features
 * any church gives off — how much of it was sung, how much spoken, how many
 * words, scripture read out, and five small word lists (prayer, notices,
 * preaching, closing, thanksgiving) — rather than every word heard, which on
 * a handful of services learns the sermons' topics instead of their kind.
 */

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
export const CLASSES = ['sing', 'pray', 'talk', 'word', 'close', 'pre']

const LEXICONS = {
  pray: /\b(?:let us pray|let's pray|we pray|i pray|pray(?:ing|ed)?|jesus'? (?:mighty |precious )?name|in the name of jesus|amen|heavenly father|father|we (?:decree|declare)|i (?:decree|declare)|holy spirit|thank you (?:lord|jesus|father))\b/gi,
  talk: /\b(?:good morning|welcome|first time|visitors?|guests?|announcements?|birthdays?|anniversar\w+|program\w*|meeting|saturday|friday|p\.?\s?m\b|ushers?|envelopes?|online|platform|register\w*|department\w*|budget|offering|tithes?|giving|donat\w+|seated|clap|on your feet|please|choir|thank you)\b/gi,
  word: /\b(?:the bible says|bible|scriptures?|chapters?|verses?|book of|turn (?:with me )?to|the text|my message|the message|title|topic|sermon|preach\w*|points?|number (?:one|two|three)|firstly|secondly|thirdly|beloved|listen|story|church)\b/gi,
  close: /\b(?:grace of our lord|the grace|fellowship of the holy spirit|benediction|go in peace|god bless you|have a (?:blessed|wonderful|great|good) (?:week|day|sunday)|see you|next (?:week|sunday)|second service|closing|dismiss\w*|until we meet|forevermore|pastor)\b/gi,
  thanks: /\b(?:thanksgiving|dance|dancing|celebrat\w+|come forward|january|february|march|april|june|july|august|september|october|november|december)\b/gi,
  specials: /\b(?:birthdays?|anniversar\w+|dedicat\w+|wedding|married|marriage|baby|babies|newborn|celebrants?)\b/gi
}
/*
 * What somebody says taking the microphone for a new part: a greeting, a call
 * to stand, sit or pray. Said inside parts too, so it counts only as how much
 * more often it is said in a part's first half minute than later in it.
 */
const GREET = /\b(?:good morning|good afternoon|good evening|praise the lord|let us pray|let's pray|shall we pray|let us bow|bow (?:our|your) heads?|can we (?:all )?(?:stand|rise|be seated|bow|sit)|please (?:stand|be seated|rise|sit)|be seated|have (?:your|our) seats?|on (?:your|our) feet|welcome)\b/gi
const LEX = Object.keys(LEXICONS)

const count = (re, text) => (String(text ?? '').match(re) ?? []).length
const bin3 = (n) => (n <= 0 ? 0 : n === 1 ? 1 : 2)
const bin4 = (n) => (n <= 1 ? 0 : n <= 4 ? 1 : n <= 7 ? 2 : 3)
const wordsBin = (n) => (n <= 0 ? 0 : n <= 6 ? 1 : n <= 13 ? 2 : n <= 20 ? 3 : 4)
const shareBin = (x) => (x === null ? 0 : x < 0.25 ? 1 : x < 0.5 ? 2 : x < 0.75 ? 3 : 4)

/** Each window with the half minute that ends with it: words heard, and the share of voice the gate called sung. */
export const withContext = (features, span = 3) =>
  features.map((f, i) => {
    const last = features.slice(Math.max(0, i - span + 1), i + 1)
    const voice = last.reduce((a, g) => a + g.voiced + g.speech, 0)
    // What the tagger heard over the same half minute (tags.mjs): each group's mean over the windows that have it.
    const tagged = last.filter((g) => g.tags)
    return {
      ...f,
      ctxWords: last.reduce((a, g) => a + (g.words ?? 0), 0) / last.length,
      ctxSung: voice >= 5 ? last.reduce((a, g) => a + g.voiced, 0) / voice : null,
      ctxText: last.map((g) => g.text ?? '').join(' '),
      ctxTags: tagged.length ? Object.fromEntries(['speech', 'sing', 'music', 'spokenMusic'].map((k) => [k, tagged.reduce((a, g) => a + g.tags[k], 0) / tagged.length])) : null
    }
  })

/*
 * How each kind of part talks: a word model (single words and pairs) over the
 * half minute ending with a window, its words only those said in at least
 * nbMin of the training services, so it learns how prayer, notices and
 * preaching sound rather than what one sermon was about.
 */
const NB_KINDS = ['sing', 'pray', 'talk', 'word', 'close']
export const nbTokens = (text) => {
  const ws = String(text ?? '').toLowerCase().replace(/[^a-z' ]+/g, ' ').replace(/'/g, '').split(/\s+/).filter(Boolean)
  const out = ws.slice()
  for (let i = 0; i + 1 < ws.length; i += 1) out.push(`${ws[i]}_${ws[i + 1]}`)
  return out
}
const trainNB = (services, p) => {
  const df = new Map()
  for (const s of services) {
    const seen = new Set()
    for (const f of s.features) for (const w of nbTokens(f.text)) seen.add(w)
    for (const w of seen) df.set(w, (df.get(w) ?? 0) + 1)
  }
  const vocab = [...df].filter(([, n]) => n >= p.nbMin).map(([w]) => w)
  const index = new Map(vocab.map((w, i) => [w, i]))
  const counts = NB_KINDS.map(() => new Float64Array(vocab.length))
  const totals = NB_KINDS.map(() => 0)
  for (const s of services) {
    const classes = classesOf(s)
    s.features.forEach((f, i) => {
      const c = NB_KINDS.indexOf(classes[i])
      if (c < 0) return
      for (const w of nbTokens(f.text)) {
        const k = index.get(w)
        if (k === undefined) continue
        counts[c][k] += 1
        totals[c] += 1
      }
    })
  }
  const logp = NB_KINDS.map((_, c) => Array.from(counts[c], (n) => Math.log((n + p.nbAlpha) / (totals[c] + p.nbAlpha * vocab.length))))
  return { vocab, index, logp }
}
const nbScores = (nb, text, mean = false) => {
  const out = NB_KINDS.map(() => 0)
  let n = 0
  for (const w of nbTokens(text)) {
    const k = nb.index.get(w)
    if (k === undefined) continue
    n += 1
    for (let c = 0; c < NB_KINDS.length; c += 1) out[c] += nb.logp[c][k]
  }
  // Per word heard, so a busy half minute does not outvote everything else; and nothing from fewer than three.
  if (mean) return n < 3 ? NB_KINDS.map(() => 0) : out.map((x) => x / n)
  return out
}

/** The discrete features of one window. */
export const featuresOf = (f) => {
  const out = { sung: bin4(f.voiced), speech: bin4(f.speech), words: wordsBin(f.words ?? 0), ctxWords: wordsBin(Math.round(f.ctxWords ?? f.words ?? 0)), ctxSung: shareBin(f.ctxSung ?? null), refs: (f.refs?.length ?? 0) > 0 ? 1 : 0, lyric: (f.lyric ?? 0) >= 2 ? 1 : 0, followed: (f.followed ?? 0) > 0 ? 1 : 0 }
  for (const k of LEX) out[k] = bin3(count(LEXICONS[k], f.text))
  return out
}
const SIZES = { sung: 4, speech: 4, words: 5, ctxWords: 5, ctxSung: 5, refs: 2, lyric: 2, followed: 2, pray: 3, talk: 3, word: 3, close: 3, thanks: 3, specials: 3 }
/*
 * greetMode (DEFAULTS): 'all' counts the greetings in every window; 'spoken'
 * only in a window more spoken than sung (a welcome song's "we welcome you"
 * is a lyric, not somebody taking the microphone); 'distinct' counts each
 * greeting once however often it is repeated.
 */
export const greetOf = (f, p = DEFAULTS) => {
  const mode = p?.greetMode ?? 'all'
  if (mode === 'spoken' && (f.voiced ?? 0) > (f.speech ?? 0)) return 0
  if (mode === 'distinct') return bin3(new Set((String(f.text ?? '').match(GREET) ?? []).map((x) => x.toLowerCase())).size)
  return bin3(count(GREET, f.text))
}
/** How far the sound moved from the minute before last: none known, small, some, large. */
export const shiftOf = (f) => (f.shift === null || f.shift === undefined ? 0 : f.shift < 0.6 ? 1 : f.shift < 0.9 ? 2 : 3)
/** How alike the voice at the microphone now is to the voice of the minute before (speaker embeddings, 1 = same): not known, same, maybe, another. */
export const voiceOf = (f) => (f.voice === null || f.voice === undefined ? 0 : f.voice >= 0.75 ? 1 : f.voice >= 0.5 ? 2 : 3)
/** Who is speaking against who spoke last (common.mjs turn, spoken blocks only): not known, the same, maybe, somebody else. */
export const turnOf = (f, p = DEFAULTS) => {
  // turnSpoken: not in a window more sung than spoken, where the singing's own spoken-gated seconds read as somebody new.
  if (f.turn === null || f.turn === undefined || (p?.turnSpoken && (f.voiced ?? 0) > (f.speech ?? 0))) return 0
  return f.turn >= 0.6 ? 1 : f.turn >= 0.4 ? 2 : 3
}

/*
 * The same window as numbers in 0..1, for the logistic classifier, by name:
 * the app (src/main/services/director/session-model.ts) computes the ones the
 * exported tables list, in their order. Three are left out by default. On
 * seven services (right part, parts entered within 30 s) `range` changed
 * nothing (91.2%, 19 against 91.3%, 20). On fourteen, with the voice rules of
 * model3.mjs (8 Dec): `lyric` is worth keeping (93.1% with both, 91.1% and one
 * more wrong move without either), `followed` almost nothing (92.8% without
 * it, same moves), and it is circular live, since the follower only runs in an
 * item the model already calls singing.
 */
export const VECTOR = {
  bias: () => 1,
  voiced: (f) => f.voiced / 10,
  speech: (f) => f.speech / 10,
  flat: (f) => (f.flat ?? 0) / 10,
  ctxSung: (f) => f.ctxSung ?? 0.5,
  ctxSungKnown: (f) => (f.ctxSung === null || f.ctxSung === undefined ? 0 : 1),
  words: (f) => Math.min(f.words ?? 0, 40) / 40,
  ctxWords: (f) => Math.min(f.ctxWords ?? 0, 40) / 40,
  noWords: (f) => ((f.words ?? 0) === 0 ? 1 : 0),
  lyric: (f) => ((f.lyric ?? 0) >= 2 ? 1 : 0),
  followed: (f) => ((f.followed ?? 0) > 0 ? 1 : 0),
  refs: (f) => ((f.refs?.length ?? 0) > 0 ? 1 : 0),
  ...Object.fromEntries(LEX.map((k) => [k, (f) => Math.min(count(LEXICONS[k], f.text), 3) / 3])),
  greet: (f) => Math.min(count(GREET, f.text), 3) / 3,
  range: (f) => (f.range === null || f.range === undefined ? 0 : Math.min(Math.log(f.range), 1.5) / 1.5),
  rangeKnown: (f) => (f.range === null || f.range === undefined ? 0 : 1)
}
/*
 * What an AudioSet tagger hears in the window (common.mjs tags, tags.mjs:
 * each group's mean probability over the window's two-second blocks), read
 * only when a config names them (tagFeatures, a comma list), so the model
 * without them stays the one shipped before. With no tags a window reads as
 * halfway (the app without its tagger uses the weights trained without them).
 * Refuted as classifier features (12 Dec, 28 services, app's windows, left
 * out / held out within 30 s, wrong; base 71/116, 14 | 27/57, 9):
 * tSpeech,tSing,tMusic 73, 16 | 26, 12; with tSpokenMusic 67, 19 | 24, 13;
 * gated tsSpeech,tsSing,tsMusic,tsRatio 71, 16 | 28, 9. Songs inside spoken
 * parts read as the next part. The tagger ships only as the turn filter
 * (common.mjs TURN_TAGS) and the quick move (model3.mjs tagQuick).
 */
/** The gate's sung share of the voice it heard in the window; 0 with under three seconds of voice. */
const gateSung = (f) => {
  const v = (f.voiced ?? 0) + (f.speech ?? 0)
  return v >= 3 ? f.voiced / v : 0
}
/** How much more the tagger heard speech than singing: log((speech + 0.02) / (sing + 0.02)) / 4, within -1..1. */
const speechOverSing = (t) => Math.max(-1, Math.min(1, Math.log((t.speech + 0.02) / (t.sing + 0.02)) / 4))
export const TAG_VECTOR = {
  tSpeech: (f) => f.tags?.speech ?? 0.5,
  tSing: (f) => f.tags?.sing ?? 0.5,
  tMusic: (f) => f.tags?.music ?? 0.5,
  tSpokenMusic: (f) => f.tags?.spokenMusic ?? 0.25,
  tSungShare: (f) => f.tags?.sungShare ?? 0.5,
  tKeys: (f) => f.tags?.keys ?? 0,
  tDrums: (f) => f.tags?.drums ?? 0,
  tCrowd: (f) => f.tags?.crowd ?? 0,
  tChatter: (f) => f.tags?.chatter ?? 0,
  tMedia: (f) => f.tags?.media ?? 0,
  tSilence: (f) => f.tags?.silence ?? 0,
  tNarration: (f) => f.tags?.narration ?? 0.5,
  ctxTSpeech: (f) => f.ctxTags?.speech ?? 0.5,
  ctxTSing: (f) => f.ctxTags?.sing ?? 0.5,
  ctxTMusic: (f) => f.ctxTags?.music ?? 0.5,
  ctxTSpokenMusic: (f) => f.ctxTags?.spokenMusic ?? 0.25,
  /*
   * Gated (second try, 12 Dec): read only as far as the gate called the
   * window sung (its sung share of the voice heard), where a prayer over the
   * keyboard hides; a spoken window reads 0, as without tags. The ungated ones
   * above moved spoken prayers without music into the notices and the sermon.
   */
  tsSpeech: (f) => (f.tags ? gateSung(f) * f.tags.speech : 0),
  tsSing: (f) => (f.tags ? gateSung(f) * f.tags.sing : 0),
  tsMusic: (f) => (f.tags ? gateSung(f) * f.tags.music : 0),
  tsRatio: (f) => (f.tags ? gateSung(f) * speechOverSing(f.tags) : 0),
  tRatio: (f) => (f.tags ? speechOverSing(f.tags) : 0)
}
export const vectorNames = (p) => [
  ...Object.keys(VECTOR).filter((n) => !String(p.leaveOut ?? '').split(',').includes(n)),
  ...String(p.tagFeatures ?? '')
    .split(',')
    .filter((n) => n && TAG_VECTOR[n])
]
export const vectorOf = (f, names = vectorNames(DEFAULTS)) => names.map((n) => (VECTOR[n] ?? TAG_VECTOR[n])(f))

/** Softmax regression over the classes, each class weighted to the same total, L2-regularised. */
const fitLogistic = (rows, p) => {
  const C = CLASSES.length
  const D = rows[0].x.length
  const W = Array.from({ length: C }, () => new Array(D).fill(0))
  const perClass = new Array(C).fill(0)
  for (const r of rows) perClass[r.c] += 1
  const weight = perClass.map((n) => (n ? rows.length / (C * n) : 0))
  for (let it = 0; it < p.iterations; it += 1) {
    const grad = Array.from({ length: C }, () => new Array(D).fill(0))
    for (const r of rows) {
      const z = W.map((w) => w.reduce((a, wi, i) => a + wi * r.x[i], 0))
      const m = Math.max(...z)
      const e = z.map((v) => Math.exp(v - m))
      const sum = e.reduce((a, b) => a + b, 0)
      for (let c = 0; c < C; c += 1) {
        const g = weight[r.c] * (e[c] / sum - (c === r.c ? 1 : 0))
        for (let i = 0; i < D; i += 1) grad[c][i] += g * r.x[i]
      }
    }
    for (let c = 0; c < C; c += 1)
      for (let i = 0; i < D; i += 1) W[c][i] -= (p.rate * (grad[c][i] / rows.length + (i ? p.l2 * W[c][i] : 0)))
  }
  return W
}
const NAMES = Object.keys(SIZES)

/*
 * Where a part hands over to the next, read off a window and the two before
 * it: a new voice at the microphone, a prayer just closed ("in Jesus' name we
 * pray"), a greeting that opens a sentence ("Praise the Lord", "Good
 * morning"), a call to sit or stand, and singing starting or stopping. A
 * two-class logistic classifier over these, trained on where parts began.
 */
const EDGE_CLOSE = /\b(?:(?:jesus'?|jesus christ'?s?) (?:mighty |precious |wonderful |matchless |holy )?name,? (?:we|i) (?:have )?pray(?:ed|ing)?|we have prayed|amen and amen)\b/i
const EDGE_OPEN = /(?:^|[.!?]\s+)(?:amen\.?\s+)?(?:praise the lord|hallelujah|good morning|good afternoon)\b/i
const EDGE_SEAT = /\b(?:take (?:our|your) seats?|have (?:our|your) seats?|be seated|sit down|on (?:our|your) feet|stand (?:up|with me)|clap offering|give (?:the lord|god) a (?:big )?(?:hand|clap))\b/i
const sungShare = (fs) => {
  const v = fs.reduce((a, g) => a + (g.voiced ?? 0), 0)
  const all = fs.reduce((a, g) => a + (g.voiced ?? 0) + (g.speech ?? 0), 0)
  return all >= 4 ? v / all : null
}
export const edgeVector = (features, i) => {
  const f = features[i]
  const prev = features.slice(Math.max(0, i - 2), i)
  const before = sungShare(features.slice(Math.max(0, i - 4), i))
  const now = sungShare([f])
  const v = f.voice
  return [
    1,
    v === null || v === undefined ? 0 : v < 0.5 ? 1 : 0,
    v === null || v === undefined ? 0 : v >= 0.5 && v < 0.75 ? 1 : 0,
    v === null || v === undefined ? 1 : 0,
    EDGE_CLOSE.test([...prev, f].map((g) => g.text ?? '').join(' ')) ? 1 : 0,
    EDGE_OPEN.test(f.text ?? '') ? 1 : 0,
    EDGE_SEAT.test([...prev, f].map((g) => g.text ?? '').join(' ')) ? 1 : 0,
    before !== null && now !== null && Math.abs(before - now) > 0.5 ? 1 : 0
  ]
}
const fitBinary = (rows, p) => {
  const D = rows[0].x.length
  const w = new Array(D).fill(0)
  const pos = rows.filter((r) => r.y).length
  const wPos = rows.length / (2 * Math.max(1, pos))
  const wNeg = rows.length / (2 * Math.max(1, rows.length - pos))
  for (let it = 0; it < 400; it += 1) {
    const grad = new Array(D).fill(0)
    for (const r of rows) {
      const z = w.reduce((a, wi, i) => a + wi * r.x[i], 0)
      const g = (r.y ? wPos : wNeg) * (1 / (1 + Math.exp(-z)) - r.y)
      for (let i = 0; i < D; i += 1) grad[i] += g * r.x[i]
    }
    for (let i = 0; i < D; i += 1) w[i] -= 1 * (grad[i] / rows.length + (i ? 0.001 * w[i] : 0))
  }
  // Balanced classes in training: the bias is the log odds at an even prior, so z itself is the evidence ratio.
  return w
}
const trainEdges = (services, p) => {
  const rows = []
  for (const s of services) {
    const begins = s.truth.actual.map((a) => a.from).filter((b) => b > 30)
    s.features.forEach((f, i) => rows.push({ x: edgeVector(s.features, i), y: begins.some((b) => f.t >= b - p.edgeBefore && f.t < b + p.edgeAfter) ? 1 : 0 }))
  }
  return fitBinary(rows, p)
}
export const edgeEvidence = (tables, features, i) => {
  if (!tables.edges) return 0
  const x = edgeVector(features, i)
  return tables.edges.reduce((a, wi, k) => a + wi * x[k], 0)
}

/*
 * What the first minutes of each kind of part sound like. A prayer leader
 * at this church mostly opens with two to five minutes of songs, a preacher
 * now and then with one, a praise leader with a prayer: windows the
 * classifier, trained on whole parts, calls singing however much prayer
 * follows. Per class of part, per window since the part began (1 = its first),
 * the classifier's soft verdicts over the classes are summed (the last column
 * counts the windows), so model3.mjs can read a part's first openWindows
 * windows as a mixture of the classes its openings were heard as.
 */
export const OPEN_MAX = 60
const softmax = (z) => {
  const m = Math.max(...z)
  const e = z.map((v) => Math.exp(v - m))
  const total = e.reduce((a, b) => a + b, 0)
  return e.map((v) => v / total)
}
/** The classifier's raw scores for a window, or null when the window says nothing (see emission). */
export const rawScores = (tables, f, p) => {
  if (p.silenceNeutral && (f.voiced ?? 0) + (f.speech ?? 0) < 2 && !(f.words > 0)) return null
  const v = vectorOf(f, tables.names)
  return tables.W.map((w) => w.reduce((a, wi, i) => a + wi * v[i], 0))
}
const openingStats = (services, tables, p) => {
  const stats = Object.fromEntries(CLASSES.map((c) => [c, Array.from({ length: OPEN_MAX + 1 }, () => new Array(CLASSES.length + 1).fill(0))]))
  for (const s of services) {
    const actual = [...s.truth.actual].sort((a, b) => a.from - b.from)
    withContext(s.features).forEach((f) => {
      let row = null
      for (const a of actual) if (a.from <= f.t) row = a
      if (!row || row.index < 0) return
      const c = CLASS_OF[s.sheet[row.index]?.kind]
      if (!c || c === 'other') return
      const d = Math.floor((f.t - row.from) / 10) + 1
      if (d < 1 || d > OPEN_MAX) return
      const z = rawScores(tables, f, p)
      if (!z) return
      const q = softmax(z)
      const cell = stats[c][d]
      q.forEach((x, i) => (cell[i] += x))
      cell[CLASSES.length] += 1
    })
  }
  return stats
}
/*
 * Whose part it is. A part's own voice is everything spoken in it so far (the
 * spoken seconds' speaker embeddings summed, less the newest `gap` windows):
 * the preacher's, once he has preached a while; the announcer's. A window
 * whose spoken voice is that voice is a part going on (inside a sermon 91% of
 * windows are, 2% are unlike it); one unlike it is the next part (89% of the
 * next part's first ten minutes). Each window's spoken voice against the
 * running voice of the part it is in, by bin (ownerBin), inside parts and in
 * the part after, per class of part; model3.mjs ownerWeight reads a state's
 * running voice against the window's.
 */
export const ownerBin = (sim) => (sim === null ? -1 : sim >= 0.75 ? 0 : sim >= 0.5 ? 1 : 2)
const unitOf = (acc) => {
  let n = 0
  for (const x of acc) n += x * x
  n = Math.sqrt(n)
  return n ? acc.map((x) => x / n) : null
}
/** Spoken embeddings summed over windows [a, b) of `features` (each window's `spoken`), and how many. */
export const spokenOver = (features, a, b) => {
  let acc = null
  let k = 0
  for (let i = Math.max(0, a); i < Math.min(b, features.length); i += 1) {
    const s = features[i].spoken
    if (!s) continue
    acc ??= new Float64Array(s.sum.length)
    for (let j = 0; j < acc.length; j += 1) acc[j] += s.sum[j]
    k += s.k
  }
  return acc ? { sum: acc, k } : null
}
/** How alike window i's spoken voice is to the spoken voice of windows [a, b); null when either has too little (ownerMin, windowMin blocks). */
export const ownerSimilarity = (features, i, a, b, p) => {
  const now = features[i]?.spoken
  if (!now || now.k < (p.ownerWindowMin ?? 2) || b <= a) return null
  const own = spokenOver(features, a, b)
  if (!own || own.k < (p.ownerMin ?? 6)) return null
  const x = unitOf(now.sum)
  const y = unitOf(own.sum)
  if (!x || !y) return null
  let s = 0
  for (let j = 0; j < x.length; j += 1) s += x[j] * y[j]
  return s
}
const ownerTables = (services, p) => {
  const gap = p.ownerGap ?? 2
  const counts = Object.fromEntries([...CLASSES, 'other'].map((c) => [c, { inside: [p.prior, p.prior, p.prior], after: [p.prior, p.prior, p.prior] }]))
  for (const s of services) {
    const actual = [...s.truth.actual].sort((a, b) => a.from - b.from)
    const at = (sec) => s.features.findIndex((f) => f.t >= sec)
    actual.forEach((a, n) => {
      if (a.index < 0) return
      const c = CLASS_OF[s.sheet[a.index]?.kind] ?? 'other'
      const first = at(a.from)
      if (first < 0) return
      const nextFrom = actual[n + 1]?.from
      const last = nextFrom === undefined ? s.features.length : at(nextFrom) < 0 ? s.features.length : at(nextFrom)
      for (let i = first; i < last; i += 1) {
        const b = ownerBin(ownerSimilarity(s.features, i, first, i - gap + 1, p))
        if (b >= 0) counts[c].inside[b] += 1
      }
      // The next part's first ten minutes, against this part's running voice at its end.
      const nextEnd = Math.min(s.features.length, last + 60)
      for (let i = last; i < nextEnd; i += 1) {
        const b = ownerBin(ownerSimilarity(s.features, i, first, last, p))
        if (b >= 0) counts[c].after[b] += 1
      }
    })
  }
  const log = (row) => {
    const total = row.reduce((x, y) => x + y, 0)
    return row.map((x) => Math.log(x / total))
  }
  return Object.fromEntries(Object.entries(counts).map(([c, x]) => [c, { inside: log(x.inside), after: log(x.after) }]))
}

/** Per class of part, the mixture its first `windows` windows are read as (rows sum to 1), from openingStats; `prior` pulls each row toward the class itself. */
export const openingMix = (stats, windows, prior = 1) =>
  Object.fromEntries(
    CLASSES.map((c, ci) => {
      const acc = new Array(CLASSES.length).fill(0)
      let n = 0
      for (let d = 1; d <= Math.min(windows, OPEN_MAX); d += 1) {
        const cell = stats?.[c]?.[d]
        if (!cell) continue
        for (let i = 0; i < CLASSES.length; i += 1) acc[i] += cell[i]
        n += cell[CLASSES.length]
      }
      acc[ci] += prior
      return [c, acc.map((x) => x / (n + prior))]
    })
  )

/** The class each window of a service with truth belongs to ('pre' before its first part). */
export const classesOf = (s) => {
  const actual = [...s.truth.actual].sort((a, b) => a.from - b.from)
  return s.features.map((f) => {
    let row = null
    for (const a of actual) if (a.from <= f.t) row = a
    if (!row) return 'pre'
    if (row.index < 0) return null
    return CLASS_OF[s.sheet[row.index]?.kind] ?? null
  })
}

/** Per class, per feature, the log share of each value, from services with truth. */
/**
 * One service's counts for the tables of a part's first windows and edges
 * (no prior): how often each bin was heard at a true start (or edge) and
 * elsewhere. countTables sums them over services into log tables, so a
 * variant of these alone (greetMode) needs no new classifier (lab.mjs).
 */
export const COUNT_TABLES = { greet: 3, shift: 4, voice: 4, boundary: 4, turnEdge: 4, turnStart: 4 }
export const countRaw = (s, p = DEFAULTS) => {
  const raw = Object.fromEntries(Object.entries(COUNT_TABLES).map(([name, n]) => [name, { start: new Array(n).fill(0), later: new Array(n).fill(0) }]))
  const begins = s.truth.actual.map((a) => a.from)
  for (const f of s.features) {
    const start = begins.some((b) => f.t >= b - 10 && f.t < b + p.startSeconds)
    raw.greet[start ? 'start' : 'later'][greetOf(f, p)] += 1
    raw.shift[start ? 'start' : 'later'][shiftOf(f)] += 1
    raw.voice[start ? 'start' : 'later'][voiceOf(f)] += 1
    // A part's first stretch against later in it, by who is speaking against who spoke last (as greet and shift).
    raw.turnStart[start ? 'start' : 'later'][turnOf(f, p)] += 1
    // A part beginning in a window, against none: how the voice heard then compares with the minute before; and by who is speaking against who spoke last.
    const edge = begins.some((b) => b > 30 && f.t >= b - p.edgeBefore && f.t < b + p.edgeAfter)
    raw.boundary[edge ? 'start' : 'later'][voiceOf(f)] += 1
    raw.turnEdge[edge ? 'start' : 'later'][turnOf(f, p)] += 1
  }
  return raw
}
export const countTables = (raws, p = DEFAULTS) => {
  const tables = {}
  for (const [name, n] of Object.entries(COUNT_TABLES)) {
    tables[name] = {}
    for (const k of ['start', 'later']) {
      const sum = new Array(n).fill(p.prior)
      for (const r of raws) for (let i = 0; i < n; i += 1) sum[i] += r[name][k][i]
      const total = sum.reduce((a, b) => a + b, 0)
      tables[name][k] = sum.map((v) => Math.log(v / total))
    }
  }
  return tables
}

export const train = (services, p = DEFAULTS) => {
  const counts = Object.fromEntries(CLASSES.map((c) => [c, Object.fromEntries(NAMES.map((n) => [n, new Array(SIZES[n]).fill(p.prior)]))]))
  for (const s of services) {
    const classes = classesOf(s)
    withContext(s.features).forEach((f, i) => {
      const c = classes[i]
      if (!c || c === 'other') return
      const x = featuresOf(f)
      for (const n of NAMES) counts[c][n][x[n]] += 1
    })
  }
  const tables = countTables(services.map((s) => countRaw(s, p)), p)
  if (p.emitter === 'lr') {
    const rows = []
    for (const s of services) {
      const classes = classesOf(s)
      withContext(s.features).forEach((f, i) => {
        const c = classes[i]
        if (!c || c === 'other') return
        rows.push({ x: vectorOf(f, vectorNames(p)), c: CLASSES.indexOf(c) })
      })
    }
    tables.W = fitLogistic(rows, p)
    tables.names = vectorNames(p)
    tables.open = openingStats(services, tables, p)
    tables.owner = ownerTables(services, p)
    if (p.nbWeight) tables.nb = trainNB(services, p)
    if (p.edgeModel === 'lr') tables.edges = trainEdges(services, p)
  }
  for (const c of CLASSES) {
    tables[c] = {}
    for (const n of NAMES) {
      const total = counts[c][n].reduce((a, b) => a + b, 0)
      tables[c][n] = counts[c][n].map((v) => Math.log(v / total))
    }
  }
  return tables
}

/** Log-likelihood of one window under each class, relative to the best, floored. */
export const emission = (tables, f, p = DEFAULTS) => {
  /*
   * A window with nothing in it says nothing about which part this is: a muted
   * feed (1 Nov, three minutes of a still image during the dedication) or a
   * pause between parts. Only the time before the service is quiet by nature.
   */
  if (p.silenceNeutral && (f.voiced ?? 0) + (f.speech ?? 0) < 2 && !(f.words > 0)) {
    const out = Object.fromEntries(CLASSES.map((c) => [c, 0]))
    out.pre = p.silencePre
    out.other = 0
    return out
  }
  if (p.emitter === 'lr') {
    const v = vectorOf(f, tables.names)
    const z = tables.W.map((w) => w.reduce((a, wi, i) => a + wi * v[i], 0))
    const m = Math.max(...z)
    const lse = m + Math.log(z.reduce((a, x) => a + Math.exp(x - m), 0))
    const out = {}
    CLASSES.forEach((c, i) => (out[c] = Math.max(p.temper * (z[i] - lse) - p.temper * (m - lse), -p.floor)))
    if (p.nbWeight && tables.nb && f.ctxText) {
      const n = nbScores(tables.nb, f.ctxText, p.nbMean)
      const best = Math.max(...n)
      NB_KINDS.forEach((c, i) => (out[c] += Math.max(p.nbWeight * (n[i] - best), -p.floor)))
      const top = Math.max(...CLASSES.map((c) => out[c]))
      for (const c of CLASSES) out[c] = Math.max(out[c] - top, -p.floor)
    }
    out.other = -p.otherPenalty
    return out
  }
  const x = featuresOf(f)
  const out = {}
  for (const c of CLASSES) {
    let ll = 0
    for (const n of NAMES) ll += (n === 'sung' || n === 'speech' || n === 'ctxSung' ? p.acoustic : n === 'words' || n === 'ctxWords' ? p.wordsWeight : p.lexicon) * tables[c][n][x[n]]
    out[c] = p.temper * ll
  }
  const best = Math.max(...CLASSES.map((c) => out[c]))
  for (const c of CLASSES) out[c] = Math.max(out[c] - best, -p.floor)
  // A part of no kind the model knows (a video, a blessing) is never the best fit and never ruled out.
  out.other = -p.otherPenalty
  return out
}

export const DEFAULTS = {
  prior: 1, // Laplace count per feature value
  emitter: 'lr', // 'nb' counts per feature; 'lr' a logistic classifier over all of them at once
  iterations: 300,
  rate: 2,
  l2: 0.001,
  acoustic: 1,
  lexicon: 1,
  wordsWeight: 1,
  temper: 0.5, // windows are not independent: what one says, the next says again
  floor: 6,
  otherPenalty: 1.5,
  sigma: 0.55, // spread of a part's length, log scale
  minWindows: 6, // no part is over in under a minute
  startSeconds: 40, // a part's first stretch, where hand-overs are said
  greetWeight: 2,
  /*
   * greetOf: 'all', 'spoken' (not in a window more sung than spoken: a welcome
   * song's "we welcome you" is a lyric, not somebody taking the microphone)
   * or 'distinct' (each greeting once). 'spoken' chosen 8 Dec night on the
   * app's windows with model3's turn gate: 23 wrong over all 28 services
   * (25 with 'all'), held out 9 (10); 'distinct' changed nothing.
   */
  greetMode: 'spoken',
  // turnOf: 1, no turn in a window more sung than spoken. Refuted 8 Dec night (room windows): 22 wrong over 28 (25) but 88.7% mean right (90.7%), held out 31 within 60 s (35).
  turnSpoken: 0,
  silenceNeutral: 1, // a window with no voice and no words is no evidence for any part
  silencePre: 1, // but some for the time before the service
  trackSlip: 0, // move the printed times by how late the service is running
  trackLag: 60, // seconds the screen takes to follow a change
  slipMax: 40,
  shiftWeight: 1,
  nbWeight: 0, // the word model's say, per window (log scale; the windows overlap by two thirds)
  nbMean: 1, // the word model per word heard (1) or summed (0)
  nbMin: 5, // services a word must be said in to be learnt
  nbAlpha: 0.5,
  voiceWeight: 0, // a new voice at the microphone (speaker embeddings, common.mjs VOICE=1)
  boundaryWeight: 1, // the same, as evidence that a part ends in this window rather than in the next forty seconds
  edgeModel: 'voice', // 'voice': the voice table alone; 'lr': the hand-over classifier (edgeVector)
  edgeBefore: 10, // seconds before a true start whose windows count as its edge
  edgeAfter: 20, // and after
  defaultLength: 600,
  skip: 0.005, // share of moves that skip a part the room gives off (prayer, notices, sermon, ...)
  skipOther: 0.2, // and that skip one of no known kind
  hold: 1, // windows the belief must say so before the screen moves
  back: 1.1, // belief in an earlier part that takes the screen back to it (over 1: never)
  backHold: 3,
  clockWeight: 0.5, // per window, per minute outside the printed time (log)
  clockSlack: 2, // minutes either side of the printed window with no pull
  startClockWeight: 0.3, // where the recording starts, by the clock
  preStay: 0.97, // before the service, per window
  enter: 0.6, // belief past the part shown before the screen moves on
  leaveOut: 'range,rangeKnown,followed', // features of VECTOR the classifier does without; see VECTOR
  tagFeatures: '' // features of TAG_VECTOR (what the AudioSet tagger hears) the classifier also reads, a comma list; see TAG_VECTOR
}

const erf = (x) => {
  // Abramowitz-Stegun 7.1.26
  const t = 1 / (1 + 0.3275911 * Math.abs(x))
  const y = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x)
  return x >= 0 ? y : -y
}
/** P(length > d windows) for a log-normal around `windows`. */
const survival = (d, windows, sigma) => 0.5 * (1 - erf((Math.log(Math.max(d, 1e-6)) - Math.log(windows)) / (sigma * Math.SQRT2)))

const minutesOfSheet = (clock) => {
  const [h, m] = String(clock).split(':').map(Number)
  return h * 60 + m
}
const logAdd = (a, b) => (a === -Infinity ? b : b === -Infinity ? a : Math.max(a, b) + Math.log1p(Math.exp(-Math.abs(a - b))))

/**
 * Run the filter over a service; returns the app's moves [{ at, index }] and,
 * per window, the posterior over parts.
 * `wall(t)` gives minutes after midnight for recording second t, or null.
 */
export const run = (tables, sheet, features, wall, p = DEFAULTS) => {
  const K = sheet.length
  const classes = sheet.map((s) => CLASS_OF[s.kind] ?? 'other')
  const begins = sheet.map((s) => (s.start ? minutesOfSheet(s.start) : null))
  const lengths = sheet.map((s) => Math.max(p.minWindows, Math.round((s.duration ?? p.defaultLength) / 10)))
  // A part of a kind the room gives off is rarely left out; a video, a blessing or a class elsewhere often is.
  const skips = classes.map((c) => (c === 'other' ? p.skipOther : p.skip))
  const ends = begins.map((b, k) => (b === null ? null : b + (lengths[k] * 10) / 60))
  // Hazard of leaving part k after d windows in it.
  const maxD = lengths.map((n) => Math.max(n * 4, 60))
  const hazard = lengths.map((n, k) =>
    Array.from({ length: maxD[k] + 1 }, (_, d) => {
      if (d < p.minWindows) return 0
      const before = survival(d - p.minWindows + 0.5, n - p.minWindows + 1, p.sigma)
      const after = survival(d - p.minWindows + 1.5, n - p.minWindows + 1, p.sigma)
      return before > 1e-12 ? Math.min(0.5, Math.max(1e-4, (before - after) / before)) : 0.5
    })
  )
  /*
   * How far the service is running behind its printed times (minutes; negative when ahead):
   * from where the screen last moved into a part, less the time it takes to be sure.
   */
  let slip = 0
  const outside = (m, k) => {
    if (m === null || begins[k] === null) return 0
    return Math.max(0, begins[k] + slip - p.clockSlack - m, m - (ends[k] + slip) - p.clockSlack)
  }
  // State: alpha[k][d] (log), d windows spent in part k; pre = before the service.
  let alpha = lengths.map((_, k) => new Array(maxD[k] + 1).fill(-Infinity))
  let pre = Math.log(0.5)
  const w0 = wall(0)
  const start = lengths.map((_, k) => -p.startClockWeight * outside(w0, k))
  const startTotal = start.reduce((a, x) => logAdd(a, x), -Infinity)
  for (let k = 0; k < K; k += 1) alpha[k][1] = Math.log(0.5) + start[k] - startTotal
  const moves = []
  const posts = []
  let shown = -1
  let aheadRun = 0
  let backRun = 0
  for (const f of withContext(features)) {
    const e = emission(tables, f, p)
    const m = wall(f.t)
    const next = lengths.map((_, k) => new Array(maxD[k] + 1).fill(-Infinity))
    let nextPre = pre + Math.log(p.preStay)
    // Leaving the time before the service: into the part the clock says.
    const fromPre = pre + Math.log(1 - p.preStay)
    const clockNow = lengths.map((_, k) => -p.startClockWeight * outside(m, k))
    const clockTotal = clockNow.reduce((a, x) => logAdd(a, x), -Infinity)
    for (let k = 0; k < K; k += 1) next[k][1] = logAdd(next[k][1], fromPre + clockNow[k] - clockTotal)
    for (let k = 0; k < K; k += 1) {
      for (let d = 1; d <= maxD[k]; d += 1) {
        const a = alpha[k][d]
        if (a === -Infinity) continue
        const h = hazard[k][Math.min(d, maxD[k])]
        const stayD = Math.min(d + 1, maxD[k])
        next[k][stayD] = logAdd(next[k][stayD], a + Math.log(1 - h))
        const leave = a + Math.log(h)
        const skip = k + 2 < K ? skips[k + 1] : 0
        if (k + 1 < K) next[k + 1][1] = logAdd(next[k + 1][1], leave + Math.log(1 - skip))
        if (k + 2 < K) next[k + 2][1] = logAdd(next[k + 2][1], leave + Math.log(skip))
        if (k + 1 >= K) next[k][stayD] = logAdd(next[k][stayD], leave)
      }
    }
    // What was heard, and the clock.
    nextPre += e.pre
    let total = nextPre
    const g = greetOf(f, p)
    const sh = shiftOf(f)
    const greetStart = p.greetWeight * (tables.greet.start[g] - tables.greet.later[g]) + p.shiftWeight * (tables.shift.start[sh] - tables.shift.later[sh])
    const startWindows = Math.ceil(p.startSeconds / 10)
    for (let k = 0; k < K; k += 1) {
      const add = e[classes[k]] - p.clockWeight * outside(m, k)
      for (let d = 1; d <= maxD[k]; d += 1) {
        if (next[k][d] === -Infinity) continue
        next[k][d] += add + (d <= startWindows ? greetStart : 0)
        total = logAdd(total, next[k][d])
      }
    }
    pre = nextPre - total
    for (let k = 0; k < K; k += 1) for (let d = 1; d <= maxD[k]; d += 1) if (next[k][d] !== -Infinity) next[k][d] -= total
    alpha = next
    const post = alpha.map((row) => Math.exp(row.reduce((acc, x) => logAdd(acc, x), -Infinity)))
    posts.push({ t: f.t, pre: Math.exp(pre), post })
    // The screen: the first part once the service has begun, then on when the room is past the part shown.
    if (shown === -1) {
      const best = post.reduce((b, x, i) => (x > post[b] ? i : b), 0)
      if (moves.length === 0) {
        moves.push({ at: 0, index: best })
        shown = best
      }
      continue
    }
    const past = post.slice(shown + 1).reduce((a, b) => a + b, 0)
    const behind = post.slice(0, shown).reduce((a, b) => a + b, 0)
    aheadRun = past >= p.enter ? aheadRun + 1 : 0
    backRun = behind >= p.back ? backRun + 1 : 0
    if (aheadRun >= p.hold) {
      let best = shown + 1
      for (let k = shown + 1; k < K; k += 1) if (post[k] > post[best]) best = k
      shown = best
      aheadRun = 0
      moves.push({ at: f.t + 10, index: shown })
      if (p.trackSlip && m !== null && begins[shown] !== null) slip = Math.max(-p.slipMax, Math.min(p.slipMax, m - p.trackLag / 60 - begins[shown]))
    } else if (backRun >= p.backHold) {
      // The screen went on too soon: back to the part the room is in.
      let best = 0
      for (let k = 0; k < shown; k += 1) if (post[k] > post[best]) best = k
      shown = best
      backRun = 0
      moves.push({ at: f.t + 10, index: shown, back: true })
    }
  }
  return { moves, posts }
}

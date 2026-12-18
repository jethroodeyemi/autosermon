/**
 * Where in the order of service the room is, third version: model2's
 * semi-Markov filter with how late the service is running as a thing it works
 * out, not a thing it assumes.
 *
 * The printed times are a strong guide on a Sunday that keeps them (most do,
 * to a minute or two) and a wrong one on a Sunday that does not (27 Sep ran
 * twenty minutes ahead for its first half). So each belief carries a slip —
 * minutes behind the printed times, negative when ahead — from a prior around
 * none, and the clock judges a part by its printed time moved by that slip.
 * What the room is heard doing settles the slip: singing giving way to prayer
 * twenty minutes before the sheet says puts the weight on "twenty minutes
 * ahead", and the rest of the morning is read against that. The slip may move
 * a little at each hand-over, as a part run long or short moves the rest.
 */
import { CLASSES, CLASS_OF, edgeEvidence, emission, greetOf, openingMix, ownerBin, rawScores, shiftOf, turnOf, voiceOf, withContext } from './model2.mjs'

export const DEFAULTS3 = {
  slipMin: -30,
  slipMax: 30,
  slipStep: 2,
  /*
   * Minutes: the prior on how late a service runs. Measured (9 Dec, the 20
   * Sundays with truth): 80 of 104 parts began within three minutes of their
   * printed time, median 0.2 late; 7 were more than ten out (27 Sep's first
   * half, twenty ahead; a sermon or a thanksgiving run long, which the drift
   * at each hand-over takes). 5 until 9 Dec; on the app's own windows, each
   * of 19 services left out in turn, 3 gave 91.5% right, 78 of 111 parts
   * within a minute and 13 wrong moves against 90.4%, 77 and 14 (2: 91.6%,
   * 79, 12, but 27 Sep 69.9%; 4: 91.5%, 78, 13). The wider prior let the
   * room's sound pull the screen minutes off times that were kept: 22 Nov
   * 79.5% → 97.6% right and one wrong move fewer, 11 Oct's second stream
   * 91.7% → 94.7%. 27 Sep, twenty minutes ahead, is what it costs: 74.6% →
   * 74.2% (on the study's own windows 74.7% → 66.5%).
   */
  slipSd: 3,
  /*
   * Share of services that run far from their times: a second, wider normal
   * (0: none). Refuted 9 Dec (app windows, 14 left out + 4 held out): sd 3
   * with 10% at 12 gave 90.5% right against 91.7% for sd 3 alone; 27 Sep was
   * not helped.
   */
  slipTail: 0,
  slipTailSd: 12,
  slipDrift: 1, // minutes: how far it may move at a hand-over (Laplace scale). 0.5: 40 of 87 within 30 s against 43 (9 Dec)
  slipRevert: 1, // the share of the slip a hand-over keeps, before the drift: below 1, a service makes up time as it goes. 0.8: one wrong move fewer on 27 Sep, nothing else (9 Dec)
  entryScale: 4, // minutes: entering the first part heard, how near its printed start (moved by the slip) now is
  untimedEntry: 1.5, // with no printed times, how much less likely each later part is to be the first heard
  resetLate: 0, // share of hand-overs where the slip jumps later, to where the next part really starts (a part ran long)
  wordReset: 0, // share of hand-overs out of a sermon where the slip is drawn afresh from its prior. Refuted 8 Dec (11 services): 1 → 88.1% right vs 88.9%, and 27 Sep still 71%
  /*
   * When the screen moves (decide.mjs, 9 Dec, 14 services): at once on a new
   * voice (this window's or the one before's voice below voiceBelow against
   * the minute before last) with belief past the part shown at quick; else
   * belief at enter for hold windows. And never while a spoken part's own
   * voice (its first ownerWindows windows) is the one at the microphone over
   * the last twenty seconds (ownerSim), unless the belief is sure.
   */
  /*
   * The belief past the part shown that moves the screen without a new voice
   * stays at model2.mjs's 0.6. 0.7 refuted 9 Dec: on the app's windows, 20
   * services left out in turn, 62 of 116 parts within 30 s and 13 wrong moves
   * against 60 and 14, 91.7% right against 91.6% (0.65: as 0.6; 0.75: as 0.7;
   * 0.8: 91.5%); the move it saves is a praise leader praying between songs
   * (19 Jul: 103 s early becomes 137 s late). But on the six Sundays held
   * out, run through the app with tables trained on the other fourteen, it
   * cost 90.2% → 87.8% right: 11 Oct's second stream entered its closing six
   * minutes late. Neither hold 2 (61, 13, 91.4%) nor voiceBelow 0.3, sure 0.9
   * or ownerSim 0.6 (as they are) did better; with no quick move (quick 2):
   * 59, 15, 91.2%.
   *
   * quick 0.3 (was 0.5), 9 Dec, with the turn rules (somebody new speaking):
   * on the app's windows of 28 services (20 left out in turn, 8 held out)
   * 98 of 173 switches within 30 s against 91, 121 within 60 s against 119,
   * wrong moves 23 as before; 0.4: 94, 119, 23; with enter 0.5, 0.2: 104
   * but 25 wrong, 0.1: 107 and 28 wrong (enter 0.5 alone: 91, 120, 23). A
   * part-start weight on who is speaking (turnWeight 0.5) gave 102 but 26
   * wrong, 1: 105 and 36 wrong.
   */
  quick: 0.3,
  voiceBelow: 0.4,
  ownerSim: 0.7,
  ownerWindows: 12,
  sure: 0.95,
  /*
   * The first placement only into a part with this much of the belief: no
   * later move can take the screen back. At its first window 22 Nov's tail of
   * praise was 46% prayer, 14% praise and was placed in prayer, 3.5 minutes
   * early; ten seconds on it was 62% praise. 0.6 (= enter): 92.9% right and 7
   * wrong moves against 92.8% and 8, nothing else changed (8 Dec, 14 services).
   * 0.8 (9 Dec, app windows, 19 services left out in turn): 90.4% right, 56 of
   * 111 parts within 30 s against 89.9% and 54; 18 Oct, a stream that joins in
   * the prayer, had been placed in the sermon after a minute of the prayer
   * leader's exhortation (0.66). Until it places, the app goes by the clock.
   */
  placeBest: 0.8,
  /*
   * A part's first openWindows windows are read as the mixture of classes the
   * first minutes of its kind were heard as in training (model2.mjs
   * openingStats): a prayer session opening with songs. 0: off. Refuted 9 Dec
   * (app windows, 14 left out): 12 windows, 39 of 87 within 30 s and 12 wrong
   * moves against 43 and 10; longer, worse.
   */
  openWindows: 0,
  openPrior: 1,
  /*
   * Whose part it is (model2.mjs ownerTables): each state's running voice —
   * everything spoken since it began, less the newest ownerGap windows, at
   * least ownerMin spoken blocks — against the window's own spoken voice (at
   * least ownerWindowMin blocks), weighed by ownerWeight. 0: off. Refuted 9
   * Dec: 0.25 made 37 wrong moves of 87 parts against 9 (a guest voice for a
   * minute inside a part reads as dozens of independent hand-overs), 1 made
   * 44. The hold variant (ownerRunning: the part's whole spoken voice against
   * the last to speak) gained two parts within 30 s for one more wrong move.
   */
  ownerWeight: 0,
  ownerGap: 2,
  ownerMin: 6,
  ownerWindowMin: 2,
  /*
   * The share of streams that start inside a part already going (each part
   * whose printed start, moved by the slip, is before the first window heard
   * may have run since then). 0: every part begins when first heard. Refuted
   * 9 Dec on the two partial streams: 0.5 put 18 Oct, joined in the prayer,
   * into the sermon at 1:22, and 11 Oct's second stream still never left the
   * sermon.
   */
  joinMid: 0,
  /*
   * Who is speaking against who spoke last (common.mjs turn: spoken blocks
   * only, the singing between skipped), 9 Dec. edgeKey: what says a part ends
   * in this window, 'voice' (the minute before last, sung seconds included),
   * 'turn', or 'both'. quickKey: what counts as a new voice for the quick
   * move ('voice', 'voiceSpoken' or 'turn', under voiceBelow or turnBelow).
   * turnGate W > 0: no move into a spoken part (prayer, notices, sermon,
   * closing) without somebody new speaking (turn under turnBelow) in one of
   * the last W windows since the part shown was entered, unless the belief
   * past it is at gateSure.
   *
   * Chosen 8 Dec night on the app's windows (SESSION_FEATURES=room, 20
   * services left out one at a time + 8 held out), with greetMode 'spoken':
   * held out 26/57 within 30 s, 36 within 60 s, 9 wrong, 88.8% right (the
   * voice edge and quick move before: 24, 30, 14, 83.4%); left out 65/116,
   * 83, 14, 91.4% (60, 82, 14, 91.6%). edgeKey 'both': 102/173 within 30 s
   * over all 28 but 29 wrong (25 with 'turn').
   */
  edgeKey: 'turn',
  quickKey: 'turn',
  turnBelow: 0.4,
  turnGate: 12,
  /*
   * 0.95 -> 0.9 13 Dec (offline study on tg12 windows: 106 -> 109 of 173
   * within 30 s, wrong 21 both; 0.85 and lower add wrong moves). Director
   * A/B with sound tags, 28 services (tags g95/g90): left out 68 -> 70 of 116
   * within 30 s, 83 -> 84 within 60 s, wrong 11 both, right 92.1 -> 92.4%;
   * held out 33 both, 37 -> 38 within 60 s, wrong 9 both, 90.2 -> 90.1%.
   */
  gateSure: 0.9,
  // A part's first windows (startSeconds), by who is speaking against who spoke last, as greetWeight and shiftWeight (model2.mjs turnStart). 0: off.
  turnWeight: 0,
  /*
   * classGate W > 0: no move into a part of another kind of sound (sung,
   * prayed, talked, preached, closing) unless what was heard over the last W
   * windows since the part shown was entered fits it better than the part
   * shown, summed (the emission alone, without the clock or the voice), unless
   * the belief past it is at gateSure. A promotional video inside the notices
   * is a new voice at the sermon's time, but it sounds like notices.
   * Refuted 8 Dec night (room windows, with the turn gate): classGate 3 had
   * 21 wrong over all 28 services (25 without) but 81/173 within 30 s (93)
   * and held out 21/57 (26).
   */
  classGate: 0,
  /*
   * strongBelow T > 0: somebody clearly new (turn under T, in a window more
   * spoken than sung, this window or the one before) moves the screen once
   * the belief past the part shown is at strongPast, below quick: the
   * prayer leader's first words at the prayer's time, heard while the belief
   * still waits for what the prayer sounds like. Refuted 8 Dec night (room
   * windows): 0.3/0.2 gained 4 switches within 30 s over all 28 but held out
   * 11 wrong (10 without); 0.2/0.3 the same, a switch fewer.
   */
  strongBelow: 0,
  strongPast: 0.2,
  /*
   * tagQuick Q > 0 (12 Dec): out of a sung part into a spoken one, somebody
   * new (turn under turnBelow, this window or the one before) in a window the
   * AudioSet tagger hears spoken (common.mjs tags: speech at tagSpeech or
   * more, singing at tagSing or less) moves the screen once the belief past
   * the part shown is at Q, below quick: strongBelow's idea with the tagger,
   * not the gate, saying the room has stopped singing. On the app's windows of
   * 28 services with TURN_TAGS=more (20 left out in turn, 8 held out): 106 of
   * 173 switches within 30 s against 102 without it, 124 within 60 s against
   * 123, wrong moves 21 as without; praise into prayer within 30 s 14 of 26
   * against 11. 0.1 with 0.4/0.1: 105, 124, 21; 0.1 with 0.5/0.05 (and 0.15,
   * or 0.45/0.05): no change; 0.05 with 0.5/0.05: 101, 122, 22. Without
   * TURN_TAGS (the gate's turn): 0.1 with 0.4/0.1 102, 122, 24; 0.3/0.15 103,
   * 122, 24; 0.5/0.05 100, 122, 23; 0.2: 99, 120, 24 (base 98, 121, 23).
   */
  tagQuick: 0.1,
  tagSpeech: 0.3,
  tagSing: 0.15,
  /*
   * The service's own songs as the song side hears them (the director's
   * songEvidence, in the app's windows: HeardWindow.songRun and nextSong), 8
   * Dec night. songHold S > 0: while the part shown is sung and the room was
   * heard singing the song up in its order within S seconds of the window's
   * end (the line follower's runs), no move into a spoken part, unless the
   * belief past the part shown is at gateSure. songCue 1: the plan's next song
   * sung in its order (as the spotter would enter it) in this window or the
   * one before moves the screen into a sung part once the belief past the
   * part shown is at quick, as somebody new speaking does. Refuted 8 Dec night
   * on the 28 services' replays with the evidence logged (ROOM_TAG=song1):
   * songHold 10/20/30 s lost one switch within 30 s (A85I's prayer, held while
   * the praise song still ran) and changed nothing else; songCue changed
   * nothing (the plan's next song, sampled at each window's close, was heard
   * in 18 of 14,000 windows). At the moves it was meant for, no song of the
   * plan was up or heard: the songs sung inside spoken parts are not the
   * plan's.
   */
  songHold: 0,
  songCue: 0,
  /*
   * Each part's own songs (common.mjs partLists: the church's plan names
   * them by section, as a schedule with a playlist per part would), 8 Dec
   * night. ownSongs W > 0: no move into a sung part with songs of its own
   * while, over the last W windows since the part shown was entered, the
   * room was heard singing other parts' songs and none of its own, unless the
   * belief past the part shown is at gateSure: the thanksgiving songs sung for
   * the birthdays are not the choir's ministration. ownCue 1: its own songs
   * heard, this window or the one before, move the screen into it once the
   * belief past the part shown is at quick. Refuted 9 Dec on the app's
   * windows of 28 services: ownSongs 3, 6 or 12 lost a switch within 30 s
   * and fixed none of the three early moves into the choir special (8I_m,
   * Bs-Cx, khjJ): it only delays them, as the thanksgiving songs stop and the
   * printed times still push on; ownCue changed nothing.
   */
  ownSongs: 0,
  ownCue: 0,
  /*
   * Kinds whose parts sound either way (SOUNDS_AS): a special is a choir song
   * or a solo with talk around it (sung share 0.15 to 0.80 a part on the 28
   * services). soundsAs 1: a window reads for such a part as the better of
   * those classes' emissions; 0: as its class (CLASS_OF) alone, which still
   * sets its skips and gates either way. 18 Dec (mapping study, cST0; the
   * tables unchanged): on the app's windows of 28 services (20 left out in
   * turn, 8 held out) wrong moves 21 -> 17, within 30 s 109 -> 114 of 173,
   * within 60 s 125 -> 129 (with skipWait 2 too: 15 wrong, never entered
   * 12 -> 8). A flat 0, a mixture, the better less a margin or a class of its
   * own refuted (43 treatments).
   */
  soundsAs: 1,
  /*
   * skipWait W >= 0: a move past the next part waits until every part it
   * passes over is over by the printed sheet (its printed end plus W minutes
   * on the wall clock, no slip), at most skipCap minutes from the window it
   * was first held at (session-model.ts skipWaits). -1: no wait. 18 Dec (still
   * study, the valve): the only two moves past a part (cSYq 6522 s, FZPl 2532
   * s) were both wrong and both go; no other service's moves change. W 0 and
   * 5 take out the same two; a cap of 3 to 8 minutes lets cSYq's move through
   * (held 510 s).
   */
  skipWait: 2,
  skipCap: 10
}

/** Kinds read as the better of several classes (soundsAs); their own class (CLASS_OF) still sets skips and gates. */
export const SOUNDS_AS = { specials: ['sing', 'talk'] }

const minutesOfSheet = (clock) => {
  const [h, m] = String(clock).split(':').map(Number)
  return h * 60 + m
}
const logAdd = (a, b) => (a === -Infinity ? b : b === -Infinity ? a : Math.max(a, b) + Math.log1p(Math.exp(-Math.abs(a - b))))
const erf = (x) => {
  const t = 1 / (1 + 0.3275911 * Math.abs(x))
  const y = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x)
  return x >= 0 ? y : -y
}
const survival = (d, windows, sigma) => 0.5 * (1 - erf((Math.log(Math.max(d, 1e-6)) - Math.log(windows)) / (sigma * Math.SQRT2)))

export const run = (tables, sheet, features, wall, p) => {
  const K = sheet.length
  const classes = sheet.map((s) => CLASS_OF[s.kind] ?? 'other')
  const heardAs = sheet.map((s, k) => (p.soundsAs && SOUNDS_AS[s.kind]) || [classes[k]])
  const begins = sheet.map((s) => (s.start ? minutesOfSheet(s.start) : null))
  const lengths = sheet.map((s) => Math.max(p.minWindows, Math.round((s.duration ?? p.defaultLength) / 10)))
  const skips = classes.map((c) => (c === 'other' ? p.skipOther : p.skip))
  const ends = begins.map((b, k) => (b === null ? null : b + (lengths[k] * 10) / 60))
  const maxD = lengths.map((n) => Math.max(n * 4, 60))
  const hazard = lengths.map((n, k) =>
    Float64Array.from({ length: maxD[k] + 1 }, (_, d) => {
      if (d < p.minWindows) return 0
      const before = survival(d - p.minWindows + 0.5, n - p.minWindows + 1, p.sigma)
      const after = survival(d - p.minWindows + 1.5, n - p.minWindows + 1, p.sigma)
      return before > 1e-12 ? Math.min(0.5, Math.max(1e-4, (before - after) / before)) : 0.5
    })
  )
  const logStay = hazard.map((row) => row.map((h) => Math.log(1 - h)))
  const logLeave = hazard.map((row) => row.map((h) => (h > 0 ? Math.log(h) : -Infinity)))
  const slips = []
  for (let s = p.slipMin; s <= p.slipMax + 1e-9; s += p.slipStep) slips.push(s)
  const J = slips.length
  /*
   * Most Sundays keep to the printed times within a few minutes (slipSd); a
   * few run far ahead or behind (27 Sep: twenty minutes ahead), a wider normal
   * with a share of slipTail (0: none) and spread slipTailSd.
   */
  const slipPrior = slips.map((s) =>
    p.slipTail > 0
      ? logAdd(Math.log(1 - p.slipTail) - 0.5 * (s / p.slipSd) ** 2 - Math.log(p.slipSd), Math.log(p.slipTail) - 0.5 * (s / p.slipTailSd) ** 2 - Math.log(p.slipTailSd))
      : -0.5 * (s / p.slipSd) ** 2
  )
  const priorTotal = slipPrior.reduce((a, x) => logAdd(a, x), -Infinity)
  for (let j = 0; j < J; j += 1) slipPrior[j] -= priorTotal
  // Drift at a hand-over: Laplace over the slip grid, each row normalised.
  /*
   * At a hand-over the slip moves a little (Laplace, slipDrift), around
   * slipRevert of what it was: a service running ahead or behind makes some of
   * it up as it goes (1: none).
   */
  const drift = slips.map((s) => {
    const row = slips.map((t) => -Math.abs(t - (p.slipRevert ?? 1) * s) / p.slipDrift)
    const total = row.reduce((a, x) => logAdd(a, x), -Infinity)
    return row.map((x) => x - total)
  })
  const outside = (m, k, s) => {
    if (m === null || begins[k] === null) return 0
    return Math.max(0, begins[k] + s - p.clockSlack - m, m - (ends[k] + s) - p.clockSlack)
  }
  const startWindows = Math.ceil(p.startSeconds / 10)
  const openWindows = p.openWindows > 0 && tables.open ? p.openWindows : 0
  const mix = openWindows ? openingMix(tables.open, openWindows, p.openPrior) : null
  // Whose part it is: prefix sums of each window's spoken voice, so any state's running voice is one subtraction.
  const ownerOn = p.ownerWeight > 0 && tables.owner && features.some((f) => f.spoken)
  const ownerClass = classes.map((c) => tables.owner?.[c] ?? tables.owner?.other ?? null)
  let P = null
  let Pk = null
  let PP = null
  if (ownerOn) {
    const dim = features.find((f) => f.spoken).spoken.sum.length
    P = [new Float64Array(dim)]
    Pk = [0]
    for (const f of features) {
      const next = Float64Array.from(P[P.length - 1])
      if (f.spoken) for (let j = 0; j < dim; j += 1) next[j] += f.spoken.sum[j]
      P.push(next)
      Pk.push(Pk[Pk.length - 1] + (f.spoken?.k ?? 0))
    }
    PP = P.map((x) => dotv(x, x))
  }

  // alpha[j][k]: Float64Array over d (log); pre: before the service.
  const fresh = () => slips.map(() => lengths.map((_, k) => new Float64Array(maxD[k] + 1).fill(-Infinity)))
  let alpha = fresh()
  let pre = 0
  /*
   * A stream may start inside a part that had already begun (joinMid of the
   * time): at each slip, a part whose printed start (moved by it) is before
   * the first window heard has been going on since then, and one the clock
   * says is over by now is less likely by how long ago it should have ended.
   * Off (0), every part begins when the room is first heard in it.
   */
  const m0 = p.joinMid > 0 && features.length ? wall(features[0].t) : null
  if (m0 !== null) {
    const init = []
    let initTotal = -Infinity
    for (let j = 0; j < J; j += 1)
      for (let k = 0; k < K; k += 1) {
        if (begins[k] === null || begins[k] + slips[j] >= m0) continue
        const d0 = Math.min(maxD[k], Math.max(1, Math.round((m0 - begins[k] - slips[j]) * 6)))
        const w = slipPrior[j] - Math.max(0, m0 - (ends[k] + slips[j])) / p.entryScale
        init.push([j, k, d0, w])
        initTotal = logAdd(initTotal, w)
      }
    if (init.length) {
      pre = Math.log(1 - p.joinMid)
      for (const [j, k, d0, w] of init) alpha[j][k][d0] = logAdd(alpha[j][k][d0], Math.log(p.joinMid) + w - initTotal)
    }
  }
  const moves = []
  const posts = []
  let shown = -1
  /** With clockFirst, the item the printed times put the screen on before the model placed the service. */
  let clockShown = -1
  let aheadRun = 0
  /** The window the part shown was entered at (the first placement counts from the first window). */
  let entered = 0
  const emits = []
  // Whether any window so far has said who is at the microphone (voice or turn): the turn gate holds nothing before (the app without its speaker model).
  let voicesHeard = false
  // The window a move past the next part was first held at (skipWait), while the part shown stays the same.
  let skipHeldFrom = null
  for (const [fi, f] of withContext(features).entries()) {
    const e = emission(tables, f, p)
    emits.push(e)
    if ((f.voice !== null && f.voice !== undefined) || (f.turn !== null && f.turn !== undefined)) voicesHeard = true
    const m = wall(f.t)
    // A hand-over is where a new voice takes the microphone: a part ends here more readily when one does, less when the same voice goes on.
    const vb = voiceOf(f)
    const tb = turnOf(f, p)
    const edgeVoice = p.edgeKey === 'turn' ? 0 : tables.boundary.start[vb] - tables.boundary.later[vb]
    const edgeTurn = p.edgeKey === 'turn' || p.edgeKey === 'both' ? tables.turnEdge.start[tb] - tables.turnEdge.later[tb] : 0
    const edge = !p.boundaryWeight
      ? 0
      : p.edgeModel === 'lr'
        ? p.boundaryWeight * edgeEvidence(tables, features, fi)
        : p.boundaryWeight * (edgeVoice + edgeTurn)
    const next = fresh()
    let nextPre = pre + Math.log(p.preStay)
    // From before the service into a part: which one, and so how late, by how near its start is.
    const fromPre = pre + Math.log(1 - p.preStay)
    const entry = []
    let entryTotal = -Infinity
    for (let j = 0; j < J; j += 1)
      for (let k = 0; k < K; k += 1) {
        // With no time to go by, the service starts at its top.
        const w = slipPrior[j] + (m === null || begins[k] === null ? -p.untimedEntry * k : -Math.abs(m - (begins[k] + slips[j])) / p.entryScale)
        entry.push(w)
        entryTotal = logAdd(entryTotal, w)
      }
    for (let j = 0; j < J; j += 1) for (let k = 0; k < K; k += 1) next[j][k][1] = logAdd(next[j][k][1], fromPre + entry[j * K + k] - entryTotal)
    // Within a part, and out of it.
    for (let k = 0; k < K; k += 1) {
      const leaving = new Float64Array(J).fill(-Infinity)
      for (let j = 0; j < J; j += 1) {
        const a = alpha[j][k]
        const n = next[j][k]
        for (let d = 1; d <= maxD[k]; d += 1) {
          const x = a[d]
          if (x === -Infinity) continue
          const stayD = d < maxD[k] ? d + 1 : d
          n[stayD] = logAdd(n[stayD], x + logStay[k][d])
          if (k + 1 < K) leaving[j] = logAdd(leaving[j], x + logLeave[k][d])
          else n[stayD] = logAdd(n[stayD], x + logLeave[k][d])
        }
      }
      if (k + 1 >= K) continue
      const skip = k + 2 < K ? skips[k + 1] : 0
      /*
       * A part that ran long makes the rest of the morning late: at a hand-over
       * the slip may also jump to where the next part is really starting, when
       * that is later than it was (resetLate, the share of hand-overs that do).
       */
      const into = new Float64Array(J).fill(-Infinity)
      const reset = p.resetLate > 0 && m !== null && begins[k + 1] !== null ? Math.round((m - begins[k + 1] - p.slipMin) / p.slipStep) : null
      /*
       * The sermon is where a service makes up its time: what follows it keeps
       * to the printed times again, however early or late the morning ran
       * before (27 Sep was twenty minutes ahead until the sermon and back on
       * time after it). Leaving a sermon, the slip is drawn afresh from its
       * prior (wordReset of the time), not carried on.
       */
      const fresh = classes[k] === 'word' && p.wordReset > 0 ? p.wordReset : 0
      let leavingAll = -Infinity
      if (fresh > 0) for (let j = 0; j < J; j += 1) leavingAll = logAdd(leavingAll, leaving[j])
      for (let j2 = 0; j2 < J; j2 += 1) {
        for (let j = 0; j < J; j += 1)
          if (leaving[j] > -Infinity) into[j2] = logAdd(into[j2], leaving[j] + drift[j][j2] + (p.resetLate > 0 ? Math.log(1 - p.resetLate) : 0) + (fresh > 0 && fresh < 1 ? Math.log(1 - fresh) : 0))
        if (fresh >= 1) into[j2] = leavingAll + slipPrior[j2]
        else if (fresh > 0) into[j2] = logAdd(into[j2], leavingAll + Math.log(fresh) + slipPrior[j2])
      }
      if (reset !== null) {
        const jr = Math.max(0, Math.min(J - 1, reset))
        for (let j = 0; j < jr; j += 1) if (leaving[j] > -Infinity) into[jr] = logAdd(into[jr], leaving[j] + Math.log(p.resetLate))
      }
      for (let j2 = 0; j2 < J; j2 += 1) {
        if (into[j2] === -Infinity) continue
        next[j2][k + 1][1] = logAdd(next[j2][k + 1][1], into[j2] + edge + Math.log(1 - skip))
        if (k + 2 < K) next[j2][k + 2][1] = logAdd(next[j2][k + 2][1], into[j2] + edge + Math.log(skip))
      }
    }
    // What was heard, and the clock moved by each slip.
    nextPre += e.pre
    let total = nextPre
    const g = greetOf(f, p)
    const sh = shiftOf(f)
    const vo = voiceOf(f)
    const startBonus =
      p.greetWeight * (tables.greet.start[g] - tables.greet.later[g]) +
      p.shiftWeight * (tables.shift.start[sh] - tables.shift.later[sh]) +
      (p.voiceWeight ? p.voiceWeight * (tables.voice.start[vo] - tables.voice.later[vo]) : 0) +
      (p.turnWeight ? p.turnWeight * (tables.turnStart.start[turnOf(f, p)] - tables.turnStart.later[turnOf(f, p)]) : 0)
    /*
     * Whose part it is: for a state that began at window a, its running voice
     * is windows [a, b) with b the newest less ownerGap; ownerBins[a] is how
     * the window's spoken voice compares with it (-1: not known).
     */
    let ownerBins = null
    const ownerB = fi - p.ownerGap + 1
    if (ownerOn && f.spoken && f.spoken.k >= p.ownerWindowMin && ownerB > 0) {
      const nv = f.spoken.sum
      const nn = Math.sqrt(dotv(nv, nv))
      const Pb = P[ownerB]
      const nowB = dotv(nv, Pb)
      ownerBins = new Int8Array(ownerB).fill(-1)
      for (let a = 0; a < ownerB; a += 1) {
        if (Pk[ownerB] - Pk[a] < p.ownerMin) break
        const Pa = P[a]
        const den = PP[ownerB] + PP[a] - 2 * dotv(Pa, Pb)
        if (!(den > 0) || !(nn > 0)) continue
        ownerBins[a] = ownerBin((nowB - dotv(nv, Pa)) / (nn * Math.sqrt(den)))
      }
    }
    // Per part, per windows spent in it: the evidence its running voice gives.
    const ownerTerm = ownerBins
      ? classes.map((_, k) => {
          const row = new Float64Array(maxD[k] + 1)
          const t = ownerClass[k]
          if (!t) return row
          for (let d = 1; d <= maxD[k]; d += 1) {
            const a = Math.max(0, fi - d + 1)
            if (a >= ownerB) continue
            const b = ownerBins[a]
            if (b >= 0) row[d] = p.ownerWeight * (t.inside[b] - t.after[b])
          }
          return row
        })
      : null
    // A part's opening windows, read as the mixture its kind's openings sounded like.
    const z = mix ? rawScores(tables, f, p) : null
    const zMax = z ? Math.max(...z) : 0
    const opening = classes.map((c) => {
      if (!z || !mix[c]) return 0
      const like = mix[c].reduce((a, w, i) => a + w * Math.exp(z[i] - zMax), 0)
      return Math.max(p.temper * Math.log(like), -p.floor) - e[c]
    })
    for (let j = 0; j < J; j += 1)
      for (let k = 0; k < K; k += 1) {
        const n = next[j][k]
        const add = (heardAs[k].length === 1 ? e[heardAs[k][0]] : Math.max(...heardAs[k].map((c) => e[c]))) - p.clockWeight * outside(m, k, slips[j])
        for (let d = 1; d <= maxD[k]; d += 1) {
          if (n[d] === -Infinity) continue
          n[d] += add + (d <= startWindows ? startBonus : 0) + (d <= openWindows ? opening[k] : 0) + (ownerTerm ? ownerTerm[k][d] : 0)
          total = logAdd(total, n[d])
        }
      }
    pre = nextPre - total
    const post = new Array(K).fill(0)
    const slipPost = new Array(J).fill(0)
    for (let j = 0; j < J; j += 1)
      for (let k = 0; k < K; k += 1) {
        const n = next[j][k]
        let mass = 0
        for (let d = 1; d <= maxD[k]; d += 1) {
          if (n[d] === -Infinity) continue
          n[d] -= total
          mass += Math.exp(n[d])
        }
        post[k] += mass
        slipPost[j] += mass
      }
    alpha = next
    const slipMean = slipPost.reduce((a, x, j) => a + x * slips[j], 0) / Math.max(1e-12, slipPost.reduce((a, b) => a + b, 0))
    posts.push({ t: f.t, pre: Math.exp(pre), post, slip: slipMean })
    if (shown === -1) {
      /*
       * Until the model places the service the app goes by the printed times
       * (segments.ts): with clockFirst, the screen is on the item the clock
       * says until then, and the first placement counts from when it is made.
       * Without, the first placement counts from the start of the recording.
       */
      if (p.clockFirst && m !== null) {
        let ci = -1
        for (let k = 0; k < K; k += 1) if (begins[k] !== null && begins[k] <= m) ci = k
        // Not an item printed before the first sung one, however much of it is left: the screens wait for the service itself (segments.ts placeAtStart, 8 Dec night).
        const firstSung = classes.indexOf('sing')
        if (ci >= 0 && ci < firstSung && clockShown === -1) ci = -1
        // Nor the service's own first item when the recording began inside its printed time (segments.ts beganInside, 9 Dec).
        const serviceStart = Math.max(0, firstSung)
        const began = wall(0)
        if (ci === serviceStart && clockShown === -1 && begins[ci] !== null && began !== null && begins[ci] < began) ci = -1
        if (ci !== clockShown) {
          clockShown = ci
          moves.push({ at: moves.length ? f.t : 0, index: ci })
        }
      }
      // The screen waits for the service: the first part once the room is heard in one.
      if (Math.exp(pre) < 0.5) {
        let best = 0
        for (let k = 1; k < K; k += 1) if (post[k] > post[best]) best = k
        // And only into a part the belief has settled on: no later move can take the screen back.
        if (post[best] >= (p.placeBest ?? 0)) {
          shown = best
          if (p.clockFirst) {
            if (best !== clockShown) moves.push({ at: f.at ?? f.t + 10, index: shown })
          } else moves.push({ at: moves.length ? f.t + 10 : 0, index: shown })
        }
      }
      continue
    }
    const past = post.slice(shown + 1).reduce((a, b) => a + b, 0)
    aheadRun = past >= p.enter ? aheadRun + 1 : 0
    // A new voice at the microphone, in this window or the one before.
    const voiceKey = p.quickKey ?? (p.quickSpoken ? 'voiceSpoken' : 'voice')
    const voiceBelow = voiceKey === 'turn' ? p.turnBelow : p.voiceBelow
    const heard = (g) => (!g || (voiceKey === 'turn' && p.turnSpoken && (g.voiced ?? 0) > (g.speech ?? 0)) ? null : g[voiceKey])
    const newVoice = [features[fi], features[fi - 1]].some((g) => heard(g) !== null && heard(g) !== undefined && heard(g) < voiceBelow)
    // A spoken part goes on while the voice it began with is still the one heard.
    let held = false
    if (p.ownerSim < 1 && SPOKEN.has(classes[shown]) && past < p.sure && fi - entered >= 3) {
      if (p.ownerRunning) {
        /*
         * The part's running voice — everything spoken since it was entered,
         * less the newest window — against the last voice that spoke (the
         * newest windows back until three spoken blocks): a preacher who
         * breaks into song is still the last to have spoken.
         */
        const owner = pooled(features.slice(entered, fi))
        let now = null
        for (let back = 1; back <= (p.ownerBack ?? 6) && fi - back + 1 >= entered; back += 1) {
          now = pooled(features.slice(fi - back + 1, fi + 1))
          if (now) break
        }
        if (owner && now && dot(owner, now) >= p.ownerSim) held = true
      } else if (p.ownerSpoken) {
        // Spoken seconds only: the owner's from its first windows, now's from the newest windows back until three.
        const owner = pooled(features.slice(entered, Math.min(fi + 1, entered + p.ownerWindows)))
        let now = null
        for (let back = 1; back <= (p.ownerBack ?? 6) && fi - back + 1 >= entered; back += 1) {
          now = pooled(features.slice(fi - back + 1, fi + 1))
          if (now) break
        }
        if (owner && now && dot(owner, now) >= p.ownerSim) held = true
      } else {
        const owner = unitSum(features.slice(entered, Math.min(fi + 1, entered + p.ownerWindows)))
        const now = unitSum(features.slice(Math.max(entered, fi - 1), fi + 1))
        if (owner && now && dot(owner, now) >= p.ownerSim) held = true
      }
    }
    const strong =
      p.strongBelow > 0 &&
      [features[fi], features[fi - 1]].some((g) => g && g.turn !== null && g.turn !== undefined && g.turn < p.strongBelow && (g.speech ?? 0) >= (g.voiced ?? 0))
    let bestAhead = shown + 1
    for (let k = shown + 1; k < K; k += 1) if (post[k] > post[bestAhead]) bestAhead = k
    const tagTurn =
      p.tagQuick > 0 &&
      classes[shown] === 'sing' &&
      SPOKEN.has(classes[bestAhead]) &&
      [features[fi], features[fi - 1]].some((g) => g?.tags && g.turn !== null && g.turn !== undefined && g.turn < p.turnBelow && g.tags.speech >= p.tagSpeech && g.tags.sing <= p.tagSing)
    const songCue = p.songCue > 0 && [features[fi], features[fi - 1]].some((g) => g && g.nextSong > 0) && classes[bestAhead] === 'sing' && past >= p.quick
    const ownCue =
      p.ownCue > 0 && classes[bestAhead] === 'sing' && past >= p.quick && [features[fi], features[fi - 1]].some((g) => g?.partLyric && (g.partLyric[bestAhead] ?? 0) > 0)
    if (!held && ((newVoice && past >= p.quick) || songCue || ownCue || (strong && past >= p.strongPast) || (tagTurn && past >= p.tagQuick) || aheadRun >= p.hold)) {
      const best = bestAhead
      // Into a spoken part only once somebody new has spoken since the part shown began.
      if (p.turnGate > 0 && voicesHeard && SPOKEN.has(classes[best]) && past < p.gateSure) {
        let turned = false
        for (let i = Math.max(entered, fi - p.turnGate + 1); i <= fi; i += 1) {
          const g = features[i]
          const x = !g || (p.turnSpoken && (g.voiced ?? 0) > (g.speech ?? 0)) ? null : g.turn
          if (x !== null && x !== undefined && x < p.turnBelow) turned = true
        }
        if (!turned) continue
      }
      // Past the next part only once the parts passed over are over by the printed sheet (skipWait), held at most skipCap minutes.
      if (p.skipWait >= 0 && best > shown + 1 && m !== null && ends.slice(shown + 1, best).some((end) => end !== null && m < end + p.skipWait)) {
        skipHeldFrom ??= fi
        if (fi - skipHeldFrom < p.skipCap * 6) continue
      }
      // Out of a sung part into a spoken one only once the song up has not been heard in its order for songHold seconds.
      if (p.songHold > 0 && classes[shown] === 'sing' && SPOKEN.has(classes[best]) && past < p.gateSure && f.songRun !== null && f.songRun !== undefined && f.songRun <= p.songHold) continue
      // Into a sung part with songs of its own not while other parts' songs, and none of its own, are what the room sings.
      if (p.ownSongs > 0 && classes[best] === 'sing' && past < p.gateSure && f.partLyric && f.partLyric[best] !== null && f.partLyric[best] !== undefined) {
        let own = 0
        let other = 0
        for (let i = Math.max(entered, fi - p.ownSongs + 1); i <= fi; i += 1) {
          const heard = features[i]?.partLyric
          if (!heard) continue
          heard.forEach((n, k) => {
            if (n === null) return
            if (k === best) own += n
            else other += n
          })
        }
        if (other > 0 && own === 0) continue
      }
      // Into a part of another kind of sound only once what was heard fits it better than the part shown.
      if (p.classGate > 0 && classes[best] !== classes[shown] && classes[best] !== 'other' && classes[shown] !== 'other' && past < p.gateSure) {
        let fit = 0
        for (let i = Math.max(entered, fi - p.classGate + 1); i <= fi; i += 1) fit += emits[i][classes[best]] - emits[i][classes[shown]]
        if (!(fit > 0)) continue
      }
      shown = best
      aheadRun = 0
      entered = fi + 1
      skipHeldFrom = null
      // When the app's director closed the window (room.mjs `at`: its end and the grace its last words take), else its end.
      moves.push({ at: f.at ?? f.t + 10, index: shown })
    }
  }
  return { moves, posts }
}

const SPOKEN = new Set(['talk', 'word', 'pray', 'close'])
/** The sum of some windows' voices (each a sum of unit embeddings), as a unit vector; null when none has one. */
const unitSum = (windows) => {
  const sums = windows.map((w) => w.voiceSum).filter(Boolean)
  if (!sums.length) return null
  const acc = new Float64Array(sums[0].length)
  for (const s of sums) for (let i = 0; i < acc.length; i += 1) acc[i] += s[i]
  let n = 0
  for (const x of acc) n += x * x
  n = Math.sqrt(n)
  return n ? acc.map((x) => x / n) : null
}
/** Some windows' spoken embeddings pooled into one unit vector; null under three of them. */
const pooled = (windows) => {
  const parts = windows.map((w) => w.spoken).filter(Boolean)
  const k = parts.reduce((a, s) => a + s.k, 0)
  if (k < 3) return null
  const acc = new Float64Array(parts[0].sum.length)
  for (const s of parts) for (let i = 0; i < acc.length; i += 1) acc[i] += s.sum[i]
  let n = 0
  for (const x of acc) n += x * x
  n = Math.sqrt(n)
  return n ? acc.map((x) => x / n) : null
}
const dot = (a, b) => {
  let s = 0
  for (let i = 0; i < a.length; i += 1) s += a[i] * b[i]
  return s
}
const dotv = dot

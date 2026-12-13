/**
 * Shared pieces of the session-switching study: the services, their inputs,
 * and the ruler (the same definitions as score-segments.mjs).
 *
 * A service is its recording (features per 10 s window, see
 * segment-features.mjs), its printed order of service (sheet-from-catalog.ts),
 * the wall clock its recording started at, and the truth of when each part
 * really began (.cache/corpus/sessions/<id>.json).
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { cos, loadVoices, meanVoice } from './voices.mjs'
import { loadTags, tagsAt } from './tags.mjs'

/** Recording start, epoch seconds (yt-dlp release_timestamp). 15 Nov was uploaded, not streamed: its start is the sheet's praise time less the lead-in heard. */
export const STARTS = {
  'NkwBbg-vdII': 1795961846,
  cXdnX9QvV2M: 1796565717,
  cSYqHvw31VU: 1790524366,
  'NCCVAG-9Se0': 1795357159,
  h3KwPzRu3pc: 1794147514,
  lOOIevPhEHc: 1793541640,
  // Uploaded, not streamed: the first sound (0:53, already in the praise set) taken as the printed 08:20.
  QKMT4eZHqsw: 1794752347,
  CfvOUeoRK8w: 1792937852,
  xoLqsUwI6m4: 1791728321,
  WMmJhhSZgNk: 1791122550,
  fKyqIRj8snw: 1789309182,
  nrgUp69mMoU: 1788704166,
  sa60lG6uliE: 1788099864,
  '23wua8WK18Q': 1787494612,
  /*
   * Held out of training until 9 Dec (scored with tables trained on the
   * fourteen above: session-model.ts), then trained on. Truth marked from the
   * sound alone (no video or operator screens). Two are partial streams: 18
   * Oct joins in the last minutes of the prayer session, and NOGpHc_iMmE is
   * the second stream of 11 Oct (xoLqsUwI6m4 broke off in the sermon), on the
   * same sheet.
   */
  'MXkJH-acjFg': 1792334820,
  NOGpHc_iMmE: 1791731321,
  A85IS9r2Z2Q: 1789316349,
  khjJiYtgD5s: 1780841153,
  '7AGhNvMyw3Q': 1784478128,
  hX3GtsDCXqQ: 1786889882
}

/*
 * Services kept out of training: scored only with tables trained on all of
 * STARTS, so they say how the model does on a Sunday it has never heard.
 * Recording start as above (yt-dlp release_timestamp). Those with truth
 * (.cache/corpus/sessions, marked from the sound alone) are scored; the rest
 * are waiting for it.
 */
export const HELD_OUT = {
  FZPlvNvmGeA: 1781445389,
  'Bs-CxgVoinU': 1783259766,
  '6r3AECwIvb0': 1786284873,
  vqkxyJlTkfo: 1776010911,
  GMmaVNBMtsA: 1780186002,
  FgkdSAHP5FQ: 1782057477,
  '8I_m5i4q1lk': 1785679822,
  SR7tG4I4HP4: 1782656351,
  Jnwu58OJfWI: 1779027586,
  b4xaRkhfSFQ: 1779632441,
  '8YZteOzDlag': 1783865851,
  QYctQtJ0Jhg: 1784470762,
  '3cpZcQhPPRs': 1785075608
}

/*
 * The service's own songs (its choir list, .cache/campaign/<id>/songs.json):
 * the word triples of their lyrics, so each window can say how many of its
 * own triples are lines of them. What the live app's song spotter knows.
 */
let library = null
const triples = (text) => {
  const ws = String(text ?? '').toLowerCase().replace(/[^a-z' ]+/g, ' ').replace(/'/g, '').split(/\s+/).filter(Boolean)
  const out = []
  for (let i = 0; i + 3 <= ws.length; i += 1) out.push(ws.slice(i, i + 3).join(' '))
  return out
}
const lyricTriples = (id) => {
  const file = `.cache/campaign/${id}/songs.json`
  if (!existsSync(file)) return null
  library ??= JSON.parse(readFileSync('.cache/profiles/dev/library/items.json', 'utf8')).records.filter((r) => r.kind === 'song')
  const ids = new Set(JSON.parse(readFileSync(file, 'utf8')))
  const out = new Set()
  for (const song of library.filter((r) => ids.has(r.id)))
    for (const slide of song.slides ?? [])
      for (const layer of slide.layers ?? []) for (const line of String(layer.text ?? '').split('\n')) for (const g of triples(line)) out.add(g)
  return out
}

/*
 * Each part's own songs, as a schedule that names a playlist per part would
 * give them (8 Dec night): the church's plan (.cache/pst/catalog.json) puts
 * each song under a section, and the sections map onto the sheet's parts by
 * name and kind: hymn, praise and worship onto the first praise item, the
 * choir's ministration onto the Choir Special Number, thanksgiving onto the
 * Thanksgiving Celebration. Per part: the word triples of its own songs that
 * are in no other part's, or null when the plan gives it none.
 */
let catalog = null
const partLists = (id, sheet) => {
  catalog ??= existsSync('.cache/pst/catalog.json') ? JSON.parse(readFileSync('.cache/pst/catalog.json', 'utf8')) : []
  const plan = catalog.find((x) => x.video === id)
  if (!plan) return null
  library ??= JSON.parse(readFileSync('.cache/profiles/dev/library/items.json', 'utf8')).records.filter((r) => r.kind === 'song')
  const firstPraise = sheet.findIndex((x) => x.kind === 'praise')
  const partOf = (section) => {
    if (['hymn', 'praise', 'worship'].includes(section)) return firstPraise
    if (section === 'ministration') return sheet.findIndex((x) => /choir special/i.test(x.name ?? ''))
    if (section === 'thanksgiving') return sheet.findIndex((x) => x.kind === 'thanksgiving')
    return -1
  }
  const lists = sheet.map(() => null)
  for (const g of plan.songs ?? []) {
    const k = partOf(g.part ?? g.section ?? '-')
    const song = g.libraryId ? library.find((r) => r.id === g.libraryId) : null
    if (k < 0 || !song) continue
    lists[k] ??= new Set()
    for (const slide of song.slides ?? []) for (const layer of slide.layers ?? []) for (const line of String(layer.text ?? '').split('\n')) for (const t of triples(line)) lists[k].add(t)
  }
  if (!lists.some(Boolean)) return null
  const count = new Map()
  for (const l of lists) if (l) for (const t of l) count.set(t, (count.get(t) ?? 0) + 1)
  return lists.map((l) => (l ? new Set([...l].filter((t) => count.get(t) === 1)) : null))
}

/*
 * When the app was following one of the service's songs: its slide moves in a
 * director-pass replay of the service (the newest shows-<tag>.jsonl). Live,
 * the same moves are what the director hears from its song follower.
 */
const songMoves = (id) => {
  const dir = `.cache/campaign/${id}`
  if (!existsSync(dir)) return null
  const files = readdirSync(dir)
    .filter((f) => /^shows-.*\.jsonl$/.test(f))
    .map((f) => ({ f, at: statSync(`${dir}/${f}`).mtimeMs }))
    .sort((a, b) => b.at - a.at)
  if (!files.length) return null
  return readFileSync(`${dir}/${files[0].f}`, 'utf8')
    .split('\n')
    .filter((l) => l.includes('"show"'))
    .map((l) => JSON.parse(l))
    .filter((r) => r.k === 'show' && r.name)
    .map((r) => r.at)
}

/*
 * The sound of each window, from audio-features.mjs (.cache/corpus/audiofeat/<id>.jsonl):
 * the gate's median dynamic range over the seconds with a voice, and the shape
 * of the spectrum (20 log-mel bands less their mean, so level drops out),
 * averaged over the same seconds. `shift` is how far that shape is from the
 * shape of the minute before last (30 to 90 s back): large when somebody else,
 * or something else, took the microphone.
 */
const audioOf = (id, every = 10) => {
  const file = `.cache/corpus/audiofeat/${id}.jsonl`
  if (!existsSync(file)) return null
  const seconds = readFileSync(file, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((l) => JSON.parse(l))
  const windows = new Map()
  for (const s of seconds) {
    const k = Math.floor(s.t / every)
    if (!windows.has(k)) windows.set(k, { ranges: [], shapes: [] })
    if (s.reason === 'silence') continue
    const w = windows.get(k)
    w.ranges.push(s.range)
    const mean = s.mel.reduce((a, b) => a + b, 0) / s.mel.length
    w.shapes.push(s.mel.map((x) => x - mean))
  }
  const out = new Map()
  for (const [k, w] of windows) {
    const sorted = [...w.ranges].sort((a, b) => a - b)
    const shape = w.shapes.length ? w.shapes[0].map((_, b) => w.shapes.reduce((a, s) => a + s[b], 0) / w.shapes.length) : null
    out.set(k * every, { range: sorted.length ? sorted[sorted.length >> 1] : null, shape, voiceSeconds: w.shapes.length })
  }
  for (const [t, w] of out) {
    const before = []
    for (let u = t - 90; u < t - 30; u += every) if (out.get(u)?.shape) before.push(out.get(u).shape)
    if (!w.shape || before.length < 3) {
      w.shift = null
      continue
    }
    const ref = w.shape.map((_, b) => before.reduce((a, s) => a + s[b], 0) / before.length)
    w.shift = Math.sqrt(w.shape.reduce((a, x, b) => a + (x - ref[b]) ** 2, 0) / w.shape.length)
  }
  return out
}

/*
 * Who is at the microphone (speaker-pass.mjs embeddings, VOICE=1): per window,
 * how alike the voice of its own seconds and the five before them is to the
 * voice of the minute before last, over the seconds the gate called VOICE_REASONS.
 * Only what had been heard by the window's end, as live.
 */
const VOICE = process.env.VOICE !== '0'
const VOICE_REASONS = new Set((process.env.VOICE_REASONS ?? 'speech,voiced').split(','))
const [VN0, VB0, VB1] = (process.env.VOICE_SPANS ?? '5,75,25').split(',').map(Number)
/*
 * TURN_TAGS (12 Dec): who is speaking counts a block the gate called spoken
 * only when the tagger also hears it so (tags.mjs): 'more' (the default, as
 * the app's RoomWindows) = more speech than singing, a number = speech at
 * least that (TURN_TAGS=0: the gate alone, as before 12 Dec); 'add:X' keeps the
 * gate's spoken blocks and adds the ones it called sung where the tagger hears
 * speech at least X and more than singing; 'both:X' does both. A block the
 * tagger did not hear counts as the gate says. On the app's windows of 28
 * services (20 left out in turn, 8 held out): 'more' 102 of 173 switches
 * within 30 s against 98, 123 within 60 s against 121, wrong moves 21 against
 * 23; 0.3: 90, 113, 21; 0.5: 84, 108, 23; add:0.3: 95, 117, 24.
 */
const TURN_TAGS = process.env.TURN_TAGS ?? 'more'
const [TURN_TAGS_MODE, TURN_TAGS_X] = TURN_TAGS.includes(':') ? [TURN_TAGS.split(':')[0], Number(TURN_TAGS.split(':')[1])] : [TURN_TAGS, null]
const taggedSpoken = (tagged, s) => {
  if (!TURN_TAGS || !tagged || TURN_TAGS_MODE === 'add') return true
  const b = tagged.get(s)
  if (!b) return true
  return TURN_TAGS_MODE === 'more' || TURN_TAGS_MODE === 'both' ? b.speech > b.sing : b.speech >= Number(TURN_TAGS)
}
const taggedAdded = (tagged, s) => {
  if ((TURN_TAGS_MODE !== 'add' && TURN_TAGS_MODE !== 'both') || !tagged) return false
  const b = tagged.get(s)
  return Boolean(b && b.speech >= TURN_TAGS_X && b.speech > b.sing)
}
const voiceOf = (id, tagged = null) => {
  if (!VOICE) return null
  const v = loadVoices(id)
  if (!v) return null
  const similarity = (t) => {
    const now = meanVoice(v, t - VN0, t + 10, VOICE_REASONS)
    const before = meanVoice(v, t - VB0, t - VB1, VOICE_REASONS)
    return now && before ? cos(now, before) : null
  }
  /** The window's own voice, for "is the part's own voice still at the microphone": the sum of its spoken and sung embeddings, null under three. */
  const sum = (t) => {
    const acc = new Float64Array(v.dim)
    let k = 0
    for (let s = t; s < t + 10 && s < v.rows.length; s += 1) {
      const r = v.rows[s]
      if (!r || !VOICE_REASONS.has(r.why)) continue
      for (let i = 0; i < v.dim; i += 1) acc[i] += r.e[i]
      k += 1
    }
    return k >= 3 ? acc : null
  }
  const SPEECH = new Set(['speech'])
  /** The same over spoken seconds alone: a preacher who breaks into song is still the preacher. */
  const similaritySpoken = (t) => {
    const now = meanVoice(v, t - VN0, t + 10, SPEECH)
    const before = meanVoice(v, t - VB0, t - VB1, SPEECH)
    return now && before ? cos(now, before) : null
  }
  /** The window's spoken embeddings summed (each unit length), and how many: any number, so a few windows can be pooled. */
  const spoken = (t) => {
    const acc = new Float64Array(v.dim)
    let k = 0
    for (let s = t; s < t + 10 && s < v.rows.length; s += 1) {
      const r = v.rows[s]
      if (!r || r.why !== 'speech') continue
      for (let i = 0; i < v.dim; i += 1) acc[i] += r.e[i]
      k += 1
    }
    return k ? { sum: acc, k } : null
  }
  /*
   * Who is speaking now against who spoke last (9 Dec): the window's spoken
   * blocks (TURN_MIN at least) against the last TURN_LAST spoken blocks
   * before the window, however long ago (up to TURN_BACK seconds), so the
   * singing between is skipped. A praise leader who sings for five minutes
   * and then speaks is the same speaker; a prayer leader taking over is not.
   * On the 28 Sundays with truth, the lowest value from 20 s before a part
   * begins to 60 s after is under 0.4 at 128 of 157 hand-overs, and under 0.4
   * in 139 of 7,804 windows elsewhere (turns.mjs).
   */
  const spokenAt = []
  for (let s = 0; s < v.rows.length; s += 1) {
    const why = v.rows[s]?.why
    if ((why === 'speech' && taggedSpoken(tagged, s)) || (why === 'voiced' && taggedAdded(tagged, s))) spokenAt.push(s)
  }
  const unitOf = (list) => {
    const acc = new Float64Array(v.dim)
    for (const s of list) for (let i = 0; i < v.dim; i += 1) acc[i] += v.rows[s].e[i]
    let n = 0
    for (const x of acc) n += x * x
    n = Math.sqrt(n)
    return n ? acc.map((x) => x / n) : null
  }
  const firstAtOrAfter = (t) => {
    let lo = 0
    let hi = spokenAt.length
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if (spokenAt[mid] < t) lo = mid + 1
      else hi = mid
    }
    return lo
  }
  const turn = (t) => {
    const i0 = firstAtOrAfter(t)
    const now = []
    for (let i = i0; i < spokenAt.length && spokenAt[i] < t + 10; i += 1) now.push(spokenAt[i])
    if (now.length < TURN_MIN) return null
    const before = []
    for (let i = i0 - 1; i >= 0 && before.length < TURN_LAST && spokenAt[i] >= t - TURN_BACK; i -= 1) before.push(spokenAt[i])
    if (before.length < 3) return null
    const a = unitOf(now)
    const b = unitOf(before)
    if (!a || !b) return null
    let d = 0
    for (let i = 0; i < v.dim; i += 1) d += a[i] * b[i]
    return d
  }
  return { similarity, sum, similaritySpoken, spoken, turn }
}
const TURN_MIN = Number(process.env.TURN_MIN ?? 2)
const TURN_LAST = Number(process.env.TURN_LAST ?? 10)
const TURN_BACK = Number(process.env.TURN_BACK ?? 600)

/**
 * Which features to read: SESSION_FEATURES=features-chunk for the old ones,
 * each settled stretch in the window it began; SESSION_FEATURES=room for the
 * windows the app's own director made in a replay (room.mjs; ROOM_TAG names
 * the replay, default 'room'), so what is learnt and scored is what the app hears.
 */
const FEATURES = process.env.SESSION_FEATURES ?? 'features'
const ROOM_TAG = process.env.ROOM_TAG ?? 'room'
const featureFile = (id) => (FEATURES === 'room' ? `.cache/campaign/${id}/room-${ROOM_TAG}.jsonl` : `.cache/corpus/${FEATURES}/${id}.jsonl`)

/** One of the app's windows (room.mjs) in the study's shape: its own lyric count, shift and voice; references as a list. */
const fromRoom = (f) => ({
  ...f,
  refs: new Array(f.refs ?? 0).fill('ref'),
  followed: null,
  voiceSum: f.voiceSum ? Float64Array.from(f.voiceSum) : null
})

/*
 * What an AudioSet tagger hears in each window (tags.mjs, from tag-pass.mjs):
 * TAGS=0 leaves it out. The app's own windows carry it once RoomWindows
 * gathers it (tag `tags`); older replays get it from the tag pass.
 */
const TAGS = process.env.TAGS !== '0'

export const load = (id) => {
  // Not read or not marked yet: nothing to score.
  if (!existsSync(featureFile(id)) || !existsSync(`.cache/campaign/${id}/sheet.json`)) return { id, truth: null }
  const room = FEATURES === 'room'
  const lyrics = room ? null : lyricTriples(id)
  const shows = room ? null : songMoves(id)
  const audio = audioOf(id)
  const tagged = TAGS || TURN_TAGS ? loadTags(id) : null
  const voice = voiceOf(id, tagged)
  const sheetOf = JSON.parse(readFileSync(`.cache/campaign/${id}/sheet.json`, 'utf8'))
  const lists = room ? partLists(id, sheetOf) : null
  const features = readFileSync(featureFile(id), 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((l) => JSON.parse(l))
    .map((f) =>
      room
        ? {
            ...fromRoom(f),
            range: audio?.get(f.t)?.range ?? null,
            voiceSpoken: voice ? voice.similaritySpoken(f.t) : null,
            spoken: voice ? voice.spoken(f.t) : null,
            // The app's own windows carry it once RoomWindows measures it; older replays do not (and TURN_TAGS measures it anew).
            turn: f.turn !== undefined && !TURN_TAGS ? f.turn : voice ? voice.turn(f.t) : null,
            // Per part, the triples of its own songs heard (partLists); null when the plan names no songs by part.
            partLyric: lists ? lists.map((l) => (l ? triples(f.text).filter((t) => l.has(t)).length : null)) : null,
            tags: !TAGS ? null : f.tags !== undefined ? f.tags : tagsAt(tagged, f.t)
          }
        : {
            ...f,
            lyric: lyrics ? triples(f.text).filter((g) => lyrics.has(g)).length : 0,
            followed: shows ? shows.filter((at) => at >= f.t && at < f.t + 10).length : null,
            range: audio?.get(f.t)?.range ?? null,
            shift: audio?.get(f.t)?.shift ?? null,
            voice: voice ? voice.similarity(f.t) : null,
            voiceSum: voice ? voice.sum(f.t) : null,
            voiceSpoken: voice ? voice.similaritySpoken(f.t) : null,
            spoken: voice ? voice.spoken(f.t) : null,
            turn: voice ? voice.turn(f.t) : null,
            tags: tagsAt(tagged, f.t)
          }
    )
  const sheet = JSON.parse(readFileSync(`.cache/campaign/${id}/sheet.json`, 'utf8'))
  const truthFile = `.cache/corpus/sessions/${id}.json`
  const truth = existsSync(truthFile) ? JSON.parse(readFileSync(truthFile, 'utf8')) : null
  return { id, features, sheet, truth, start: STARTS[id] ?? HELD_OUT[id] ?? null }
}

/** Minutes after midnight of a sheet time "08:20". */
export const minutesOf = (clock) => {
  const [h, m] = String(clock).split(':').map(Number)
  return h * 60 + m
}
/** Minutes after midnight (local) of recording second t. */
export const wallMinutes = (start, t) => {
  const d = new Date((start + t) * 1000)
  return d.getHours() * 60 + d.getMinutes() + d.getSeconds() / 60
}

/**
 * The ruler. moves: [{ at, index }] in time order (the app's part from `at` on).
 * Per part that happened: how late the app moved into it; parts never entered;
 * moves into a part not on (and not beginning within a minute); the share of
 * seconds on the right part. An unplanned part (index -1) is right while the
 * app stays in the part before it or moves to the part after.
 */
export const score = (truth, moves, end) => {
  const actual = [...truth.actual].sort((a, b) => a.from - b.from)
  const onAt = (t) => {
    let row = null
    for (const a of actual) if (a.from <= t) row = a
    return row
  }
  const appAt = (t) => {
    let index = -2
    for (const m of moves) if (m.at <= t) index = m.index
    return index
  }
  // Before the first part the app has to be somewhere: in the first part (ready for it) is right.
  const firstIndex = actual.find((a) => a.index >= 0)?.index
  const allowed = (row) => {
    if (!row) return new Set([-1, -2, firstIndex])
    if (row.index >= 0) return new Set([row.index])
    const i = actual.indexOf(row)
    const before = [...actual.slice(0, i)].reverse().find((a) => a.index >= 0)
    const after = actual.slice(i + 1).find((a) => a.index >= 0)
    return new Set([before?.index, after?.index].filter((x) => x !== undefined))
  }
  const rows = []
  const lags = []
  for (const [i, a] of actual.entries()) {
    if (a.index < 0) continue
    const next = actual.slice(i + 1).find((b) => b.index >= 0)
    const from = i > 0 ? actual[i - 1].from : a.from - 600
    // Already in it when it began: early by however long before it began the app moved (the first part, entered at the very start, is on time).
    const early = appAt(a.from) === a.index ? [...moves].reverse().find((m) => m.at <= a.from && m.at >= from) : null
    const into = early?.index === a.index ? { at: i === 0 || early.at === moves[0].at ? a.from : early.at } : moves.find((m) => m.index === a.index && m.at >= from && m.at < (next?.from ?? end))
    if (into) lags.push(into.at - a.from)
    rows.push({ index: a.index, name: truth.sheet[a.index]?.name ?? a.name, from: a.from, entered: into ? into.at : null, lag: into ? Math.round(into.at - a.from) : null })
  }
  const wrongs = moves.filter((m) => m.index >= 0 && ![m.at, m.at + 60].some((t) => allowed(onAt(t)).has(m.index)))
  let right = 0
  let counted = 0
  for (let t = actual[0]?.from ?? 0; t < end; t += 1) {
    counted += 1
    if (allowed(onAt(t)).has(appAt(t))) right += 1
  }
  lags.sort((a, b) => a - b)
  return {
    parts: rows.length,
    entered: lags.length,
    within30: lags.filter((l) => Math.abs(l) <= 30).length,
    within60: lags.filter((l) => Math.abs(l) <= 60).length,
    medianLag: lags.length ? lags[lags.length >> 1] : null,
    wrong: wrongs.length,
    right: counted ? Math.round((1000 * right) / counted) / 10 : 0,
    rows,
    wrongs
  }
}

export const clock = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`

export const report = (name, results) => {
  const total = results.reduce(
    (a, r) => ({ parts: a.parts + r.s.parts, within30: a.within30 + r.s.within30, within60: a.within60 + r.s.within60, wrong: a.wrong + r.s.wrong, right: a.right + r.s.right }),
    { parts: 0, within30: 0, within60: 0, wrong: 0, right: 0 }
  )
  console.log(
    `${name}: parts ${total.parts}, entered within 30 s ${total.within30}, within 60 s ${total.within60}, wrong moves ${total.wrong}, right part ${(total.right / results.length).toFixed(1)}% (mean of services)`
  )
  for (const r of results)
    console.log(`  ${r.id.padEnd(12)} within 30 s ${r.s.within30}/${r.s.parts}, 60 s ${r.s.within60}/${r.s.parts}, wrong ${r.s.wrong}, right ${r.s.right}%, median lag ${r.s.medianLag === null ? '-' : Math.round(r.s.medianLag)} s`)
}

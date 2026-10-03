/**
 * The song follower's switch, replayed over a recorded service.
 *
 * `switchesSooner` (director/songs.ts) lets a settled line naming another song
 * take the screens on two fresh word pairs where SongEntry asks three: only
 * with a song up, inside an item the sheet calls singing, with the gate calling
 * half of the last 10 s voiced, and while the song up has gone 15-45 s without
 * a settled line agreeing. This replays a follower log with the switch and
 * without it, and says what it changed: when each song change reached the
 * screens, what the screens showed while the captions place a song, and every
 * switch it made, where, and over what.
 *
 * It started as follow-replay.mjs, and differs from it in:
 *   1. segments: the place is dropped at every segment change the run entered,
 *      and the idle clear asks roomIsSinging with the run's own segment kind.
 *      Its reconstruction agrees with all 182 of run B's entered flags.
 *   2. the fast path is the one each log was recorded under (ORDER). Under the
 *      words rule the settled path also has its stale-return block.
 *   3. the voice gate's one-second verdicts come from the log's sound rows,
 *      the same verdicts the director's voicedShare keeps.
 *   4. the controls. OFF=<svc> plays against another service's playlist with
 *      every song this service sang removed (by library file, title, or 30% of
 *      slide words), so every entry is false. MIX=<svc> plays against this
 *      service's playlist plus those foreign songs, so the real set keeps its
 *      real context and any foreign switch is false. STUCK=<kind> holds the
 *      sheet at one kind for the whole log, after the model path's answers are
 *      found against the real segments; with a singing kind that is the Sep 8
 *      condition: no segment change forgets the place, the idle clear sees a
 *      singing item, and every line is looked at. EXPOSE (on unless 0) prints
 *      the worst case: every settled line looked at, matched against nothing,
 *      with the switch's context taken as given.
 *
 * It cannot see what the log does not hold: the model path's asks and refusals
 * (its recorded answers are injected where the app would still take them, under
 * the app's condition), shows the screens refused, and scripture readings.
 *
 * CHECK=1 pairs the replay's shows with the log's: the same move at the same
 * moment, within 250 ms. For a log the app recorded with the switch in it (its
 * show rows carry why:'switch', or CHECK_RULE=1 says so) the model path's shows
 * are found, and the check is made, with the switch on; it also says how many
 * of the app's switches the replay made and how far the logged voiced share at
 * each is from the replay's.
 *
 * Since the switch the follower has two more rules that read the gate, and the
 * replay runs them as shipped: while the gate hears speech a settled line naming
 * the song up needs a word pair to move it (followsSongUp), and a whole-line
 * entry needs the gate hearing music (SongEntry.observe). SPOKEN=0 and
 * WHOLE_GATE=0 turn them off, to measure them. A log the app has written since
 * says in its 'start' row which rules it ran, and CHECK replays it under those;
 * a log from before has no start row and is checked without them.
 *
 * Measured on 11 Sep 2026, both rules on against both off, the switch on in
 * both (QUIET=1 EXPOSE=0; the s12 GPU log with its report's segments). With
 * them off every log reproduces its earlier output line for line.
 *
 *            visible slide changes   song up in spoken parts   words on screens
 *   A           117 -> 107                507 -> 507 s            16.9 -> 17.4%
 *   B           111 -> 96                 408 -> 355 s            17.4 -> 18.9%
 *   C           111 -> 91                 621 -> 517 s            15.1 -> 14.2%
 *   s12          52 -> 25                 697 -> 493 s             4.3 -> 1.0%
 *   s12 GPU      74 -> 34                 677 -> 510 s             4.8 -> 5.3%
 *   s15          13 -> 4                    0 -> 0 s               2.2 -> 0.0%
 *   T, s13     unchanged
 *
 * No entry is lost: B's whole-line entry at 85:27 becomes the three-pair one
 * at 85:32. The s12 GPU log gains one switch, at 15:44, to the church's second
 * file of Shine, Jesus, Shine. The words lost on C, s12 and s15 are prayer and
 * talk that share a lyric's words, not seconds anyone sang.
 *
 * Measured on 10 Sep 2026 with QUIET=1 EXPOSE=0, before the switch shipped:
 *
 *   parity      A 22/22 unsettled moves, 146/146 settled shows; B 48/48, 134/134,
 *               entered 182/182; T 26/26, 117/117; s13 4/4, 46/46; s15 25/25
 *   A           5 of 9 song changes sooner by 31-82 s, none later; another song
 *               up 12.3 -> 7.3%, words on the screens 13.2 -> 16.9%, back to the
 *               slide before inside 5 s 3 -> 4
 *   B           5 of 8 sooner by 5-83 s, none later; 10.9 -> 6.7%, 13.6 -> 17.4%,
 *               6 -> 7
 *   T           caption onset to song up median 27.0 -> 14.5 s, p90 74.2 -> 22.8 s
 *   s12 s13 s15 no switch; every number as without it
 *   speech      no switch in a spoken part of any of the six
 *   STUCK=praise  A, B, s12 and s13 on their own lists, and A and B with each of
 *               the 14 other services MIXed in: no switch in speech, and one
 *               foreign switch, B with s01 at 28:08 for 15 s, in worship
 *
 * And on run C, the app's own run of s14 with the switch in (10 Sep, 20:30-93:58),
 * CHECK=1: the replay made all 215 of its shows and all 7 of its switches at the
 * same moment, the logged voiced share at every switch exactly its own. Against
 * the same log without the switch, another song up 15.3 -> 12.9%, words on the
 * screens 13.1 -> 15.1%, caption onset to song up median 26.5 -> 13.1 s, 4 song
 * changes 6-61 s sooner and none later, back inside 5 s 2 -> 2. Every switch was
 * in Praise, over a song, 15-41 s unagreed and voiced 0.64-1.00; none in speech.
 * STUCK=praise with the 14 MIXes: 108 switches, none in speech, one foreign for
 * 3 s. The 14 OFF lists: none.
 *
 * Measured on 28 Sep 2026: the switch's 15 s counted from the last settled line
 * whose own new words agreed (the director's lastSungAt), the 45 s cap from any
 * line as before (SUNG_SWITCH=0 for the old rule). s16's thanksgiving has no
 * captions and sang from a plan: SAID=.cache/services/s16-whisper-turbo.srt
 * PLAN=.cache/runs/plan-s16.json PLAN_LISTS="Sept 27 · Thanksgiving Celebration",
 * and SHOWS=<file> writes the screens for a scorer of its own (zz-screen-time).
 *
 *             another song up   words on the screens
 *   A           7.3 -> 6.8%        17.4 -> 17.7%
 *   B           6.5 -> 6.2%        18.9 -> 19.1%
 *   C          12.1 -> 11.6%       14.2 -> 14.8%
 *   T          21.6 -> 16.0%       46.3 -> 51.2%
 *   s12 s13 s15 unchanged
 *   s16 tg     27.4 -> 24.8%       37.2 -> 40.7%; against a timeline audited
 *              from the recording, the right song up 450 -> 494 s of 790
 *   STUCK=praise, A and B on their own lists and with each of 14 services MIXed
 *   in: no switch in speech; three more switches to a foreign song, up 9, 14, 16 s
 *
 * Rejected on the same logs: counting every line's agreement from its new words
 * (the cap then closes on switches the old agreement kept inside it: A 7.3 ->
 * 10.4%); that with no cap (a foreign song switched in during a prayer under
 * STUCK=praise, up 415 s); that with the cap lifted only while 3/4 of the last
 * minute is sung (A and B worse); and a named song's pairs counted over the
 * whole half minute rather than one window (a foreign song up 1800 s in B+s03).
 *
 * Measured on 2 Oct 2026: the hook hold (hookHeld in director/songs.ts). A song
 * of AGREE_PAIRS word pairs or fewer, one phrase repeated, takes the screens
 * only while the gate hears music, on a line whose own new words carry two of
 * its pairs, and not from a song sung in the last SWITCH_AFTER_MS. HOOK=0
 * turns it off; a log says in its start row whether it ran (rules.hookHold),
 * and CHECK replays it so. Every log above, the s05/s08/s14 runs of 14 Sep, the
 * NVIDIA slices of s14 and s16, s16's whole runs and s02-s11 rebuilt from their
 * reports replay identically with it but s08, where it takes out "Every
 * Mountain Move" said over the In Every Situation medley (482 s) and in the
 * sermon (2500 s), the leader declaring it at 6:47-6:59, and a wrong switch
 * at 13:47 (14 Sep); another song up 8.5 -> 7.8% and 9.4 -> 9.0%, and nothing
 * entered later.
 *
 * Measured on 2 Oct 2026, evening: a switch's two pairs must be new to the
 * whole song up (SongMatch.novel), or one new to it beside new words carrying
 * the named song (switchesSooner's newPairs). NOVEL=0 turns it off,
 * NOVEL_ESCAPE=0 drops the new-words allowance; a log says in its start row
 * whether it ran (rules.novelSwitch). Over the 49 logs above plus 2 Oct's live
 * s12, s13 and s14 and the lead's slices, switches 126 -> 98 on the 29 logs
 * that have any: s13's How Great Is Our God at 1701 s, s14's Great Are You
 * Lord over Great Mountains (2 Oct and A-D, 14 Sep) and a We Worship You flip
 * are gone; see switchesSooner for the table and the cost.
 *
 * Measured on 3 Oct 2026: the next item's list (nextListFor in director/songs.ts).
 * A plan's items name lists of their own, and the replay used to search all of
 * them as one for the whole log; ITEM_LISTS=1 searches what the director does,
 * item by item, and drops the place at a change of list. With it, CHECK=1 on
 * 2 Oct's s16 reproduces all 302 of the app's shows. NEXT_LIST=0 turns the rule
 * off. Every log without a plan is untouched by both: the 51 above reproduce
 * their 2 Oct output. The table is in nextListFor. NEXT_MOVE=1, an entry from
 * the next list moving the run into that item with its place, changed no second
 * on either s16 run it touches; NEXT_ALL=1 is the control, every list in every
 * listless item that does not sing. And the idle clear outside a singing item
 * now counts only lines naming the song up (IDLE_OWN=0 to measure without; a
 * log's start row says rules.idleOwnSong): see the director's idle clear.
 *
 * Measured on 3 Oct 2026: a line over the entry bar that the song up holds
 * every word pair of is read again inside the song up (songUpHolds), so two
 * files of one song no longer take the screens from each other; outside an
 * item that sings, a line of the pulpit's words alone enters nothing
 * (pulpitOnly), and a song the model names is taken only while the gate heard
 * music (modelHeard). HELD=0, STOCK=0 (STOCK=all asks it in every item) and
 * MODEL_GATE=0 turn them off; a log says in its start row whether it ran them
 * (rules.heldEntry, pulpitEntry, modelGate). See each for its table.
 *
 * Measured the same day and not taken, over the same 70 logs: discounting the
 * word pairs the room had said over speech in the last five minutes, which
 * kept The Secret Place off s01's sermon (94:19, "dwelling in the secret place
 * that's where we"), lost six sung entries on the rebuilt s03-s11 and delayed
 * nine others 2-27 s, a choir the gate calls speech repeating its chorus;
 * reading "that's" as the filler it contracts changed the shows on 47 logs;
 * and opening the switch outside an item that sings wherever the gate called
 * three quarters of the last minute sung (sustainsSinging) put up I Will
 * Magnify The Lord in s01's closing songs (108:05) and three right songs on
 * s16, and with them two wrong songs and one the captions cannot place in
 * s01's closing item and a wrong one in its prayer session.
 *
 * Experiments, off unless set: ENTRY_NOVEL=1, SWITCH_NEW=<n>, PROBATION=<ms>
 * with PROBATION_MODE=clear|back, ANNOUNCE=<ms> (see RULES). TRACE=<from>-<to>
 * prints every settled line of the variant run in that stretch of the
 * recording with its match; DETAIL=1 lists each switch's pairs and where the
 * song up holds them.
 *
 *   LOG=A|B|C|T|s12|s13|s15 [SWITCH=0] [HOOK=0] [NOVEL=0] [HELD=0] [CHECK=1] [OFF=<svc>|MIX=<svc>] [STUCK=<kind>] \
 *     [EXPOSE=0] [QUIET=1] [OUT=<jsonl>] npx vite-node --config vitest.config.ts tests/asr/song-switch-replay.mjs
 *   or FOLLOW_LOG=<jsonl> FROM=<s> [SONGS_FROM=transcript] [SEGMENTS=<json>] [ORDER=forward|words]
 *     [CHECK_RULE=1] [SAID=<srt> PLAN=<plan json> [PLAN_LISTS=<names> | ITEM_LISTS=1 [NEXT_LIST=0]]] ... tests/asr/song-switch-replay.mjs <svc>
 */
import { appendFileSync, existsSync, readFileSync } from 'node:fs'
import { readTranscript } from './captions.mjs'
import { HEARD_SHARE, RUNS, heardAround, libraryOf, looksLike, referenceOf, shareHeard, slideKeys, wordsUp } from './song-truth.mjs'

const {
  PROVISIONAL_STEPS,
  SONG_ANNOUNCED,
  announcedEntry,
  SWITCH_AFTER_MS,
  SWITCH_VOICED_SHARE,
  SWITCH_VOICED_WINDOW_MS,
  SongEntry,
  SongIndex,
  fastMove,
  followsSongUp,
  hookHeld,
  lyricKeys,
  modelHeard,
  movesForward,
  newWordsAgree,
  pulpitOnly,
  shouldFollow,
  songUpHolds,
  staleReturn,
  switchesSooner
} = await import('../../src/main/services/director/songs.ts')
const { segmentSings } = await import('../../src/shared/types.ts')
const { corpusSongs } = await import('./corpus-songs.ts')

/* The director's own constants (director/index.ts). */
const MATCH_WINDOW_MS = 30_000
const KEEP_LINES = 6
const PROVISIONAL_MOVE_WORDS = 2
const SONG_STALE_MS = 45_000
const SONG_IDLE_MS = 45_000
const SINGING_MEMORY_MS = 20_000

const PRESETS = {
  A: {
    svc: 's14',
    file: `${RUNS}/old/follow-s14-gpu-0737.jsonl`,
    from: 1229,
    segments: `${RUNS}/old/suite-s14-gpu-0737.json`,
    order: 'forward',
    label: 'run A: GPU, full 74 min, old forward-only fast path'
  },
  B: {
    svc: 's14',
    file: `${RUNS}/follow-s14.jsonl`,
    from: 1229,
    // Its progress-s14.json was overwritten by run C; see the note in this file.
    segments: `${RUNS}/old/segments-s14-runB.json`,
    order: 'words',
    label: 'run B: GPU, every fix of 10 Sep, cut short at 88:49'
  },
  C: {
    svc: 's14',
    file: `${RUNS}/follow-s14-switch.jsonl`,
    from: 1229,
    segments: `${RUNS}/old/suite-s14-switch.json`,
    order: 'words',
    label: 'run C: GPU with the switch in, the whole service'
  },
  T: {
    svc: 's14',
    file: `${RUNS}/old/follow-s14-transcript-playlist.jsonl`,
    from: 1229,
    songsFrom: 'transcript',
    segments: null,
    order: 'forward',
    label: 'old machine, s14 worship set, transcript playlist'
  },
  s12: {
    svc: 's12',
    file: `${RUNS}/follow-s12.jsonl`,
    from: 0,
    songsFrom: 'transcript',
    // The old machine's report, kept before the GPU run of s12 wrote suite-s12.json.
    segments: `${RUNS}/old/suite-s12-0908.json`,
    order: 'forward',
    label: 'old machine, s12: Bible study with the long opening prayer (the Sep 8 failure service)'
  },
  s13: {
    svc: 's13',
    file: `${RUNS}/follow-s13.jsonl`,
    from: 1229,
    songsFrom: 'transcript',
    segments: `${RUNS}/suite-s13.json`,
    order: 'forward',
    label: 'old machine, s13'
  },
  s15: {
    svc: 's15',
    file: `${RUNS}/follow-s15.jsonl`,
    from: 0,
    songsFrom: 'transcript',
    segments: `${RUNS}/suite-s15.json`,
    order: 'forward',
    label: 'old machine, s15'
  }
}
const LOGKEY = process.env.FOLLOW_LOG ? 'X' : (process.env.LOG ?? 'A')
const P = process.env.FOLLOW_LOG
  ? {
      svc: process.argv[2] ?? 's14',
      file: process.env.FOLLOW_LOG,
      from: Number(process.env.FROM),
      songsFrom: process.env.SONGS_FROM,
      segments: process.env.SEGMENTS ?? null,
      order: process.env.ORDER ?? 'forward',
      label: process.env.FOLLOW_LOG
    }
  : PRESETS[LOGKEY]
if (!P || !existsSync(P.file) || !Number.isFinite(P.from)) {
  console.error(`LOG is one of ${Object.keys(PRESETS).join(', ')}, or give FOLLOW_LOG and FROM`)
  process.exit(1)
}
if (P.songsFrom) process.env.SONGS_FROM = P.songsFrom
else delete process.env.SONGS_FROM
const ORDER = process.env.ORDER ?? P.order
const QUIET = process.env.QUIET === '1'
const SWITCHING = process.env.SWITCH !== '0'
/*
 * The follower's two gate rules since the switch (director/songs.ts): while the gate hears speech a
 * settled line naming the song up needs a word pair (followsSongUp), and a whole-line entry needs the
 * gate hearing music (SongEntry.observe). On as shipped; SPOKEN=0 or WHOLE_GATE=0 turns one off, to
 * measure it. A log records which were on in its 'start' row; CHECK replays a log with its own.
 */
const RULES = {
  spoken: process.env.SPOKEN !== '0',
  wholeGate: process.env.WHOLE_GATE !== '0',
  // The switch's 15 s counted from the last line whose own new words agreed (newWordsAgree); SUNG_SWITCH=0 for any line.
  sungSwitch: process.env.SUNG_SWITCH !== '0',
  // A song of HOOK_PAIRS word pairs or fewer does not take the screens from a song still sung (hookHeld); HOOK=0 to measure it.
  hookHold: process.env.HOOK !== '0',
  // The switch's two pairs are pairs no part of the song up holds (SongMatch.novel); NOVEL=0 to measure it.
  novel: process.env.NOVEL !== '0',
  /*
   * Experiments, off unless set, and never in the run that finds the model path's shows: ENTRY_NOVEL=1 asks the
   * entry's three pairs of a song up to be novel too; SWITCH_NEW=<n> asks a switch's new words for n of the named
   * song's pairs; PROBATION=<ms> takes a switched-to song whose own new words have not agreed since back
   * (PROBATION_MODE=back) or down (clear).
   */
  entryNovel: process.env.ENTRY_NOVEL === '1',
  switchNew: Number(process.env.SWITCH_NEW ?? '0'),
  probation: Number(process.env.PROBATION ?? '0'),
  probationMode: process.env.PROBATION_MODE ?? 'clear',
  // One novel pair is enough when the line's own new words carry a pair of the named song, as shipped; NOVEL_ESCAPE=0 to measure without.
  novelEscape: process.env.NOVEL_ESCAPE !== '0',
  // A song just announced goes up over nothing on two lines of its own in a row (announcedEntry); ANNOUNCE=0 to measure it.
  announce: process.env.ANNOUNCE !== '0',
  // Under ITEM_LISTS: an item with no list that does not sing searches the next item's list too (nextListFor); NEXT_LIST=0 to measure it.
  nextList: process.env.NEXT_LIST !== '0',
  // Experiment, off unless set: an entry from the next item's list moves the run into that item, the place kept.
  nextMove: process.env.NEXT_MOVE === '1',
  // The idle clear outside a singing item counts only lines naming the song up as singing (the director's lastSongLyricAt); IDLE_OWN=0 to measure it.
  idleOwn: process.env.IDLE_OWN !== '0',
  // A line the song up holds every pair of does not take the screens from it (songUpHolds); HELD=0 to measure it.
  held: process.env.HELD !== '0',
  // A line of the pulpit's words alone does not enter a song outside an item that sings (pulpitOnly); STOCK=0 to measure it, STOCK=all everywhere.
  stock: process.env.STOCK ?? 'spoken',
  // A song the model names outside an item that sings is taken only while the gate heard music (modelHeard); MODEL_GATE=0 to measure it.
  modelGate: process.env.MODEL_GATE !== '0'
}
const STUCK = process.env.STUCK ?? null
let FORCE_LOOK = false
const lookOf = (e) => FORCE_LOOK || Boolean(e.look)

/* ------------------------------------------------------------ the inputs */

const events = []
for (const line of readFileSync(P.file, 'utf8').split('\n')) {
  if (!line.trim()) continue
  try {
    events.push({ ...JSON.parse(line), seq: events.length })
  } catch {
    /* the last line of a log still being written */
  }
}
/* The gate's one-second verdicts: the share of the switch's window called voiced, at any moment of the log. */
const soundRows = events.filter((e) => e.k === 'sound')
const voicedAt = (at) => {
  let lo = 0
  let hi = soundRows.length
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (soundRows[mid].at <= at) lo = mid + 1
    else hi = mid
  }
  let n = 0
  let v = 0
  for (let i = lo - 1; i >= 0 && at - soundRows[i].at <= SWITCH_VOICED_WINDOW_MS; i -= 1) {
    n += 1
    if (soundRows[i].voiced) v += 1
  }
  return n ? v / n : 0
}
/* The director's gateReporting: the gate gave a verdict within the last 3 s. */
const GATE_REPORTING_MS = 3_000
const reportingAt = (at) => {
  let lo = 0
  let hi = soundRows.length
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (soundRows[mid].at <= at) lo = mid + 1
    else hi = mid
  }
  return lo > 0 && at - soundRows[lo - 1].at <= GATE_REPORTING_MS
}
/* The rules the app ran when it recorded this log: its 'start' row says, and a log from before them has none. */
const startRow = events.find((e) => e.k === 'start' && e.rules)
const RECORDED_RULES = startRow
  ? {
      spoken: Boolean(startRow.rules.spokenFollow),
      wholeGate: Boolean(startRow.rules.wholeLineGate),
      sungSwitch: Boolean(startRow.rules.sungSwitch),
      hookHold: Boolean(startRow.rules.hookHold),
      novel: Boolean(startRow.rules.novelSwitch),
      announce: Boolean(startRow.rules.announcedEntry),
      held: Boolean(startRow.rules.heldEntry),
      stock: startRow.rules.pulpitEntry ? 'spoken' : '0',
      modelGate: Boolean(startRow.rules.modelGate)
    }
  : { spoken: false, wholeGate: false, sungSwitch: false, hookHold: false, novel: false, announce: false, held: false, stock: '0', modelGate: false }
Object.assign(RECORDED_RULES, {
  entryNovel: false,
  switchNew: 0,
  probation: 0,
  probationMode: 'clear',
  novelEscape: RECORDED_RULES.novel,
  nextList: Boolean(startRow?.rules.nextList),
  nextMove: false,
  idleOwn: Boolean(startRow?.rules.idleOwnSong)
})

const truthOf = (s) => JSON.parse(readFileSync(`${RUNS}/truth-${s}.json`, 'utf8'))
const truth = truthOf(P.svc)
/*
 * A service with no caption track (s16) is placed from another transcript: SAID=<srt>. And a
 * service the app ran from a plan sings from the plan's own lists: PLAN=<plan json>, with
 * PLAN_LISTS=<name,name> to keep only some of them.
 */
const said = readTranscript(process.env.SAID ?? `.cache/captions/${P.svc}.en.srt`).sort((a, b) => a.at - b.at)
const planItems = () => {
  const plan = JSON.parse(readFileSync(process.env.PLAN, 'utf8'))
  const keep = process.env.PLAN_LISTS ? process.env.PLAN_LISTS.split(',') : null
  return plan.playlists.filter((l) => !keep || keep.includes(l.name)).flatMap((l) => l.items.filter((i) => i.kind === 'song'))
}
const ownItems = process.env.PLAN ? planItems() : libraryOf(truth, P.svc)
const reference = process.env.PLAN
  ? ownItems.flatMap((i) => i.slides).map(slideKeys).filter((keys) => keys.size >= 3)
  : referenceOf(truth, P.svc)

/* Another service's songs, less every song this service sang. */
const bothWays = (a, b) => {
  if (!a.size || !b.size) return 0
  let n = 0
  for (const x of a) if (b.has(x)) n += 1
  return n / Math.max(a.size, b.size)
}
const foreignOf = (o) => {
  const ownFiles = new Set(
    [...corpusSongs(truth, P.svc).songs, ...corpusSongs(truth, P.svc, { from: 'transcript' }).songs]
      .map((s) => s.library)
      .filter(Boolean)
  )
  const sungTitles = (truth.songs ?? []).map((s) => String(s.title))
  const p = corpusSongs(truthOf(o), o, {})
  const kept = []
  const dropped = { file: 0, title: 0, words: 0 }
  let n = 0
  for (const song of p.songs) {
    n += 1
    if (song.library && ownFiles.has(song.library)) {
      dropped.file += 1
      continue
    }
    const names = song.sungAs ?? [song.name]
    if (names.some((a) => sungTitles.some((b) => looksLike(a, b) || looksLike(b, a)))) {
      dropped.title += 1
      continue
    }
    const keys = song.slides.map(slideKeys).filter((k) => k.size >= 3)
    const twin = keys.filter((k) => reference.some((r) => bothWays(k, r) >= 0.6)).length
    if (keys.length && twin / keys.length >= 0.3) {
      dropped.words += 1
      continue
    }
    kept.push({ ...song, id: `${o}-i${n}`, kind: 'song', foreign: o })
  }
  return { kept, dropped, fallback: p.fallback, total: p.songs.length }
}
const OFF = process.env.OFF ?? null
const MIX = OFF ? null : (process.env.MIX ?? null)
const foreign = OFF || MIX ? foreignOf(OFF ?? MIX) : null
const items = OFF ? foreign.kept : MIX ? [...ownItems, ...foreign.kept] : ownItems
const listLabel = OFF
  ? `off-sheet ${OFF} (${foreign.kept.length} of its ${foreign.total} songs; dropped as this service's: file ${foreign.dropped.file}, title ${foreign.dropped.title}, words ${foreign.dropped.words}${foreign.fallback ? `; ${foreign.fallback}` : ''})`
  : MIX
    ? `own ${ownItems.length} + ${foreign.kept.length} distractors from ${MIX} (of ${foreign.total}; dropped file ${foreign.dropped.file}, title ${foreign.dropped.title}, words ${foreign.dropped.words})`
    : `own (${ownItems.length} songs${P.songsFrom ? `, from the ${P.songsFrom}` : ", the church's library"})`
const isForeign = (id) => Boolean(foreign) && foreign.kept.some((i) => i.id === id)
const index = new SongIndex(items)
const ownIndex = OFF || MIX ? new SongIndex(ownItems) : index

/*
 * ITEM_LISTS=1, with PLAN: each part of the service searches the list the director gives it
 * (songsInPlay), not one list for the whole log. An item's own list when it names one; the service's
 * list otherwise, the first list an item names in the plan's order; and in an item that names none and
 * does not sing, the next item's list with it when that item sings from a list of its own
 * (`nextListFor`, NEXT_LIST=0 to measure without). A change of list drops the place, as songsInPlay does.
 * NEXT_MOVE=1 is an experiment: a song only the next item's list holds, entered, moves the run into that
 * item with its place kept.
 */
const ITEM_LISTS = process.env.ITEM_LISTS === '1' && Boolean(process.env.PLAN) && !OFF && !MIX
const planDoc = ITEM_LISTS ? JSON.parse(readFileSync(process.env.PLAN, 'utf8')) : null
const planSongs = (name) => planDoc.playlists.find((l) => l.name === name)?.items.filter((i) => i.kind === 'song') ?? []
const serviceList = ITEM_LISTS
  ? (planDoc.playlists.find((l) => planDoc.sessions.some((s) => s.playlist === l.name))?.name ?? planDoc.playlists[0]?.name)
  : null
const listIndexes = new Map()
const indexOfLists = (names) => {
  const key = names.join(' + ')
  if (!listIndexes.has(key)) {
    const seen = new Set()
    const songs = names.flatMap(planSongs).filter((i) => !seen.has(i.id) && seen.add(i.id))
    listIndexes.set(key, { key, idx: new SongIndex(songs), ids: new Set(songs.map((i) => i.id)) })
  }
  return listIndexes.get(key)
}
const planIndexOf = (name) => (planDoc ? planDoc.sessions.findIndex((s) => s.name === name) : -1)
/* The director's nextListFor: the next item's own list, for an item that names none and does not sing. */
const nextListOf = (i) => {
  const here = planDoc.sessions[i]
  const next = planDoc.sessions[i + 1]
  if (!here || !next || here.playlist || segmentSings(here.kind)) return null
  if (!segmentSings(next.kind) || !next.playlist || next.playlist === serviceList) return null
  return next.playlist
}
const listsFor = (i, rules) => {
  const here = planDoc.sessions[i]
  if (!here) return indexOfLists([serviceList])
  const own = here.playlist ?? serviceList
  // NEXT_ALL=1, a control: every list the plan holds, in every item with none of its own that does not sing.
  if (process.env.NEXT_ALL === '1' && rules === RULES && !here.playlist && !segmentSings(here.kind)) {
    return indexOfLists([own, ...planDoc.playlists.map((l) => l.name).filter((n) => n !== own)])
  }
  const next = rules.nextList ? nextListOf(i) : null
  return indexOfLists(next ? [own, next] : [own])
}

// The exact name first: "You Are Good" is also the start of "You Are Good and Your Mercy Is Forever".
const byName = (name) =>
  ownItems.find((i) => i.name.toLowerCase() === String(name).toLowerCase()) ??
  ownItems.find((i) => looksLike(i.name, name) || looksLike(name, i.name)) ??
  null
const itemOf = (id) => items.find((i) => i.id === id) ?? null
const short = (id, n = 24) => {
  const s = itemOf(id)?.name ?? String(id)
  return s.length > n ? `${s.slice(0, n - 2)}..` : s
}
/* TRACE=<from s>-<to s>: every settled line of the variant run in that stretch of the recording, with its match. */
const TRACE = process.env.TRACE ? process.env.TRACE.split('-').map(Number) : null
let tracing = false
/* DETAIL=1: the heard line's word pairs a switched-to song holds, and where the song up holds them too. */
const pairsOfKeys = (ks) => ks.slice(1).map((k, i) => `${ks[i]}>${k}`)
const slidePairs = (id) =>
  (itemOf(id)?.slides ?? []).map((s) => new Set(pairsOfKeys(lyricKeys(s.layers.map((l) => (l.kind === 'text' ? l.text : '')).join('\n')))))
const pairDetail = (heard, to, from, fromSlide) => {
  const toSlides = slidePairs(to)
  const fromSlides = slidePairs(from)
  const out = []
  for (const p of new Set(pairsOfKeys(lyricKeys(heard)))) {
    if (!toSlides.some((s) => s.has(p))) continue
    const where = fromSlides.flatMap((s, i) => (s.has(p) ? [i] : []))
    out.push(`${p}${where.length ? `[up #${where.join(',')}${where.includes(fromSlide) ? ' ON SLIDE UP' : ''}]` : ''}`)
  }
  return `pairs of the new song: ${out.join(' ') || 'none on one slide'}`
}
const rec = (at) => P.from + at / 1000
const clock = (sec) => (Number.isFinite(sec) ? `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, '0')}` : '-')

let segs =
  P.segments && existsSync(P.segments)
    ? [...(JSON.parse(readFileSync(P.segments, 'utf8')).segments ?? [])].sort((a, b) => a.at - b.at)
    : []
// With no record of the run's segments the log is one singing segment (the transcript log is the worship set).
const kindAt = (sec) => {
  let k = segs.length ? 'unknown' : 'praise'
  for (const s of segs) if (s.at <= sec) k = s.kind
  return k
}
const tsegs = [...(truth.segments ?? [])].sort((a, b) => a.at - b.at)
const truthKindAt = (sec) => {
  let k = 'unknown'
  for (const s of tsegs) if (s.at <= sec) k = s.kind
  return k
}
/* Caption words within 15 s either side: speech runs about 70-80, singing about 35. */
const firstAtOrAfter = (x) => {
  let lo = 0
  let hi = said.length
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (said[mid].at < x) lo = mid + 1
    else hi = mid
  }
  return lo
}
const wordPrefix = [0]
for (const c of said) wordPrefix.push(wordPrefix[wordPrefix.length - 1] + c.text.split(/\s+/).filter(Boolean).length)
const capWords = (t) => wordPrefix[firstAtOrAfter(t + 15.0001)] - wordPrefix[firstAtOrAfter(t - 15)]
/**
 * A non-singing part of the service: the sheet or the ground truth calls it
 * something other than singing, and the captions are as dense as speech.
 */
const spokenAt = (t) => (!segmentSings(truthKindAt(t)) || !segmentSings(kindAt(t))) && capWords(t) >= 40

/* ------------------------------------------------------------- the replay */

const entryRule = new SongEntry()

const simulate = (switching, inject, idx, rules = RULES) => {
  let recent = []
  let position = null
  let left = null
  let lastSongAt = -Infinity
  let lastLyricAt = -Infinity
  let lastAgreedAt = -Infinity
  /** The last settled line whose own new words agreed with the song up, or a song going up (the director's lastSungAt). */
  let lastSungAt = -Infinity
  let lastFinalAt = -Infinity
  let segIndex = null
  const shows = []
  /** Settled lines naming another song while the song up is inside the switch's window. */
  const context = []
  /** Every looked-at settled line with a song up unagreed SWITCH_AFTER_MS or more, by part of the service. */
  const staleLines = { spoken: 0, sung: 0 }
  const stopped = new Map()
  const stop = (why) => stopped.set(why, (stopped.get(why) ?? 0) + 1)
  let injected = 0
  /** Each paragraph's text when last settled, so a line's new words are known (onLine's votedText). */
  const settledText = new Map()
  /** Every song change by a settled line: when its own new words first agreed after it, and when it left. */
  const probes = []
  let probe = null
  let announcedAt = -Infinity
  /** The previous looked-at settled line's match, for ANNOUNCE. */
  let lastNamed = null

  const show = (e, itemId, slideIndex, path, extra = {}) => {
    const settled = path !== 'fast'
    const before = position
    if (probe && probe.itemId !== itemId && probe.leftAfter === undefined) probe.leftAfter = e.at - probe.at
    if (tracing && rec(e.at) >= TRACE[0] && rec(e.at) <= TRACE[1]) console.log(`        SHOW ${path} ${short(itemId)}#${slideIndex}`)
    if (position && (position.itemId !== itemId || position.slideIndex !== slideIndex)) {
      left = { ...position, at: e.at, settled }
    }
    position = { itemId, slideIndex }
    if (settled) lastSongAt = e.at
    shows.push({ at: e.at, seq: e.seq, itemId, slideIndex, settled, path, entered: before?.itemId !== itemId, before, ...extra })
  }
  /* `screen` false: the place goes and the slide stays up (a change of list; under ITEM_LISTS, entering a singing item). */
  const forget = (e, why, screen = true) => {
    if (probe && probe.leftAfter === undefined) probe.leftAfter = e.at - probe.at
    if (position && screen) shows.push({ at: e.at, seq: e.seq, itemId: null, slideIndex: null, settled: true, path: why, before: position })
    position = null
    left = null
  }
  /* ITEM_LISTS: the plan item the run is in when NEXT_MOVE took it there ahead of the recorded segments, and the list searched. */
  let moved = null
  let searching = null

  for (const e of events) {
    const sec = rec(e.at)
    // enterSegment drops the place.
    let si = segIndex ?? -1
    while (si + 1 < segs.length && segs[si + 1].at <= sec) si += 1
    if (segIndex === null) segIndex = si
    else if (si !== segIndex) {
      segIndex = si
      const recordedItem = planIndexOf(segs[si]?.name)
      if (moved !== null && recordedItem <= moved) {
        // The recorded run reaching the item NEXT_MOVE already entered is no move.
        if (recordedItem === moved) moved = null
      } else {
        moved = null
        // enterSegment clears the screens unless it enters a singing item with a slide up (ITEM_LISTS only, for parity).
        forget(e, 'segment', !ITEM_LISTS || !segmentSings(segs[si]?.kind))
      }
    }
    /* The item the run is in, its kind, and the list songsInPlay gives it. */
    const itemNow = moved ?? (ITEM_LISTS ? planIndexOf(segs[segIndex]?.name) : -1)
    const kindNow = moved !== null ? planDoc.sessions[moved].kind : kindAt(sec)
    if (ITEM_LISTS) {
      const lists = listsFor(itemNow, rules)
      if (lists !== searching) {
        if (searching !== null) forget(e, 'list', false)
        searching = lists
      }
      idx = lists.idx
    }
    // shouldLookForSongs: a singing item always looks; the log's own flag otherwise.
    const look = lookOf(e) || (moved !== null && segmentSings(kindNow))
    /* NEXT_MOVE: a song only the next item's list holds, entered, takes the run into that item with its place. */
    const entersNext = (itemId) => {
      if (!ITEM_LISTS || !rules.nextMove || itemNow < 0) return
      const next = nextListOf(itemNow)
      const own = planDoc.sessions[itemNow].playlist ?? serviceList
      if (!next || planSongs(own).some((i) => i.id === itemId) || !planSongs(next).some((i) => i.id === itemId)) return
      moved = itemNow + 1
      searching = listsFor(moved, rules)
      idx = searching.idx
    }

    if (e.k === 'show') {
      // The model path's answer, as recorded, where the app would still take it.
      if (!e.settled || !inject.has(e.seq)) continue
      const item = byName(e.name)
      if (!item) continue
      const ask = lastFinalAt
      if (position && (position.itemId === item.id || ask - lastAgreedAt <= SONG_STALE_MS)) continue
      // modelHeard: outside an item that sings, the answer is taken only while the gate heard music when it was asked.
      if (rules.modelGate && !modelHeard(reportingAt(ask), voicedAt(ask), segmentSings(kindAt(rec(ask))))) {
        stop('model: asked over speech')
        continue
      }
      injected += 1
      show(e, item.id, e.slide, 'model')
      entersNext(item.id)
      lastAgreedAt = ask
      lastSungAt = ask
      continue
    }
    if (e.k !== 'line') continue

    if (e.final) {
      /* onLine for a settled line: recentHeard, the match, lastLyricAt, takeSongLine, the idle clear. */
      lastFinalAt = e.at
      recent = [...recent.filter((l) => l.id !== e.id), { id: e.id, at: e.at, text: e.text }]
        .filter((l) => e.at - l.at < MATCH_WINDOW_MS)
        .slice(-KEEP_LINES)
      const heardText = recent.map((l) => l.text).join(' ')
      const before = settledText.get(e.id) ?? ''
      const newWords = e.text.startsWith(before) ? e.text.slice(before.length) : e.text
      settledText.set(e.id, e.text)
      let m = look ? idx.match(heardText, position) : null
      if (m && shouldFollow(m, m.itemId === position?.itemId, true) && (!rules.idleOwn || m.itemId === position?.itemId)) lastLyricAt = e.at
      if (rules.announce && SONG_ANNOUNCED.test(newWords)) announcedAt = e.at
      const named = lastNamed
      if (look) lastNamed = m ? { itemId: m.itemId, pairs: m.pairs, good: shouldFollow(m, false, e.sing) } : null
      const staleMs = position ? e.at - lastAgreedAt : Infinity
      const voiced = voicedAt(e.at)
      if (tracing && sec >= TRACE[0] && sec <= TRACE[1]) {
        console.log(
          `  TRACE ${clock(sec)} up ${position ? `${short(position.itemId, 18)}#${position.slideIndex}` : '-'} sung ${((e.at - lastSungAt) / 1000).toFixed(0)} agreed ${(staleMs / 1000).toFixed(0)} voiced ${voiced.toFixed(2)} sing ${e.sing ? 1 : 0} kind ${kindNow}${ITEM_LISTS ? ` list ${searching.key}` : ''} new ${JSON.stringify(newWords)}` +
            (m ? `\n        match ${short(m.itemId, 22)}#${m.slideIndex} p${m.pairs} f${m.fresh} n${m.novel} s${m.stock} c${m.cover.toFixed(2)} h${m.hits} ${m.confidence}/${m.margin} good ${shouldFollow(m, m.itemId === position?.itemId, e.sing)} newPairs ${idx.pairsInSong(newWords, m.itemId)}` : '\n        match none')
        )
      }
      if (look && position && staleMs >= SWITCH_AFTER_MS) {
        const part = spokenAt(sec) ? 'spoken' : 'sung'
        staleLines[part] += 1
        // Whether the gate would have kept it out: the 20 s singing memory, and the voiced share.
        if (e.sing) staleLines[`${part}Sing`] = (staleLines[`${part}Sing`] ?? 0) + 1
        if (voiced >= SWITCH_VOICED_SHARE) staleLines[`${part}Voiced`] = (staleLines[`${part}Voiced`] ?? 0) + 1
      }
      // takeSongLine: a line over the entry bar that the song up holds every word pair of is read inside the song up (songUpHolds).
      if (rules.held && m && songUpHolds(m, position?.itemId ?? null)) {
        const reporting = reportingAt(e.at)
        const hook = rules.hookHold && hookHeld(idx.pairCount(m.itemId), e.at - lastSungAt, idx.pairsInSong(newWords, m.itemId), reporting ? voiced : undefined)
        const fresh = rules.entryNovel ? Math.min(m.fresh, m.novel) : m.fresh
        if (!hook && entryRule.observe(m.itemId, e.at, shouldFollow(m, false, e.sing), fresh, m.cover, m.hits, rules.wholeGate && reporting ? voiced : undefined)) {
          m = idx.match(heardText, position, position.itemId)
        }
      }
      if (m) {
        const same = m.itemId === position?.itemId
        const good = shouldFollow(m, same, e.sing)
        const reporting = reportingAt(e.at)
        if (same) {
          // followsSongUp: while the gate hears speech, only word order moves the song up or agrees with it.
          if (good && rules.spoken && !followsSongUp(m, reporting, voiced)) stop('spoken: no word pair')
          else if (good) {
            if (newWordsAgree(idx.match(newWords, position), position.itemId)) {
              lastSungAt = e.at
              if (probe && probe.itemId === position.itemId && probe.agreedAfter === undefined) probe.agreedAfter = e.at - probe.at
            }
            if (ORDER === 'words' && staleReturn(left, m, e.at)) lastAgreedAt = e.at
            else {
              show(e, m.itemId, m.slideIndex, 'settled')
              lastAgreedAt = e.at
            }
          }
        } else if (
          rules.hookHold &&
          hookHeld(
            idx.pairCount(m.itemId),
            position ? e.at - lastSungAt : Infinity,
            idx.pairsInSong(newWords, m.itemId),
            reporting ? voiced : undefined
          )
        ) {
          // takeSongLine: a song that is one short phrase goes up only while sung, over nothing still sung.
          stop('hook: held')
        } else if (
          rules.stock !== '0' &&
          pulpitOnly(m) &&
          (rules.stock === 'all' || !segmentSings(kindNow)) &&
          entryRule.observe(m.itemId, e.at, good, rules.entryNovel && position ? Math.min(m.fresh, m.novel) : m.fresh, m.cover, m.hits, rules.wholeGate && reporting ? voiced : undefined)
        ) {
          // takeSongLine: the pulpit's words alone do not put a song up outside an item that sings.
          stop('entry: pulpit words alone')
        } else if (
          entryRule.observe(
            m.itemId,
            e.at,
            good,
            rules.entryNovel && position ? Math.min(m.fresh, m.novel) : m.fresh,
            m.cover,
            m.hits,
            rules.wholeGate && reporting ? voiced : undefined
          )
        ) {
          const was = { position, lastAgreedAt, lastSungAt }
          show(e, m.itemId, m.slideIndex, 'settled', { m, staleMs })
          entersNext(m.itemId)
          lastAgreedAt = e.at
          lastSungAt = e.at
          probe = { itemId: m.itemId, at: e.at, path: 'settled', was, over: was.position?.itemId ?? null }
          probes.push(probe)
        } else if (rules.announce && announcedEntry(e.at - announcedAt, Boolean(position), m, good, named, reporting ? voiced : undefined)) {
          show(e, m.itemId, m.slideIndex, 'announce', { m, staleMs })
          entersNext(m.itemId)
          lastAgreedAt = e.at
          lastSungAt = e.at
          probe = { itemId: m.itemId, at: e.at, path: 'announce', was: { position: null, lastAgreedAt, lastSungAt }, over: null }
          probes.push(probe)
        } else if (switching) {
          // takeSongLine: a switch, never an entry.
          const inWindow = Boolean(position) && staleMs >= SWITCH_AFTER_MS && staleMs < SONG_STALE_MS
          const sinceSung = rules.sungSwitch ? e.at - lastSungAt : staleMs
          const pass =
            Boolean(position) &&
            switchesSooner(
              rules.novel ? m : { ...m, novel: m.fresh },
              good,
              sinceSung,
              staleMs,
              SONG_STALE_MS,
              segmentSings(kindNow),
              voiced,
              rules.novel && rules.novelEscape ? idx.pairsInSong(newWords, m.itemId) : 0
            ) &&
            (!rules.switchNew || idx.pairsInSong(newWords, m.itemId) >= rules.switchNew)
          const feats = { sing: Boolean(e.sing), voiced, logged: typeof e.voiced === 'number' ? e.voiced : null }
          if (inWindow) context.push({ at: e.at, m, pass, spoken: spokenAt(sec), over: position.itemId, staleMs, ...feats })
          if (pass) {
            const was = { position, lastAgreedAt, lastSungAt }
            show(e, m.itemId, m.slideIndex, 'switch', { m, staleMs, ...feats, heard: heardText, newWords, newPairs: idx.pairsInSong(newWords, m.itemId) })
            lastAgreedAt = e.at
            lastSungAt = e.at
            probe = { itemId: m.itemId, at: e.at, path: 'switch', was, over: was.position?.itemId ?? null }
            probes.push(probe)
          } else {
            stop(
              !position
                ? 'switch: nothing up'
                : staleMs < SWITCH_AFTER_MS
                  ? 'switch: the song up agreed with lately'
                  : staleMs >= SONG_STALE_MS
                    ? "switch: the song up gone 45 s, the model path's"
                    : 'switch: under its bar'
            )
          }
        }
      }
      // PROBATION: a song the switch put up whose own new words have not agreed since is taken back, or down.
      if (
        rules.probation &&
        probe &&
        probe.path === 'switch' &&
        position?.itemId === probe.itemId &&
        probe.agreedAfter === undefined &&
        probe.leftAfter === undefined &&
        e.at - probe.at >= rules.probation
      ) {
        probe.reverted = e.at - probe.at
        const was = probe.was
        if (rules.probationMode === 'back' && was.position) {
          show(e, was.position.itemId, was.position.slideIndex, 'revert')
          lastAgreedAt = was.lastAgreedAt
          lastSungAt = was.lastSungAt
        } else forget(e, 'probation')
        probe = null
      }
      if (position) {
        // roomIsSinging, with the run's own segment kind.
        const stillSinging = segmentSings(kindNow) || Math.min(e.at - lastSongAt, e.at - lastLyricAt) < SINGING_MEMORY_MS
        if (!stillSinging && e.at - lastSongAt > SONG_IDLE_MS) forget(e, 'idle')
      }
      continue
    }

    /* followProvisional, as the log was recorded under. */
    if (!position) {
      stop('fast: no song up')
      continue
    }
    if (!look || !e.sing) {
      stop('fast: not looking, or no singing heard')
      continue
    }
    const heard = [...recent.filter((l) => l.id !== e.id).map((l) => l.text), e.text].join(' ')
    const m = idx.match(heard, position)
    if (!m) {
      stop('fast: matched nothing')
      continue
    }
    if (m.itemId !== position.itemId) {
      stop('fast: matched another song')
      continue
    }
    if (m.slideIndex === position.slideIndex) {
      stop('fast: the slide already up')
      continue
    }
    if (m.hits < PROVISIONAL_MOVE_WORDS) {
      stop('fast: under 2 of the words')
      continue
    }
    if (ORDER === 'words') {
      const there = idx.pairsOnSlide(heard, m.itemId, m.slideIndex)
      const here = idx.pairsOnSlide(heard, position.itemId, position.slideIndex)
      if (!fastMove(position, m, left, e.at, there, here)) {
        stop('fast: order and words do not decide')
        continue
      }
    } else if (!movesForward(position, m, PROVISIONAL_STEPS)) {
      stop('fast: not one slide forward')
      continue
    }
    if (!shouldFollow(m, true, true)) {
      stop('fast: too weak')
      continue
    }
    show(e, m.itemId, m.slideIndex, 'fast')
  }
  return { shows, stopped, injected, context, staleLines, probes }
}

/* ------------------------------------------------------- is it the app */

const recorded = events.filter((e) => e.k === 'show')
const pairUp = (rec_, mine) => {
  const used = new Set()
  const pairs = []
  const unmatched = []
  for (const r of rec_) {
    const id = byName(r.name)?.id
    const hit = mine.findIndex((m, i) => !used.has(i) && m.itemId === id && m.slideIndex === r.slide && Math.abs(m.at - r.at) <= 250)
    if (hit >= 0) {
      used.add(hit)
      pairs.push([r, mine[hit]])
    } else unmatched.push(r)
  }
  return { n: pairs.length, pairs, unmatched, extra: mine.filter((_, i) => !used.has(i)) }
}
/* Whether the app recorded this log with the switch in it. */
const recordedSwitches = recorded.filter((r) => r.why === 'switch')
const RECORDED_SWITCHING = process.env.CHECK_RULE === '1' || recordedSwitches.length > 0
// The settled shows the recompute cannot explain are the model path's; always found on the run's own list.
const pass0 = simulate(RECORDED_SWITCHING, new Set(), ownIndex, RECORDED_RULES)
const inject = OFF
  ? new Set()
  : new Set(
      pairUp(
        recorded.filter((r) => r.settled),
        pass0.shows.filter((s) => s.settled && s.itemId !== null)
      ).unmatched.map((r) => r.seq)
    )
if (STUCK) {
  segs = [{ at: 0, kind: STUCK }]
  FORCE_LOOK = segmentSings(STUCK)
  console.log(`   STUCK: the sheet held at ${STUCK} for the whole log (model answers found in the real world); every line looked at: ${FORCE_LOOK}`)
}
const base = simulate(false, inject, index)
tracing = Boolean(TRACE)
const variant = SWITCHING ? simulate(true, inject, index) : base
tracing = false
// SHOWS=<file>: what the screens showed under the variant, on the recording's clock, for scorers of our own.
if (process.env.SHOWS) {
  const { writeFileSync } = await import('node:fs')
  writeFileSync(process.env.SHOWS, JSON.stringify(variant.shows.map((x) => ({ t: rec(x.at), name: x.itemId === null ? '' : (itemOf(x.itemId)?.name ?? ''), path: x.path }))))
}

const out = { log: LOGKEY, list: OFF ? `off:${OFF}` : MIX ? `mix:${MIX}` : 'own', stuck: STUCK, switching: SWITCHING }

/* -------------------------------------------------------------- the score */

const liveAtOf = (shows) => (when) => {
  let seen = null
  for (const s of shows) {
    if (rec(s.at) <= when) seen = s
    else break
  }
  return seen && seen.itemId !== null ? seen : null
}
const logStart = rec(events[0].at)
const until = rec(events[events.length - 1].at)

const heardCache = new Map()
const heardAt = (t) => {
  const k = Math.round(t)
  if (!heardCache.has(k)) heardCache.set(k, heardAround(said, k))
  return heardCache.get(k)
}
const keysOf = new Map(items.map((i) => [i.id, i.slides.map(slideKeys)]))
const placesIds = (ids, t) => {
  const h = heardAt(t)
  return h.size >= 3 && ids.some((id) => (keysOf.get(id) ?? []).some((k) => k.size >= 3 && shareHeard(k, h) >= HEARD_SHARE))
}
const placedAny = (t) => {
  const h = heardAt(t)
  return h.size >= 3 && reference.some((k) => shareHeard(k, h) >= HEARD_SHARE)
}

/* Presentations that are the same song filed twice, word for word. */
const twinShare = (a, b) => {
  const mine = (keysOf.get(a) ?? []).filter((k) => k.size >= 3)
  if (!mine.length) return 0
  return mine.filter((k) => (keysOf.get(b) ?? []).some((o) => bothWays(k, o) >= 0.6)).length / mine.length
}
const group = new Map(items.map((i) => [i.id, new Set([i.id])]))
for (const a of items) {
  for (const b of items) {
    if (a.id < b.id && Math.max(twinShare(a.id, b.id), twinShare(b.id, a.id)) >= 0.5) {
      const merged = new Set([...group.get(a.id), ...group.get(b.id)])
      for (const id of merged) group.set(id, merged)
    }
  }
}
const sameSong = (x, y) => x === y || Boolean(group.get(x)?.has(y))

/* When the room began singing the song an entry put up. */
const onsetOf = (ids, t, floor) => {
  let near = null
  for (let d = 0; d <= 12 && near === null; d += 1) {
    if (placesIds(ids, t - d)) near = t - d
    else if (placesIds(ids, t + d)) near = t + d
  }
  if (near === null) return null
  let earliest = near
  for (let u = near - 1; u > floor && near - u < 900; u -= 1) {
    if (placesIds(ids, u)) earliest = u
    else if (earliest - u > 10) break
  }
  for (const c of said.filter((x) => x.at >= earliest - 6 && x.at <= earliest + 6)) {
    const fwd = new Set(
      lyricKeys(
        said
          .filter((x) => x.at >= c.at && x.at <= c.at + 6)
          .map((x) => x.text)
          .join(' ')
      )
    )
    if (ids.some((id) => (keysOf.get(id) ?? []).some((k) => k.size >= 3 && shareHeard(k, fwd) >= HEARD_SHARE))) return c.at
  }
  return earliest
}

const pct = (xs, p) => {
  const s = [...xs].sort((a, b) => a - b)
  return s.length ? s[Math.min(s.length - 1, Math.max(0, Math.ceil(p * s.length) - 1))] : NaN
}
const f1 = (x) => (Number.isFinite(x) ? x.toFixed(1) : '-')

const judge = (itemId, t) => {
  if (isForeign(itemId)) return 'FALSE: not on this service'
  const near = [t - 6, t, t + 6]
  if (near.some((w) => placesIds([...group.get(itemId)], w))) return 'right'
  if (near.some((w) => placedAny(w))) return 'other song placed'
  return 'nothing placed'
}

const entriesOf = (shows) => {
  const found = []
  let prevItem = null
  let cleared = null
  let floor = -Infinity
  for (const s of shows) {
    if (s.itemId === null) {
      cleared = prevItem
      prevItem = null
      continue
    }
    if (!(prevItem !== null && sameSong(prevItem, s.itemId))) {
      const t = rec(s.at)
      const reentry = prevItem === null && cleared !== null && sameSong(cleared, s.itemId)
      const onset = reentry ? null : onsetOf([...group.get(s.itemId)], t, floor)
      found.push({
        s,
        t,
        over: prevItem,
        reentry,
        verdict: judge(s.itemId, t),
        spoken: spokenAt(t),
        kind: kindAt(t),
        tkind: truthKindAt(t),
        words: capWords(t),
        onset,
        lat: onset !== null && onset >= logStart + 6 ? t - onset : null,
        clipped: onset !== null && onset < logStart + 6
      })
      if (!reentry) floor = t
    }
    prevItem = s.itemId
    cleared = null
  }
  return found
}

const score = (run) => {
  const { shows } = run
  const liveAt = liveAtOf(shows)
  const real = shows.filter((s) => s.itemId !== null)
  const vis = []
  for (const s of shows) {
    const last = vis[vis.length - 1]
    if (last && last.itemId === s.itemId && last.slideIndex === s.slideIndex) continue
    vis.push(s)
  }
  let backSoon = 0
  let quick = 0
  for (let i = 1; i < vis.length; i += 1) {
    const gap = vis[i].at - vis[i - 1].at
    if (i >= 2 && vis[i].itemId === vis[i - 2].itemId && vis[i].slideIndex === vis[i - 2].slideIndex && gap < 5000) backSoon += 1
    if (gap < 3000) quick += 1
  }
  const judged = wordsUp(
    said,
    reference,
    items,
    (when) => {
      const up = liveAt(when)
      return up && { itemId: up.itemId, slide: up.slideIndex }
    },
    logStart,
    until
  )
  // Seconds with a foreign song, or any song, on the screens in a spoken part.
  let spokenUp = 0
  let foreignUp = 0
  for (let when = Math.ceil(logStart); when <= until; when += 1) {
    const up = liveAt(when)
    if (!up) continue
    if (isForeign(up.itemId)) foreignUp += 1
    if (spokenAt(when)) spokenUp += 1
  }
  return {
    slides: real.length,
    unsettled: real.filter((s) => s.path === 'fast').length,
    visible: vis.filter((s) => s.itemId !== null).length,
    backSoon,
    quick,
    words: judged.placed ? (judged.words / judged.placed) * 100 : NaN,
    song: judged.placed ? (judged.song / judged.placed) * 100 : NaN,
    blank: judged.placed ? (judged.blank / judged.placed) * 100 : NaN,
    // A song up that is not the one the captions place, as a share of placed moments.
    wrongUp: judged.placed ? ((judged.placed - judged.song - judged.blank) / judged.placed) * 100 : NaN,
    placed: judged.placed,
    spokenUp,
    foreignUp,
    entries: entriesOf(shows)
  }
}

console.log(
  `== ${LOGKEY}  ${P.label}\n   ${P.file}  from ${P.from}  covers ${clock(logStart)}-${clock(until)}  fast path ${ORDER}  playlist ${listLabel}\n` +
    `   segments ${segs.length ? segs.map((s) => `${clock(s.at)} ${s.kind}`).join(', ') : 'none recorded: all taken as singing'}` +
    `${RECORDED_SWITCHING ? `\n   recorded with the switch (${recordedSwitches.length} of its shows were switches): the model path's shows are found with it on` : ''}` +
    `${ITEM_LISTS ? `\n   each item's own list (the service's: ${serviceList}); the next item's list in an item with none: ${RULES.nextList ? 'on' : 'off'}${RULES.nextMove ? ', and an entry from it moves the run there' : ''}` : ''}` +
    `\n   gate rules: same-song bar in speech ${RULES.spoken ? 'on' : 'off'}, whole-line gate ${RULES.wholeGate ? 'on' : 'off'}, hook hold ${RULES.hookHold ? 'on' : 'off'}; ` +
    `the log was recorded with ${startRow ? `the bar ${RECORDED_RULES.spoken ? 'on' : 'off'} and the gate ${RECORDED_RULES.wholeGate ? 'on' : 'off'}` : 'neither (it has no start row)'}`
)

if (process.env.CHECK === '1' && !OFF && !MIX && !STUCK) {
  // The app as it recorded this log: its switch, and its gate rules.
  const checked = simulate(RECORDED_SWITCHING, inject, index, RECORDED_RULES)
  const prov = pairUp(
    recorded.filter((r) => !r.settled),
    checked.shows.filter((s) => s.path === 'fast')
  )
  const sett = pairUp(
    recorded.filter((r) => r.settled),
    checked.shows.filter((s) => s.settled && s.itemId !== null)
  )
  const flagged = [...prov.pairs, ...sett.pairs].filter(([r]) => typeof r.entered === 'boolean')
  const flagBad = flagged.filter(([r, m]) => r.entered !== m.entered)
  console.log(
    `check, ${RECORDED_SWITCHING ? 'with' : 'without'} the switch: unsettled moves app ${recorded.filter((r) => !r.settled).length}, recomputed ${checked.shows.filter((s) => s.path === 'fast').length}, same move same moment ${prov.n}; ` +
      `settled shows app ${recorded.filter((r) => r.settled).length}, recomputed ${checked.shows.filter((s) => s.settled && s.itemId !== null).length} ` +
      `(${inject.size} model-path shows injected as recorded, ${checked.injected} taken), same ${sett.n}; made and not recorded ${sett.extra.length}` +
      (flagged.length ? `; the app's entered flag agrees on ${flagged.length - flagBad.length} of ${flagged.length} paired shows` : '') +
      `; ${f1(((prov.n + sett.n) / Math.max(1, recorded.length)) * 100)}% of the app's ${recorded.length} shows reproduced`
  )
  out.check = {
    shows: recorded.length,
    same: prov.n + sett.n,
    fastApp: recorded.filter((r) => !r.settled).length,
    fastSame: prov.n,
    fastMade: checked.shows.filter((s) => s.path === 'fast').length,
    settledApp: recorded.filter((r) => r.settled).length,
    settledSame: sett.n,
    settledMade: checked.shows.filter((s) => s.settled && s.itemId !== null).length,
    injected: inject.size,
    taken: checked.injected,
    entered: flagged.length ? `${flagged.length - flagBad.length}/${flagged.length}` : null
  }
  if (sett.extra.length) {
    console.log(`  made, not recorded: ${sett.extra.slice(0, 12).map((s) => `${clock(rec(s.at))} ${short(s.itemId, 16)}#${s.slideIndex}`).join(', ')}${sett.extra.length > 12 ? ' ...' : ''}`)
  }
  if (sett.unmatched.length) {
    console.log(`  recorded, not made (model path): ${sett.unmatched.slice(0, 12).map((r) => `${clock(rec(r.at))} ${r.name.slice(0, 16)}#${r.slide}`).join(', ')}${sett.unmatched.length > 12 ? ' ...' : ''}`)
  }
  if (prov.unmatched.length || prov.extra.length) {
    console.log(`  unsettled moves recorded, not made ${prov.unmatched.length}; made, not recorded ${prov.extra.length}`)
  }
  if (flagBad.length) console.log(`  entered flag differs at ${flagBad.slice(0, 8).map(([r]) => clock(rec(r.at))).join(', ')}`)
  if (RECORDED_SWITCHING) {
    const sw = pairUp(recordedSwitches, checked.shows.filter((s) => s.path === 'switch'))
    const gaps = sw.pairs.filter(([, s]) => s.logged !== null).map(([, s]) => Math.abs(s.logged - s.voiced))
    console.log(
      `  switches: the app made ${recordedSwitches.length}, the replay ${checked.shows.filter((s) => s.path === 'switch').length}, the same ${sw.n}` +
        `${sw.unmatched.length ? ` (not made: ${sw.unmatched.map((r) => `${clock(rec(r.at))} ${r.name.slice(0, 16)}#${r.slide}`).join(', ')})` : ''}` +
        `; logged voiced share against the replay's: largest gap ${gaps.length ? Math.max(...gaps).toFixed(2) : '-'} over ${gaps.length}`
    )
    out.check.switches = { app: recordedSwitches.length, same: sw.n, voicedGap: gaps.length ? Math.max(...gaps) : null }
  }
}

const b = score(base)
const v = SWITCHING ? score(variant) : b

const lines = events.filter((e) => e.k === 'line')
const mins = (events[events.length - 1].at - events[0].at) / 60000
console.log(
  `   lines a minute: settled ${f1(lines.filter((e) => e.final).length / mins)}, unsettled ${f1(lines.filter((e) => !e.final).length / mins)}; ` +
    `settled lines looked at in spoken parts ${lines.filter((e) => e.final && lookOf(e) && spokenAt(rec(e.at))).length}, in sung parts ${lines.filter((e) => e.final && lookOf(e) && !spokenAt(rec(e.at))).length}`
)

/* Second by second where the captions place a song: what the screens showed without the switch, and with it. */
if (SWITCHING) {
  const bl = liveAtOf(base.shows)
  const vl = liveAtOf(variant.shows)
  const cls = (liveAt, when) => {
    const up = liveAt(when)
    if (!up) return 'blank'
    const h = heardAt(when)
    return (keysOf.get(up.itemId) ?? []).some((k) => shareHeard(k, h) >= HEARD_SHARE) ? 'song' : 'other'
  }
  const tr = new Map()
  const worse = []
  for (let when = Math.ceil(logStart); when <= until; when += 1) {
    if (!placedAny(when)) continue
    const k = `${cls(bl, when)}->${cls(vl, when)}`
    tr.set(k, (tr.get(k) ?? 0) + 1)
    if (k === 'song->other' || k === 'blank->other') worse.push({ when, k, up: vl(when)?.itemId })
  }
  const runs = []
  for (const w of worse) {
    const last = runs[runs.length - 1]
    if (last && w.when - last.to <= 3 && last.k === w.k) last.to = w.when
    else runs.push({ from: w.when, to: w.when, k: w.k, up: w.up })
  }
  console.log(`   seconds the captions place a song, without -> with the switch: ${[...tr.entries()].sort().map(([k, n]) => `${k} ${n}`).join(', ')}`)
  console.log(`   stretches the switch made worse (the song, or blank, -> another song): ${runs.map((r) => `${clock(r.from)}-${clock(r.to)} ${r.k} ${short(r.up, 18)}`).join('; ') || 'none'}`)
  out.madeWorse = runs.map((r) => ({ from: r.from, to: r.to, k: r.k, song: itemOf(r.up)?.name ?? r.up }))
}

const latOf = (sc) => sc.entries.filter((x) => x.lat !== null).map((x) => x.lat)
const describe = (label, sc) => {
  const by = (p) => sc.entries.filter((x) => x.s.path === p).length
  const tally = (xs) => {
    const m = new Map()
    for (const x of xs) m.set(x.verdict, (m.get(x.verdict) ?? 0) + 1)
    return [...m.entries()].map(([k, n]) => `${n} ${k}`).join(', ') || 'none'
  }
  const lat = latOf(sc)
  console.log(
    `${label}\n` +
      `  slides shown ${sc.slides} (${sc.unsettled} on unsettled text); visible changes ${sc.visible}, back to the one before inside 5 s ${sc.backSoon}, inside 3 s ${sc.quick}\n` +
      `  words on the screens ${f1(sc.words)}% of ${sc.placed} moments the captions place a song (that song up ${f1(sc.song)}%, blank ${f1(sc.blank)}%, ANOTHER SONG UP ${f1(sc.wrongUp)}%); ` +
      `seconds a song was up in a spoken part ${sc.spokenUp}${foreign ? `, a foreign song up ${sc.foreignUp} s` : ''}\n` +
      `  song entries ${sc.entries.length}: settled bar ${by('settled')}, the switch ${by('switch')}, model ${by('model')}, re-entries ${sc.entries.filter((x) => x.reentry).length}; ` +
      `by the captions: ${tally(sc.entries)}\n` +
      `  caption onset to song up: median ${f1(pct(lat, 0.5))} s, p90 ${f1(pct(lat, 0.9))} s over ${lat.length} [${[...lat].sort((a, c) => a - c).map((x) => x.toFixed(0)).join(' ')}]`
  )
}
describe('  without the switch', b)
if (SWITCHING) describe('  with the switch', v)

/* Per song change: the entries without the switch that have an onset, and when the switch put the same song up. */
const perEntry = []
if (SWITCHING) {
  const bl = b.entries.filter((x) => !x.reentry)
  // Re-entries too: a song the switch entered, lost to a clear, and entered again is still its entry.
  const vl = v.entries
  const used = new Set()
  for (let i = 0; i < bl.length; i += 1) {
    const x = bl[i]
    // No further back than the previous entry, nor two minutes before this one's onset.
    const lo = Math.max(i > 0 ? bl[i - 1].t - 1 : -Infinity, (x.onset ?? x.t) - 120)
    const j = vl.findIndex((y, k) => !used.has(k) && sameSong(y.s.itemId, x.s.itemId) && y.t > lo && y.t <= x.t + 10)
    const y = j >= 0 ? vl[j] : null
    if (j >= 0) used.add(j)
    perEntry.push({ x, y })
  }
  if (!QUIET) {
    console.log('  per song change (without -> with the switch; seconds after the caption onset):')
    for (const { x, y } of perEntry) {
      const bl_ = x.onset !== null && !x.clipped ? x.t - x.onset : null
      const vl_ = y && x.onset !== null && !x.clipped ? y.t - x.onset : null
      console.log(
        `    ${clock(x.t)} ${short(x.s.itemId).padEnd(24)} onset ${x.onset === null ? '-    ' : clock(x.onset)}${x.clipped ? '(before the log)' : ''} ` +
          `without ${bl_ === null ? '-' : bl_.toFixed(1)} (${x.s.path}) -> with ${y ? `${vl_ === null ? clock(y.t) : vl_.toFixed(1)} (${y.s.path}${y.s.path === 'switch' ? ` f${y.s.m.fresh} p${y.s.m.pairs} c${y.s.m.cover.toFixed(2)} ${y.s.m.confidence}/${y.s.m.margin}, song up unagreed ${f1(y.s.staleMs / 1000)} s` : ''})` : 'not entered'}` +
          `${bl_ !== null && vl_ !== null ? `  gain ${(bl_ - vl_).toFixed(1)} s` : ''}`
      )
    }
  }
  const gains = perEntry.filter(({ x, y }) => y && x.lat !== null).map(({ x, y }) => x.t - y.t)
  console.log(
    `  gain per song change with an onset: median ${f1(pct(gains, 0.5))} s, p90 ${f1(pct(gains, 0.9))} s over ${gains.length}; sooner ${gains.filter((g) => g > 0.5).length}, later ${gains.filter((g) => g < -0.5).length}; ` +
      `entries without the switch it never made ${perEntry.filter(({ y }) => !y).length}`
  )
  out.gains = gains
}

/* Every entry that is not plainly right, and every entry the switch made: what went up, over what, where, why. */
const listWrong = (label, sc) => {
  const bad = sc.entries.filter((x) => x.verdict !== 'right' || x.spoken || x.s.path === 'switch')
  console.log(`  ${label}: entries by the switch, or not right, or in a spoken part: ${bad.length}`)
  for (const x of bad) {
    const m = x.s.m
    console.log(
      `    ${clock(x.t)} ${x.s.path.padEnd(8)} ${short(x.s.itemId).padEnd(24)} #${String(x.s.slideIndex).padEnd(2)} over ${x.over ? short(x.over, 18) : x.reentry ? 'nothing (re-entry)' : 'nothing'}  ` +
        `-> ${x.verdict}; sheet ${x.kind}, truth ${x.tkind}, caption words/30 s ${x.words}${x.spoken ? ' SPOKEN PART' : ''}` +
        (m ? `; f${m.fresh} p${m.pairs} c${m.cover.toFixed(2)} h${m.hits} ${m.confidence}/${m.margin}` : '') +
        (x.s.staleMs !== undefined && Number.isFinite(x.s.staleMs) ? `, song up unagreed ${f1(x.s.staleMs / 1000)} s` : '')
    )
  }
}
if (!QUIET) {
  if (!SWITCHING || foreign) listWrong('without the switch', b)
  if (SWITCHING) listWrong('with the switch', v)
}

/* The switch's context in the replay: settled lines with a song up gone quiet, and what the switch said. */
if (SWITCHING) {
  const cx = variant.context
  const sp = cx.filter((c) => c.spoken)
  const passSp = sp.filter((c) => c.pass)
  console.log(
    `  the switch's context: looked-at settled lines with a song up unagreed ${SWITCH_AFTER_MS / 1000} s or more: spoken parts ${variant.staleLines.spoken}, sung parts ${variant.staleLines.sung}; ` +
      `naming another song inside its window: spoken ${sp.length} (switched ${passSp.length}), sung ${cx.length - sp.length} (switched ${cx.filter((c) => !c.spoken && c.pass).length})`
  )
  for (const c of passSp) {
    console.log(
      `    spoken: ${clock(rec(c.at))} ${short(c.m.itemId)} over ${c.over ? short(c.over, 18) : 'nothing'} f${c.m.fresh} c${c.m.cover.toFixed(2)} ${c.m.confidence}/${c.m.margin} sing ${c.sing ? 1 : 0} voiced ${c.voiced.toFixed(2)}`
    )
  }
  const sl = variant.staleLines
  const spokenAll = events.filter((e) => e.k === 'line' && e.final && lookOf(e) && spokenAt(rec(e.at)))
  const gate = {
    spokenLines: spokenAll.length,
    flagOpen: spokenAll.filter((e) => e.sing).length,
    voicedEnough: spokenAll.filter((e) => voicedAt(e.at) >= SWITCH_VOICED_SHARE).length,
    staleSpoken: sl.spoken,
    staleSpokenFlag: sl.spokenSing ?? 0,
    staleSpokenVoiced: sl.spokenVoiced ?? 0
  }
  console.log(
    `  the gate in spoken parts: of ${gate.spokenLines} looked-at settled lines, the 20 s singing flag open at ${gate.flagOpen}, ` +
      `a voiced share of ${SWITCH_VOICED_SHARE} or more at ${gate.voicedEnough}; of the ${sl.spoken} with a song up gone quiet: flag open ${gate.staleSpokenFlag}, ` +
      `voiced ${gate.staleSpokenVoiced} (sung parts: ${sl.sung}, flag ${sl.sungSing ?? 0}, voiced ${sl.sungVoiced ?? 0})`
  )
  // Every switch, a twin of the song up included: the entry list counts twins as one song.
  const sw = variant.shows.filter((s) => s.path === 'switch')
  console.log(`  every switch: ${sw.length}`)
  for (const s of sw) {
    const t = rec(s.at)
    console.log(
      `    ${clock(t)} ${short(s.itemId).padEnd(24)} #${String(s.slideIndex).padEnd(2)} over ${s.before ? short(s.before.itemId, 18) : 'nothing'}` +
        `${s.before && sameSong(s.before.itemId, s.itemId) ? ' (a twin of it)' : ''} -> ${judge(s.itemId, t)}` +
        `${s.before ? ` [song replaced ${[t - 6, t, t + 6].some((w) => placesIds([...group.get(s.before.itemId)], w)) ? 'WAS STILL PLACED' : 'not placed'}; new slide's words ${[t - 6, t, t + 6].some((w) => { const h = heardAt(w); const k = (keysOf.get(s.itemId) ?? [])[s.slideIndex]; return k && k.size >= 3 && h.size >= 3 && shareHeard(k, h) >= HEARD_SHARE }) ? 'heard' : 'not heard'}]` : ''}; ` +
        `sheet ${kindAt(t)}, truth ${truthKindAt(t)}, caption words ${capWords(t)}${spokenAt(t) ? ' SPOKEN PART' : ''}; ` +
        `f${s.m.fresh} n${s.m.novel} np${s.newPairs} p${s.m.pairs} c${s.m.cover.toFixed(2)} h${s.m.hits} ${s.m.confidence}/${s.m.margin}; unagreed ${f1(s.staleMs / 1000)} s, sing ${s.sing ? 1 : 0}, voiced ${s.voiced.toFixed(2)}` +
        (process.env.DETAIL === '1' && s.before ? `\n      ${pairDetail(s.heard, s.itemId, s.before.itemId, s.before.slideIndex)}\n      new words: ${JSON.stringify(s.newWords)}` : '') +
        `${s.logged !== null ? ` (logged ${s.logged.toFixed(2)})` : ''}`
    )
  }
  out.gate = gate
  out.switches = sw.map((s) => ({
    t: rec(s.at),
    song: itemOf(s.itemId)?.name ?? s.itemId,
    over: s.before ? (itemOf(s.before.itemId)?.name ?? s.before.itemId) : null,
    twin: Boolean(s.before && sameSong(s.before.itemId, s.itemId)),
    verdict: judge(s.itemId, rec(s.at)),
    foreign: isForeign(s.itemId),
    spoken: spokenAt(rec(s.at)),
    kind: kindAt(rec(s.at)),
    staleMs: s.staleMs,
    sing: s.sing,
    voiced: s.voiced,
    logged: s.logged,
    fresh: s.m.fresh,
    novel: s.m.novel,
    newPairs: s.newPairs,
    newWords: s.newWords,
    overPlaced: s.before ? [rec(s.at) - 6, rec(s.at), rec(s.at) + 6].some((w) => placesIds([...group.get(s.before.itemId)], w)) : null
  }))
}

/*
 * The worst case: every settled line looked at, matched against nothing, the
 * switch's own bar with its context (a song up gone quiet) taken as given.
 * Episodes: the same song (or its twin) again within 30 s is one opportunity.
 */
let exposure = null
if (SWITCHING && process.env.EXPOSE !== '0') {
  let recent = []
  const hits = []
  for (const e of events) {
    if (e.k !== 'line' || !e.final) continue
    recent = [...recent.filter((l) => l.id !== e.id), { id: e.id, at: e.at, text: e.text }]
      .filter((l) => e.at - l.at < MATCH_WINDOW_MS)
      .slice(-KEEP_LINES)
    if (!lookOf(e)) continue
    const m = index.match(recent.map((l) => l.text).join(' '), null)
    const good = Boolean(m) && shouldFollow(m, false, true)
    const t = rec(e.at)
    if (m && switchesSooner(m, good, SWITCH_AFTER_MS, SWITCH_AFTER_MS, SONG_STALE_MS, segmentSings(kindAt(t)), voicedAt(e.at))) {
      const full = entryRule.observe(m.itemId, e.at, good, m.fresh, m.cover, m.hits)
      hits.push({ at: e.at, t, itemId: m.itemId, full, m })
    }
  }
  const eps = []
  for (const h of hits) {
    const last = [...eps].reverse().find((x) => sameSong(x.itemId, h.itemId) && h.at - x.end <= 30_000)
    if (last) {
      last.end = h.at
      last.n += 1
      last.full ||= h.full
    } else eps.push({ itemId: h.itemId, start: h.at, end: h.at, n: 1, full: h.full, m: h.m })
  }
  for (const x of eps) {
    const t = rec(x.start)
    x.verdict = judge(x.itemId, t)
    x.spoken = spokenAt(t)
  }
  const spoken = eps.filter((x) => x.spoken)
  const hours = lines.filter((e) => e.final && lookOf(e) && spokenAt(rec(e.at))).length
  exposure = {
    episodes: eps.length,
    spoken: spoken.length,
    spokenBelowBar: spoken.filter((x) => !x.full).length,
    spokenNotRight: spoken.filter((x) => x.verdict !== 'right').length,
    sungNotRight: eps.filter((x) => !x.spoken && x.verdict !== 'right').length,
    sungNotRightBelowBar: eps.filter((x) => !x.spoken && x.verdict !== 'right' && !x.full).length
  }
  console.log(
    `  worst case (every looked-at settled line, nothing up, the switch's context assumed): ${eps.length} episodes; in spoken parts ${spoken.length} ` +
      `(${exposure.spokenBelowBar} below the settled bar, ${exposure.spokenNotRight} the captions do not place; over ${hours} spoken settled lines); ` +
      `in sung parts not placed ${exposure.sungNotRight} (${exposure.sungNotRightBelowBar} below the settled bar)`
  )
  if (!QUIET) {
    for (const x of eps.filter((y) => y.spoken || y.verdict !== 'right')) {
      console.log(
        `    ${clock(rec(x.start))}-${clock(rec(x.end))} ${short(x.itemId).padEnd(24)} ${x.n} line(s) ${x.full ? 'also at the settled bar' : 'below the settled bar'}  -> ${x.verdict}` +
          `${x.spoken ? ' SPOKEN' : ''}; sheet ${kindAt(rec(x.start))}, truth ${truthKindAt(rec(x.start))}, caption words ${capWords(rec(x.start))}; first f${x.m.fresh} c${x.m.cover.toFixed(2)} ${x.m.confidence}/${x.m.margin}`
      )
    }
  }
}

const held = [...variant.stopped.entries()].sort((a, c) => c[1] - a[1])
if (!QUIET) console.log(`  lines that moved nothing (${SWITCHING ? 'with' : 'without'} the switch): ${held.map(([why, n]) => `${n} ${why}`).join(', ') || 'none'}`)

if (process.env.OUT) {
  const pack = (sc) => ({
    slides: sc.slides,
    visible: sc.visible,
    backSoon: sc.backSoon,
    quick: sc.quick,
    words: sc.words,
    song: sc.song,
    wrongUp: sc.wrongUp,
    placed: sc.placed,
    spokenUp: sc.spokenUp,
    foreignUp: sc.foreignUp,
    entries: sc.entries.map((x) => ({
      t: x.t,
      song: itemOf(x.s.itemId)?.name ?? x.s.itemId,
      path: x.s.path,
      over: x.over ? (itemOf(x.over)?.name ?? x.over) : null,
      reentry: x.reentry,
      verdict: x.verdict,
      spoken: x.spoken,
      kind: x.kind,
      lat: x.lat
    })),
    lat: latOf(sc)
  })
  out.base = pack(b)
  out.variant = SWITCHING ? pack(v) : null
  out.perEntry = perEntry.map(({ x, y }) => ({ song: itemOf(x.s.itemId)?.name, t: x.t, onset: x.onset, base: x.lat, switch: y && x.onset !== null && !x.clipped ? y.t - x.onset : null, path: y?.s.path ?? null }))
  out.exposure = exposure
  out.probes = variant.probes.map((p) => ({
    t: rec(p.at),
    song: itemOf(p.itemId)?.name ?? p.itemId,
    over: p.over ? (itemOf(p.over)?.name ?? p.over) : null,
    path: p.path,
    agreedAfter: p.agreedAfter ?? null,
    leftAfter: p.leftAfter ?? null,
    reverted: p.reverted ?? null,
    verdict: judge(p.itemId, rec(p.at)),
    overPlaced: p.over ? [rec(p.at) - 6, rec(p.at), rec(p.at) + 6].some((w) => placesIds([...group.get(p.over)], w)) : null
  }))
  appendFileSync(process.env.OUT, `${JSON.stringify(out)}\n`)
}

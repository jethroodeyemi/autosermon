/**
 * Which song in the church's own library is the song a service actually sang.
 *
 * The corpus has been scoring the follower against a library built out of the
 * service's own transcript: whatever Gemini heard of a song became that song's
 * slides, so the app was asked to follow words it had already been handed. That
 * flatters the follower in one direction and punishes it in another — a song
 * the recogniser heard four lines of got a four-line "song" to follow, and the
 * eleven lines nobody transcribed could never be found. Every song number so
 * far is wrong by an amount nobody can state.
 *
 * The real library is 3,219 .pro files. Deciding which of them a service sang
 * is the whole job here, and it is harder than it sounds for three reasons:
 *
 *   - The heard lines are ASR of a choir with a band behind it, half of it in
 *     Yoruba or Igbo. They are partial and they are wrong.
 *   - The title is Gemini's guess. It is often right, often a first line, and
 *     sometimes two songs joined with a slash.
 *   - The library holds the same song many times over under different names —
 *     "Yahweh" and "Yahweh Yahweh Yahweh", "He is exalted-1" and "HE IS
 *     EXALTED". Picking a different copy of the right song is a success. Any
 *     check that judges by the name scores those as misses and is measuring
 *     the library's filing, not the matcher.
 *
 * So the matcher is judged on words, never on names, and it is required to
 * refuse: `identify` returns a null pick for anything it cannot carry.
 *
 * Over the fourteen recorded services that sang anything, 210 sung songs come
 * out 142 `high`, 34 `medium`, 13 `low`, 21 `undecided`. What those levels are
 * worth is on `confidenceOf`, from reading the words by hand. What the refusal
 * is worth is three controls: 20 windows of a recorded parenting workshop with
 * no singing in it, 20 public-domain secular songs, and 200 real worship songs
 * asked for after every filing of them had been taken out of the library. The
 * first two are refused outright. On the third it accepted 16 of 200 — and all
 * sixteen turned out to be a copy the removal had missed, so it invented an
 * answer for none of them. The same 200 excerpts with the songs left in came
 * back right 199 times, which is what says the refusals are not just timidity.
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'

const { lyricKeys, soundKey } = await import('../../src/main/services/director/songs.ts')
const { readPresentation } = await import('../../src/main/services/docs/propresenter-read.ts')

/** Where the church keeps its songs. Overridable for a machine that filed them elsewhere. */
export const songsDir = () =>
  process.env.PROPRESENTER_SONGS ?? join(homedir(), 'Documents', 'ProPresenter', 'Libraries', 'Songs')

/* ------------------------------------------------------------- reading --- */

/**
 * The library as {file, name, title, uuid, lines}.
 *
 * Reading 3,219 protobufs costs about a minute, and every caller here wants the
 * same answer, so it is kept in `.cache` and reread only when a file has been
 * added, removed or touched. The stamp is deliberately cheap — count, newest
 * mtime — because the library is a folder somebody drops exports into, not
 * something this repo writes.
 */
export const loadLibrary = (dir = songsDir(), cacheFile = '.cache/song-library.json') => {
  const files = readdirSync(dir).filter((f) => f.toLowerCase().endsWith('.pro'))
  let newest = 0
  for (const f of files) newest = Math.max(newest, statSync(join(dir, f)).mtimeMs)
  const stamp = `${dir}|${files.length}|${Math.round(newest)}`

  if (cacheFile && existsSync(cacheFile)) {
    try {
      const cached = JSON.parse(readFileSync(cacheFile, 'utf8'))
      if (cached.stamp === stamp) return cached.songs
    } catch {
      // A half-written or stale-format cache is not worth diagnosing; reread.
    }
  }

  const songs = []
  for (const file of files) {
    let parsed = null
    try {
      parsed = readPresentation(new Uint8Array(readFileSync(join(dir, file))))
    } catch {
      parsed = null
    }
    // All 3,219 files under Songs read; the two in the workspace that are not
    // presentations sit in other folders. This is here for the folder that
    // eventually holds one, not because it does today.
    if (!parsed) continue
    songs.push({
      file,
      name: parsed.name,
      title: parsed.title,
      uuid: parsed.uuid,
      lines: parsed.slides.flatMap((s) => s.lines)
    })
  }

  if (cacheFile) {
    mkdirSync(dirname(cacheFile), { recursive: true })
    writeFileSync(cacheFile, JSON.stringify({ stamp, songs }))
  }
  return songs
}

/* ------------------------------------------------------------- scoring --- */

/** Marks a bigram, as the follower's index does, so a pair cannot be read as a word. */
const PAIR = '>'

/** Unigrams and ordered bigrams of a key sequence. */
const gramsOf = (keys) => {
  const out = new Set()
  for (let i = 0; i < keys.length; i += 1) {
    out.add(keys[i])
    if (i + 1 < keys.length) out.add(`${keys[i]}${PAIR}${keys[i + 1]}`)
  }
  return out
}

/**
 * A title reduced to sounds, with the filler kept.
 *
 * `lyricKeys` throws away "you", "are", "my", "oh" and the rest, which is right
 * for a line of a song and wrong for its name: "You Are Good" is filler from
 * end to end and comes back as one key. Keeping the small words is what lets a
 * title be evidence at all.
 */
const titleKeys = (text) =>
  text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter(Boolean)
    .filter((w) => !/^\d+x?$/.test(w))
    .map(soundKey)
    .filter((k) => k.length >= 1)

/**
 * The several names one title might really be.
 *
 * Gemini writes "You Never Change / I Worship You" when a medley runs two songs
 * together and "Ebenezer (I Can See)" when it wants to note the line it heard;
 * the library files each of those as its own song under one of the halves. So
 * each half is offered separately and the best-scoring one wins, rather than
 * scoring a name no file was ever given. The library's own names get the same
 * treatment for "He is exalted-1", where the suffix is a filing artefact.
 */
const nameVariants = (raw) => {
  const text = String(raw ?? '').trim()
  if (!text) return []
  const out = new Set([text])
  const outside = text.replace(/\([^)]*\)/g, ' ').trim()
  if (outside) out.add(outside)
  // A one-word bracket is a note and not a name — "(French)", "(Reprise)",
  // "(2x)". Offering those as names is what scored a French worship song 1.00
  // against a different French worship song, on the word "French".
  for (const inner of text.matchAll(/\(([^)]*)\)/g)) {
    const note = inner[1].trim()
    if (note.split(/\s+/).length >= 2) out.add(note)
  }
  for (const part of text.split(/\s*[/|]\s*/)) if (part.trim()) out.add(part.trim())
  const filed = text.replace(/[-_ ]\d+$/, '').trim()
  if (filed) out.add(filed)
  return [...out]
}

/** Dice overlap of two key sequences, on distinct keys. */
const dice = (a, b) => {
  if (!a.length || !b.length) return 0
  const left = new Set(a)
  const right = new Set(b)
  let shared = 0
  for (const k of left) if (right.has(k)) shared += 1
  return (2 * shared) / (left.size + right.size)
}

/**
 * How alike two names are, over every reading of each.
 *
 * Containment as well as Dice, because "Way Maker" against "You Make a Way (Way
 * Maker)" is the same song with one name inside the other, and Dice alone rates
 * that 0.5 while a coin-flip pair of unrelated three-word titles reaches 0.4.
 *
 * A name that comes down to one sound is capped at 0.5 however well it agrees.
 * "Oh" is one sound, and a library song called "Oh" is what twenty rock songs
 * all "matched" at 0.90 in the attempt before this one; so is "Yahweh", so is
 * "Amen". One sound in common is a coincidence a 3,219-song library produces
 * dozens of times, and it must never be enough on its own.
 */
const nameScore = (heardVariants, libVariants) => {
  let best = 0
  for (const ak of heardVariants) {
    if (!ak.length) continue
    for (const bk of libVariants) {
      if (!bk.length) continue
      let score = dice(ak, bk)
      const short = ak.length <= bk.length ? new Set(ak) : new Set(bk)
      const long = ak.length <= bk.length ? new Set(bk) : new Set(ak)
      if (short.size >= 2) {
        let inside = 0
        for (const k of short) if (long.has(k)) inside += 1
        if (inside === short.size) score = Math.max(score, 0.85)
      }
      if (short.size < 2) score = Math.min(score, 0.5)
      best = Math.max(best, score)
    }
  }
  return best
}

/**
 * Everything one song contributes, heard or filed.
 *
 * `keys` is the word sequence, `grams` the distinct unigrams and bigrams, and
 * `names` every reading of the title, already reduced to sounds — reduced here
 * rather than at each comparison because the fallback in `identify` puts one
 * title against all 3,219 names, and re-deriving the keys inside that loop is a
 * full pass over the library's names for every song of every service.
 */
const profileOf = (name, lines, extraNames = []) => {
  const text = lines.join('\n')
  const keys = lyricKeys(text)
  const names = [...nameVariants(name), ...extraNames.flatMap(nameVariants)]
    .map(titleKeys)
    .filter((k) => k.length)
  // Distinct words as spoken, filler and all. This is the count that says
  // whether there is anything to decide on: `keys` has already thrown "you",
  // "are" and "my" away, so "You Are Good" is one key and looks like silence.
  const spoken = new Set(
    text
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s']/gu, ' ')
      .split(/\s+/)
      .filter(Boolean)
  )
  return { keys, grams: gramsOf(keys), names, words: keys.length, spoken: spoken.size }
}

/* ------------------------------------------------------------ the index --- */

/**
 * The library, ready to be asked which song this is.
 *
 * Rarity is counted over the library's 3,219 songs, not over a morning's
 * playlist, and that is the point of using the real files: "glory" is in 571 of
 * them and "Ebenezer" in 10, weight 1.89 against 5.78, and only a count over
 * the whole library knows the difference. A playlist of eight songs cannot: on
 * eight songs both words are rare.
 */
export class SongLibrary {
  constructor(songs) {
    this.songs = songs
    // The CCLI title is a second name for the same file and 3,089 of the 3,219
    // carry one, so it is offered alongside the file's own name.
    this.docs = songs.map((s) => profileOf(s.name, s.lines, s.title ? [s.title] : []))

    this.keySets = this.docs.map((d) => new Set(d.keys))

    const df = new Map()
    for (const doc of this.docs) for (const gram of doc.grams) df.set(gram, (df.get(gram) ?? 0) + 1)
    const total = this.docs.length || 1
    this.idf = new Map()
    for (const [gram, count] of df) this.idf.set(gram, Math.log(1 + total / count))

    // Postings, so a heard song touches the few hundred library songs that
    // share a gram with it rather than all 3,219.
    this.postings = new Map()
    this.docs.forEach((doc, i) => {
      for (const gram of doc.grams) {
        const list = this.postings.get(gram)
        if (list) list.push(i)
        else this.postings.set(gram, [i])
      }
    })
  }

  /** A gram nothing in the library holds still carries weight: it is rare, not absent. */
  weight(gram) {
    return this.idf.get(gram) ?? Math.log(1 + (this.docs.length || 1))
  }

  /**
   * How the heard words and one library song agree.
   *
   * `cover` is what the previous attempt used alone — how much of what I heard
   * does this song contain — and alone it is not enough, because a long song
   * contains more of everything. `focus` is the other direction, and alone it
   * is worse: the heard lines are a fragment, so the right song is mostly words
   * nobody transcribed. Neither is thrown away; they are combined with cover
   * weighted four to one, which is the ratio that says "explain what I heard,
   * and do not be a song four times its length".
   */
  score(heard, i) {
    const doc = this.docs[i]
    const whole = this.against(heard, doc.grams)
    /*
     * And again over the stretch of the song that actually matches.
     *
     * The library is not only songs. 55 of the files run past 500 words
     * against a median song of 74, and the long ones are a whole morning in
     * one presentation — "2025 Carol Service Songs" is 1,339 words, "THANKSGIVING
     * PRAISE MAY" 1,007 — so a file holding twelve songs contains a bit of
     * nearly everything. Before this, in the hold-out control where the song
     * asked for had been taken out of the library entirely, thirteen of the
     * twenty-two wrong answers were one of these: "SHOUT TO THE LORD" landed
     * on a compilation at 0.84 coverage. Windowing cut that to nine.
     *
     * Nobody sings a song scattered across a morning, so the words a real
     * match shares sit together. Scoring the best window instead of the whole
     * file takes the compilation's advantage away without touching a long hymn,
     * whose verses are consecutive.
     */
    const local = this.best(heard, i)
    return {
      cover: whole.cover,
      focus: whole.focus,
      local: local.cover,
      lyric: local.lyric,
      pairs: local.pairs,
      pairCover: local.pairCover,
      title: round(nameScore(heard.names, doc.names))
    }
  }

  /** One comparison of the heard grams against a set of grams. */
  against(heard, grams) {
    let sharedWeight = 0
    let heardWeight = 0
    let pairs = 0
    let pairShared = 0
    let pairHeard = 0
    for (const gram of heard.grams) {
      const w = this.weight(gram)
      heardWeight += w
      const isPair = gram.includes(PAIR)
      if (isPair) pairHeard += w
      if (grams.has(gram)) {
        sharedWeight += w
        if (isPair) {
          pairs += 1
          pairShared += w
        }
      }
    }
    let docWeight = 0
    for (const gram of grams) docWeight += this.weight(gram)

    const cover = heardWeight ? sharedWeight / heardWeight : 0
    const focus = docWeight ? sharedWeight / docWeight : 0
    // F-beta with beta=2: recall of the heard words counts four times what
    // tightness of fit does.
    const lyric = 4 * focus + cover > 0 ? (5 * cover * focus) / (4 * focus + cover) : 0
    return {
      cover: round(cover),
      focus: round(focus),
      lyric: round(lyric),
      pairs,
      pairCover: round(pairHeard ? pairShared / pairHeard : 0)
    }
  }

  /**
   * The best window of one library song against the heard words.
   *
   * The window is three times as long as the heard song's distinct vocabulary
   * and never shorter than 80 lyric keys, against a median song of 38. A song
   * no longer than the window is scored whole, and 2,432 of the 3,219 are, so
   * this touches only the quarter of the library that is long enough for the
   * question to arise.
   */
  best(heard, i) {
    const keys = this.docs[i].keys
    const size = Math.min(400, Math.max(80, 3 * new Set(heard.keys).size))
    if (keys.length <= size) return this.against(heard, this.docs[i].grams)
    const stride = Math.max(1, Math.round(size / 3))
    let best = null
    for (let from = 0; from < keys.length; from += stride) {
      const window = this.against(heard, gramsOf(keys.slice(from, from + size)))
      if (!best || window.lyric > best.lyric) best = window
      if (from + size >= keys.length) break
    }
    return best
  }

  /**
   * Which library song this is, or nothing.
   *
   * `heard` is {title, lines}. The answer carries the runner-up as well,
   * because the library files the same song several times and a near-tie
   * between two copies is worth keeping — the caller may want both.
   *
   * `skip` holds library indexes to pretend are not there. It exists for the
   * hold-out control: the only way to ask "what does it do when the song is
   * genuinely absent" is to take a real song and every other filing of it out
   * and ask again.
   */
  /**
   * Every library song worth considering for one heard song, best first.
   *
   * Separate from `identify` so an answer can be argued with: the whole point
   * of the two attempts before this one going wrong unnoticed is that a single
   * name came out with no way to see what it beat.
   */
  shortlist(heard, { skip } = {}) {
    const profile = profileOf(heard.title ?? '', heard.lines ?? [])
    const distinct = new Set(profile.keys)

    // Which library songs are worth scoring at all: anything sharing a gram
    // with the heard words, plus anything whose name is close to the title, so
    // a song heard as two words can still be decided on its name.
    const candidates = new Set()
    for (const gram of profile.grams) for (const i of this.postings.get(gram) ?? []) candidates.add(i)
    const heardNames = profile.names
    if (distinct.size < 8 || candidates.size < 40) {
      this.docs.forEach((doc, i) => {
        if (nameScore(heardNames, doc.names) >= 0.5) candidates.add(i)
      })
    }
    if (skip) for (const i of skip) candidates.delete(i)

    const scored = []
    for (const i of candidates) {
      const s = this.score(profile, i)
      scored.push({ i, ...s, rank: round(0.8 * s.lyric + 0.2 * s.title) })
    }
    scored.sort((a, b) => b.rank - a.rank || b.local - a.local)
    return { profile, scored }
  }

  identify(heard, { skip } = {}) {
    const { profile, scored } = this.shortlist(heard, { skip })

    /*
     * On a near-tie, the file that is mostly this song wins.
     *
     * "How Great Is Our God" from s13 went to a 983-word file called "Another
     * year is dawning, dear Father, let it be", which holds a dozen songs and
     * prints How Great Is Our God across its lines 100 to 113. The library's
     * own How Great Is Our God came second by 0.039, and lost on words fairly:
     * the copy inside the compilation has the verse the church's own file
     * leaves out, so it covered more of what was heard.
     *
     * Both explain the words. Only one of them is a song. `focus` — how much
     * of the whole file the heard words account for — separates them four to
     * one, 0.205 against 0.054, and that is the difference between a song and
     * a morning. So a candidate within a hair on rank, still explaining most
     * of what the leader did, and twice as tight a fit, takes it.
     *
     * Only when the leader is a real match, though. s01's "You Are My
     * Everything" is not in the library at all — nothing beat 0.108 coverage —
     * and down there "seventy per cent of the leader" is seventy per cent of
     * nothing, so tightness picked a five-line stub over a song. Below 0.4 the
     * words have decided nothing and there is no tie to break.
     */
    const top = scored[0] ?? null
    const pick =
      (top && top.local >= 0.4
        ? scored
            .filter(
              (s) => top.rank - s.rank <= 0.05 && s.local >= 0.7 * top.local && s.focus >= 2 * top.focus
            )
            .sort((a, b) => b.focus - a.focus || b.rank - a.rank)[0]
        : null) ?? top
    const runnerUp = scored.find((s) => s !== pick && !this.sameSong(pick?.i, s.i)) ?? null
    const confidence = this.confidenceOf(profile, pick)

    return {
      heardWords: profile.spoken,
      heardKeys: new Set(profile.keys).size,
      confidence,
      ...(confidence === 'undecided' || !pick
        ? { library: null, file: null, uuid: null }
        : {
            library: this.songs[pick.i].name,
            file: this.songs[pick.i].file,
            uuid: this.songs[pick.i].uuid,
            libraryWords: this.docs[pick.i].words
          }),
      scores: pick ? strip(pick) : null,
      runnerUp: runnerUp
        ? {
            library: this.songs[runnerUp.i].name,
            file: this.songs[runnerUp.i].file,
            uuid: this.songs[runnerUp.i].uuid,
            scores: strip(runnerUp),
            margin: round((pick?.rank ?? 0) - runnerUp.rank)
          }
        : null,
      alsoFiledAs: pick ? this.copiesOf(pick.i).map((i) => ({ library: this.songs[i].name, file: this.songs[i].file, uuid: this.songs[i].uuid })) : []
    }
  }

  /**
   * Whether two library entries are the same song filed twice.
   *
   * Judged on words alone, never on names, because the names are exactly what
   * is unreliable: "Yahweh" and "Yahweh Yahweh Yahweh" are one song, "He is
   * exalted-1" and "HE IS EXALTED" are one song, and a check that reads the
   * names calls both of those a miss.
   *
   * Two tests, either of which settles it. Half the distinct sounds in common
   * is far past what two different worship songs reach: over 197,000 random
   * pairs the median is 0.041 and the 99.9th percentile 0.286, and 0.039% of
   * pairs reach 0.5 at all. Containment covers the
   * case the first misses: the same song filed twice with an extra verse, and
   * the files that hold a whole morning's running order and so contain a dozen
   * songs whole. A compilation that holds the song IS a filing of it.
   *
   * Both need a floor under them, and the floor is not a nicety. Containment
   * with no floor called "How Great Is Our God" the same song as "My God is
   * good", "Shamma" and fifteen others: a song of eight distinct sounds is
   * seven-eighths inside almost anything, so the ratio says yes while the
   * songs have nothing in common but the word "God".
   */
  sameSong(a, b) {
    if (a === null || a === undefined || b === null || b === undefined) return false
    if (a === b) return true
    const left = this.keySets[a]
    const right = this.keySets[b]
    if (!left.size || !right.size) return false
    let shared = 0
    for (const k of left) if (right.has(k)) shared += 1
    if (shared < 5) return false
    if (shared / (left.size + right.size - shared) >= 0.5) return true
    return shared >= 12 && shared / Math.min(left.size, right.size) >= 0.7
  }

  /** Every other filing of the same song. */
  copiesOf(i) {
    const out = []
    for (let j = 0; j < this.docs.length; j += 1) if (j !== i && this.sameSong(i, j)) out.push(j)
    return out
  }

  /**
   * How much the answer can be leaned on.
   *
   * Four levels, and every one of them needs the words. `title` never appears
   * in a rule without `pairs` beside it, because the name on its own is what
   * put "'Tis So Sweet to Trust in Jesus" onto a different song, and what let
   * twenty rock songs all score 0.90 against a library song called "Oh". A
   * shared word pair is the thing a coincidence does not produce: nobody sings
   * a line without singing its words in order.
   *
   * What each level is worth, from reading the heard lines against the chosen
   * song's own words by hand — 44 of them, spread over the services:
   *
   *   high      142 of 210 sung songs. 20 of 20 checked were the right song.
   *   medium     34. 10 of 12 checked were right.
   *   low        13. 4 of 9 checked were right, 1 unreadable. Drop these.
   *   undecided  21. Under six words heard, or nothing fit.
   *
   * The thresholds are where they are because of what the controls do, not
   * because they look tidy. Against 20 windows of a recorded workshop with no
   * singing in it and 20 public-domain secular songs, nothing reaches `medium`
   * — 39 of the 40 are `undecided` and the fortieth is `low`.
   */
  confidenceOf(profile, pick) {
    if (!pick) return 'undecided'
    /*
     * Under six distinct words there is nothing to confirm anything with.
     *
     * Counted on the words as heard, not on the sound keys: `lyricKeys` drops
     * the filler, so "You Are Good" comes back as one key and a rule reading
     * keys calls half a service unhearable. Nine of the 210 sung songs are
     * genuinely this short — "Hallelujah" was transcribed as two words, "Jesu
     * o" as five — and for those the answer is that nobody can tell.
     */
    if (profile.spoken < WORDS_TO_DECIDE) return 'undecided'
    if (pick.local >= 0.55 && pick.pairs >= 3) return 'high'
    if (pick.local >= 0.75 && pick.pairs >= 2) return 'high'
    if (pick.local >= 0.45 && pick.pairs >= 2 && pick.title >= 0.6) return 'high'
    if (pick.local >= 0.40 && pick.pairs >= 2) return 'medium'
    if (pick.local >= 0.25 && pick.pairs >= 2 && pick.title >= 0.6) return 'medium'
    if (pick.local >= 0.20 && pick.pairs >= 4 && pick.title >= 0.85) return 'medium'
    if (pick.local >= 0.20 || (pick.title >= 0.6 && pick.pairs >= 1)) return 'low'
    return 'undecided'
  }
}

/** Fewer distinct heard words than this and nothing can confirm a name. */
export const WORDS_TO_DECIDE = 6

const round = (n) => Math.round(n * 1000) / 1000
const strip = ({ i, ...rest }) => rest

/* --------------------------------------------------- a service's songs --- */

/**
 * The songs one recorded service sang, gathered from its chunks.
 *
 * A five-minute chunk is transcribed on its own, so one song comes back two,
 * three or four times under the same title with a different slice of its words
 * each time. 51 of the 210 are like that. Pooling them is what makes one song
 * one row; it is not what makes it decidable, and the comment is here so the
 * next person does not go looking for an improvement that is not there. The
 * chunks mostly repeat each other — pooled against the fullest single chunk,
 * the median song gains no distinct words at all and the mean gains 1.9, and
 * exactly the same 42 of the 51 come out decided either way.
 *
 * Grouping is by title as Gemini wrote it, so a song it named two ways stays
 * two rows. That is deliberate: the caller has to look these up by the title
 * in the truth file, and two rows resolving to one library song is the answer,
 * not a fault.
 */
export const sungSongs = (truth) => {
  const byTitle = new Map()
  for (const song of truth.songs ?? []) {
    const key = String(song.title ?? '').toLowerCase().trim()
    if (!key) continue
    const have = byTitle.get(key) ?? { title: song.title, at: song.at, chunks: 0, lines: [] }
    have.at = Math.min(have.at, song.at)
    have.chunks += 1
    for (const line of song.lines ?? []) {
      const text = String(line).trim()
      if (text) have.lines.push(text)
    }
    byTitle.set(key, have)
  }
  return [...byTitle.values()].sort((a, b) => a.at - b.at)
}

/** Every sung song of a service, with the library song it is. */
export const mapService = (library, truth) =>
  sungSongs(truth).map((sung) => ({
    sung: sung.title,
    at: sung.at,
    chunks: sung.chunks,
    ...library.identify(sung)
  }))

/* ----------------------------------------------------------- the answer --- */

/** Every recorded service that sang anything, mapped onto the library. */
export const mapAll = (library, runs = RUNS) => {
  const services = {}
  for (const file of readdirSync(runs).filter((f) => /^truth-s\d+\.json$/.test(f)).sort()) {
    const truth = JSON.parse(readFileSync(join(runs, file), 'utf8'))
    if (!(truth.songs ?? []).length) continue
    services[file.replace('truth-', '').replace('.json', '')] = mapService(library, truth)
  }
  return services
}

export const RUNS = '.cache/runs'

/*
 * Writes `.cache/runs/song-library-map.json`:
 *
 *   npx vite-node --config vitest.config.ts tests/asr/song-library.mjs -- --write
 *
 * On the flag rather than on being the entry file, because vite-node keeps its
 * own path in argv[1] and drops the script's — so "am I the program" cannot be
 * asked, and a module that guesses wrong would rewrite the map every time the
 * replay imported it.
 *
 * The meta block in that file is there because the numbers are the only thing
 * that makes the map usable: a caller filtering on `confidence` needs to know
 * what each level was worth when it was measured, and a name with no error rate
 * beside it is how the two attempts before this one went wrong.
 */
if (process.argv.includes('--write')) {
  const library = new SongLibrary(loadLibrary())
  const services = mapAll(library)
  const rows = Object.values(services).flat()
  const count = (level) => rows.filter((r) => r.confidence === level).length
  const out = `${RUNS}/song-library-map.json`
  mkdirSync(dirname(out), { recursive: true })
  writeFileSync(
    out,
    JSON.stringify(
      {
        meta: {
          madeBy: 'tests/asr/song-library.mjs',
          library: { dir: songsDir(), songs: library.songs.length },
          sung: rows.length,
          confidence: {
            high: `${count('high')} — the words settle it; 20 of 20 hand-checked were the right song`,
            medium: `${count('medium')} — the words agree; 10 of 12 hand-checked were right`,
            low: `${count('low')} — thin; 4 of 9 hand-checked were right. Do not put these on a playlist`,
            undecided: `${count('undecided')} — under ${WORDS_TO_DECIDE} words heard, or nothing fit. \`library\` is null`
          },
          scores: {
            local: 'rarity-weighted share of the heard words found in the best-matching stretch of the file, 0..1. The one to filter on',
            cover: 'the same over the whole file. Higher than `local` only for a file holding several songs',
            focus: 'rarity-weighted share of the FILE the heard words account for. Low means the file is mostly other songs',
            pairs: 'consecutive word pairs shared with that stretch. The evidence a coincidence does not produce',
            pairCover: 'those pairs as a share of the heard pairs, rarity-weighted',
            title: "how close Gemini's title is to the file's name, on sound. Never decides anything on its own",
            rank: 'what the candidates were sorted by: 0.8 lyric + 0.2 title'
          },
          runnerUp: 'the best candidate that is not another filing of the pick. A small `margin` means two real answers; both may be worth loading',
          alsoFiledAs: 'other files holding the same song, by words. The church files 1,251 of its 3,219 songs more than once'
        },
        services
      },
      null,
      1
    )
  )
  console.log(`${rows.length} sung songs -> ${out}`)
  console.log(`high ${count('high')}  medium ${count('medium')}  low ${count('low')}  undecided ${count('undecided')}`)
}

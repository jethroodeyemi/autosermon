/**
 * Recognising which song is being sung, and where in it.
 *
 * The input is not clean. A choir with a band behind it, heard through one
 * microphone and transcribed by a model trained on spoken English, produces
 * something only loosely related to the words on the page — and these songs are
 * often not in English at all. "Ko soba bire, kosi Baba bire" comes back as
 * whatever those sounds resemble in English. Matching on spelling finds
 * nothing.
 *
 * So matching is done on sound and on order:
 *
 *   - Every word is reduced to its consonant skeleton, the part that survives a
 *     PA system. "Halleluyah" and "Hallelujah" and "Alleluia" all become the
 *     same key.
 *   - Pairs of consecutive skeletons carry most of the weight. Any two songs
 *     share the word "Lord"; almost none share "Lord Jehovah" in that order.
 *   - Rare keys count for more than common ones, so a line is identified by
 *     what is distinctive about it rather than by how much of it is filler.
 *
 * The result is scored against every slide of every song on the playlist at
 * once. Deciding the song and the slide together is the point: a chorus repeats
 * within a song, and the only thing that separates its fourth appearance from
 * its first is where the choir already was.
 */
import { folded, inSyllables, isCommonWord, isLatin, kanaWords, letters, otherScriptWord, paired, pulpitWords, spaced } from '@shared/words'
import type { Id, ServiceItem, Session, Slide } from '@shared/types'
import { segmentSings } from '@shared/types'
import { heardWords, wordsHeard } from './heard-words'

/**
 * What a sung word sounds like, as far as a microphone is concerned.
 *
 * The consonants in order, with the ones that carry the same sound merged and
 * the vowels dropped. Vowels are the first thing a PA system and a speech model
 * disagree about; consonants are what is left.
 *
 * This is close to the key the scripture reader uses on book names but not the
 * same, and the differences are the ones these songs need. "y" is a consonant
 * here and equal to "j", because "Halleluyah" and "Hallelujah" are the same
 * word written two ways and both spellings appear on the same sheet. Yoruba and
 * Igbo spellings bring their own pairs: "gb" and "kp" are single sounds, and
 * the doubled vowels of "Oshimiri" carry nothing.
 */
export const soundKey = (raw: string): string => {
  let s = letters(raw)
  if (!s) return ''
  // The merging below is of Latin letters. A word in another alphabet is its own key.
  if (!isLatin(s)) return otherScriptWord(s) ?? s
  // One syllable with its vowel gone is a consonant or two, and half a line of
  // Vietnamese was then the same word.
  if (inSyllables()) return s
  s = s.replace(/[^a-z]/g, '')
  s = s
    .replace(/ph/g, 'f')
    .replace(/ck/g, 'k')
    .replace(/ch/g, 'k')
    .replace(/sh/g, 's')
    .replace(/th/g, 't')
    .replace(/gh/g, 'g')
    .replace(/wr/g, 'r')
    .replace(/kp/g, 'p')
    .replace(/gb/g, 'b')
    .replace(/ny/g, 'n')
    // Before the vowels go: "y" is a consonant in these lyrics, and the same
    // one as "j".
    .replace(/y/g, 'j')
    .replace(/[cq]/g, 'k')
    .replace(/x/g, 'ks')
    .replace(/[zs]/g, 's')
    .replace(/[vwf]/g, 'f')
    .replace(/[gj]/g, 'j')
    .replace(/[dt]/g, 't')
    .replace(/[bp]/g, 'p')
    .replace(/[mn]/g, 'n')
  const key = (s[0] + s.slice(1).replace(/[aeiouh]/g, '')).replace(/(.)\1+/g, '$1')
  /*
   * And a plural is the same word.
   *
   * "Then sings my soul" is what the sheet prints and "sing my soul" is as
   * often as not what reaches the app, and that trailing consonant made them
   * different words: `snjs` against `snj`. So a hymn the whole room knew
   * shared exactly one key with its own slide, carried no word pair at all,
   * and was refused — watched happening on a real service with the words
   * plainly in the transcript.
   *
   * The same goes for every hand, star, wonder and thunder in a hymn book. It
   * costs the difference between a singular and a plural, which no song has
   * ever turned on, and buys the far commoner case of a singer or a recogniser
   * dropping the s.
   */
  return key.length > 2 && key.endsWith('s') ? key.slice(0, -1) : key
}

/** One slide of one song, as the matcher sees it. */
interface Indexed {
  itemId: Id
  slideIndex: number
  /** Phonetic keys of the words, in order. */
  keys: string[]
  /** Distinct unigram and bigram keys, for scoring. */
  grams: Set<string>
  words: number
  /** A window laid over two neighbouring slides rather than one slide. */
  spansJoin?: boolean
  /** Those two. */
  slides?: [Indexed, Indexed]
}

export interface SongMatch {
  itemId: Id
  slideIndex: number
  /** 0..100. */
  confidence: number
  /** How far clear of the next-best candidate, 0..100. */
  margin: number
  /**
   * Consecutive word pairs shared with the slide.
   *
   * The decisive evidence, and the reason the score alone is not enough. A
   * short slide sharing one distinctive word scores high on any similarity
   * measure — "Romans" and "runs dry" reduce to the same consonants, so a
   * preacher opening his Bible landed on a song about a river. Nobody sings a
   * line without singing its words in order, so an isolated collision has none
   * of these and a real one has several.
   */
  pairs: number
  /**
   * How much of the heard line is in the slide, 0..1.
   *
   * `pairs` is an absolute count, so it grows with the length of the line: a
   * long sentence of preaching gets forty chances to collide on a word pair
   * and a short sung line gets four. A proportion works the other way round,
   * which is why it separates where the count does not — over eleven recorded
   * services the median is 0.50 on lines naming the song actually being sung
   * and 0.09 on lines where nothing loaded was being sung at all.
   *
   * It costs nothing: the scoring loop already counts the unigram hits and
   * throws the number away.
   */
  cover: number
  /**
   * Word pairs this slide shares with the heard line that the slide the
   * follower was already on does not.
   *
   * The evidence for leaving a song, as opposed to the evidence for the match.
   * "Then sings my soul, my Saviour God to Thee, how great Thou art" reached
   * the app as "I say, oh God to me, how great, how great, how great", and on
   * those words "How Great Is Our God" wins outright — a hundred confidence,
   * fifty clear of everything else, three word pairs. It is the better match.
   * It is also the wrong song, and no measurement of the words will say so,
   * because the recogniser dropped the two words that tell them apart.
   *
   * What tells them apart is that every pair it won on is a pair the song
   * already on the screens shares. A choir moving to a genuinely different
   * song brings words the old one cannot explain; a mangled line of the song
   * they are still singing does not.
   *
   * With no song up this is the same as `pairs`.
   */
  fresh: number
  /**
   * The fresh word pairs that no part of the song up holds either: not its
   * slide only, but any slide of it or the join between two.
   *
   * `fresh` is taken against one slide, and a slide is two lines, so a pair the
   * song up sings a verse later is fresh against the verse it is on. Two songs
   * that share a phrase share it on some slide, and that phrase says nothing
   * about which of them is being sung. With no song up this is `pairs`, and
   * for the song up itself it is `pairs` too. See `switchesSooner`.
   */
  novel: number
  /** Of `pairs`, the ones made of two of the pulpit's own words ("praise God"). See `pulpitOnly`. */
  stock: number
  /**
   * Words of the heard line found in the slide, as a count.
   *
   * `cover` is the same thing as a proportion, and a proportion cannot tell a
   * whole line of a real song from a slide too short to miss: "Forever and
   * ever" is three words, so two of them cover most of it, and a preacher
   * saying "forever and ever" mid-sermon covers it entirely.
   */
  hits: number
}

/** Where the follower currently believes the choir is. */
export interface SongPosition {
  itemId: Id
  slideIndex: number
}

/*
 * Words too common to identify anything.
 *
 * These are not dropped to save time — they are dropped because a line made
 * only of them matches every song equally, and the follower would rather know
 * nothing than pick one at random.
 */
const FILLER = new Set([
  'the', 'a', 'an', 'and', 'or', 'but', 'is', 'are', 'was', 'were', 'be', 'to', 'of', 'in',
  'on', 'for', 'with', 'that', 'this', 'it', 'as', 'at', 'by', 'we', 'i', 'you', 'he', 'she',
  'they', 'me', 'my', 'your', 'our', 'his', 'her', 'their', 'oh', 'o', 'eh', 'ah', 'yeah',
  'na', 'la', 'do', 'so', 'no', 'not', 'will', 'have', 'has', 'had'
])

/** Lyric text reduced to the phonetic keys worth matching on. */
export const lyricKeys = (text: string): string[] => {
  // Accents and tone marks go on both sides: the recogniser does not write
  // the ones a Yoruba or Igbo sheet is printed with.
  const words = folded(
    spaced(kanaWords(text))
      // A parenthesis on a lyric sheet is a note to the singers — a translation,
      // "(2x)", a cue — and never a word anybody sings.
      .replace(/\([^)]*\)/g, ' ')
  )
    .replace(/[^\p{L}\p{N}\s']/gu, ' ')
    .split(/\s+/)
    .filter(Boolean)

  const keys: string[] = []
  for (const word of paired(words)) {
    // A repeat mark is an instruction, not a lyric.
    if (/^\d+x?$/.test(word)) continue
    if (FILLER.has(word) || isCommonWord(word)) continue
    const key = soundKey(word)
    if (key.length >= 2) keys.push(key)
  }
  return keys
}

/**
 * The words a pulpit says all morning, as sound keys: a pair of two of them is
 * a song's words and every testimony's. See `pulpitOnly`. "Just", "want" and
 * "say" are "I just want to say thank you". "Hallelujah" is "holy" once the
 * vowels go, and "God" is "good", "get" and "got"; "amen" and "bless" are
 * left out for "am" and "people", which share their keys.
 */
const PULPIT_KEYS = new Set(
  ['god', 'lord', 'jesus', 'christ', 'father', 'holy', 'hallelujah', 'spirit', 'praise', 'thank', 'glory', 'just', 'want', 'say'].map(soundKey)
)

/**
 * Marks a bigram.
 *
 * Joining two keys with nothing between them makes a pair indistinguishable
 * from a single word that happens to spell the same thing, and scoring then
 * cannot give word order the extra weight it has earned.
 */
const PAIR = '>'

/** Unigrams and ordered bigrams of a key sequence. */
const gramsOf = (keys: string[]): Set<string> => {
  const out = new Set<string>()
  for (let i = 0; i < keys.length; i += 1) {
    out.add(keys[i])
    if (i + 1 < keys.length) out.add(`${keys[i]}${PAIR}${keys[i + 1]}`)
  }
  return out
}

let pulpitFrom: ReadonlySet<string> | null = null
let servicePulpit: ReadonlySet<string> = new Set()
/** PULPIT_KEYS, and the same words in the language the service is in. */
const isPulpitKey = (key: string): boolean => {
  const now = pulpitWords()
  if (now !== pulpitFrom) {
    pulpitFrom = now
    servicePulpit = new Set([...now].map(soundKey))
  }
  return PULPIT_KEYS.has(key) || servicePulpit.has(key)
}

/** Whether a bigram is two of the pulpit's words. */
const stockPair = (gram: string): boolean => {
  const [a, b] = gram.split(PAIR)
  return isPulpitKey(a) && isPulpitKey(b)
}

/** A slide's words; none for a disabled one, so nothing sung takes the screens to it. */
const slideText = (slide: Slide): string =>
  slide.disabled
    ? ''
    : slide.layers
        .map((layer) => (layer.kind === 'text' ? layer.text : ''))
        .filter(Boolean)
        .join('\n')

/**
 * Of two neighbouring slides heard as one stretch, the one being sung: the
 * second, once two of the three newest words are its own.
 *
 * Not in English, where the slide inside a song is chosen word by word
 * (song-follower.ts). Chinese, Japanese, Korean and Vietnamese are heard
 * without the second each word was sung in, and there this is what chooses it:
 * on 300 of the library's songs with a third of the words lost, the slide named
 * at the end of a line was the one being sung 27% of the time, and 53% this way.
 */
const beingSung = ([first, second]: [Indexed, Indexed], keys: string[]): Indexed => {
  if (!heardWords()) return first
  const newest = keys.slice(-3)
  const own = (slide: Indexed): number => newest.filter((key) => slide.grams.has(key)).length
  return own(second) >= 2 && own(second) > own(first) ? second : first
}

/**
 * How much of a heard line is read at once, in lyric words.
 *
 * About one slide. Two printed lines of a song come to eight to fourteen words
 * once the filler is dropped, and a window that size asks "which slide is
 * this" rather than "which song is somewhere in this half minute".
 */
const WINDOW_KEYS = 10
/** How far the window moves, so every slide falls whole inside one of them. */
const WINDOW_STRIDE = 5

/**
 * The songs of a playlist, ready to be matched against.
 *
 * Built once when the playlist is loaded rather than per line: rebuilding it on
 * every heard phrase would put a full pass over the morning's lyrics inside the
 * hot path, and the hot path is what keeps slides on the beat.
 */
export class SongIndex {
  private readonly slides: Indexed[] = []
  /** Inverse document frequency per gram, so rare phrases decide matches. */
  private readonly idf = new Map<string, number>()
  private readonly order = new Map<Id, number>()
  /** Every word pair each song's own slides hold — see `hookHeld`. */
  private readonly songPairs = new Map<Id, Set<string>>()
  /** Those and the pairs across the join of two neighbouring slides: every pair the song can explain. See `novel`. */
  private readonly sungPairs = new Map<Id, Set<string>>()

  constructor(items: ServiceItem[]) {
    const real: Indexed[] = []
    items.forEach((item, position) => {
      if (item.kind !== 'song') return
      this.order.set(item.id, position)
      const pairs = new Set<string>()
      this.songPairs.set(item.id, pairs)
      item.slides.forEach((slide, slideIndex) => {
        const keys = lyricKeys(slideText(slide))
        if (!keys.length) return
        const grams = gramsOf(keys)
        for (const gram of grams) if (gram.includes(PAIR)) pairs.add(gram)
        real.push({ itemId: item.id, slideIndex, keys, grams, words: keys.length })
      })
    })

    // Rarity is a fact about the song's slides, so it is counted over those
    // alone and not over the windows added below.
    const total = real.length || 1
    const seen = new Map<string, number>()
    for (const slide of real) for (const gram of slide.grams) seen.set(gram, (seen.get(gram) ?? 0) + 1)
    for (const [gram, count] of seen) this.idf.set(gram, Math.log(1 + total / count))

    this.slides.push(...real)

    /*
     * And a window over each pair of neighbouring slides.
     *
     * A slide holds two lines of a song; the app hears twenty-five seconds of
     * singing, which is four or five. So a heard line almost always straddles
     * a slide boundary, and matching it against one slide at a time splits its
     * evidence in half — the pair that crosses the join is lost entirely.
     *
     * "I see the stars and I hear the rolling thunder" came back from a real
     * service near word for word against a library holding exactly those
     * lines, and scored two word pairs, because "I see the stars" ends one
     * slide and "and I hear the rolling thunder" begins the next. Two is below
     * the bar, so fifteen minutes of a hymn everybody knew reached a blank
     * screen.
     *
     * Each window carries both slides' words and, because the keys are joined
     * in order, the bigram across the join as well. It reports the first slide
     * of the pair, which is where the choir is when a line spans both.
     */
    for (let i = 1; i < real.length; i += 1) {
      const before = real[i - 1]
      const here = real[i]
      if (before.itemId !== here.itemId || here.slideIndex !== before.slideIndex + 1) continue
      const keys = [...before.keys, ...here.keys]
      this.slides.push({
        itemId: here.itemId,
        slideIndex: before.slideIndex,
        keys,
        grams: gramsOf(keys),
        words: keys.length,
        spansJoin: true,
        slides: [before, here]
      })
    }

    for (const slide of this.slides) {
      let pairs = this.sungPairs.get(slide.itemId)
      if (!pairs) this.sungPairs.set(slide.itemId, (pairs = new Set()))
      for (const gram of slide.grams) if (gram.includes(PAIR)) pairs.add(gram)
    }
  }

  get size(): number {
    return this.slides.length
  }

  /** Every song the index holds, in playlist order. */
  songs(): Id[] {
    return [...this.order.entries()].sort((a, b) => a[1] - b[1]).map(([id]) => id)
  }

  /**
   * How many slides a song has in the index.
   *
   * The song's own slides, not the windows laid across their joins — those are
   * a way of reading a heard line, not slides anybody can be shown.
   */
  slideCount(itemId: Id): number {
    return this.slides.filter((s) => s.itemId === itemId && !s.spansJoin).length
  }

  /**
   * How many distinct consecutive word pairs of the newest heard words one
   * slide's own words carry — see `fastMove`. The slide itself only, never a
   * window laid across two: the question is which slide these words are.
   */
  pairsOnSlide(heard: string, itemId: Id, slideIndex: number, tail = PROVISIONAL_TAIL_KEYS): number {
    const slide = this.slides.find((s) => s.itemId === itemId && s.slideIndex === slideIndex && !s.spansJoin)
    if (!slide) return 0
    let pairs = 0
    for (const gram of gramsOf(lyricKeys(heard).slice(-tail))) {
      if (gram.includes(PAIR) && slide.grams.has(gram)) pairs += 1
    }
    return pairs
  }

  /** How many distinct word pairs a song's own slides hold, all of them together. */
  pairCount(itemId: Id): number {
    return this.songPairs.get(itemId)?.size ?? 0
  }

  /** How many distinct word pairs of `heard` are a song's own, on any of its slides. */
  pairsInSong(heard: string, itemId: Id): number {
    const pairs = this.songPairs.get(itemId)
    if (!pairs) return 0
    let n = 0
    for (const gram of gramsOf(lyricKeys(heard))) if (gram.includes(PAIR) && pairs.has(gram)) n += 1
    return n
  }

  private weight(grams: Set<string>): number {
    let sum = 0
    for (const gram of grams) sum += (this.idf.get(gram) ?? Math.log(2)) ** 2
    return Math.sqrt(sum) || 1
  }

  /**
   * The best match for a heard phrase.
   *
   * `from` is where the choir was last seen, and it matters because songs
   * repeat themselves. Without it the fourth "hallelujah, hallelujah" of a
   * chorus is indistinguishable from the first and the slide jumps backwards
   * mid-verse; with it, staying put or moving on is preferred over going back.
   */
  match(heard: string, from: SongPosition | null = null, only?: Id): SongMatch | null {
    const path = this.follow(heard, from, only)
    if (!path.length) return null
    /*
     * Where the choir is, from the end of the line. Whether to believe it,
     * from the best of it.
     *
     * Two questions, and the same window answers them badly. The choir is at
     * the end of the line, because the line ends at now — showing the window
     * that scored highest puts up a slide they finished singing twenty-five
     * seconds ago. But whether a song is being sung at all is a question about
     * the whole half minute, and the strongest evidence in it is the honest
     * answer: a choir that sang one clear line and three mumbled ones has sung
     * the song, and reading only the last of the four throws it away.
     */
    const here = path[path.length - 1]
    let evidence = here
    let best = here
    let novel = here.novel
    for (const step of path) {
      if (step.itemId !== here.itemId) continue
      if (step.pairs > evidence.pairs || (step.pairs === evidence.pairs && step.cover > evidence.cover)) {
        evidence = step
      }
      if (step.fresh > best.fresh) best = step
      if (step.novel > novel) novel = step.novel
    }
    return { ...evidence, slideIndex: here.slideIndex, fresh: best.fresh, novel }
  }

  /**
   * Every slide one heard line passed through, in the order it passed through
   * them.
   *
   * The driver hands over about half a minute of singing at a time — a median
   * of thirty-two lyric words over twelve recorded services, which is two to
   * four slides — and scoring that as one thing produces one slide. Measured
   * across those services the follower entered 0.9 slides per song sung: it
   * found a song, showed a slide, and sat on it while the choir sang the rest.
   *
   * A window is about the length of one slide, so each window asks the
   * question the index can actually answer. Each is matched from where the
   * previous one landed, so a chorus repeating within the line is read as
   * moving forward rather than as the same slide four times.
   *
   * It is also a stricter test than the whole line, which is why it does not
   * cost accuracy to gain speed: three consecutive word pairs inside ten words
   * is a great deal harder to collide with than three pairs anywhere in forty.
   */
  follow(heard: string, from: SongPosition | null = null, only?: Id): SongMatch[] {
    const keys = lyricKeys(heard)
    if (keys.length < 3 || !this.slides.length) return []
    if (keys.length <= WINDOW_KEYS + WINDOW_STRIDE) {
      const whole = this.score(keys, from, from, only)
      return whole ? [whole] : []
    }
    const out: SongMatch[] = []
    let at = from
    for (let start = 0; start < keys.length; start += WINDOW_STRIDE) {
      const window = keys.slice(start, start + WINDOW_KEYS)
      if (window.length < 3) break
      // `novel` is against the song up, wherever the windows before this one have moved the place.
      const match = this.score(window, at, from, only)
      if (!match) continue
      at = match
      const last = out[out.length - 1]
      if (last && last.itemId === match.itemId && last.slideIndex === match.slideIndex) {
        // The same slide again is not a move; keep the better evidence for it.
        if (match.pairs > last.pairs) out[out.length - 1] = match
        continue
      }
      out.push(match)
      if (start + WINDOW_KEYS >= keys.length) break
    }
    return out
  }

  /** `only`: one song's slides alone, for a line the song up holds (`songUpHolds`). */
  private score(keys: string[], from: SongPosition | null, up: SongPosition | null = from, only?: Id): SongMatch | null {
    // Two keys is a coincidence waiting to happen; a sung line gives more.
    if (keys.length < 3) return null
    const grams = gramsOf(keys)
    const norm = this.weight(grams)

    // Unigrams of the heard line, which is what `cover` is a proportion of.
    let words = 0
    for (const gram of grams) if (!gram.includes(PAIR)) words += 1

    /* The slide the follower is on, whose words a rival has to beat. */
    const held = from
      ? this.slides.find((s) => s.itemId === from.itemId && s.slideIndex === from.slideIndex && !s.spansJoin)
      : undefined
    /* Every pair the song up can explain, for `novel`. */
    const upPairs = up ? this.sungPairs.get(up.itemId) : undefined

    let best: { slide: Indexed; score: number; pairs: number; hit: number; fresh: number; novel: number; stock: number } | null = null
    /*
     * The best score each song reached, not the best each slide reached.
     *
     * Margin exists to answer "could this be something else?", and within one
     * song the answer is always yes: a chorus is printed three times, so its
     * lines score identically on three slides and the margin is nil. Measured
     * that way a repeated line could never be acted on — and a repeated line is
     * most of what a choir sings. Between songs the question is real, and that
     * is where the margin is taken.
     */
    const bySong = new Map<Id, { score: number; slide: Indexed }>()

    /*
     * The words first, on their own.
     *
     * Where the choir already was is worth knowing, but it is not evidence
     * about what they are singing now — and applied as a multiplier it stopped
     * being a hint and became a decision. Weighted at a third above everything
     * else, the current song won against any challenger it was merely close to,
     * so the follower locked onto the first song of the morning and sat on its
     * fourth slide through three more: "Daily as I live" is a different song by
     * every word in it and still lost to a song already on the screen.
     *
     * So the raw scores are taken first and the prior only sorts out the
     * candidates that were already near the top of them.
     */
    const scored: Array<{ slide: Indexed; raw: number; pairs: number; hit: number; fresh: number; novel: number; stock: number }> = []
    let bestRaw = 0

    for (const slide of this.slides) {
      if (only !== undefined && slide.itemId !== only) continue
      let shared = 0
      let pairs = 0
      let hit = 0
      let fresh = 0
      let novel = 0
      let stock = 0
      for (const gram of grams) {
        if (!slide.grams.has(gram)) continue
        const idf = this.idf.get(gram) ?? Math.log(2)
        // A bigram is worth more than the two words it is made of: word order
        // is what tells two songs about the same thing apart.
        if (gram.includes(PAIR)) {
          pairs += 1
          shared += idf * idf * 2
          if (!held || slide.itemId === held.itemId || !held.grams.has(gram)) fresh += 1
          if (!upPairs || slide.itemId === up!.itemId || !upPairs.has(gram)) novel += 1
          if (stockPair(gram)) stock += 1
        } else {
          hit += 1
          shared += idf * idf
        }
      }
      if (shared <= 0) continue

      const raw = shared / (norm * this.weight(slide.grams))
      if (raw > bestRaw) bestRaw = raw
      scored.push({ slide, raw, pairs, hit, fresh, novel, stock })
    }
    if (!scored.length) return null

    /*
     * Only the near-best get the benefit of where the choir was.
     *
     * Inside this band the words genuinely cannot tell the candidates apart —
     * which is exactly the repeated-chorus case the prior exists for — and
     * outside it they can, so it has no business speaking.
     */
    const band = bestRaw * 0.82

    for (const { slide, raw, pairs, hit, fresh, novel, stock } of scored) {
      let score = raw
      if (from && raw >= band && slide.itemId === from.itemId) {
        score *= 1.06
        const step = slide.slideIndex - from.slideIndex
        if (step === 1) score *= 1.1
        else if (step === 0) score *= 1.04
        // Going back happens — a chorus comes round again — but it has to win
        // on the words rather than on where the follower already was.
        else if (step < 0) score *= 0.94
      }

      if (score > (bySong.get(slide.itemId)?.score ?? 0)) bySong.set(slide.itemId, { score, slide })
      if (!best || score > best.score) best = { slide, score, pairs, hit, fresh, novel, stock }
    }

    if (!best) return null
    /*
     * A rival that says the same thing is not a rival.
     *
     * Margin asks "could this be something else?", and a song saying the same
     * words is not something else — not to a congregation reading them. This
     * church's list holds "You Will Never Change" and "You Will Never Ever
     * Change" as separate songs, so a line of either scored a hundred against
     * both and nothing at all clear of the other. "You are the Lord, you will
     * never change, you will never ever change" — heard almost perfectly, and
     * covering the whole of the slide it named — reached the screens as
     * nothing, because the app could not decide which of two identical answers
     * to give.
     *
     * So the runner-up is taken from the songs that would put different words
     * up, and the near-duplicates are left out of it.
     */
    const chosen = best.slide
    const sameWords = (other: Indexed): boolean => {
      let shared = 0
      for (const gram of other.grams) if (chosen.grams.has(gram)) shared += 1
      return shared / Math.max(1, Math.min(other.grams.size, chosen.grams.size)) >= 0.6
    }
    let runnerUp = 0
    for (const [itemId, rival] of bySong) {
      if (itemId === chosen.itemId || sameWords(rival.slide)) continue
      if (rival.score > runnerUp) runnerUp = rival.score
    }

    const confidence = Math.round(Math.min(1, best.score) * 100)
    const margin = Math.round(Math.min(1, best.score - runnerUp) * 100)
    return {
      itemId: chosen.itemId,
      slideIndex: (chosen.slides ? beingSung(chosen.slides, keys) : chosen).slideIndex,
      confidence,
      margin,
      pairs: best.pairs,
      cover: best.hit / Math.max(1, words),
      fresh: best.fresh,
      novel: best.novel,
      stock: best.stock,
      hits: best.hit
    }
  }
}

/**
 * Whether a match is worth acting on.
 *
 * Three tests, because there are three ways to be wrong.
 *
 * Word order is the first and the one that does the work. A line nobody sang
 * can still collide with a song on a word or two — over the September sheets a
 * preacher saying "Romans" landed on "the river that never runs dry", because
 * the two sound alike once the vowels are gone. What it could not do was share
 * consecutive pairs, because it was not that line. Singing is.
 *
 * The other two are about the screen. A weak score means nobody is singing
 * anything on the list, and the right answer is to leave what is up alone. A
 * strong score with no margin means several slides fit equally — which is what
 * a repeated chorus looks like — and picking an arbitrary one of them is worse
 * than staying put.
 */
export const shouldFollow = (
  match: SongMatch | null,
  sameSong: boolean,
  /**
   * Whether the room is known to be singing, from the voice gate.
   *
   * Not a detail: it changes what the same score means. Words matched against
   * lyrics while a congregation is audibly singing are probably those lyrics
   * misheard; the same score off a preacher mid-sentence is a coincidence, and
   * no measurement of the words can tell those apart. "Please be seated and
   * open your bibles with me this morning" scores 72 against these sheets —
   * higher than the choir's own "I come before you today", which scores 48.
   * What separates them is not the score but that one of them was sung.
   */
  confirmedSinging = false
): boolean => {
  if (!match) return false

  /*
   * What one heard line is worth, on its own.
   *
   * This used to demand three consecutive word pairs from a single line, on
   * the evidence of a service where the congregation sang songs that were on
   * no sheet the church had loaded — so every match was wrong by construction
   * and single pairs at full confidence put three wrong songs on the screens.
   * That sample could only ever argue for a higher bar.
   *
   * Measured again on a service whose songs *were* loaded, three pairs threw
   * almost all of them away: "Your Glory Is Tangible" matched at a hundred
   * confidence on one pair and again on two, and one slide went up in an hour
   * and a half. What actually separates a song from a coincidence is not how
   * much one line carries but whether the next lines agree — a choir sings the
   * same song for a minute, while a collision moves on. So this is now only a
   * per-line bar, and `AGREE_LINES` says how many lines must agree before a
   * song reaches the screens — measured over ten services rather than two, and
   * paired there with a floor on the word-pairs one of those lines must carry,
   * which is what keeps a congregation singing off the sheet off the screens.
   *
   * Measured over a whole recorded service, with the three parts labelled by
   * hand — congregational worship of songs that were not on the sheet, then
   * twenty-five minutes of preaching, then the choir's own thanksgiving set:
   *
   *   the choir singing a song on the list   3 and 4 pairs, confidence 100
   *   worship of a song not on the list      1 pair, confidence 100
   *   a sentence of the sermon               1 pair, confidence 51
   *   the choir between songs                1 pair, confidence 85 and 91
   *
   * Confidence does not separate them: a single pair reaches a hundred as
   * readily on a line nobody sang. Three consecutive pairs did not happen once
   * outside the song that was actually being sung. So entering a song takes
   * three; following it from slide to slide takes one, because by then the
   * question is only which line of a song already established.
   *
   * The cost is that the first line of a set is usually missed and the song is
   * entered on its second, about twenty seconds late. That is the right way to
   * be wrong: a congregation reading the wrong song for a whole set is worse
   * than reading nothing for one line.
   */
  /*
   * Word order, and only for a song not already on the screens.
   *
   * Entering one is a question about whether anybody is singing it at all, and
   * order is what answers that: a preacher saying "Romans" collides with "the
   * river that never runs dry" on the consonants and cannot collide on the
   * pairs. Moving from one line of a song to the next is not that question.
   * The song is established, the room is still singing it, and the only thing
   * in doubt is which line — where the worst case is the wrong line of the
   * right song, and the alternative is a slide that never moves.
   *
   * It never moved. Word order is the first thing singing destroys: "Then
   * sings my soul, my Saviour God to Thee" reaches the follower as "Oh, and
   * see my soul, my second God to be", which shares two thirds of the words
   * and not one pair of them. Replaying what twelve services actually heard,
   * asking of a move only what is asked of any match:
   *
   *   slides entered per song found      1.95 -> 2.26
   *   the right line of the right song    53% -> 68%
   *   entries at the wrong time            14 -> 14
   *   singing with the right song up       43% -> 43%
   */
  if (!sameSong && match.pairs < 1) return false
  void confirmedSinging

  const floor = sameSong ? 20 : 45
  const clear = sameSong ? 2 : 5
  return match.confidence >= floor && match.margin >= clear
}

/**
 * How far ahead an unsettled line may move the screens on order alone: to the
 * next slide. Any other move has to be decided by the words — see `fastMove`.
 *
 * A choir sings forwards. Allowed to move anywhere in the song, the fast path
 * put up slides 4, 3, 4, 13, 2 and 3 of the same hymn inside a minute, and 1,
 * 4, 5, 4, 5, 2 inside the next — every one of them under two seconds from the
 * room, and half of them backwards. Replaying the follower's own recorded
 * inputs over eighteen minutes of a worship set, one rule at a time:
 *
 *                            slides shown   back to the one before   right line
 *   no unsettled moves at all      141                19                17%
 *   anywhere in the song           223                61                19%
 *   the next slide only            172                36                19%
 *
 * And over a second recording of the same eighteen minutes, which hears
 * different words because whisper's buffers fall where the wall clock puts
 * them:
 *
 *   no unsettled moves at all      129                25                21%
 *   anywhere in the song           196                48                27%
 *   the next slide only            147                34                24%
 *
 * Both agree on what is worth acting on: the fast path is worth having, and
 * restricting it to the next slide takes out a third to a half of the times
 * the screens went back to the line before. Neither can settle the right-line
 * column, where three points is three of the hundred and twenty-odd moments
 * the captions could settle and the two recordings disagree about the sign. So
 * this is a rule about flicker, and it is not paid for in accuracy.
 *
 * So one slide forward stays the step order alone may take. As the only step,
 * though, it was order standing in for words: on the GPU run of s14 it stopped
 * every unsettled line that named a chorus coming round or a slide two ahead —
 * 66 in the first nineteen minutes of worship — and left those moves to the
 * settled path, 2.6 s behind the room at the median.
 */
export const PROVISIONAL_STEPS = 1

/** Whether an unsettled line moves `from` to `to` on order alone. */
export const movesForward = (
  from: SongPosition,
  to: { itemId: Id; slideIndex: number },
  steps: number = PROVISIONAL_STEPS
): boolean => {
  if (to.itemId !== from.itemId) return false
  const step = to.slideIndex - from.slideIndex
  return step >= 1 && step <= steps
}

/** How many of the newest heard lyric keys a slide is judged on when order does not decide. */
export const PROVISIONAL_TAIL_KEYS = 8
/** A move back to the slide the screens left this recently is refused. */
export const PROVISIONAL_RETURN_MS = 5_000
/** A settled line naming the slide an unsettled move left this recently does not take the screens back. */
export const SETTLED_RETURN_MS = 6_000

/**
 * Whether the words decide a move order does not: the target slide's own words
 * carry more of the newest word pairs than the slide already up does. A tie is
 * a line printed on both, and choosing between them is worse than staying.
 */
export const wordsDecide = (there: number, here: number): boolean => there > here

/**
 * Whether an unsettled line may move the screens within the song that is up.
 *
 * One slide forward on order, as before; anywhere else in the song when the
 * words decide it; and never straight back to the slide just left. Replayed
 * over the whole 74-minute GPU run of s14, with the app's own clear after
 * forty-five seconds without a settled show, against one-forward alone:
 *
 *   in-song changes made earlier          19 of 83, median 3.0 s, p90 5.0 s; none later
 *   share of changes on unsettled text    23% -> 41%
 *   added moves the settled path made     18 of 19
 *   captions at the added moves           6 right, 0 wrong, 9 undecided
 *   straight back inside 5 s               3 -> 2
 *
 * Sent to a random other slide of the song instead, the settled path confirmed
 * 1 of 22 of the same moves. All of the gain is from one service: s12, s13 and
 * s15 add 0, 1 and 0 moves, so where a song is sung straight through this
 * changes nothing.
 */
export const fastMove = (
  from: SongPosition,
  to: { itemId: Id; slideIndex: number },
  left: (SongPosition & { at: number }) | null,
  at: number,
  there: number,
  here: number
): boolean => {
  if (left && left.itemId === to.itemId && left.slideIndex === to.slideIndex && at - left.at < PROVISIONAL_RETURN_MS) {
    return false
  }
  return movesForward(from, to) || wordsDecide(there, here)
}

/**
 * Whether a settled line naming `to` is the past speaking rather than a
 * correction: it names the slide an unsettled move left moments ago, and
 * settled text is older audio than the move it would undo.
 */
export const staleReturn = (
  left: (SongPosition & { at: number; settled: boolean }) | null,
  to: { itemId: Id; slideIndex: number },
  at: number
): boolean =>
  Boolean(
    left &&
      !left.settled &&
      left.itemId === to.itemId &&
      left.slideIndex === to.slideIndex &&
      at - left.at < SETTLED_RETURN_MS
  )

/**
 * How many heard lines must agree before a new song reaches the screens, and
 * how long they have to agree in.
 *
 * Ninety seconds because that is about how long a choir stays on one song.
 *
 * Three was chosen on two recorded services — one singing from its own library,
 * one singing songs the library did not hold — and it held up on both. On ten
 * it does not. Scoring the rule against what those services actually sang, with
 * their own songs loaded:
 *
 *   three in a row   28 of 119 songs   24%    2 put up at the wrong time
 *   two in a row     44 of 119 songs   37%   10 put up at the wrong time
 *
 * Two costs eight more wrong entries, and they are not what they look like.
 * Three of the ten are 19, 24 and 39 seconds outside the window they should
 * have been in — the ground truth's own clock, which is taken five minutes at
 * a time. The other seven land in the middle of preaching, twenty minutes and
 * more from any singing, where `shouldLookForSongs` is not looking: the
 * director only follows songs inside a singing item or shortly after singing
 * was heard, so the scoring harness sees them and a congregation does not.
 *
 * What is left is a rule that finds half again as many songs for a cost the
 * director already carries. Requiring the lines to be unbroken stays: allowing
 * gaps was measured too and bought two more songs for two more mistakes.
 */
export const AGREE_LINES = 2
export const AGREE_WINDOW_MS = 90_000
/**
 * Word pairs one of those agreeing lines must carry.
 *
 * Two agreeing lines on their own let a wrong song through to a congregation
 * singing off the sheet, which is the one thing the follower must never do.
 * Measured over the same ten services and that off-sheet recording:
 *
 *   two agreeing lines                  44 of 119   10 at the wrong time   1 invented
 *   two, one of them carrying 2 pairs    39 of 119    3 at the wrong time   1 invented
 *   two, one of them carrying 3 pairs    33 of 119    3 at the wrong time   0 invented
 *   three agreeing lines (what shipped)  28 of 119    2 at the wrong time   0 invented
 *
 * Three pairs is what a real line of a real song produces and a collision does
 * not, which is the same measurement the per-line bar was once built on — it
 * was only ever wrong in demanding it of every line rather than of one.
 */
export const AGREE_PAIRS = 3

/**
 * How much of an entering line must be in the slide, 0..1.
 *
 * `pairs` is an absolute count, so it grows with the length of the line: a
 * forty-word sentence of preaching gets forty chances to collide on a word
 * pair, and a four-word sung line gets four. That is how the pair count alone
 * admits "I had only started the registration in June so even by the time
 * we're supposed to..." as a song called "You Get The Glory" — three pairs,
 * and almost none of the sentence. Cover is a proportion, so length works
 * against a coincidence instead of for it.
 *
 * Measured over twelve recorded services, and over a recording of a
 * congregation singing songs the church had never loaded:
 *
 *   pairs >= 3                127 of 269 songs   10 put up at the wrong time
 *   pairs >= 3, cover >= 0.2  126 of 269         5
 *   pairs >= 2, cover >= 0.2  142 of 269         9   but puts songs up during
 *                                                    the sermon, and claims one
 *                                                    for worship that was never
 *                                                    loaded
 *
 * Two pairs finds fifteen more songs and is tempting. It is not taken: those
 * false entries are a congregation reading the wrong words, which is worse
 * than reading none, and cover cannot separate them — "Oh glorious God, we
 * praise Your name" covers three quarters of a slide it was never sung from.
 * What cover does do is halve the wrong-time entries at the cost of one song.
 *
 * Two pairs do take the screens from one song to another, under guards this
 * bar never had — see `switchesSooner`.
 */
export const AGREE_COVER = 0.2

/**
 * How much of a line must be the song's own words for two pairs to be enough.
 *
 * Three pairs is asked because a pair count grows with the length of the line:
 * forty words of preaching get forty chances to collide and a sung line gets
 * four. A line that is almost entirely the song's words is not that case, and
 * some songs cannot produce three pairs at all — "You are the Lord, you will
 * never change, you will never ever change" is most of the song, heard nearly
 * word for word, and carries two, because the song has three distinct words
 * in it.
 *
 * Measured over twelve services' transcripts, with the near-duplicate margin
 * fix in place, against the rule as it was:
 *
 *   bar          songs   at the wrong time   right song up   wrong song up   blank
 *   three pairs   61            14                43%             46%         11%
 *   or 2 at 0.60  68            19                50%             48%          2%
 *   or 2 at 0.65  67            17                52%             46%          2%
 *   or 2 at 0.70  65            17                43%             45%         11%
 *
 * 0.65 is taken. Six more songs and nine points of singing that had a blank
 * screen now have the right words on it, and the wrong song is on the screens
 * no longer than it was — 46% either way. The three extra entries at the wrong
 * time are the price, and they do not show up as time because they are
 * corrected by the next line that disagrees.
 */
export const WHOLE_LINE_COVER = 0.65
/** And how many of the song's words it must actually be, as a count. */
export const WHOLE_LINE_WORDS = 4

/**
 * Whether the choir has stayed on a song long enough to put it up.
 *
 * The judgement that `shouldFollow` cannot make, because it sees one line at a
 * time. A line of a song nobody is singing scores as well as a line of one
 * they are; what a song produces and a coincidence does not is agreement over
 * time. Kept here rather than in the director so the rule is one thing, in one
 * place, and can be measured against a recording without a running app.
 */
export class SongEntry {
  /**
   * Whether a heard line is enough to put its song on the screens.
   *
   * `fresh` is how many consecutive word pairs the line shared with the slide
   * that the song already on the screens cannot itself explain, and that alone
   * decides it. With nothing up it is simply the word pairs. With a song up it
   * is what stops a mangled line of the song being sung from being read as a
   * different one: "how great, how great, how great" is three pairs for "How
   * Great Is Our God" and two of them belong equally to "How Great Thou Art",
   * which is what the choir was actually singing. Nobody sings a line without singing its words
   * in order, so a run of three is something only the song being sung
   * produces: over ten recorded services and a recording of a congregation
   * singing off the sheet entirely, no line outside a real song ever reached
   * three.
   *
   * This used also to demand that a second line agree. The idea was that
   * agreement over time separates a song from a coincidence, and it does — but
   * once a three-pair line is required anyway, agreement can only ever throw
   * away songs that had already proved themselves. It threw away a great many.
   * A worship set alternating between "How Great Thou Art" and "How Great Is
   * Our God" never produced two consecutive lines naming the same one, so a
   * line at full confidence, full margin and four word pairs was discarded for
   * want of a partner and fifteen minutes of singing reached a blank screen.
   *
   * Measured over ten services, the same recordings either way:
   *
   *   two agreeing lines, one of three pairs   33 of 97   nothing invented
   *   one line of three pairs                  44 of 97   nothing invented
   *
   * Eleven more songs, and still nothing at all shown to the congregation
   * singing off the sheet. `worthCounting` is whether the line cleared the
   * per-line bar; a line that did not cannot enter anything.
   */
  observe(
    _itemId: Id,
    _at: number,
    worthCounting: boolean,
    fresh: number,
    cover: number,
    hits = 0,
    /**
     * The share of the voice gate's recent verdicts called voiced, or
     * undefined when no gate is reporting (a recogniser that has none).
     */
    voicedShare?: number
  ): boolean {
    if (!worthCounting) return false
    if (fresh >= AGREE_PAIRS && cover >= AGREE_COVER) return true
    /*
     * Or a line that is almost all of a song's own words, from a song too
     * short to give three pairs of them.
     *
     * Four words is what stops it admitting the short slide. "You are the
     * Lord, you will never change, you will never ever change" shares Lord,
     * never, change and ever; "Forever and ever" has only three words in it,
     * so a preacher who says two of them covers most of the slide and enters
     * a song nobody was singing — which is what the recorded negative controls
     * caught when this had no floor on the count.
     *
     * And only while the room is heard making music, the question the switch
     * puts to the gate for its own two pairs. Two pairs of a song's words are
     * what a prayer quoting it produces too: on the GPU run of s12 the close
     * of the opening prayer, "his light will shine, shine upon the world",
     * entered Shine, Jesus, Shine over a blank screen at 13:45 with the gate
     * calling nothing voiced, nineteen seconds before the choir began it. Asked
     * the gate, the song entered at 14:04 on the choir's first line, through
     * three pairs. Over eight recorded services and 55 lists of other
     * services' songs it removed three false entries in speech and cost one
     * real song five seconds; every whole-line entry in all of them came at a
     * voiced share of 0.27 or less, or at 1.00.
     */
    if (voicedShare !== undefined && voicedShare < SWITCH_VOICED_SHARE) return false
    return fresh >= 2 && cover >= WHOLE_LINE_COVER && hits >= WHOLE_LINE_WORDS
  }

  /**
   * Kept for the director, which drops its place when the part of the service
   * changes or the list it is searching does. There is nothing accumulated to
   * clear any more.
   */
  reset(): void {}
}

/**
 * How long the song up must go without a settled line agreeing with it before
 * a line naming another song may switch to it. See `switchesSooner`.
 *
 * Ten seconds was measured too: run A of s14 then went back and forth between
 * Great Are You Lord and Great Mountains at 33:00-33:14, two songs the choir
 * was moving between. Fifteen does not.
 */
export const SWITCH_AFTER_MS = 15_000
/** The fresh word pairs a switch asks for, where `SongEntry` asks three. */
export const SWITCH_PAIRS = 2
/**
 * The share of the voice gate's recent verdicts that must be voiced.
 *
 * The sheet alone is not enough: s12's opening prayer sits inside an item the
 * sheet calls Praise, and at 16:22 it said a line of Shine, Jesus, Shine at two
 * pairs. The gate called 0.36 of those ten seconds voiced. Sung lines with a
 * quiet song up clear half on 36 of 41 (run A) and 39 of 42 (run B).
 */
export const SWITCH_VOICED_SHARE = 0.5
/** Over how much of the gate's most recent verdicts that share is taken. */
export const SWITCH_VOICED_WINDOW_MS = 10_000

/**
 * Whether a settled line may take the screens from a song that has gone quiet
 * to the song it names, on less than `SongEntry` asks.
 *
 * A switch, never an entry. There must already be a song up and the line must
 * name another; with nothing on the screens only `SongEntry` can put a song
 * there, so this never puts words over a blank screen.
 *
 * When a worship set moves on, the settled lines name the next song within a
 * few seconds and pass `shouldFollow`, but most carry two fresh word pairs, not
 * three, and `SongEntry` holds them. On the GPU runs of s14 that third pair was
 * 52 to 65% of the wait from the choir's first words to the song on the
 * screens. Two pairs are enough here when all of these hold:
 *
 *   worthCounting   the line cleared the per-line bar
 *   singingItem     the order of service says this part sings
 *   sinceSungMs     no settled line's own new words have agreed with the song
 *                   up for SWITCH_AFTER_MS; a song still being sung is agreed
 *                   with every few seconds (`newWordsAgree`)
 *   voicedShare     the gate hears music, SWITCH_VOICED_SHARE of its last
 *                   SWITCH_VOICED_WINDOW_MS
 *   match.cover     the words are in the slide, AGREE_COVER as for an entry
 *
 * The line's new words, because the match is made over the last half minute:
 * once the choir moves on it goes on naming the song they left, from the lines
 * before, and every such line used to count as agreeing. On s16's thanksgiving
 * "is a mighty mighty God", a line old, kept My God Is a Good God agreed with
 * while the room sang One Thing We Ask of You, and the switch came 41 s after
 * the choir; a paragraph sent again with nothing added agreed with Miracle Papa
 * and held You Are Good back 12 s. Replayed, with the cap below unchanged:
 *
 *                     right song up   another song up   words on the screens
 *   s16 thanksgiving   450 -> 494 s     320 -> 276 s
 *   s14 run A                           7.3 -> 6.8%        17.4 -> 17.7%
 *   s14 run B                           6.5 -> 6.2%        18.9 -> 19.1%
 *   s14 run C                          12.1 -> 11.6%       14.2 -> 14.8%
 *   s14 old machine                    21.6 -> 16.0%       46.3 -> 51.2%
 *   s12, s13, s15                       unchanged
 *
 * With the sheet held at Praise and another service's songs mixed in, 28
 * lists: no switch in speech, and three more switches to a song nobody sang,
 * up 9, 14 and 16 s.
 *
 * And only until `untilMs` of `sinceAgreedMs`, any line agreeing as before,
 * which the director passes as its SONG_STALE_MS.
 * Forty-five seconds is where it already stops trusting the song up and asks
 * the model which song this is, so the switch has fifteen to forty-five
 * seconds, the model everything after, and they never both answer. Without
 * that cap, with the sheet held at Praise for a whole service (the Sep 8
 * condition), a five-second burst of music in a prayer lifted the voiced share
 * to 0.55 and put a song from another service's list over one that had gone
 * 396 s unagreed. It stayed seven minutes.
 *
 * Counting the cap from the new words too was measured, and it is the cap
 * that stops that: songs go quiet sooner, so switches the old agreement kept
 * inside the window fell out of it (s14 run A lost two), and lifting the cap
 * to win them back switched to another service's song during a prayer, for
 * 415 s. So the switch hears the choir stop on the new words and hands over to
 * the model on the old clock.
 *
 * The two-pair bar measured at AGREE_COVER and rejected there is a different
 * rule. It was asked of every line in every part of the service, with or
 * without a song up, and it put songs up during sermons. A sermon is not an
 * item that sings, and preaching does not hold the gate at half voiced for ten
 * seconds: over six recorded services this switched in no spoken part, and
 * with the sheet held at Praise all service, in none once capped.
 *
 * And the two pairs have to be new to the whole of the song up, not only to
 * the slide it is on (`SongMatch.novel`). A slide is two lines, so a song's own
 * chorus is fresh against its verse, and the songs on one list share phrases.
 * On s13 (2 Oct, NVIDIA) How Great Thou Art was up on its first verse when the
 * leader said "How great thou God?" over the band. "Thou" is one consonant and
 * drops out, so that is "how great God": two pairs of How Great Is Our God,
 * and "how great" is How Great Thou Art's own chorus. It switched at 1701 s,
 * and the same-song bar, which asks no word order, then held How Great Is Our
 * God through a song off the list and through How Great Thou Art's chorus,
 * until 1929 s. On s14 "Oh Lord, you are great" is the tail of Great Mountains
 * and the hook of Great Are You Lord, and the switch took Great Mountains down
 * for a few seconds at a time, again and again, while the room sang it.
 *
 * One shared pair is still enough beside a new one when the line's own new
 * words carry the named song (`newPairs`): "I praise you, I praise you oh
 * Lord" is a song's first line though "praise Lord" is the song up's too.
 * Replayed (song-switch-replay.mjs, NOVEL=0 against the rule) over every
 * follower log kept, 2 Oct's live s12-s14 among them: it can only take
 * switches away, so only the 29 logs with one can change, and 14 did.
 * Switches 126 -> 98, and the captions read by hand where they disagree:
 *
 *   s13 2 Oct        How Great Is Our God at 1701 s, wrong for 233 s: gone
 *   s14 2 Oct        Great Are You Lord over Great Mountains at 32:26 and
 *                    33:35, each taken back in 6 s, and a We Worship You /
 *                    Lord You Are Good flip: gone
 *   s14 A-D, 14 Sep  the same switch at 33:26-34:04 on all five, while the
 *                    captions have Great Mountains' "oh Lord, you are great"
 *                    until 34:12: gone
 *   s14 D, a slice  I Stand Amazed at 29:22 on "I don't have any comments for
 *                    you": gone, and Great Are You Lord after it, so At The
 *                    Mention of Your Name stays up 15 s into You Are Great
 *   s14 C, D, slice  From My Spirit 6 s sooner
 *   s16 run 2        One Thing We Ask Of You at 125:36 on "lift up", while
 *                    the room sang "He lifts me up" until 127:02: gone
 *   later            on A and B Great Are You Lord still goes up wrongly,
 *                    11 s on, through the entry bar, and holds I Stand Amazed
 *                    back 8 and 5 s; on the rebuilt s08 a switch the captions
 *                    cannot place, 19 s later
 *   twins            five switches between two files of one song (We Worship
 *                    You and Lord You Are Good; Shine, Jesus, Shine and Set
 *                    Our Hearts On Fire) not made: the same song stays up, and
 *                    the right slide's words 1 to 4 points less on three logs
 */
export const switchesSooner = (
  match: SongMatch,
  worthCounting: boolean,
  sinceSungMs: number,
  sinceAgreedMs: number,
  untilMs: number,
  singingItem: boolean,
  voicedShare: number,
  /** The named song's word pairs in the line's own new words (`SongIndex.pairsInSong`). */
  newPairs = 0
): boolean =>
  worthCounting &&
  singingItem &&
  sinceSungMs >= SWITCH_AFTER_MS &&
  sinceAgreedMs < untilMs &&
  voicedShare >= SWITCH_VOICED_SHARE &&
  match.fresh >= SWITCH_PAIRS &&
  (match.novel >= SWITCH_PAIRS || (match.novel >= 1 && newPairs >= 1)) &&
  match.cover >= AGREE_COVER

/**
 * Whether the song up keeps the screens from a line naming another song,
 * because it holds every word pair the line shares with that song.
 *
 * `SongEntry` asks three fresh pairs, and `fresh` is taken against the slide
 * up, not the song: any line the song up sings on another slide is fresh
 * against this one. Two files of one song are that on every line. On s01
 * (2 Oct, NVIDIA) the list held "In My Life / You Get The Glory" and "I've
 * Come Back To Say", one medley filed twice, and from 25:26 to 27:37 the room
 * sang it. "You get the glory, you get the praise" is a slide of both, so the
 * line naming the file not up carried three fresh pairs and the entry bar
 * took it: seven entries in two minutes, back and forth, the same words up
 * each time and the operator's playlist highlight jumping between the files.
 * The first was right: "I've come back to say" is the second file's own line.
 *
 * So with a song up, a line naming another song takes the screens only on a
 * pair no part of the song up holds (`SongMatch.novel`), as a switch already
 * must; the whole-line entry the same. A line over the entry bar that the song
 * up holds is read again inside the song up (`SongIndex.match`'s `only`) and
 * followed like any line naming it, so the screens go to the song up's own
 * slide of those words rather than staying where they were. A line under the
 * bar is untouched: read inside the song up as well, every line naming any
 * song with a phrase in common moved the slide and counted as agreeing, and
 * 43 of the logs below changed, with 430 s more song up in spoken parts.
 * With nothing up there is nothing to hold, and an announced song only ever
 * goes up over nothing.
 *
 * Replayed (song-switch-replay.mjs, HELD=0 against the rule) over 67 follower
 * logs: every one listed at `hookHeld`, 2 Oct's live s12-s16, s01 to 28:40,
 * and the lead's 19 slices of 2 Oct. 12 change, song changes 396 -> 374,
 * switches 105 -> 109, and nothing else moves: entries to a song the song up
 * does not hold, and the share of placed moments with the right song up (23.7
 * -> 23.8%) or words on the screens (12.6%), are as they were. The captions,
 * read where they differ:
 *
 *   s01 2 Oct           the six flips after 25:26 gone; I've Come Back To
 *                       Say stays up, on its own slides, until My Everything
 *   s14 A, B            Lord You Are Good over the We Worship You / You Are
 *                       Good medley (which holds all of it) and back, gone;
 *                       Great Are You Lord over Great Mountains at 34:15,
 *                       wrong, gone, and I Stand Amazed up 5 and 8 s sooner
 *   s14 0914, ctx1      the same Lord You Are Good flip and back, gone
 *   s14 D, wh0925w      We Worship You up 10 s later by the switch, on "you
 *                       are good all the time"; Lord You Are Good meanwhile
 *                       on "We worship You for who You are", its own slide
 *   s14 nv0925w, live-base, sep-base, sep-mdx
 *                       You Are Great over At The Mention of Your Name, whose
 *                       slides 4 and 5 are You Are Great word for word, gone;
 *                       Great Are You Lord 3 s sooner
 *   s04 rebuilt         two files of Ebenezer, a flip and back, gone
 *
 * Words on the screens fall on s01, 62.2 -> 60.6% of its placed moments, and
 * on three s14 slices, 33.7 -> 32.6%, and rise on four others: where only the
 * file not up has a slide of just the line being sung ("Thank you, Thank
 * you"), the song up shows the slide it holds those words on, with more
 * around them.
 */
export const songUpHolds = (match: SongMatch, songUp: Id | null): boolean =>
  songUp !== null && match.itemId !== songUp && match.novel < 1

/**
 * Whether every word pair a line shares with the slide it names is two of the
 * pulpit's words (PULPIT_KEYS): "praise God", "praise the Lord", "just want to
 * say thank".
 *
 * Those pairs are lyrics, and they are what every testimony and prayer says.
 * On s01 (2 Oct, NVIDIA), in the item after the testimonies, "Can we give God
 * some praise for healing in the house? Hallelujah. Praise God. Praise God."
 * put the praise medley Thank You Lord up over nothing on three such pairs,
 * and at 120:39, in the closing item, a birthday prayer's "And we just want to
 * say thank you" put up I've Come Back To Say's "I just want to say, thank
 * You". The gate was no help: 0.64 and 0.36. So outside an item the sheet
 * calls singing such a line enters nothing; inside one it still does, for a
 * choir sings "Praise the Lord, oh my soul". It only ever holds an entry:
 * moving a song already up, a switch and an announced song are as they were.
 *
 * Replayed (song-switch-replay.mjs, STOCK=0 against the rule) over 70
 * follower logs: those two entries go and nothing else changes. Asked in every
 * item (STOCK=all, before "just", "want" and "say" were among the words) it
 * also took out six flips on s05 (14 Sep) between You Are
 * Good and Dependable God / Jesus You Are So Good while the choir sang "Jesus,
 * you are good"; asked outside singing items, no line of a real song in the
 * 70 is made of these pairs alone.
 */
export const pulpitOnly = (match: SongMatch): boolean => match.pairs > 0 && match.stock >= match.pairs

/** A song's runs: three of its words in their order on one of its slides. */
export const songRuns = (item: ServiceItem): Set<string> => {
  const runs = new Set<string>()
  for (const slide of item.slides) {
    const keys = lyricKeys(slideText(slide))
    for (let i = 0; i + 3 <= keys.length; i += 1) runs.add(keys.slice(i, i + 3).join(' '))
  }
  return runs
}

/** More words than this in the half minute a match was read over is talk: sung, a half minute rarely holds 70. */
export const TALK_WORDS = 70

/**
 * Whether a line that would put a song up (an entry, or a switch from the song
 * up) names it on common words while the room talks: the line holds none of
 * the song's runs (`songRuns`), and the half minute the match was read over
 * holds more than TALK_WORDS words, or the gate called under
 * SWITCH_VOICED_SHARE of its last ten seconds voiced (`voicedShare`, undefined
 * when no gate reports).
 *
 * Word pairs are what preaching and prayer make of a song: "you are holy",
 * "praise the Lord" are in a hundred songs and in every sermon. Replayed with
 * the worship team's lists on 19 services (12 Dec 2026, judged by the sung
 * lines and the church operator's own screens), the matcher put up 86 songs,
 * 31 of them nobody sang, 11 of those in the sermon, a prayer or the close.
 * The line that entered held no run of the song for 14 of the 31 and 12 of
 * the 55 right ones, and the right ones of those came while the room sang:
 * the half minute holds 54 words at the median while a song is entered right
 * (67 at the 75th), 53 for a wrong one but 91 at its 75th. This holds 7 of
 * the 31 and none of the 55.
 */
export const talkedEntry = (runs: Set<string>, line: string, heard: string, voicedShare?: number): boolean => {
  const keys = lyricKeys(line)
  for (let i = 0; i + 3 <= keys.length; i += 1) if (runs.has(keys.slice(i, i + 3).join(' '))) return false
  return wordsHeard(heard) > TALK_WORDS || (voicedShare !== undefined && voicedShare < SWITCH_VOICED_SHARE)
}

/**
 * Whether a song the model named is taken, by what the gate heard as it was
 * asked: outside an item the sheet calls singing, only while it heard music.
 *
 * The model is asked whenever nothing is up and a set seems to be running,
 * and a set seems to run for three minutes after any line matched a lyric,
 * which a testimony's "thank God" does. On s01 (2 Oct) it was asked every
 * half minute through the testimonies and into The WORD, and at 60:45, on "So
 * I just want to thank God" with the gate at 0.09, it named Thank You Lord and
 * the line's "just want" and "want thank" bore it out.
 *
 * Replayed (MODEL_GATE=0 against the rule) over 70 follower logs, six model
 * entries go and nothing else changes, all of them over speech: that one;
 * Shine, Jesus, Shine in s12's Bible study on "Let's read verse 5", on two
 * runs; Hosanna in s15's sermon on "the King of Kings and Lord of Lords"; and
 * Adonai on two runs of s14, in the prayer that opens The WORD after the song
 * had ended, "we glorify you, we magnify you ... as we stand on this last
 * Sunday of August". With `pulpitOnly`'s first entry, a song up in spoken
 * parts 14142 -> 13775 s.
 */
export const modelHeard = (gateReporting: boolean, voicedShare: number, singingItem: boolean): boolean =>
  !gateReporting || singingItem || voicedShare >= SWITCH_VOICED_SHARE

/**
 * The most distinct word pairs a song's whole lyric can hold and be a hook:
 * the three the entry bar asks of one line. See `hookHeld`.
 */
export const HOOK_PAIRS = AGREE_PAIRS
/** The hook's own word pairs a line's new words must carry: what a switch asks of a whole line. */
export const HOOK_NEW_PAIRS = SWITCH_PAIRS

/**
 * Whether a line naming a hook is kept off the screens.
 *
 * A hook is a song whose whole lyric holds no more distinct word pairs than
 * the entry bar asks of one line: one short phrase, repeated. The bar trusts
 * three consecutive pairs because only singing a song produces them, and for
 * a hook those three pairs are the whole song, which is also its title, and a
 * leader says the title. On s08 (2 Oct, NVIDIA) "Every Mountain Move" is
 * "Every mountain move oh" fifteen times over, and "now" and "move" share a
 * sound key, so two sentences said over the room carried all three pairs:
 *
 *   482 s, the leader over the band while the room sang the In Every Situation
 *   medley: "it's time to declare now that every 12 pounds will come alive and
 *   every mountain we move". The medley's own words had agreed seconds before;
 *   the hook took the screens for about twenty seconds of it.
 *   2500 s, The WORD, the preacher: "Mountain be thou move, and every mountain
 *   standing in the way of the people of God". The hook went up over the
 *   sermon, the gate calling 0.30 of the last ten seconds voiced.
 *
 * So a hook is trusted no further than the switch: it takes the screens only
 * while the gate hears music (where the gate reports), only on a line whose
 * own new words carry two of its pairs, and never from a song whose own words
 * were heard in the last `SWITCH_AFTER_MS`. The new words because the match is
 * made over the last half minute: after the leader says the hook, every line
 * names it for a while, whatever is being said now. No longer song is affected.
 *
 * Replayed (song-switch-replay.mjs, HOOK=0 against the rule) over every
 * follower log kept: s14 runs A to D, its Sep 14 run and seven NVIDIA and
 * whisper slices of its worship and three of its sermon; s12 three ways; s13;
 * s15; s05; s16's eight slices and two whole runs; s02-s11 rebuilt from their
 * reports; and both s08s. Every log but s08 is unchanged. On s08:
 *
 *                       song entries     another song up   right song up
 *   s08 2 Oct (NVIDIA)    20 -> 16         8.5 -> 7.8%       15.0 -> 15.2%
 *   s08 14 Sep (whisper)  18 -> 15         9.4 -> 9.0%       13.0 -> 13.4%
 *
 * Gone on 2 Oct: the hook at 482 s and the medley's switch back, the hook in
 * the sermon, and the leader's "we are going to say that every mountain will
 * move" at 6:59 (gate 0.20), which the captions count as the song because they
 * hear him say it. On 14 Sep: that declaration again, and a wrong switch at
 * 13:47 whose new words carried one pair of the hook, with its correction. No
 * song went up later anywhere. (The 2 Oct log is rebuilt from its saved
 * transcript, sentences timed by word count, and 14 Sep's gate verdicts for the
 * same audio; the run kept no follower log.)
 */
export const hookHeld = (
  songPairs: number,
  /** Since the song up was last sung (`newWordsAgree`, or it went up); Infinity with nothing up. */
  sinceSungMs: number,
  /** The hook's own word pairs in the line's new words. */
  newPairs: number,
  /** The share of the gate's recent verdicts called voiced, or undefined when no gate is reporting. */
  voicedShare?: number
): boolean =>
  songPairs <= HOOK_PAIRS &&
  (sinceSungMs < SWITCH_AFTER_MS ||
    newPairs < HOOK_NEW_PAIRS ||
    (voicedShare !== undefined && voicedShare < SWITCH_VOICED_SHARE))

/**
 * A leader handing a song to the room: "Choir, please help us with this song",
 * "let's sing", "sing it with me".
 */
const SONG_ANNOUNCED =
  /\b(?:help us with (?:this|the|that) song|let'?s (?:all )?sing|let us (?:all )?sing|sing (?:it )?with me|sing along|sing this song|lift up (?:a|this) song)\b/i
/** Whether a line hands a song to the room, in the language of the service. */
export const announcesSong = (text: string): boolean => heardWords()?.song(text) ?? SONG_ANNOUNCED.test(text)
/** How long after such a line `announcedEntry` stays open. */
export const ANNOUNCED_MS = 30_000

/**
 * Whether a song goes up over nothing because it was just announced and the
 * room's first lines are its own.
 *
 * Entry asks three fresh pairs because nothing else says anybody is singing.
 * An announcement says so: on s13 (2 Oct, NVIDIA) the leader said "Let's be on
 * our feet as we begin to worship our God. Choir, please help us with this
 * song" at 3438 s and sang "From the rising... Your name is to be our Lord".
 * Every half-minute window named From The Rising Of The Sun at one pair, 69/54
 * and clear of everything else, for a minute and a half, inside an item the
 * sheet calls The WORD, and nothing went up. Two settled lines in a row naming
 * the same song, each passing the per-line bar, inside ANNOUNCED_MS of the
 * announcement, with nothing on the screens and the gate hearing music (where
 * it reports), are enough. Replayed over every follower log kept, 51 of them,
 * the phrases come 8 times; this entered From The Rising Of The Sun at 3443 s,
 * 7 s after its first line (gate 0.55), and nothing else anywhere.
 */
export const announcedEntry = (
  sinceAnnouncedMs: number,
  songUp: boolean,
  match: SongMatch,
  worthCounting: boolean,
  /** The previous looked-at settled line's song, and whether it passed the per-line bar; null if none. */
  before: { itemId: Id; good: boolean } | null,
  /** The share of the gate's recent verdicts called voiced, or undefined when no gate is reporting. */
  voicedShare?: number
): boolean =>
  sinceAnnouncedMs <= ANNOUNCED_MS &&
  !songUp &&
  worthCounting &&
  Boolean(before?.good) &&
  before!.itemId === match.itemId &&
  (voicedShare === undefined || voicedShare >= SWITCH_VOICED_SHARE)

/** Word pairs a settled line naming the song up must carry while the gate hears speech. */
export const SPOKEN_FOLLOW_PAIRS = 1

/**
 * Whether a settled line naming the song already up may move its slide and
 * count as agreeing with it.
 *
 * `shouldFollow` asks such a line for no word order, because singing destroys
 * it. Speech does not, and a prayer after a song agrees with it on vocabulary
 * alone: on the GPU run of s12 the prayer and Bible-study recap after Shine,
 * Jesus, Shine moved its slides every five to twenty seconds from 15:42 until
 * the sheet moved on at 20:31 — "Bible study. So what did we talk about last
 * week?" agreed with it on no word pair at all. Every one of those moves also
 * re-showed the song, which kept the program's own hold from ever taking it
 * down. So while the gate is reporting and calls under SWITCH_VOICED_SHARE of
 * its last SWITCH_VOICED_WINDOW_MS voiced, the line needs a word pair. While
 * the gate hears music, or is not reporting, nothing changes.
 *
 * Replayed over eight recorded services:
 *
 *   s12 GPU, 15:42-20:31      settled moves 37 -> 4, visible moves 25 -> 4
 *   song up in spoken parts   2839 -> 2451 s, before the program's hold takes
 *                             off a song no longer shown again
 *   entries                   none removed, delayed or added
 *   a gate that mis-hears     with half of every minute's verdicts called
 *   the choir                 speech, no sung line refused on three recordings
 *                             of s14 and one same-slide agreement on a fourth
 *
 * It does not take a song down: inside an item the sheet calls singing the
 * director still holds its place until the sheet moves on.
 */
export const followsSongUp = (match: SongMatch, gateReporting: boolean, voicedShare: number): boolean =>
  !gateReporting || voicedShare >= SWITCH_VOICED_SHARE || match.pairs >= SPOKEN_FOLLOW_PAIRS

/**
 * Whether a settled line's own new words agree with the song up: matched on
 * their own, they name it, with a word pair or two of its words.
 */
export const newWordsAgree = (match: SongMatch | null, songUp: Id): boolean =>
  Boolean(match) && match!.itemId === songUp && (match!.pairs >= 1 || match!.hits >= 2)

/**
 * The list an item searches beside the service's: the next item's, or null.
 *
 * An item that names no list searches the service's, and on 27 Sep that was
 * the opening worship's. The room began the thanksgiving set during the
 * Father's Blessing, an item with no list that does not sing, so nothing it
 * sang was on the list being searched: replayed on 2 Oct, nothing went up from
 * 6916 s, where Oluwa e tobi began, until sustained singing moved the service
 * into the thanksgiving at 7042 s; on 28 Sep, held in that item until 7560 s,
 * two songs of twelve went up. The order of service names the songs coming
 * next, and a room that starts them early is singing from that list.
 *
 * So an item that does not sing and names no list searches the next item's
 * list too, when that item sings from one of its own. The next item only, for
 * the reason the tracker's singing rule stops at one. The entry bar, the hook
 * hold and the announced entry are asked of these songs as of any, and the
 * model is asked with both lists.
 *
 * Replayed with each item's own list (song-switch-replay.mjs ITEM_LISTS=1,
 * NEXT_LIST=0 against the rule), against the song timelines audited from the
 * recording, the model's recorded answers only:
 *
 *   28 Sep    Consuming Fire up at 2110 s in the video item, not 2262 s:
 *             right song +140 s. Thanksgiving: Victory Eben, Come Let's Praise
 *             and My God Is a Good God up 9-21 s after the room began them:
 *             right song 64 -> 277 s, another song 28 -> 117 s
 *   2 Oct     Oluwa e tobi up at 6974 s, 71 s after the room began it (the
 *             whole-line bar), then left up over Glory Be and Tu waraya mama,
 *             which the follower cannot place: right 341 -> 345 s, another
 *             song 247 -> 365 s; 291 s once the idle clear asks for the song
 *             up's own words, which took it down at 7022 s
 *   the rest  s16's other 17 logs unchanged; every other service names one
 *             list for the whole morning, so this never applies there
 *
 * As a control, every list the plan holds searched in every item with none
 * that does not sing (NEXT_ALL=1) — the sermon, both prayers, the
 * announcements — on s16's three whole runs: no entry that was not the song
 * the room was singing.
 */
export const nextListFor = (
  sessions: ReadonlyArray<Pick<Session, 'kind' | 'playlistId'>>,
  index: number,
  /** The service's own list, which every item without one already searches. */
  serviceList: Id | null
): Id | null => {
  const here = sessions[index]
  const next = sessions[index + 1]
  if (!here || !next || here.playlistId || segmentSings(here.kind)) return null
  if (!segmentSings(next.kind) || !next.playlistId || next.playlistId === serviceList) return null
  return next.playlistId
}

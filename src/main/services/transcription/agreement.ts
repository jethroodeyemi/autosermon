/**
 * Deciding which words are safe to show as final while somebody is still
 * speaking.
 *
 * A speech model given a growing window changes its mind about the end of
 * what it has heard and almost never about the beginning. LocalAgreement uses
 * exactly that: run the model on the whole buffer, run it again a moment later
 * on the buffer plus what has arrived since, and treat the words the two
 * passes agree on as settled. The rest is shown, but marked provisional, and
 * replaced by the next pass.
 *
 * This is what lets a thirty-second window feel live. The old driver cut the
 * audio into three-second pieces so that each piece could be finished quickly,
 * and paid for it in accuracy — whisper was trained on thirty seconds of
 * context and had been given three. Here the model always sees the whole
 * sentence; only the *decision* about which words are final is incremental.
 *
 * Everything is in seconds from the start of capture rather than positions in
 * a buffer, because the buffer is trimmed as words are settled and positions
 * in it would stop meaning anything.
 */

/** A recognised word and when it was said, in seconds since capture began. */
export interface Word {
  text: string
  start: number
  end: number
}

/** The words a pass settled, and the ones it is still unsure about. */
export interface Agreed {
  confirmed: Word[]
  tail: Word[]
}

/**
 * What two spellings of the same word have in common.
 *
 * Capitalisation and punctuation differ between passes far more often than
 * the words do — "Lord," and "lord" are the same agreement — so they are not
 * allowed to withhold it.
 */
export const wordKey = (text: string): string =>
  text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}']/gu, '')

/**
 * A word that has waited this long behind the newest audio is settled on the
 * strength of one pass alone.
 *
 * Agreement needs a second pass, and a second pass needs new audio; through a
 * long unbroken sentence the two passes keep disagreeing about the last few
 * words and agreeing about everything before them, which is fine — but a
 * model that is slow relative to the audio can leave a whole clause unsettled
 * for as long as somebody keeps talking. Measured on a real sermon through
 * small.en, this was what settled most words: the passes kept disagreeing on
 * the hard passages, and words waited the full twelve seconds. Seven is as
 * long as any of them got better for waiting; at five, base.en settled
 * "Please open. morning church. Please open your Bibles" where seven gave
 * it a second pass and it wrote the sentence once.
 */
export const SETTLE_AFTER_SECONDS = 7

/**
 * How many settled words are remembered, to recognise them if they come back.
 *
 * Word times are spread evenly inside their segment rather than measured,
 * and a segment's boundaries move from one pass to the next, so a boundary
 * drawn in time is only good to about a second either way. It is kept as a
 * coarse guard; what actually decides whether words have been seen before is
 * whether they are a run of the words already settled. Thirty is a long
 * sentence: more than any shift of a segment ever brings back.
 */
const REMEMBERED_WORDS = 30
/** How far before the boundary a word may sit and still be considered open. */
const TIME_SLACK_SECONDS = 1.5

export class Agreement {
  private previous: Word[] = []
  /** Words that ended before this are final and are never looked at again. */
  private committedUntil = 0
  /** The keys of the last few settled words. */
  private remembered: string[] = []

  /** Words of a hypothesis that are still open, in order. */
  private open(words: Word[]): Word[] {
    // Coarsely by time, judged at the middle of the word.
    const byTime = words.filter((w) => (w.start + w.end) / 2 > this.committedUntil - TIME_SLACK_SECONDS)
    /*
     * Then by content: the longest opening run of these words that is a run
     * of the settled ones is the same words come back. Two words or more
     * may match anywhere in what is remembered; a single word only if it is
     * the very last one settled, or every sentence beginning with "the"
     * would lose its first word.
     */
    let open = byTime
    const seen = this.remembered
    for (;;) {
      const head = open.map((w) => wordKey(w.text))
      let dropped = 0
      for (let k = Math.min(seen.length, head.length); k >= 1 && !dropped; k -= 1) {
        if (k === 1) {
          if (seen[seen.length - 1] === head[0]) dropped = 1
          break
        }
        for (let at = 0; at + k <= seen.length; at += 1) {
          let same = true
          for (let i = 0; i < k && same; i += 1) same = seen[at + i] === head[i]
          if (same) {
            dropped = k
            break
          }
        }
      }
      if (!dropped) return open
      open = open.slice(dropped)
    }
  }

  private remember(words: Word[]): void {
    if (!words.length) return
    this.committedUntil = words[words.length - 1].end
    this.remembered = [...this.remembered, ...words.map((w) => wordKey(w.text))].slice(-REMEMBERED_WORDS)
  }

  /**
   * Feeds one full pass over the buffer and says what it settled.
   *
   * `head` is how far the audio has got, so words that have waited too long
   * can be settled without a second opinion.
   */
  update(current: Word[], head: number): Agreed {
    const cur = this.open(current)
    const prev = this.open(this.previous)

    let n = 0
    while (n < cur.length && n < prev.length && wordKey(cur[n].text) === wordKey(prev[n].text)) n += 1

    // Old enough to stop waiting for.
    const settleBefore = head - SETTLE_AFTER_SECONDS
    while (n < cur.length && cur[n].end <= settleBefore) n += 1

    const confirmed = cur.slice(0, n)
    const tail = cur.slice(n)
    this.remember(confirmed)
    this.previous = current
    return { confirmed, tail }
  }

  /**
   * Settles everything the last pass heard.
   *
   * For the end of an utterance — the room went quiet, or Stop was pressed —
   * when there will be no second pass to agree with.
   */
  flush(): Word[] {
    const rest = this.open(this.previous)
    this.remember(rest)
    this.previous = []
    return rest
  }

  /**
   * Settles the utterance using one last pass, without rewriting the screen.
   *
   * The pass that runs when the room goes quiet has heard the closing words
   * the pass before it missed — and it has also heard the silence, and will
   * happily change "the Lord" to "That's the Lord" on the strength of it.
   * So what the previous pass showed is kept as it was, and only what the
   * final pass heard beyond it is added: the last words, never a rewrite.
   */
  flushAfter(current: Word[]): Word[] {
    const shown = this.open(this.previous)
    const cur = this.open(current)
    let n = 0
    while (n < shown.length && n < cur.length && wordKey(shown[n].text) === wordKey(cur[n].text)) n += 1
    const settled = shown.length ? [...shown, ...cur.slice(Math.max(n, shown.length))] : cur
    this.remember(settled)
    this.previous = []
    return settled
  }

  /**
   * A new utterance begins at `at`: nothing before it will be heard again.
   *
   * The audio before the pause is dropped, so the memory of settled words is
   * dropped with it — a reference said again after a pause is the preacher
   * repeating it, not a settled word come back. The boundary is set exactly
   * where the new audio begins, because the model's last segment often ends
   * a little past the audio it was given.
   */
  beginUtterance(at: number): void {
    this.previous = []
    this.remembered = []
    this.committedUntil = at
  }

  /** Where the settled words end, in seconds since capture began. */
  get settledUntil(): number {
    return this.committedUntil
  }

  reset(): void {
    this.previous = []
    this.committedUntil = 0
    this.remembered = []
  }
}

/** The words as a line of text, the way they were recognised. */
export const joinWords = (words: Word[]): string =>
  words
    .map((w) => w.text.trim())
    .filter(Boolean)
    .join(' ')
    .replace(/\s+([,.;:!?])/g, '$1')

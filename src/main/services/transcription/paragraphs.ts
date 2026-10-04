/**
 * Whether a result ends the paragraph it arrives in.
 *
 * Pure, and apart from index.ts, because the rule differs by driver and a
 * mistake in it does not fail loudly: it writes a sentence into the
 * transcript twice, or runs a whole reading into one block.
 */
export interface BreakFacts {
  /** A paragraph is open. */
  open: boolean
  final: boolean
  /** The driver's provisional text runs ahead of finals still to come (see DriverHost.emitLine). */
  ahead: boolean
  /** What has been committed to the open paragraph so far. */
  committed: string
  /** The open paragraph has run past the longest one allowed. */
  overlong: boolean
  /** Seconds since the last words, in audio where known and otherwise on the clock. */
  gap: number
  /** The pause that ends a paragraph. */
  silence: number
  /** The gap was measured against something: audio seconds, or an earlier result. */
  measured: boolean
}

export const endsParagraph = (f: BreakFacts): boolean => {
  if (!f.open) return true
  /*
   * Provisional text that runs ahead holds sentences whose settled reading has
   * not arrived, so it may not end a paragraph; nor may a final before anything
   * has been committed, because the provisional words in it are that final's own.
   */
  if (f.ahead) return f.final && f.committed !== '' && (f.overlong || f.gap > f.silence)
  return f.overlong || (f.gap > f.silence && f.measured)
}

/** As long as a paragraph runs without a pause to break it, when the silence setting is shorter. */
export const MAX_PARAGRAPH_SECONDS = 25

/**
 * The longest a paragraph may run in the audio.
 *
 * Twenty-five seconds, or the Silence timeout when that is longer. The cap
 * used to be fixed, so the setting offered up to 120 seconds and anything
 * above 25 was ignored on every engine that reports where its words fall in
 * the audio: a paragraph was ended at 25 seconds whatever pause was chosen.
 */
export const longestParagraph = (silence: number): number => Math.max(MAX_PARAGRAPH_SECONDS, silence)

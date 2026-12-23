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
  /** The gap was measured against something: audio seconds, or an earlier result. */
  measured: boolean
}

/** The pause that ends a paragraph, in seconds. */
export const PARAGRAPH_PAUSE_SECONDS = 8

export const endsParagraph = (f: BreakFacts): boolean => {
  if (!f.open) return true
  /*
   * Provisional text that runs ahead holds sentences whose settled reading has
   * not arrived, so it may not end a paragraph; nor may a final before anything
   * has been committed, because the provisional words in it are that final's own.
   */
  if (f.ahead) return f.final && f.committed !== '' && (f.overlong || f.gap > PARAGRAPH_PAUSE_SECONDS)
  return f.overlong || (f.gap > PARAGRAPH_PAUSE_SECONDS && f.measured)
}

/** As long as a paragraph runs in the audio without a pause to break it. */
export const MAX_PARAGRAPH_SECONDS = 25

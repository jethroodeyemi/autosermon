/**
 * Who may take the screen from whom.
 *
 * An operator outranks everything, and says so by asking for no rank at all.
 * Below that, scripture: a congregation reading a verse is the one case where
 * replacing what is up is worse than showing nothing new, so a verse goes only
 * when another verse comes, when somebody chooses something, or when its own
 * time runs out. Then the words a choir is singing, which a note about the
 * sermon has no business covering. Notes last.
 *
 * This lives apart from `program.ts` because that file cannot be loaded
 * without Electron, and the order of precedence is the part a congregation
 * actually experiences — it was carrying two faults with no test over either.
 */
export type ShowRank = 'verse' | 'slide' | 'note'

const RANK: Record<ShowRank, number> = { verse: 3, slide: 2, note: 1 }

/**
 * Whether something the app wants to show must wait.
 *
 * `holding` is the claim on the screen, or null for an operator's choice or an
 * empty screen — either way the next thing simply replaces it. A show with no
 * rank of its own is an operator's, and is never refused.
 *
 * Refused outright rather than queued: by the time the verse comes down, a
 * point written about what was being said thirty seconds ago is no longer what
 * is being said, and putting it up then would be worse than never.
 */
export const outranked = (holding: ShowRank | null, rank: ShowRank | undefined): boolean =>
  Boolean(rank && holding && RANK[holding] > RANK[rank])

/**
 * The claim a show leaves behind, given how long it asked to stay up.
 *
 * These used to be one decision — no hold, no claim — which switched the whole
 * order of precedence off for any church that set "Clear after" to nought. It
 * is an offered setting, described in Display as "Never cleared. Whatever the
 * app last put up stays on the screens until something replaces it", and
 * nothing in that sentence says a note may then overwrite a verse mid-reading.
 * Never clearing means nothing comes down on its own.
 */
export const claimOf = (rank: ShowRank | undefined): ShowRank | null => rank ?? null

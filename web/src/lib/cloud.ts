/**
 * Which parts of AutoSermon Cloud are live: AI credits and hosted
 * transcription minutes, each on its own flag.
 *
 * Mirrors the desktop app's `src/shared/cloud.ts`, which decides what the app
 * offers; `tests/plans.test.ts` reads that file and fails if the two disagree.
 * A half that is not live has no meter in the workspace, and the plan bullets
 * that name its allowance say it is coming soon.
 */

/** AI credits, spent through /api/v1/ai/chat. */
export const CLOUD_AI_LIVE: boolean = true

/** Hosted transcription minutes. Not offered yet. */
export const CLOUD_TRANSCRIPTION_LIVE: boolean = false

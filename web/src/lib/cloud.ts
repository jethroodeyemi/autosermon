/**
 * Whether AutoSermon Cloud — hosted transcription minutes and AI credits — is
 * live.
 *
 * Mirrors the desktop app's `src/shared/cloud.ts`, which is what decides
 * whether the app offers Cloud at all; `tests/plans.test.ts` reads that file
 * and fails if the two disagree. While this is false the workspace shows no
 * Cloud usage (no minutes or credits meters), and the plan bullets that name a
 * Cloud allowance say it is coming soon. Flipping it brings all of that back
 * with no other change.
 */
export const CLOUD_LIVE: boolean = false

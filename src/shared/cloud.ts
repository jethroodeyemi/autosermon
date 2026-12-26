/**
 * Which parts of AutoSermon Cloud are live.
 *
 * Cloud has two halves with separate fates. AI (completions for search, notes,
 * slides, schedule photos and the assistant) runs through the site's gateway
 * at /api/v1/ai/chat on the plan's AI credits. Transcription stays on the
 * computer; the hosted half is not offered yet.
 *
 * Everything that would reach either half reads its flag here, so the app never
 * offers a half that is not live and never falls back to it. The web workspace
 * mirrors both flags in web/src/lib/cloud.ts, and web/tests/plans.test.ts fails
 * if the two copies disagree.
 */
import { tr } from './i18n'


/**
 * AI on the plan's credits, through the gateway. A signed-in account uses it
 * when it is the chosen provider, or when no provider is chosen and the church
 * has connected none of its own.
 */
export const CLOUD_AI_LIVE: boolean = true

/**
 * Hosted transcription minutes. Not live: the Transcription settings list it
 * as "Coming soon", a saved choice of it falls back to another provider, and
 * starting it fails with a sentence that names the fix.
 */
export const CLOUD_TRANSCRIPTION_LIVE: boolean = false

/** What the app says wherever a Cloud half is listed but cannot be chosen. */
export const cloudSoon = (): string => tr('Coming soon')

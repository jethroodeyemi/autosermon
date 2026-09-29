/**
 * Whether AutoSermon Cloud — the hosted AI and transcription tier — is live.
 *
 * It is not, and the owner has decided it will not be for now. Everything that
 * would reach it reads this one flag, so the app never offers Cloud as a
 * working choice and never falls back to it: the AI providers list shows it as
 * "Coming soon", a saved choice of Cloud is moved to "no provider" (see the
 * settings sanitizer and the template reader), and a request addressed to it
 * fails with a sentence that names the fix.
 *
 * Turning Cloud on is flipping this and deploying the gateway's /v1/chat.
 */
export const CLOUD_LIVE: boolean = false

/** What the app says wherever Cloud is listed but cannot be chosen. */
export const CLOUD_SOON = 'Coming soon'

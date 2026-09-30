/**
 * Which AI provider the app's AI features use.
 *
 * One rule, shared by the main process (`defaults()` in services/ai) and the
 * renderer (`effectiveAiProvider`), so what the UI says is in use is what a
 * request actually goes to.
 */
import type { AiProviderId } from './types'

/** Providers a church connects with its own key or server, in the order preferred. */
export const OWN_PROVIDERS: readonly AiProviderId[] = ['openai', 'anthropic', 'gemini', 'groq', 'ollama']

/**
 * The provider in use, or null when none can answer.
 *
 *  1. The operator's explicit choice, whenever it can answer.
 *  2. Otherwise the church's own connected provider: its bill is already the
 *     church's, and a request there spends no AutoSermon credits.
 *  3. Otherwise AutoSermon Cloud, when the app is signed in, but only if
 *     nothing was chosen or Cloud itself was. An explicit choice of the
 *     church's own provider whose key has gone must fail and say so, not
 *     quietly start spending the plan's credits.
 *
 * `usable` answers whether a provider can take a request right now (a key or
 * a reachable server; for Cloud, a signed-in active account).
 */
export function pickAiProvider(
  chosen: AiProviderId | '' | null | undefined,
  usable: (id: AiProviderId) => boolean
): AiProviderId | null {
  if (chosen && usable(chosen)) return chosen
  const own = OWN_PROVIDERS.find(usable)
  if (own) return own
  if ((!chosen || chosen === 'cloud') && usable('cloud')) return 'cloud'
  return null
}

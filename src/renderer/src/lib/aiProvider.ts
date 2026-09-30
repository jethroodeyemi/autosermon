/**
 * Which AI provider the app's AI features will actually use.
 *
 * The same rule as `defaults()` in the main process's AI service, because both
 * call `pickAiProvider`: the operator's chosen provider when it is connected,
 * otherwise the church's own connected provider, otherwise AutoSermon Cloud
 * when signed in and nothing else was chosen. Cloud never counts while Cloud
 * AI is not live, whatever the account says.
 */
import type { AiProviderId, AiProviderInfo } from '@shared/types'
import { CLOUD_AI_LIVE } from '@shared/cloud'
import { pickAiProvider } from '@shared/ai-choice'

const usable = (p: AiProviderInfo | undefined): boolean =>
  Boolean(p?.configured) && (p?.id !== 'cloud' || CLOUD_AI_LIVE)

/** The provider in use, from the provider list and the chosen default ('' is none chosen). */
export function effectiveAiProvider(
  providers: AiProviderInfo[],
  chosen: AiProviderId | '' | undefined
): AiProviderInfo | null {
  const byId = (id: AiProviderId): AiProviderInfo | undefined => providers.find((p) => p.id === id)
  const picked = pickAiProvider(chosen, (id) => usable(byId(id)))
  return picked ? (byId(picked) ?? null) : null
}

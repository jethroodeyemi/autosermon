/**
 * Which AI provider the app's AI features will actually use.
 *
 * Mirrors `defaults()` in the main process's AI service: the operator's chosen
 * provider when it is connected, otherwise the first connected one, otherwise
 * none. AutoSermon Cloud never counts while it is not live, whatever the
 * account says.
 */
import type { AiProviderId, AiProviderInfo } from '@shared/types'
import { CLOUD_LIVE } from '@shared/cloud'

const usable = (p: AiProviderInfo): boolean => p.configured && (p.id !== 'cloud' || CLOUD_LIVE)

/** The provider in use, from the provider list and the chosen default ('' is none chosen). */
export function effectiveAiProvider(
  providers: AiProviderInfo[],
  chosen: AiProviderId | '' | undefined
): AiProviderInfo | null {
  const picked = chosen ? providers.find((p) => p.id === chosen && usable(p)) : undefined
  return picked ?? providers.find(usable) ?? null
}

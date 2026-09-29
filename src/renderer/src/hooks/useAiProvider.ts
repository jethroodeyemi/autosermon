/**
 * Whether the app's AI features can run, and on which provider.
 *
 * Every AI entry point reads this, so a church that has not connected a
 * provider is told so plainly instead of finding a feature that fails or a
 * lock that names a plan. The choice itself is `effectiveAiProvider`.
 */
import type { AiProviderInfo } from '@shared/types'
import { useStore } from '@/store'
import { effectiveAiProvider } from '@/lib/aiProvider'

export { effectiveAiProvider }

export interface AiProviderState {
  /** The provider list has been read from the main process at least once. */
  known: boolean
  /** The provider AI features will use, or null when none is connected. */
  provider: AiProviderInfo | null
  /**
   * Whether AI features can run. True until the list is known, so a panel
   * does not flash "needs a provider" during start-up.
   */
  ready: boolean
}

export function useAiProvider(): AiProviderState {
  const providers = useStore((s) => s.aiProviders)
  const chosen = useStore((s) => s.settings?.ai.defaultProvider)
  const known = providers.length > 0
  const provider = effectiveAiProvider(providers, chosen)
  return { known, provider, ready: !known || provider !== null }
}

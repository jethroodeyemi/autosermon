/**
 * "Online is on, but the results are the offline ones."
 *
 * Online search with AI ranking degrades to the local match when the provider
 * cannot be reached — which is the right thing to do mid-service and the
 * wrong thing to do quietly. The log said "keeping the local match"; the
 * operator, looking at a switch that read Online and a panel full of verses,
 * had no way to know.
 *
 * Only for search. Live paraphrase detection never asks a provider, so it
 * has nothing to fall back from, and the chip beside it said it had.
 */
import React from 'react'
import { useStore } from '@/store'
import { AI_PROVIDER_NEEDED } from '@/components/AiProviderNeeded'
import { useAiProvider } from '@/hooks/useAiProvider'
import s from './bible.module.css'

export interface OfflineFallbackProps {
  /** Only worth saying when the operator has actually asked for online. */
  when: boolean
}

export const OfflineFallback: React.FC<OfflineFallbackProps> = ({ when }) => {
  const reach = useStore((st) => st.aiReach)
  const setSettingsPage = useStore((st) => st.setSettingsPage)
  const ai = useAiProvider()
  if (!when) return null

  // Online with nothing to ask is offline results too, and the fix differs.
  if (!ai.ready) {
    return (
      <button
        type="button"
        className={s.fallbackChip}
        title="Online search needs an AI provider. Click to set one up"
        onClick={() => setSettingsPage('ai')}
      >
        {AI_PROVIDER_NEEDED}
      </button>
    )
  }

  if (reach.ok !== false) return null

  return (
    <button
      type="button"
      className={s.fallbackChip}
      title={`${reach.message ?? 'The AI provider did not answer.'}\nClick to go to AI providers`}
      onClick={() => setSettingsPage('ai')}
    >
      Offline results
    </button>
  )
}

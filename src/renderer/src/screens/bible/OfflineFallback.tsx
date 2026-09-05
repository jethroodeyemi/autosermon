/**
 * "Online is on, but the results are the offline ones."
 *
 * Online search, paraphrase detection and AI notes all degrade to the local
 * index when the provider cannot be reached — which is the right thing to do
 * mid-service and the wrong thing to do quietly. The log said
 * "keeping the local match"; the operator, looking at a switch that read
 * Online and a panel full of verses, had no way to know.
 */
import React from 'react'
import { useStore } from '@/store'
import s from './bible.module.css'

export interface OfflineFallbackProps {
  /** Only worth saying when the operator has actually asked for online. */
  when: boolean
}

export const OfflineFallback: React.FC<OfflineFallbackProps> = ({ when }) => {
  const reach = useStore((st) => st.aiReach)
  const setSettingsPage = useStore((st) => st.setSettingsPage)
  if (!when || reach.ok !== false) return null

  return (
    <button
      type="button"
      className={s.fallbackChip}
      title={`${reach.message ?? 'The AI provider did not answer.'}\n\nResults are coming from the copy on this machine. Click to open AI provider settings.`}
      onClick={() => setSettingsPage('ai')}
    >
      Offline results
    </button>
  )
}

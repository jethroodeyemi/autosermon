/**
 * "This needs an AI provider", with the one way to fix it.
 *
 * Shown by every AI entry point while no provider is connected, in the same
 * quiet strip a plan lock uses: it is a missing setting, not an error.
 */
import React from 'react'
import { useStore } from '@/store'
import { Button } from '@/components/ui'
import s from './locked.module.css'

export const AI_PROVIDER_NEEDED = 'Needs an AI provider'

export interface AiProviderNeededProps {
  message?: string
  /** Runs before Settings opens, so a dialog or drawer can close itself. */
  onNavigate?: () => void
}

export const AiProviderNeeded: React.FC<AiProviderNeededProps> = ({ message = AI_PROVIDER_NEEDED, onNavigate }) => {
  const setSettingsPage = useStore((st) => st.setSettingsPage)
  return (
    <div className={s.note} role="note" data-testid="ai-provider-needed">
      <span className={s.text}>{message}</span>
      <Button
        size="sm"
        variant="primary"
        onClick={() => {
          onNavigate?.()
          setSettingsPage('ai')
        }}
      >
        Set up AI provider
      </Button>
    </div>
  )
}

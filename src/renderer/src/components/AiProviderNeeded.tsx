/**
 * "This needs an AI provider", with the ways to fix it.
 *
 * Shown by every AI entry point while no provider can answer, in the same
 * quiet strip a plan lock uses: it is a missing setting, not an error. A
 * signed-out app is offered both fixes, since signing in brings AutoSermon
 * Cloud with the plan's AI credits and a key of the church's own needs none.
 */
import { tr } from '@shared/i18n'
import React from 'react'
import { useStore } from '@/store'
import { CLOUD_AI_LIVE } from '@shared/cloud'
import { Button } from '@/components/ui'
import s from './locked.module.css'

export const aiProviderNeeded = () => tr('Needs an AI provider')

export interface AiProviderNeededProps {
  message?: string
  /** Runs before Settings opens, so a dialog or drawer can close itself. */
  onNavigate?: () => void
}

export const AiProviderNeeded: React.FC<AiProviderNeededProps> = ({ message = aiProviderNeeded(), onNavigate }) => {
  const setSettingsPage = useStore((st) => st.setSettingsPage)
  const signedIn = useStore((st) => st.account.signedIn)
  const open = (page: 'ai' | 'account'): void => {
    onNavigate?.()
    setSettingsPage(page)
  }
  return (
    <div className={s.note} role="note" data-testid="ai-provider-needed">
      <span className={s.text}>{message}</span>
      {CLOUD_AI_LIVE && !signedIn ? (
        <Button size="sm" onClick={() => open('account')}>
          {tr('Sign in')}
        </Button>
      ) : null}
      <Button size="sm" variant="primary" onClick={() => open('ai')}>
        {tr('Set up AI provider')}
      </Button>
    </div>
  )
}

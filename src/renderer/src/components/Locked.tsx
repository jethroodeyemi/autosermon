/**
 * The two shapes a gate takes in the UI.
 *
 * `LockNote` is the inline strip inside a panel the operator has opened.
 * `LockBadge` is the small tag beside a control that is present but unusable.
 *
 * Both say what unlocks the feature and give one route to it. Neither hides
 * the control: an operator should be able to see what the app can do before
 * deciding whether to pay for it.
 */
import React from 'react'
import type { GateResult } from '@shared/entitlements'
import { Button } from '@/components/ui'
import s from './locked.module.css'

const openWorkspace = (page: 'billing' | 'overview'): void => {
  void window.autosermon['account:openWorkspace'](page)
}

export interface LockProps {
  gate: GateResult
  /** Rendered instead of the lock when the gate allows the feature. */
  children?: React.ReactNode
}

export const LockNote: React.FC<LockProps> = ({ gate, children }) => {
  if (gate.allowed) return <>{children}</>

  return (
    <div className={s.note} role="note">
      <span className={s.text}>{gate.message}</span>
      {gate.reason === 'signin' ? (
        <Button size="sm" variant="primary" onClick={() => openWorkspace('overview')}>
          Create an account
        </Button>
      ) : gate.reason === 'quota' ? (
        <Button size="sm" onClick={() => openWorkspace('billing')}>
          View usage
        </Button>
      ) : (
        <Button size="sm" variant="primary" onClick={() => openWorkspace('billing')}>
          {gate.needs ? `Upgrade to ${gate.needs.name}` : 'See plans'}
        </Button>
      )}
    </div>
  )
}

/** Sits beside a disabled control and names the plan that would enable it. */
export const LockBadge: React.FC<{ gate: GateResult }> = ({ gate }) => {
  if (gate.allowed) return null
  const label = gate.reason === 'quota' ? 'No credit' : (gate.needs?.name ?? 'Locked')
  return (
    <span className={s.badge} title={gate.message}>
      {label}
    </span>
  )
}

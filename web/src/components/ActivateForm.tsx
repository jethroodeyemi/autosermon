'use client'

import { useState, useTransition } from 'react'
import a from '@/app/activate/activate.module.css'

type Result = { ok: boolean; error?: string }

/**
 * The approve/decline control for a device code.
 *
 * Both outcomes are terminal and both say so, because "nothing happened" is
 * the worst possible answer when someone is waiting at another machine.
 */
export function ActivateForm({
  initialCode,
  action
}: {
  initialCode: string
  action: (code: string, approve: boolean) => Promise<Result>
}): React.JSX.Element {
  const [code, setCode] = useState(initialCode)
  const [pending, start] = useTransition()
  const [done, setDone] = useState<'approved' | 'declined' | null>(null)
  const [error, setError] = useState<string | null>(null)

  const decide = (approve: boolean): void => {
    setError(null)
    start(async () => {
      const res = await action(code, approve)
      if (res.ok) setDone(approve ? 'approved' : 'declined')
      else setError(res.error ?? 'That did not work.')
    })
  }

  if (done) {
    return (
      <div className={a.done} role="status">
        <span className={done === 'approved' ? a.tickOk : a.tickNo} aria-hidden>
          {done === 'approved' ? '✓' : '×'}
        </span>
        <h2 className={a.doneTitle}>{done === 'approved' ? 'Device connected' : 'Request declined'}</h2>
        <p className={a.doneBody}>
          {done === 'approved'
            ? 'You can go back to AutoSermon — it will finish signing in within a few seconds.'
            : 'The app will stop waiting. Nothing was connected to your account.'}
        </p>
      </div>
    )
  }

  return (
    <div className={a.form}>
      <label className={a.field}>
        Code from the app
        <input
          value={code}
          onChange={(e) => setCode(e.target.value.toUpperCase())}
          placeholder="XXXX-XXXX"
          className={`mono ${a.code}`}
          autoComplete="one-time-code"
          spellCheck={false}
          aria-label="Device code"
        />
      </label>

      {error && (
        <p className={a.error} role="alert">
          {error}
        </p>
      )}

      <div className={a.actions}>
        <button type="button" className={a.decline} disabled={pending || !code} onClick={() => decide(false)}>
          Decline
        </button>
        <button type="button" className={a.approve} disabled={pending || !code} onClick={() => decide(true)}>
          {pending ? 'Working…' : 'Approve'}
        </button>
      </div>
    </div>
  )
}

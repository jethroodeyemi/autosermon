'use client'

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import a from '@/app/activate/activate.module.css'

/**
 * Development-only sign-in.
 *
 * Exists so a fresh clone can reach the workspace and the gateway without a
 * Clerk account. The server action behind it refuses outright in production
 * and whenever Clerk is configured, so this cannot ship live by accident.
 */
export function DevSignIn({ mode }: { mode: 'sign-in' | 'sign-up' }): React.JSX.Element {
  const router = useRouter()
  const [email, setEmail] = useState('')
  const [pending, start] = useTransition()
  const [error, setError] = useState<string | null>(null)

  const submit = (e: React.FormEvent): void => {
    e.preventDefault()
    setError(null)
    start(async () => {
      const res = await fetch('/api/dev/sign-in', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email })
      })
      const body = (await res.json()) as { ok: boolean; error?: string }
      if (body.ok) {
        router.push('/workspace')
        router.refresh()
      } else {
        setError(body.error ?? 'Could not sign in.')
      }
    })
  }

  return (
    <form className={a.form} onSubmit={submit}>
      <label className={a.field}>
        Email
        <input
          type="email"
          required
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder="media@church.org"
          className={a.code}
          style={{ fontSize: 14, letterSpacing: 0, textAlign: 'left' }}
          autoComplete="email"
        />
      </label>

      {error && (
        <p className={a.error} role="alert">
          {error}
        </p>
      )}

      <button type="submit" className={a.approve} disabled={pending || !email}>
        {pending ? 'Working…' : mode === 'sign-up' ? 'Create workspace' : 'Sign in'}
      </button>
    </form>
  )
}

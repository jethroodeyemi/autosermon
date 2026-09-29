'use client'

import { useState, useTransition } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import Link from 'next/link'
import { safeNext } from '@/lib/next-url'
import a from './auth.module.css'

/**
 * Development-only sign-in.
 *
 * Exists so a fresh clone can reach the workspace and the gateway without a
 * Clerk account. The server action behind it refuses outright in production
 * and whenever Clerk is configured, so this cannot ship live by accident.
 */
export function DevSignIn({ mode }: { mode: 'sign-in' | 'sign-up' }): React.JSX.Element {
  const router = useRouter()
  const after = safeNext(useSearchParams().get('next'))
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
        router.push(after)
        router.refresh()
      } else {
        setError(body.error ?? 'Sign-in failed. Try again.')
      }
    })
  }

  return (
    <>
      <form className={a.form} onSubmit={submit}>
        {error && (
          <p className={a.error} role="alert">
            {error}
          </p>
        )}

        <label className={a.field}>
          Email
          <input
            type="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="you@church.org"
            className={a.input}
            autoComplete="email"
          />
        </label>

        <button type="submit" className={a.cta} disabled={pending || !email}>
          {pending ? 'Working…' : mode === 'sign-up' ? 'Create account' : 'Sign in'}
        </button>
      </form>

      <p className={a.swap}>
        {mode === 'sign-up' ? 'Already have an account? ' : 'New to AutoSermon? '}
        <Link href={`${mode === 'sign-up' ? '/sign-in' : '/sign-up'}?next=${encodeURIComponent(after)}`}>
          {mode === 'sign-up' ? 'Sign in' : 'Create an account'}
        </Link>
      </p>
    </>
  )
}

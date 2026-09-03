'use client'

/**
 * Who is signed in, and how to leave.
 *
 * The workspace could sign individual devices out but had no way to sign out
 * of the account itself, which left a shared or borrowed machine holding a
 * live session with no visible way to end it.
 *
 * Clerk's own signOut is used when it is configured; the development identity
 * falls back to its own route so a keyless clone can still sign out.
 */
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { useClerk } from '@clerk/nextjs'
import w from '@/app/workspace/workspace.module.css'

export function AccountMenu({ email, configured }: { email: string; configured: boolean }): React.JSX.Element {
  const router = useRouter()
  const clerk = useClerk()
  const [busy, setBusy] = useState(false)

  const leave = async (): Promise<void> => {
    setBusy(true)
    try {
      if (configured) {
        // redirectUrl lands on the marketing page rather than bouncing through
        // the workspace guard, which would only redirect again.
        await clerk.signOut({ redirectUrl: '/' })
        return
      }
      await fetch('/api/dev/sign-out', { method: 'POST' })
      router.push('/')
      router.refresh()
    } catch {
      setBusy(false)
    }
  }

  return (
    <div className={w.account}>
      <span className={w.accountEmail} title={email}>
        {email}
      </span>
      <button type="button" className={w.accountOut} disabled={busy} onClick={() => void leave()}>
        {busy ? 'Signing out…' : 'Sign out'}
      </button>
    </div>
  )
}

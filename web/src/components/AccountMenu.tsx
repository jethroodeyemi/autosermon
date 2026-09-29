'use client'

/**
 * Who is signed in, and how to leave.
 *
 * The workspace could sign individual devices out but had no way to sign out
 * of the account itself, which left a shared or borrowed machine holding a
 * live session with no visible way to end it.
 *
 * Clerk's own signOut is used when the session is Clerk's; the development
 * identity falls back to its own route so a keyless clone can still sign out.
 * useClerk throws outside ClerkProvider, which a keyless clone does not
 * mount, so the hook lives in a child that only renders with Clerk.
 */
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { useClerk } from '@clerk/nextjs'
import w from '@/app/workspace/workspace.module.css'

type Leave = () => Promise<void>

function SignOutButton({ leave }: { leave: Leave }): React.JSX.Element {
  const [busy, setBusy] = useState(false)
  return (
    <button
      type="button"
      className={w.accountOut}
      disabled={busy}
      onClick={() => {
        setBusy(true)
        leave().catch(() => setBusy(false))
      }}
    >
      {busy ? 'Signing out…' : 'Sign out'}
    </button>
  )
}

function ClerkSignOut(): React.JSX.Element {
  const clerk = useClerk()
  // redirectUrl lands on the marketing page rather than bouncing through the
  // workspace guard, which would only redirect again.
  return <SignOutButton leave={() => clerk.signOut({ redirectUrl: '/' })} />
}

function DevSignOut(): React.JSX.Element {
  const router = useRouter()
  return (
    <SignOutButton
      leave={async () => {
        await fetch('/api/dev/sign-out', { method: 'POST' })
        router.push('/')
        router.refresh()
      }}
    />
  )
}

export function AccountMenu({ email, clerk }: { email: string; clerk: boolean }): React.JSX.Element {
  return (
    <div className={w.account}>
      <span className={w.accountEmail} title={email}>
        {email}
      </span>
      {clerk ? <ClerkSignOut /> : <DevSignOut />}
    </div>
  )
}

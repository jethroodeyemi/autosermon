/**
 * Where Google (and any other OAuth provider) returns to.
 *
 * Statically rendered, so it decides on the publishable key alone
 * (clerkClientConfigured): the secret key exists on the host at run time
 * only, and gating on it here built a page that always said sign-in was
 * unavailable. Without the provider, Clerk's callback hook would throw rather
 * than say what is wrong, so the keyless case gets a plain message instead.
 */
import { Suspense } from 'react'
import Link from 'next/link'
import { clerkClientConfigured } from '@/lib/auth'
import { SsoCallbackClient } from '@/components/SsoCallbackClient'
import s from '@/components/auth.module.css'

export const metadata = { title: 'Signing in — AutoSermon' }

export default function SsoCallbackPage(): React.JSX.Element {
  const clerk = clerkClientConfigured()
  return (
    <main className={s.wrap}>
      <div className={s.col}>
        <div className={s.head}>
          <h1 className={s.h1}>{clerk ? 'Signing you in' : 'Sign-in is unavailable'}</h1>
          {!clerk && (
            <p className={s.sub}>
              <Link href="/sign-in">Back to sign in</Link>
            </p>
          )}
        </div>
      </div>
      {clerk && (
        <Suspense fallback={null}>
          <SsoCallbackClient />
        </Suspense>
      )}
    </main>
  )
}

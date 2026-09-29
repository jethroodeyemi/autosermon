/**
 * Where Google (and any other OAuth provider) returns to.
 *
 * Guarded on the server because the Clerk provider is only mounted when keys
 * are configured — reaching this URL on a keyless build would otherwise throw
 * inside Clerk's hook rather than say what is wrong.
 */
import { Suspense } from 'react'
import Link from 'next/link'
import { clerkClientConfigured } from '@/lib/auth'
import { SsoCallbackClient } from '@/components/SsoCallbackClient'
import s from '@/components/auth.module.css'

export const metadata = { title: 'Signing in — AutoSermon' }

export default function SsoCallbackPage(): React.JSX.Element {
  return (
    <main className={s.wrap}>
      <div className={s.col}>
        <div className={s.head}>
          <h1 className={s.h1}>{clerkClientConfigured() ? 'Signing you in' : 'Sign-in is not configured'}</h1>
          <p className={s.sub}>
            {clerkClientConfigured() ? (
              'One moment.'
            ) : (
              <>
                This build has no authentication keys. <Link href="/sign-in">Go back</Link>.
              </>
            )}
          </p>
        </div>
      </div>
      {clerkClientConfigured() && (
        <Suspense fallback={null}>
          <SsoCallbackClient />
        </Suspense>
      )}
    </main>
  )
}

/**
 * Auth shell.
 *
 * The layout is the AUTH screen from the site canvas — a plain column on the
 * page, not a card. Clerk drives the flow through its headless hooks, so the
 * markup here is ours (see ClerkAuthForm).
 *
 * Without Clerk keys it falls back to a clearly-labelled development sign-in,
 * so the workspace, the gateway and the test suite are all reachable on a
 * fresh clone — and so the fallback can never be mistaken for the real thing.
 */
import { Suspense } from 'react'
import Link from 'next/link'
import { redirect } from 'next/navigation'
import { clerkConfigured, currentUser, isProduction } from '@/lib/auth'
import { safeNext } from '@/lib/next-url'
import { ClerkAuthForm } from './ClerkAuthForm'
import { DevSignIn } from './DevSignIn'
import s from './auth.module.css'
import { LogoMark } from '@/components/LogoMark'

export async function AuthPanel({
  mode,
  title,
  sub,
  next
}: {
  mode: 'sign-in' | 'sign-up'
  title: string
  sub: string
  /** Where to go when this page is reached with a session already live. */
  next?: string
}): Promise<React.JSX.Element> {
  /*
   * Someone who is already signed in does not need this page.
   *
   * Rendering the form anyway is what produced "You're already signed in." as
   * a red error the moment they pressed Continue with Google — Clerk refuses
   * to start a second sign-in on a live session, and correctly so. Sending
   * them onward is the answer they were after.
   */
  if (await currentUser()) redirect(safeNext(next))

  const configured = clerkConfigured()

  return (
    <main className={s.wrap}>
      <Link href="/" className={s.brand} aria-label="AutoSermon home">
        <LogoMark className={s.mark} />
        AutoSermon
      </Link>

      <div className={s.col}>
        <div className={s.head}>
          <h1 className={s.h1}>{title}</h1>
          <p className={s.sub}>{sub}</p>
        </div>

        {/* Both forms read `next` from the query, which needs a boundary. */}
        <Suspense fallback={<div style={{ minHeight: 260 }} />}>
          {configured ? <ClerkAuthForm mode={mode} /> : <DevSignIn mode={mode} />}
        </Suspense>

        {!configured && !isProduction() && (
          <p className={s.warn}>
            Development sign-in: Clerk keys are not configured, so this creates a local identity only.
          </p>
        )}
      </div>
    </main>
  )
}

/**
 * Marketing header. Sticky, translucent, and it knows which page it is on so
 * the current section is legible without a second cue.
 */
'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { useAuth } from '@clerk/nextjs'
import { NAV } from '@/lib/content'
import s from './site.module.css'
import { LogoMark } from '@/components/LogoMark'
import { SiteSearch } from '@/components/SiteSearch'

/** Workspace for a signed-in visitor, Sign in and Get started for everyone else. */
function AuthButtons({ signedIn }: { signedIn: boolean }): React.JSX.Element {
  return signedIn ? (
    <Link href="/workspace" className={s.btnGhost}>
      Workspace
    </Link>
  ) : (
    <>
      <Link href="/sign-in" className={s.btnGhost}>
        Sign in
      </Link>
      <Link href="/sign-up" className={s.btnPrimary}>
        Get started
      </Link>
    </>
  )
}

/**
 * The session as the browser has it.
 *
 * The marketing pages are rendered once, at build time, where nobody is signed
 * in, so the server's answer was always "signed out": a visitor who had just
 * signed in still saw Sign in. Clerk's own session decides once it has loaded.
 *
 * A session with a pending Clerk task (choosing an organization) counts as
 * signed in, as it does on the server (lib/auth.ts): AutoSermon does not use
 * Clerk organizations, and useAuth() would otherwise call it signed out.
 */
function LiveAuthButtons({ serverSignedIn }: { serverSignedIn: boolean }): React.JSX.Element {
  const { isLoaded, isSignedIn } = useAuth({ treatPendingAsSignedOut: false })
  return <AuthButtons signedIn={isLoaded ? Boolean(isSignedIn) : serverSignedIn} />
}

export function SiteNav({ signedIn, clerk }: { signedIn: boolean; clerk: boolean }): React.JSX.Element {
  const path = usePathname()

  return (
    <header className={s.nav}>
      <div className={s.navInner}>
        <Link href="/" className={s.brand} aria-label="AutoSermon home">
          <LogoMark className={s.mark} />
          AutoSermon
        </Link>

        <nav className={s.navLinks} aria-label="Main">
          {NAV.map(([href, label]) => (
            <Link
              key={href}
              href={href}
              className={s.navLink}
              aria-current={path.startsWith(href) ? 'page' : undefined}
            >
              {label}
            </Link>
          ))}
        </nav>

        <div className={s.navRight}>
          <SiteSearch />
          {/* Clerk's hooks need its provider, which is only mounted with a key. */}
          {clerk ? <LiveAuthButtons serverSignedIn={signedIn} /> : <AuthButtons signedIn={signedIn} />}
        </div>
      </div>
    </header>
  )
}

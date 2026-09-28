/**
 * Marketing header. Sticky, translucent, and it knows which page it is on so
 * the current section is legible without a second cue.
 */
'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { NAV } from '@/lib/content'
import s from './site.module.css'
import { LogoMark } from '@/components/LogoMark'

export function SiteNav({ signedIn }: { signedIn: boolean }): React.JSX.Element {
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
          {signedIn ? (
            <Link href="/workspace" className={`${s.btnGhost}`}>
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
          )}
        </div>
      </div>
    </header>
  )
}

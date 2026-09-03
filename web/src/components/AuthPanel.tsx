/**
 * Auth shell.
 *
 * Renders Clerk's own component when keys are configured. Without them it
 * falls back to a clearly-labelled development sign-in, so the workspace, the
 * gateway and the test suite are all reachable on a fresh clone — and so the
 * fallback can never be mistaken for the real thing.
 */
import Link from 'next/link'
import { clerkConfigured, isProduction } from '@/lib/auth'
import { DevSignIn } from './DevSignIn'
import a from '@/app/activate/activate.module.css'

export async function AuthPanel({
  mode,
  title,
  sub
}: {
  mode: 'sign-in' | 'sign-up'
  title: string
  sub: string
}): Promise<React.JSX.Element> {
  const configured = clerkConfigured()

  return (
    <main className={a.wrap}>
      <div className={a.card} style={{ maxWidth: configured ? 460 : 420 }}>
        <Link href="/" className={a.brand} aria-label="AutoSermon home">
          <span className={a.mark} aria-hidden>
            <span />
          </span>
          AutoSermon
        </Link>

        <h1 className={a.h1}>{title}</h1>
        <p className={a.lede}>{sub}</p>

        {configured ? <ClerkForm mode={mode} /> : <DevSignIn mode={mode} />}

        <p className={a.foot}>
          {mode === 'sign-up' ? 'Already have an account? ' : 'New to AutoSermon? '}
          <Link href={mode === 'sign-up' ? '/sign-in' : '/sign-up'} style={{ textDecoration: 'underline' }}>
            {mode === 'sign-up' ? 'Sign in' : 'Create an account'}
          </Link>
        </p>

        {!configured && !isProduction() && (
          <p className={a.foot} style={{ color: 'var(--warning)' }}>
            Development sign-in: Clerk keys are not configured, so this creates a local identity only.
          </p>
        )}
      </div>
    </main>
  )
}

/** Clerk's widget, imported lazily so a keyless build never loads it. */
async function ClerkForm({ mode }: { mode: 'sign-in' | 'sign-up' }): Promise<React.JSX.Element> {
  const { SignIn, SignUp } = await import('@clerk/nextjs')
  const appearance = {
    variables: {
      colorBackground: '#0a0a0a',
      colorText: '#ededed',
      colorPrimary: '#ededed',
      colorInputBackground: '#000000',
      colorInputText: '#ededed',
      borderRadius: '6px',
      fontFamily: 'Geist, ui-sans-serif, system-ui, sans-serif'
    },
    elements: { card: { boxShadow: 'none', border: 'none', background: 'transparent' } }
  }
  return mode === 'sign-in' ? (
    <SignIn appearance={appearance} routing="hash" signUpUrl="/sign-up" />
  ) : (
    <SignUp appearance={appearance} routing="hash" signInUrl="/sign-in" />
  )
}

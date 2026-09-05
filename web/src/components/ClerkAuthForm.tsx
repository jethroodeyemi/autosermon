'use client'

/**
 * Sign in / create account, in the app's own design.
 *
 * Clerk's drop-in <SignIn> renders its own card, which meant a card inside a
 * card and a second visual language on the most important page of the site.
 * This drives the same Clerk flows through the headless hooks instead, so the
 * markup is the AUTH screen from the design canvas and Clerk only does the
 * authentication.
 *
 * The instance decides which first factor is available, so the form asks Clerk
 * rather than assuming: password when the instance offers it, an emailed code
 * when it doesn't. That way this keeps working if the Clerk dashboard config
 * changes.
 */

import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { useRouter, useSearchParams } from 'next/navigation'
import { useSignIn, useSignUp } from '@clerk/nextjs'
import type { OAuthStrategy } from '@clerk/types'
import { safeNext } from '@/lib/next-url'
import s from './auth.module.css'

type Mode = 'sign-in' | 'sign-up'
/** Which pane the form is showing. */
type Step = 'form' | 'code' | 'reset'

const GoogleMark = (): React.JSX.Element => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden>
    <path d="M21.35 11.1H12v2.9h5.35c-.25 1.5-1.65 4.35-5.35 4.35a6.35 6.35 0 1 1 0-12.7c1.8 0 3 .75 3.7 1.4l2.5-2.4A10 10 0 0 0 12 2a10 10 0 1 0 0 20c5.75 0 9.6-4.05 9.6-9.75 0-.65-.1-1.15-.25-1.15z" />
  </svg>
)

/** Clerk errors carry a readable `longMessage`; anything else is a network fault. */
const messageOf = (err: unknown): string => {
  const e = err as { errors?: Array<{ longMessage?: string; message?: string }> }
  const first = e?.errors?.[0]
  if (first) return first.longMessage ?? first.message ?? 'That did not work.'
  if (err instanceof Error) return err.message
  return 'Something went wrong. Try again.'
}

/**
 * Clerk refuses to open a second sign-in while this browser holds a session:
 * HTTP 400 `session_exists`, whose longMessage is "You're already signed in."
 *
 * Every entry point hits the same wall — signIn.create, signUp.create, the
 * reset flow and authenticateWithRedirect all post to the same endpoint. It is
 * not a failure. It means they are already in, so the honest response is to
 * take them where they were going.
 */
const alreadySignedIn = (err: unknown): boolean =>
  ((err as { errors?: Array<{ code?: string }> })?.errors ?? []).some((e) => e.code === 'session_exists')

export function ClerkAuthForm({ mode }: { mode: Mode }): React.JSX.Element {
  const router = useRouter()
  // /activate and the workspace guard both bounce through here and need the
  // operator sent back where they started — the device code depends on it.
  const params = useSearchParams()
  const after = safeNext(params.get('next'))

  /*
   * There is deliberately NO client-side "am I signed in?" guard here.
   *
   * Two reasons it cannot be the answer. Clerk's own resolveAuthState has no
   * fallback return: with treatPendingAsSignedOut disabled, a session whose
   * claims are momentarily null — precisely the token-refresh window — falls
   * off the end of the function and throws. And in the two-tab case this tab
   * reports no session at all while Clerk's API, reading the shared cookie
   * jar, still refuses. Reading local state can never make the refusal
   * impossible.
   *
   * So the refusal is caught where it actually happens instead — see
   * alreadySignedIn, applied at every call that can raise it.
   */
  const { isLoaded: siLoaded, signIn, setActive: setSignInActive } = useSignIn()
  const { isLoaded: suLoaded, signUp, setActive: setSignUpActive } = useSignUp()
  const ready = mode === 'sign-in' ? siLoaded : suLoaded

  const [org, setOrg] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [code, setCode] = useState('')
  const [step, setStep] = useState<Step>('form')
  /** Set when the instance has no password factor and we fell back to a code. */
  const [codeOnly, setCodeOnly] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  /*
   * The desktop app's "Continue with Google" lands here with ?sso=google.
   *
   * Without this the button only ever opened this page and the operator had
   * to press Google a second time. Guarded by a ref so React's double-invoked
   * effects in development cannot start two OAuth redirects.
   */
  const ssoStarted = useRef(false)
  const wantsGoogle = params.get('sso') === 'google'
  useEffect(() => {
    if (!wantsGoogle || !ready || ssoStarted.current) return
    ssoStarted.current = true
    void oauth('oauth_google')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wantsGoogle, ready])

  const done = async (activate: () => Promise<unknown>): Promise<void> => {
    await activate()
    router.push(after)
    router.refresh()
  }

  /* ------------------------------------------------------------ oauth */

  const oauth = async (strategy: OAuthStrategy): Promise<void> => {
    setError(null)
    setBusy(true)
    try {
      const flow = mode === 'sign-in' ? signIn : signUp
      if (!flow) return
      await flow.authenticateWithRedirect({
        strategy,
        redirectUrl: `/sso-callback?next=${encodeURIComponent(after)}`,
        redirectUrlComplete: after
      })
      // The browser navigates away; nothing after this runs on success.
    } catch (err) {
      if (alreadySignedIn(err)) {
        router.replace(after)
        return
      }
      setError(messageOf(err))
      setBusy(false)
    }
  }

  /* ----------------------------------------------------------- submit */

  const submitSignIn = async (): Promise<void> => {
    if (!signIn) return
    // Ask Clerk what this instance actually supports before deciding what to
    // send — a password field is useless on a passwordless instance.
    const attempt = await signIn.create({ identifier: email })
    const factors = attempt.supportedFirstFactors ?? []
    const hasPassword = factors.some((f) => f.strategy === 'password')

    if (hasPassword && password) {
      const res = await signIn.attemptFirstFactor({ strategy: 'password', password })
      if (res.status === 'complete') {
        await done(() => setSignInActive({ session: res.createdSessionId }))
        return
      }
      /*
       * Clerk wants a second factor. Telling the operator to check their email
       * is a dead end on its own — nothing has been sent and there is no field
       * to type it into. Prepare the factor and show the code step.
       */
      if (res.status === 'needs_second_factor') {
        const second = (res.supportedSecondFactors ?? []).find((f) => f.strategy === 'email_code')
        if (second && 'emailAddressId' in second) {
          await signIn.prepareSecondFactor({
            strategy: 'email_code',
            emailAddressId: second.emailAddressId as string
          })
          setNotice(`We sent a code to ${email}.`)
        }
        // codeOnly stays false, which routes submitCode to attemptSecondFactor.
        setCodeOnly(false)
        setStep('code')
        return
      }
      setError('That sign-in could not be completed here. Use a browser instead.')
      return
    }

    const emailFactor = factors.find(
      (f): f is Extract<typeof f, { strategy: 'email_code'; emailAddressId: string }> =>
        f.strategy === 'email_code'
    )
    if (!emailFactor) {
      setError(hasPassword ? 'Enter your password to continue.' : 'That account cannot sign in with email.')
      return
    }
    await signIn.prepareFirstFactor({ strategy: 'email_code', emailAddressId: emailFactor.emailAddressId })
    setCodeOnly(true)
    setStep('code')
    setNotice(`We sent a code to ${email}.`)
  }

  const submitSignUp = async (): Promise<void> => {
    if (!signUp) return
    await signUp.create({
      emailAddress: email,
      ...(password ? { password } : {}),
      ...(org.trim() ? { unsafeMetadata: { organization: org.trim() } } : {})
    })
    await signUp.prepareEmailAddressVerification({ strategy: 'email_code' })
    setStep('code')
    setNotice(`We sent a code to ${email}. Enter it to finish setting up your workspace.`)
  }

  const submit = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault()
    if (!ready || busy) return
    setError(null)
    setNotice(null)
    setBusy(true)
    try {
      if (mode === 'sign-in') await submitSignIn()
      else await submitSignUp()
    } catch (err) {
      if (alreadySignedIn(err)) {
        router.replace(after)
        return
      }
      setError(messageOf(err))
    } finally {
      setBusy(false)
    }
  }

  /* ------------------------------------------------------------- code */

  const submitCode = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault()
    if (busy) return
    setError(null)
    setBusy(true)
    try {
      if (mode === 'sign-up' && signUp) {
        const res = await signUp.attemptEmailAddressVerification({ code })
        if (res.status === 'complete') {
          await done(() => setSignUpActive({ session: res.createdSessionId }))
          return
        }
        setError('That code was not accepted. Request a new one and try again.')
        return
      }
      if (!signIn) return
      const res = codeOnly
        ? await signIn.attemptFirstFactor({ strategy: 'email_code', code })
        : await signIn.attemptSecondFactor({ strategy: 'email_code', code })
      if (res.status === 'complete') {
        await done(() => setSignInActive({ session: res.createdSessionId }))
        return
      }
      setError('That code was not accepted. Request a new one and try again.')
    } catch (err) {
      setError(messageOf(err))
    } finally {
      setBusy(false)
    }
  }

  /* ------------------------------------------------------------ reset */

  const startReset = async (): Promise<void> => {
    if (!signIn) return
    if (!email) {
      setError('Enter your email address first, then choose Forgot.')
      return
    }
    setError(null)
    setBusy(true)
    try {
      await signIn.create({ strategy: 'reset_password_email_code', identifier: email })
      setStep('reset')
      setNotice(`We sent a reset code to ${email}.`)
    } catch (err) {
      setError(messageOf(err))
    } finally {
      setBusy(false)
    }
  }

  const submitReset = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault()
    if (!signIn || busy) return
    setError(null)
    setBusy(true)
    try {
      const res = await signIn.attemptFirstFactor({
        strategy: 'reset_password_email_code',
        code,
        password
      })
      if (res.status === 'complete') {
        await done(() => setSignInActive({ session: res.createdSessionId }))
        return
      }
      setError('That code was not accepted. Request a new one and try again.')
    } catch (err) {
      setError(messageOf(err))
    } finally {
      setBusy(false)
    }
  }

  /* ----------------------------------------------------------- render */

  const problem = error && (
    <p className={s.error} role="alert">
      {error}
    </p>
  )
  const hint = notice && !error && <p className={s.notice}>{notice}</p>

  if (step === 'code') {
    return (
      <form className={s.form} onSubmit={(e) => void submitCode(e)}>
        {problem}
        {hint}
        <label className={s.field}>
          Verification code
          <input
            className={`${s.input} ${s.otp}`}
            value={code}
            onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
            inputMode="numeric"
            autoComplete="one-time-code"
            placeholder="000000"
            required
            autoFocus
          />
        </label>
        <button type="submit" className={s.cta} disabled={busy || code.length < 6}>
          {busy ? 'Checking…' : 'Continue'}
        </button>
        <button
          type="button"
          className={s.link}
          onClick={() => {
            setStep('form')
            setCode('')
            setNotice(null)
            setError(null)
          }}
        >
          Use a different email
        </button>
      </form>
    )
  }

  if (step === 'reset') {
    return (
      <form className={s.form} onSubmit={(e) => void submitReset(e)}>
        {problem}
        {hint}
        <label className={s.field}>
          Reset code
          <input
            className={`${s.input} ${s.otp}`}
            value={code}
            onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
            inputMode="numeric"
            autoComplete="one-time-code"
            placeholder="000000"
            required
            autoFocus
          />
        </label>
        <label className={s.field}>
          New password
          <input
            type="password"
            className={`${s.input} ${s.password}`}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete="new-password"
            required
          />
        </label>
        <button type="submit" className={s.cta} disabled={busy || code.length < 6 || !password}>
          {busy ? 'Working…' : 'Set password and sign in'}
        </button>
        <button
          type="button"
          className={s.link}
          onClick={() => {
            setStep('form')
            setCode('')
            setPassword('')
            setNotice(null)
            setError(null)
          }}
        >
          Back to sign in
        </button>
      </form>
    )
  }

  return (
    <>
      <button
        type="button"
        className={s.oauth}
        disabled={!ready || busy}
        onClick={() => void oauth('oauth_google')}
      >
        <GoogleMark />
        Continue with Google
      </button>

      <div className={s.or}>
        <span />
        or
        <span />
      </div>

      <form className={s.form} onSubmit={(e) => void submit(e)}>
        {problem}
        {hint}

        {mode === 'sign-up' && (
          <label className={s.field}>
            Church or team name
            <input
              className={s.input}
              value={org}
              onChange={(e) => setOrg(e.target.value)}
              placeholder="Grace Community"
              autoComplete="organization"
            />
          </label>
        )}

        <label className={s.field}>
          Email
          <input
            type="email"
            required
            className={s.input}
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="you@church.org"
            autoComplete="email"
          />
        </label>

        {/*
          The Forgot control sits beside the label, not inside it. A button
          nested in a <label> is dropped from the accessibility tree, and a
          click on it can activate the labelled input instead.
        */}
        <div className={s.fieldTop}>
          <label className={s.fieldLabel} htmlFor="auth-password">
            Password
          </label>
          {mode === 'sign-in' && (
            <button type="button" className={s.link} onClick={() => void startReset()}>
              Forgot?
            </button>
          )}
        </div>
        <input
          id="auth-password"
          type="password"
          className={`${s.input} ${s.password}`}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          autoComplete={mode === 'sign-up' ? 'new-password' : 'current-password'}
        />

        <button type="submit" className={s.cta} disabled={!ready || busy || !email}>
          {busy ? 'Working…' : mode === 'sign-up' ? 'Create account' : 'Sign in'}
        </button>
      </form>

      <p className={s.swap}>
        {mode === 'sign-up' ? 'Already have an account? ' : 'New to AutoSermon? '}
        <Link href={`${mode === 'sign-up' ? '/sign-in' : '/sign-up'}?next=${encodeURIComponent(after)}`}>
          {mode === 'sign-up' ? 'Sign in' : 'Create an account'}
        </Link>
      </p>

      {/*
        The documents exist now, at /terms and /privacy, so the notice is back
        — and only shown on sign-up, which is the moment agreement is given.
        It was removed for a while because it linked to /docs/terms and
        /docs/privacy, neither of which was ever a route: a page claiming
        agreement to documents nobody can read says nothing at all.
      */}
      {mode === 'sign-up' && (
        <p className={s.legal}>
          By creating an account you agree to our <Link href="/terms">Terms</Link> and{' '}
          <Link href="/privacy">Privacy notice</Link>.
        </p>
      )}

      {/* Clerk requires this target for its bot check; it is invisible. */}
      <div id="clerk-captcha" />
    </>
  )
}

/**
 * Sign in, in the app: the form setup shows, and Settings → Account too.
 *
 * The form talks to Clerk through the main process, so an operator on their
 * own laptop never leaves the window. Two things still open the browser,
 * because Clerk and Google respectively refuse them anywhere else:
 *
 *  - Creating an account, which needs a bot check only a browser can pass.
 *  - Google, which blocks OAuth inside embedded web views.
 *
 * The browser device-code flow stays as the fallback for a build with no
 * Clerk instance configured, and for a shared machine where nobody wants to
 * type a personal password at the media desk.
 *
 * Lifted out of the setup flow so Settings → Account offers the same way in;
 * it used to offer only the browser. The styles are setup's.
 */
import { tr } from '@shared/i18n'
import React, { useEffect, useId, useState } from 'react'
import type { FormStep } from '@shared/ipc'
import { effectivePlan } from '@shared/entitlements'
import { useStore } from '@/store'
import { Button, Spinner, cx } from '@/components/ui'
import s from './onboarding.module.css'

type AuthTab = 'signin' | 'signup'
type Pane = 'form' | 'code' | 'reset'

export const SignInForm: React.FC = () => {
  const account = useStore((st) => st.account)
  const plan = effectivePlan(account)
  // Setup can open over Settings → Account, so the two forms need their own ids.
  const passwordId = useId()

  const [available, setAvailable] = useState<boolean | null>(null)
  const [tab, setTab] = useState<AuthTab>('signin')
  const [pane, setPane] = useState<Pane>('form')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [code, setCode] = useState('')
  const [factor, setFactor] = useState<'first' | 'second'>('first')
  const [sentTo, setSentTo] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [pending, setPending] = useState<{ url: string; code: string } | null>(null)

  useEffect(() => {
    void window.autosermon['account:formAvailable']()
      .then(setAvailable)
      .catch(() => setAvailable(false))
  }, [])

  /* The browser device-code flow reports its outcome through main. */
  useEffect(() => {
    return window.autosermon.on((event) => {
      if (event.type !== 'account:signInResult') return
      setPending(null)
      setBusy(false)
      if (!event.ok) setError(event.message ?? tr('Sign-in did not complete.'))
    })
  }, [])

  const apply = (next: FormStep): void => {
    if (next.step === 'done') return
    if (next.step === 'code') {
      setFactor(next.factor ?? 'first')
      setSentTo(next.sentTo ?? null)
      setCode('')
      setPane('code')
      return
    }
    // Clerk wants a password and has not been given one.
    setPane('form')
    setError(tr('Enter your password to continue.'))
  }

  const run = async (fn: () => Promise<FormStep>): Promise<void> => {
    setBusy(true)
    setError(null)
    try {
      apply(await fn())
    } catch (err) {
      setError(err instanceof Error ? err.message : tr('Sign-in failed.'))
    } finally {
      setBusy(false)
    }
  }

  /**
   * New accounts and Google both finish in the browser.
   *
   * The intent rides on the URL so the three buttons land in three different
   * places. Without it they all opened the sign-in form, which meant "Create
   * an account" asked people to sign in to an account they had not made, and
   * Google needed a second press once the page loaded.
   */
  const openBrowser = async (intent: 'signin' | 'signup' | 'google'): Promise<void> => {
    setBusy(true)
    setError(null)
    try {
      const res = await window.autosermon['account:signIn']()
      setPending({ url: res.url, code: res.code })
      const url = `${res.url}${res.url.includes('?') ? '&' : '?'}intent=${intent}`
      await window.autosermon['app:openExternal'](url)
    } catch (err) {
      setBusy(false)
      setError(err instanceof Error ? err.message : tr('Could not reach AutoSermon; check your connection.'))
    }
  }

  const cancelBrowser = async (): Promise<void> => {
    await window.autosermon['account:cancelSignIn']()
    setPending(null)
    setBusy(false)
  }

  /* ------------------------------------------------------------ signed in */

  if (account.signedIn) {
    return (
      <div className={s.signedIn}>
        <span className={s.tick}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4">
            <path d="m5 12 5 5L20 7" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </span>
        <div>
          <div className={s.signedInName}>{account.email}</div>
          <div className={s.hint}>{tr('{plan} plan', { plan: plan.name })}</div>
        </div>
      </div>
    )
  }

  /* --------------------------------------------------- waiting on browser */

  if (pending) {
    return (
      <div className={s.codeBox} aria-live="polite">
        <div className={s.codeLabel}>{tr('Approve this code in your browser')}</div>
        <div className={s.code}>{pending.code}</div>
        <div className={s.hint}>{tr('Waiting for approval…')}</div>
        <div className={s.authAlt}>
          <button
            type="button"
            className={s.linkBtn}
            onClick={() => void window.autosermon['app:openExternal'](pending.url)}
          >
            {tr('Open browser again')}
          </button>
          <Button size="sm" onClick={() => void cancelBrowser()}>
            {tr('Cancel')}
          </Button>
        </div>
      </div>
    )
  }

  const problem = error ? (
    <p className={s.error} role="alert">
      {error}
    </p>
  ) : null

  /* -------------------------------------------------------------- panes */

  if (pane === 'code') {
    return (
      <form
        className={s.authForm}
        onSubmit={(e) => {
          e.preventDefault()
          void run(() => window.autosermon['account:formSubmitCode'](code, factor))
        }}
      >
        {problem}
        <p className={s.hint}>{sentTo ? tr('We emailed a code to {email}', { email: sentTo }) : tr('We emailed you a code')}</p>
        <label className={s.field}>
          {tr('Verification code')}
          <input
            className={cx(s.input, s.otp)}
            value={code}
            onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
            inputMode="numeric"
            autoComplete="one-time-code"
            placeholder="000000"
            required
            autoFocus
          />
        </label>
        <button type="submit" className={s.formCta} disabled={busy || code.length < 6}>
          {busy ? <Spinner /> : null}
          {tr('Continue')}
        </button>
        <div className={s.authAlt}>
          <button
            type="button"
            className={s.linkBtn}
            disabled={busy}
            onClick={() => void run(() => window.autosermon['account:formSendCode'](factor))}
          >
            {tr('Send another code')}
          </button>
          <button
            type="button"
            className={s.linkBtn}
            onClick={() => {
              setPane('form')
              setError(null)
            }}
          >
            {tr('Use a different email')}
          </button>
        </div>
      </form>
    )
  }

  if (pane === 'reset') {
    return (
      <form
        className={s.authForm}
        onSubmit={(e) => {
          e.preventDefault()
          void run(() => window.autosermon['account:formSubmitReset'](code, password))
        }}
      >
        {problem}
        <p className={s.hint}>{sentTo ? tr('We emailed a reset code to {email}', { email: sentTo }) : tr('We emailed you a reset code')}</p>
        <label className={s.field}>
          {tr('Reset code')}
          <input
            className={cx(s.input, s.otp)}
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
          {tr('New password')}
          <input
            type="password"
            className={cx(s.input, s.password)}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete="new-password"
            required
          />
        </label>
        <button type="submit" className={s.formCta} disabled={busy || code.length < 6 || !password}>
          {busy ? <Spinner /> : null}
          {tr('Set password and sign in')}
        </button>
        <div className={s.authAlt}>
          <button
            type="button"
            className={s.linkBtn}
            onClick={() => {
              setPane('form')
              setCode('')
              setPassword('')
              setError(null)
            }}
          >
            {tr('Back to sign in')}
          </button>
        </div>
      </form>
    )
  }

  /* ---------------------------------------------------------- the form */

  return (
    <>
      <div className={s.authTabs} role="tablist">
        {(
          [
            ['signin', tr('Sign in')],
            ['signup', tr('Create account')]
          ] as Array<[AuthTab, string]>
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={tab === id}
            className={cx(s.authTab, tab === id && s.authTabOn)}
            onClick={() => {
              setTab(id)
              setError(null)
            }}
          >
            {label}
          </button>
        ))}
      </div>

      <button
        type="button"
        className={s.bigAction}
        disabled={busy}
        onClick={() => void openBrowser('google')}
      >
        <svg width="15" height="15" viewBox="0 0 24 24" aria-hidden>
          <path
            fill="currentColor"
            d="M21.6 12.2c0-.7-.1-1.4-.2-2H12v3.9h5.4c-.2 1.2-.9 2.3-2 3v2.5h3.2c1.9-1.7 3-4.3 3-7.4z"
          />
          <path
            fill="currentColor"
            opacity=".7"
            d="M12 22c2.7 0 5-.9 6.6-2.4l-3.2-2.5c-.9.6-2 1-3.4 1-2.6 0-4.8-1.8-5.6-4.1H3.1v2.6C4.8 19.9 8.1 22 12 22z"
          />
          <path
            fill="currentColor"
            opacity=".45"
            d="M6.4 13.9c-.2-.6-.3-1.3-.3-1.9s.1-1.3.3-1.9V7.5H3.1C2.4 8.9 2 10.4 2 12s.4 3.1 1.1 4.5l3.3-2.6z"
          />
          <path
            fill="currentColor"
            d="M12 5.9c1.5 0 2.8.5 3.8 1.5l2.9-2.9C17 2.9 14.7 2 12 2 8.1 2 4.8 4.1 3.1 7.5l3.3 2.6C7.2 7.8 9.4 5.9 12 5.9z"
          />
        </svg>
        {tr('Continue with Google')}
      </button>

      <div className={s.or}>
        <span />
        {tr('or')}
        <span />
      </div>

      {tab === 'signup' ? (
        <>
          {problem}
          <button type="button" className={s.formCta} disabled={busy} onClick={() => void openBrowser('signup')}>
            {busy ? <Spinner /> : null}
            {tr('Create account')}
          </button>
        </>
      ) : available === false ? (
        <>
          {problem}
          <button type="button" className={s.formCta} disabled={busy} onClick={() => void openBrowser('signin')}>
            {busy ? <Spinner /> : null}
            {tr('Sign in with browser')}
          </button>
        </>
      ) : (
        <form
          className={s.authForm}
          onSubmit={(e) => {
            e.preventDefault()
            void run(() => window.autosermon['account:formSignIn'](email, password))
          }}
        >
          {problem}
          <label className={s.field}>
            {tr('Email')}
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
            The Forgot control is a sibling of the label, not inside it.
            A button nested in a <label> is dropped from the accessibility
            tree — a screen reader cannot find it — and a click on it can
            activate the labelled input instead of the button.
          */}
          <div className={s.fieldTop}>
            <label className={s.fieldLabel} htmlFor={passwordId}>
              {tr('Password')}
            </label>
            <button
              type="button"
              className={s.linkBtn}
              onClick={() => {
                if (!email) {
                  setError(tr('Enter your email first.'))
                  return
                }
                // The reset pane is its own shape, so this does not go
                // through the shared step applier.
                void (async () => {
                  setBusy(true)
                  setError(null)
                  try {
                    const next = await window.autosermon['account:formBeginReset'](email)
                    setSentTo(next.sentTo ?? email)
                    setCode('')
                    setPassword('')
                    setPane('reset')
                  } catch (err) {
                    setError(err instanceof Error ? err.message : tr('Could not start a reset.'))
                  } finally {
                    setBusy(false)
                  }
                })()
              }}
            >
              {tr('Forgot?')}
            </button>
          </div>
          <input
            id={passwordId}
            type="password"
            className={cx(s.input, s.password)}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete="current-password"
            placeholder={tr('Leave empty to get a code by email')}
          />
          <button type="submit" className={s.formCta} disabled={busy || !email || available === null}>
            {busy ? <Spinner /> : null}
            {tr('Sign in')}
          </button>
          <div className={s.authAlt}>
            <button type="button" className={s.linkBtn} disabled={busy} onClick={() => void openBrowser('signin')}>
              {tr('Use a browser instead')}
            </button>
          </div>
        </form>
      )}
    </>
  )
}

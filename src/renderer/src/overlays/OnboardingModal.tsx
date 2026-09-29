/**
 * First-run setup, from the ONBOARDING screen of the design canvas.
 *
 * A full-screen split: an animated illustration on the left, the steps on
 * the right. Every step does real work — it signs the operator in, shows the
 * plan in force, sets the default translation and sermon language, picks the
 * audience display, asks the OS for microphone and camera access, and chooses
 * the theme new items are built with. Nothing here is decorative except the
 * illustration.
 *
 * Two places deliberately differ from the canvas, because the canvas shows a
 * web sign-up form the desktop app does not have:
 *
 *  - Account uses the device-code flow. A desktop app should never render a
 *    password field, and a volunteer at a media desk should not type church
 *    credentials into a kiosk window. The canvas's Google / Apple / password
 *    form belongs to the website; here the app shows a short code and the
 *    operator approves it in their browser.
 *  - Permissions lists microphone, camera and network, which are the three
 *    the app actually asks the OS for. The canvas named screen recording and
 *    notifications, which nothing in the app requests.
 *
 * Plan is the one step that is not always present. It needs an account to
 * attach a subscription to, and it takes no money — see PlanStep.
 *
 * This flow owns `ui.onboardingDone` and nothing else. It must never write
 * `ui.tourDone`: dismissing setup used to mark the walkthrough as seen, so
 * closing this window with Escape silently burned the tour forever.
 */
import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import type { BibleTranslation, DisplayInfo, Theme } from '@shared/types'
import type { FormStep, PermissionState } from '@shared/ipc'
import type { Plan } from '@shared/entitlements'
import { CONTACT_EMAIL, FEATURE_LABELS, PLANS, effectivePlan, planAdds, planOf, sellablePlans } from '@shared/entitlements'
import { useStore } from '@/store'
import { Button, Spinner, cx } from '@/components/ui'
import { LogoMark } from '@/components/LogoMark'
import s from './onboarding.module.css'
import { keyLabel } from '@/lib/chord'

const STEP_NAMES = ['Welcome', 'Account', 'Plan', 'Bible', 'Display', 'Permissions', 'Theme', 'Ready'] as const
const STEP = { welcome: 0, account: 1, plan: 2, bible: 3, display: 4, permissions: 5, theme: 6, ready: 7 } as const

/** Matches the Recognition language list on the Transcription settings page. */
const LANGUAGES: Array<[string, string]> = [
  ['en', 'English (US)'],
  ['en-GB', 'English (UK)'],
  ['es', 'Spanish'],
  ['fr', 'French'],
  ['de', 'German'],
  ['pt', 'Portuguese'],
  ['it', 'Italian'],
  ['nl', 'Dutch'],
  ['id', 'Indonesian'],
  ['ko', 'Korean'],
  ['zh', 'Chinese']
]

const FEATURES: Array<[string, string, string]> = [
  ['T', 'Live transcription', 'Captions your sermon as it is preached'],
  ['§', 'Scripture detection', 'Quoted and paraphrased verses go on screen on their own'],
  ['▣', 'Slides & media', 'Lyrics, announcements, timers, images and video']
]

/* --------------------------------------------------------- illustration */

/**
 * The left-hand graphic: a projected verse changing above an open Bible.
 *
 * Purely decorative, so it is hidden from assistive technology rather than
 * described. The animations live in the stylesheet.
 */
const Illustration: React.FC = () => (
  <div className={s.art} aria-hidden>
    <div className={s.grid} />
    <div className={s.glow} />

    <div className={s.stage}>
      <div className={s.screen}>
        <div className={s.screenWash} />
        <div className={s.versePrev}>
          <div>
            <div className={s.verseText}>
              For God so loved the world,
              <br />
              that he gave his only begotten Son.
            </div>
            <div className={s.verseRef}>JOHN 3:16 · KJV</div>
          </div>
        </div>
        <div className={s.verseRise}>
          <div className={s.verseText}>
            The Lord is my shepherd;
            <br />
            I shall not want.
          </div>
          <div className={s.verseRef}>PSALM 23:1 · KJV</div>
        </div>
      </div>

      <div className={s.beam} />

      <div className={s.bible}>
        <div className={s.spineBlock} />
        <div className={s.pages}>
          <div className={s.pageLeft}>
            <div className={s.pageHead}>PSALM 23</div>
            {[88, 95, 80, 92, 70, 90].map((w, i) => (
              <i key={i} className={s.rule} style={{ width: `${w}%` }} />
            ))}
          </div>
          <div className={s.pageRight}>
            <div className={s.pageVerse}>
              <sup>1</sup> The Lord is my shepherd; I shall not want.
            </div>
            {[90, 96, 84, 60].map((w, i) => (
              <i key={i} className={s.rule} style={{ width: `${w}%` }} />
            ))}
          </div>
          <div className={s.pageTurn}>
            <div className={s.pageHead}>PSALM 22</div>
            {[92, 86, 94, 78, 88].map((w, i) => (
              <i key={i} className={s.rule} style={{ width: `${w}%` }} />
            ))}
          </div>
        </div>
        <div className={s.spine} />
      </div>

      <div className={s.listening}>
        <span className={s.bars}>
          <i />
          <i />
          <i />
          <i />
        </span>
        Listening…
      </div>
    </div>

    <div className={s.artFoot}>
      <LogoMark size={16} style={{ color: 'var(--fg)' }} />
      <span className={s.artName}>AutoSermon</span>
    </div>
  </div>
)

/* -------------------------------------------------------- account step */

type AuthTab = 'signin' | 'signup'
type Pane = 'form' | 'code' | 'reset'

/**
 * Sign in, in the app.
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
 */
const AccountStep: React.FC = () => {
  const account = useStore((st) => st.account)
  const plan = effectivePlan(account)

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
      if (!event.ok) setError(event.message ?? 'Sign-in did not complete.')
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
    setError('Enter your password to continue.')
  }

  const run = async (fn: () => Promise<FormStep>): Promise<void> => {
    setBusy(true)
    setError(null)
    try {
      apply(await fn())
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign-in failed.')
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
      setError(err instanceof Error ? err.message : 'Could not reach AutoSermon.')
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
          <div className={s.hint}>{plan.name} plan · cloud transcription, the slide builder and the assistant</div>
        </div>
      </div>
    )
  }

  /* --------------------------------------------------- waiting on browser */

  if (pending) {
    return (
      <div className={s.codeBox} aria-live="polite">
        <div className={s.codeLabel}>Approve this code in your browser</div>
        <div className={s.code}>{pending.code}</div>
        <div className={s.hint}>Waiting for approval…</div>
        <Button size="sm" onClick={() => void cancelBrowser()} title="Stop waiting for the browser">
          Cancel
        </Button>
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
        <p className={s.hint}>{sentTo ? `We emailed a code to ${sentTo}.` : 'We emailed you a code.'}</p>
        <label className={s.field}>
          Verification code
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
          Continue
        </button>
        <div className={s.authAlt}>
          <button
            type="button"
            className={s.linkBtn}
            disabled={busy}
            onClick={() => void run(() => window.autosermon['account:formSendCode'](factor))}
          >
            Send another code
          </button>
          <button
            type="button"
            className={s.linkBtn}
            onClick={() => {
              setPane('form')
              setError(null)
            }}
          >
            Use a different email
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
        <p className={s.hint}>{sentTo ? `We emailed a reset code to ${sentTo}.` : 'We emailed a reset code.'}</p>
        <label className={s.field}>
          Reset code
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
          New password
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
          Set password and sign in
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
            Back to sign in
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
            ['signin', 'Sign in'],
            ['signup', 'Create account']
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
        title="Google requires its own browser window"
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
        Continue with Google
      </button>

      <div className={s.or}>
        <span />
        or
        <span />
      </div>

      {tab === 'signup' ? (
        <>
          {problem}
          <p className={s.hint}>
            New accounts finish in your browser — Clerk runs a bot check that only a browser can pass. Your plan
            and devices come straight back to the app afterwards.
          </p>
          <button type="button" className={s.formCta} disabled={busy} onClick={() => void openBrowser('signup')}>
            {busy ? <Spinner /> : null}
            Create an account in the browser
          </button>
        </>
      ) : available === false ? (
        <>
          {problem}
          <p className={s.hint}>
            This build has no sign-in service configured, so approval happens in the browser.
          </p>
          <button type="button" className={s.formCta} disabled={busy} onClick={() => void openBrowser('signin')}>
            {busy ? <Spinner /> : null}
            Sign in with a browser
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
            The Forgot control is a sibling of the label, not inside it.
            A button nested in a <label> is dropped from the accessibility
            tree — a screen reader cannot find it — and a click on it can
            activate the labelled input instead of the button.
          */}
          <div className={s.fieldTop}>
            <label className={s.fieldLabel} htmlFor="onb-password">
              Password
            </label>
            <button
              type="button"
              className={s.linkBtn}
              onClick={() => {
                if (!email) {
                  setError('Enter your email address first, then choose Forgot.')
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
                    setError(err instanceof Error ? err.message : 'Could not start a reset.')
                  } finally {
                    setBusy(false)
                  }
                })()
              }}
            >
              Forgot?
            </button>
          </div>
          <input
            id="onb-password"
            type="password"
            className={cx(s.input, s.password)}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete="current-password"
            placeholder="Leave empty to get a code by email"
          />
          <button type="submit" className={s.formCta} disabled={busy || !email || available === null}>
            {busy ? <Spinner /> : null}
            Sign in
          </button>
          <div className={s.authAlt}>
            <button type="button" className={s.linkBtn} disabled={busy} onClick={() => void openBrowser('signin')}>
              Use a browser instead
            </button>
          </div>
        </form>
      )}
    </>
  )
}

/* ----------------------------------------------------------- plan step */

/** Minutes read as hours past a couple of them, matching the settings page. */
const asHours = (n: number): string =>
  !Number.isFinite(n) ? 'Unlimited' : n >= 120 ? `${Math.round(n / 60)} h` : `${Math.round(n)} min`

const asCount = (n: number): string => (Number.isFinite(n) ? n.toLocaleString() : 'Unlimited')

/** The three metered facts, in the order the pricing page states them. */
const allowances = (p: Plan): string =>
  [
    `${asCount(p.limits.devices)} device${p.limits.devices === 1 ? '' : 's'}`,
    `${asCount(p.limits.aiCredits)} AI credits / ${p.limits.creditPeriod}`,
    `${asHours(p.limits.cloudMinutes)} cloud transcription ${
      p.limits.minutePeriod === 'lifetime' ? 'lifetime' : '/ month'
    }`
  ].join(' · ')

/**
 * The tiers, on the account just created.
 *
 * Picking a paid tier opens Stripe checkout in the operator's browser, which
 * is the only correct place for it: a desktop app must never be on the path of
 * a card. Free — that is, a downgrade or cancellation — opens Stripe's portal,
 * where the card and invoices already live.
 *
 * Every figure is read from the shared entitlements table and the "adds"
 * lines are derived from the feature sets, so a change to a plan reaches this
 * screen without anyone editing copy here.
 */
const PlanStep: React.FC = () => {
  const account = useStore((st) => st.account)
  const inForce = effectivePlan(account)
  const billed = planOf(account.plan)
  const lapsed = account.active === false && billed.id !== 'free'
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  /**
   * Picking a paid plan opens Stripe in the operator's browser.
   *
   * A desktop app must never be on the path of a card, so the gateway mints
   * the checkout url against this device's token and the browser does the
   * rest. The plan only becomes real when Stripe's webhook says so, which
   * this app picks up on its next sync — so setup carries on either way.
   */
  const choose = async (plan: string): Promise<void> => {
    if (plan === inForce.id) return
    if (plan === 'free') {
      // Downgrades and cancellation live in Stripe's portal, which is also
      // where the card and invoices are.
      setBusy(plan)
      setError(null)
      try {
        const { url } = await window.autosermon['account:billingPortal']()
        await window.autosermon['app:openExternal'](url)
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Could not open the billing portal.')
      } finally {
        setBusy(null)
      }
      return
    }
    setBusy(plan)
    setError(null)
    try {
      const { url } = await window.autosermon['account:checkout'](plan)
      await window.autosermon['app:openExternal'](url)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not start checkout.')
    } finally {
      setBusy(null)
    }
  }

  return (
    <>
      {lapsed && (
        <p className={s.warn} role="status">
          Your {billed.name} subscription is inactive, so {inForce.name} limits apply until it is renewed.
        </p>
      )}

      <div className={s.plans}>
        {sellablePlans().map((p) => {
          const adds = planAdds(p.id)
          return (
            <button
              key={p.id}
              type="button"
              aria-pressed={p.id === inForce.id}
              disabled={busy !== null}
              className={cx(s.plan, p.id === inForce.id && s.planOn)}
              onClick={() => void choose(p.id)}
              title={
                p.id === inForce.id
                  ? `You are on ${p.name}`
                  : p.price > 0
                    ? `Subscribe to ${p.name} — opens Stripe in your browser`
                    : 'Change or cancel your plan in Stripe'
              }
            >
              <div className={s.planTop}>
                <span className={s.planName}>{p.name}</span>
                {p.id === inForce.id && <span className={s.badge}>current</span>}
                {/* `$0` rather than "Free", which would just repeat the name. */}
                <span className={s.planPrice}>
                  ${p.price}
                  {p.price > 0 && <span className={s.planPer}> / mo</span>}
                </span>
              </div>
              <div className={s.planBlurb}>{p.blurb}</div>
              <div className={s.planFacts}>{allowances(p)}</div>
              {/*
                Feature labels go in verbatim. Lower-casing them to read as
                prose turned NDI, HD and ProPresenter into ndi, hd and
                propresenter — product names the operator has to recognise.
              */}
              {adds.length > 0 && (
                <div className={s.planAdds}>
                  {p.id === 'free' ? 'Unlocks' : 'Adds'} {adds.map((f) => FEATURE_LABELS[f]).join(', ')}
                </div>
              )}
            </button>
          )
        })}
      </div>

      {error && (
        <p className={s.error} role="alert">
          {error}
        </p>
      )}

      {/* Scale is quoted, not sold, so it is named here rather than listed as
          a card that cannot be chosen. */}
      <p className={s.hint}>
        Need more than {PLANS.pro.limits.devices} devices, or run several sites?{' '}
        <button
          type="button"
          className={s.linkBtn}
          onClick={() =>
            void window.autosermon['app:openExternal'](
              `mailto:${CONTACT_EMAIL}?subject=${encodeURIComponent('AutoSermon Scale enquiry')}`
            )
          }
        >
          Talk to us about {PLANS.scale.name}
        </button>
        .
      </p>

      <button
        type="button"
        className={s.formCta}
        disabled={busy !== null}
        onClick={() => void window.autosermon['account:openWorkspace']('billing')}
        title="Open the workspace billing page in your browser"
      >
        {busy ? <Spinner /> : null}
        View full plan details in your browser
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden>
          <path d="M14 4h6v6M20 4l-9 9" strokeLinecap="round" strokeLinejoin="round" />
          <path d="M19 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1h5" strokeLinecap="round" />
        </svg>
      </button>

      <p className={s.hint}>
        Plans are changed in your AutoSermon workspace. A change there reaches this app on its next sync, so you
        can carry on with setup.
      </p>

      {account.offlineReason && <p className={s.hint}>Showing the last confirmed plan — {account.offlineReason}</p>}
    </>
  )
}

/* ---------------------------------------------------------------- flow */

export const OnboardingModal: React.FC = () => {
  const open = useStore((st) => st.onboardingOpen)
  const setOverlay = useStore((st) => st.setOverlay)
  const patchSettings = useStore((st) => st.patchSettings)
  const setDisplay = useStore((st) => st.setDisplay)
  const setTranslation = useStore((st) => st.setTranslation)
  const storeDisplays = useStore((st) => st.displays)
  const themes = useStore((st) => st.themes)
  const settings = useStore((st) => st.settings)
  const translation = useStore((st) => st.translation)
  const account = useStore((st) => st.account)
  const currentDisplayId = useStore((st) => st.program.displayId)

  const [step, setStep] = useState(0)
  const [displays, setDisplays] = useState<DisplayInfo[]>([])
  const [translations, setTranslations] = useState<BibleTranslation[]>([])
  const [perms, setPerms] = useState<PermissionState | null>(null)
  const [asking, setAsking] = useState<'microphone' | 'camera' | null>(null)
  const [webChosen, setWebChosen] = useState(false)
  const [installing, setInstalling] = useState<string | null>(null)
  const [installError, setInstallError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  const language = settings?.transcription.language ?? 'en'
  const themeId = settings?.ui.defaultThemeId ?? null
  const pickable = useMemo(() => themes.filter((t) => t.active), [themes])
  const plan = effectivePlan(account)

  /*
   * Which steps the rail walks through.
   *
   * Plan is dropped when there is no account: every tier on it would open a
   * billing page that bounces straight back to sign-in, and the Account step
   * has already said what an account adds. Step ids stay fixed so every
   * `step === STEP.x` below keeps meaning the same thing — only the path
   * through them changes, and signing in adds the step rather than
   * renumbering the ones already passed.
   */
  const visible = useMemo(
    () => STEP_NAMES.map((_, i) => i).filter((i) => i !== STEP.plan || account.signedIn),
    [account.signedIn]
  )
  const at = Math.max(0, visible.indexOf(step))

  useEffect(() => setDisplays(storeDisplays), [storeDisplays])

  useEffect(() => {
    if (open) setStep(0)
  }, [open])

  /* Signing out while Plan is on screen would otherwise leave a blank pane. */
  useEffect(() => {
    if (open && !visible.includes(step)) setStep(STEP.account)
  }, [open, visible, step])

  /*
   * Installed translations AND the ones on offer.
   *
   * Only KJV ships with the app, so filtering to installed left this step
   * showing a single option and no way to get another — a choice that is not
   * a choice. The catalog is merged in so a translation can be installed here,
   * which is the one moment the operator is actually being asked to pick one.
   */
  const loadTranslations = useCallback(async () => {
    try {
      const installed = await window.autosermon['bible:translations']()
      setTranslations(installed)
      // The catalog may need the network; a failure must not empty the list.
      try {
        const catalog = await window.autosermon['bible:catalog']()
        const have = new Set(installed.map((t) => t.id))
        setTranslations([...installed, ...catalog.filter((t) => !have.has(t.id))])
      } catch {
        /* installed-only is still a usable step */
      }
    } catch {
      setTranslations([])
    }
  }, [])

  useEffect(() => {
    if (!open) return
    void loadTranslations()
  }, [open, loadTranslations])

  /** Downloads a translation, then makes it the one in use. */
  const installTranslation = useCallback(
    async (id: string) => {
      setInstalling(id)
      setInstallError(null)
      try {
        await window.autosermon['bible:install'](id)
        await loadTranslations()
        await setTranslation(id)
      } catch (err) {
        setInstallError(err instanceof Error ? err.message : `Could not install ${id}.`)
      } finally {
        setInstalling(null)
      }
    },
    [loadTranslations, setTranslation]
  )

  /* Permission state is re-read on entering the step: the operator may have
     changed it in System Settings while this window was open. */
  const readPerms = useCallback(async () => {
    try {
      setPerms(await window.autosermon['system:permissions']())
    } catch {
      setPerms(null)
    }
  }, [])

  useEffect(() => {
    if (open && step === STEP.permissions) void readPerms()
  }, [open, step, readPerms])

  /**
   * Closes setup.
   *
   * `tourDone` is deliberately never written here. Setup owns
   * `ui.onboardingDone`; the walkthrough owns `ui.tourDone`. The old flow
   * wrote both, so pressing Escape — or the "Open AI providers" shortcut on
   * the last step — silently marked the tour as seen and it never appeared
   * again.
   *
   * Working through to the end starts the walkthrough. Skipping does not: an
   * operator who asked to be left alone should be, and because the flag is
   * untouched the tour is still offered from the header menu and Settings →
   * Version.
   */
  const finish = useCallback(
    async (startTour: boolean) => {
      setSaving(true)
      try {
        await patchSettings({ ui: { onboardingDone: true } })
      } finally {
        setSaving(false)
        const seen = useStore.getState().settings?.ui.tourDone ?? false
        setOverlay({ onboardingOpen: false, tourOpen: startTour && !seen })
      }
    },
    [patchSettings, setOverlay]
  )

  const next = useCallback(() => {
    const i = visible.indexOf(step)
    if (i > -1 && i < visible.length - 1) setStep(visible[i + 1])
    else void finish(true)
  }, [step, visible, finish])

  const chooseDisplay = useCallback(
    async (id: number | null) => {
      setWebChosen(false)
      await setDisplay(id)
      await patchSettings({ display: { displayId: id } })
    },
    [setDisplay, patchSettings]
  )

  const chooseWeb = useCallback(async () => {
    setWebChosen(true)
    await patchSettings({ display: { web: { enabled: true } } })
  }, [patchSettings])

  const request = useCallback(
    async (what: 'microphone' | 'camera') => {
      setAsking(what)
      try {
        setPerms(await window.autosermon['system:requestPermission'](what))
      } catch {
        await readPerms()
      } finally {
        setAsking(null)
      }
    },
    [readPerms]
  )

  /*
   * Lift the toast stack clear of the footer while setup is open.
   *
   * Toasts sit above every overlay and take clicks for their close button, so
   * at their usual 16px they land on top of this window's footer and can
   * swallow a press of Continue. First-run status is worth showing — the
   * Bible index warms up during setup — so the stack moves rather than the
   * status being suppressed. Set on the document root because the stack is
   * portalled outside this tree and would not inherit it otherwise.
   */
  useEffect(() => {
    if (!open) return
    const root = document.documentElement
    root.style.setProperty('--toast-bottom', '96px')
    return () => {
      root.style.removeProperty('--toast-bottom')
    }
  }, [open])

  /* Escape closes setup without pretending the tour was seen. */
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape') return
      // The translations sheet can open on top; let it take its own Escape.
      if (useStore.getState().translationsModal) return
      e.preventDefault()
      e.stopPropagation()
      void finish(false)
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [open, finish])

  if (!open) return null

  const displayName =
    webChosen
      ? 'Web display'
      : (displays.find((d) => d.id === currentDisplayId)?.label ?? 'Window on this screen')

  const granted = perms ? [perms.microphone, perms.camera, perms.network].filter((v) => v === 'granted').length : 0

  const summary: Array<[string, string]> = [
    ['Account', account.signedIn ? (account.email ?? 'Signed in') : 'Not signed in'],
    // Only claimed when there is an account, because signed out the plan is
    // not "Free" — there is no subscription at all to report.
    ...(account.signedIn
      ? [['Plan', account.active ? plan.name : `${planOf(account.plan).name} · inactive`] as [string, string]]
      : []),
    ['Translation', translation],
    ['Sermon language', LANGUAGES.find(([v]) => v === language)?.[1] ?? language],
    ['Output', displayName],
    ['Permissions', `${granted} of 3 granted`],
    ['Theme', pickable.find((t) => t.id === themeId)?.name ?? 'None']
  ]

  return createPortal(
    <div className={s.root} role="dialog" aria-modal="true" aria-label="Set up AutoSermon">
      <Illustration />

      <div className={s.panel}>
        <div className={s.panelTop}>
          <div className={s.dots}>
            {visible.map((id, i) => (
              <button
                key={STEP_NAMES[id]}
                type="button"
                title={STEP_NAMES[id]}
                aria-label={`Step ${i + 1}: ${STEP_NAMES[id]}`}
                aria-current={id === step}
                className={cx(s.dot, id === step && s.dotOn, i < at && s.dotDone)}
                onClick={() => setStep(id)}
              />
            ))}
          </div>
          <button type="button" className={s.skip} onClick={() => void finish(false)} title="Skip setup and open the app">
            Skip setup
          </button>
        </div>

        <div className={s.body}>
          <div key={step} className={s.stepIn}>
            <div className={s.counter}>
              Step {at + 1} of {visible.length} · {STEP_NAMES[step]}
            </div>

            {step === STEP.welcome && (
              <>
                <h1 className={s.h1}>Welcome to AutoSermon</h1>
                <p className={s.lede}>
                  Live transcription, automatic scripture detection and slides for the congregation. Setup takes
                  about two minutes, and every answer can be changed later in Settings.
                </p>
                <div className={s.features}>
                  {FEATURES.map(([glyph, title, desc]) => (
                    <div key={title} className={s.feature}>
                      <span className={s.glyph}>{glyph}</span>
                      <div>
                        <div className={s.featureTitle}>{title}</div>
                        <div className={s.featureDesc}>{desc}</div>
                      </div>
                    </div>
                  ))}
                </div>
              </>
            )}

            {step === STEP.account && (
              <>
                <h1 className={s.h1}>{account.signedIn ? 'You are signed in' : 'Sign in'}</h1>
                <p className={s.lede}>
                  An account adds cloud transcription, the AI slide builder and the assistant, and syncs your plan
                  across devices. Optional — slides, the Bible, timers, recording and the output all work
                  offline without one.
                </p>
                <AccountStep />
              </>
            )}

            {step === STEP.plan && (
              <>
                <h1 className={s.h1}>Your plan</h1>
                <p className={s.lede}>
                  {plan.id === 'free'
                    ? 'You are on Free. Cloud transcription past the first two hours, the AI slide builder and the assistant need a paid plan.'
                    : `You are on ${plan.name}. Here is what each plan includes.`}
                </p>
                <PlanStep />
              </>
            )}

            {step === STEP.bible && (
              <>
                <h1 className={s.h1}>Your Bible</h1>
                <p className={s.lede}>
                  Pick the translation detected verses appear in. Any not yet on this computer downloads
                  when you choose it. Add more in Settings → Bible &amp; AI at any time.
                </p>
                {installError && (
                  <p className={s.error} role="alert">
                    {installError}
                  </p>
                )}
                {translations.length === 0 ? (
                  <p className={s.hint}>
                    No translations are available right now. You can add them from Settings once this
                    computer is online.
                  </p>
                ) : (
                  <div className={s.trGrid}>
                    {translations.map((t) => {
                      const busy = installing === t.id
                      return (
                        <button
                          key={t.id}
                          type="button"
                          title={
                            t.installed
                              ? t.name
                              : `${t.name} — downloads to this computer, then becomes the one in use`
                          }
                          aria-pressed={translation === t.id}
                          disabled={installing !== null}
                          className={cx(s.tr, translation === t.id && s.trOn)}
                          onClick={() =>
                            t.installed ? void setTranslation(t.id) : void installTranslation(t.id)
                          }
                        >
                          <span className={s.trId}>{t.id}</span>
                          <span className={s.trName}>{t.name}</span>
                          {busy ? (
                            <Spinner />
                          ) : t.installed ? (
                            <span className={s.radio} />
                          ) : (
                            /* Marks the ones that still need fetching, so the
                               wait is expected rather than a stall. */
                            <span className={s.trGet} aria-hidden>
                              ↓
                            </span>
                          )}
                        </button>
                      )
                    })}
                  </div>
                )}
                <label className={s.field}>
                  Sermon language
                  <select
                    className={s.select}
                    value={language}
                    onChange={(e) => void patchSettings({ transcription: { language: e.target.value } })}
                  >
                    {LANGUAGES.map(([value, label]) => (
                      <option key={value} value={value}>
                        {label}
                      </option>
                    ))}
                  </select>
                </label>
              </>
            )}

            {step === STEP.display && (
              <>
                <h1 className={s.h1}>Output</h1>
                <p className={s.lede}>
                  Choose which screen the congregation sees. This screen stays as your control room.
                </p>
                <div className={s.list}>
                  {displays.map((d) => (
                    <button
                      key={d.id}
                      type="button"
                      aria-pressed={!webChosen && currentDisplayId === d.id}
                      className={cx(s.row, !webChosen && currentDisplayId === d.id && s.rowOn)}
                      onClick={() => void chooseDisplay(d.id)}
                    >
                      <span className={s.thumb}>
                        <span />
                      </span>
                      <span className={s.rowMain}>
                        <span className={s.rowName}>{d.label}</span>
                        <span className={s.rowMeta}>
                          {d.bounds.width}×{d.bounds.height}
                          {d.scaleFactor !== 1 ? ` · ${d.scaleFactor}x` : ''}
                        </span>
                      </span>
                      {d.primary && <span className={s.badge}>This screen</span>}
                    </button>
                  ))}

                  <button
                    type="button"
                    aria-pressed={webChosen}
                    className={cx(s.row, webChosen && s.rowOn)}
                    onClick={() => void chooseWeb()}
                  >
                    <span className={s.thumb}>
                      <span />
                    </span>
                    <span className={s.rowMain}>
                      <span className={s.rowName}>Web display</span>
                      <span className={cx(s.rowMeta, s.prose)}>Opens in a browser on your network</span>
                    </span>
                    <span className={s.badge}>Any device</span>
                  </button>

                  <button
                    type="button"
                    aria-pressed={!webChosen && currentDisplayId === null}
                    className={cx(s.row, !webChosen && currentDisplayId === null && s.rowOn)}
                    onClick={() => void chooseDisplay(null)}
                  >
                    <span className={s.thumb}>
                      <span />
                    </span>
                    <span className={s.rowMain}>
                      <span className={s.rowName}>Not now</span>
                      <span className={cx(s.rowMeta, s.prose)}>Output stays in a window you can move yourself</span>
                    </span>
                  </button>
                </div>
                <p className={s.hint}>
                  No second screen yet? Pick Web display and open the link on any device on your network.
                </p>
              </>
            )}

            {step === STEP.permissions && (
              <>
                <h1 className={s.h1}>Permissions</h1>
                <p className={s.lede}>
                  Transcription needs the microphone. The recorder needs the camera. Speech is processed on this
                  machine unless you turn on a cloud provider.
                </p>
                <div className={s.list}>
                  {[
                    ['microphone', 'M', 'Microphone', 'Live transcription and verse detection'] as const,
                    ['camera', 'C', 'Camera', 'Video recording in the Recorder workspace'] as const,
                    ['network', 'N', 'Network', 'Cloud providers, the web display and updates'] as const
                  ].map(([key, glyph, name, desc]) => {
                    const state = perms?.[key] ?? 'unknown'
                    const ok = state === 'granted'
                    const askable = key !== 'network'
                    return (
                      <div key={key} className={s.permRow}>
                        <span className={s.glyph}>{glyph}</span>
                        <div className={s.rowMain}>
                          <div className={s.rowName}>{name}</div>
                          <div className={s.rowMeta}>{desc}</div>
                        </div>
                        {ok ? (
                          <span className={cx(s.permBtn, s.permOk)}>
                            <span className={s.permDot} />
                            Granted
                          </span>
                        ) : askable ? (
                          <button
                            type="button"
                            className={cx(s.permBtn, s.permAsk)}
                            disabled={asking === key || state === 'restricted'}
                            onClick={() => void request(key)}
                            title={
                              state === 'restricted'
                                ? 'Blocked by this computer’s policy'
                                : `Ask this computer for ${name.toLowerCase()} access`
                            }
                          >
                            {asking === key ? <Spinner /> : null}
                            {state === 'restricted' ? 'Blocked' : 'Allow'}
                          </button>
                        ) : (
                          <button
                            type="button"
                            className={cx(s.permBtn, s.permAsk)}
                            onClick={() => void readPerms()}
                            title="Check again"
                          >
                            Check
                          </button>
                        )}
                      </div>
                    )
                  })}
                </div>
                <p className={s.hint}>
                  Denied one by accident? Grant it in your operating system’s privacy settings, then press Check.
                </p>
              </>
            )}

            {step === STEP.theme && (
              <>
                <h1 className={s.h1}>Pick a look</h1>
                <p className={s.lede}>
                  The theme new service items start with. Every part of it stays editable, and you can switch an
                  item to another theme whenever you like.
                </p>
                <div className={s.themeGrid}>
                  {pickable.map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      aria-pressed={themeId === t.id}
                      className={cx(s.theme, themeId === t.id && s.themeOn)}
                      onClick={() => void patchSettings({ ui: { defaultThemeId: t.id } })}
                    >
                      <span className={s.themePreview} style={themePreview(t)}>
                        <span style={themeTextStyle(t)}>The Lord is my shepherd;</span>
                      </span>
                      <span className={s.themeFoot}>
                        {t.name}
                        <span className={s.radio} />
                      </span>
                    </button>
                  ))}
                </div>
              </>
            )}

            {step === STEP.ready && (
              <>
                <span className={s.tick}>
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2">
                    <path d="m5 12 5 5L20 7" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                </span>
                <h1 className={s.h1}>You’re ready</h1>
                <p className={s.lede}>
                  Here is your setup. Opening the app starts a short walkthrough of the workspaces — you can leave
                  it at any point.
                </p>
                <div className={s.summary}>
                  {summary.map(([k, v]) => (
                    <div key={k} className={s.summaryRow}>
                      <span className={s.summaryKey}>{k}</span>
                      <span className={s.summaryVal}>{v}</span>
                    </div>
                  ))}
                </div>
                <div className={s.keys}>
                  <kbd className={s.kbd}>{keyLabel('Mod+K')}</kbd>
                  <span className={s.hint}>search anything</span>
                  <kbd className={s.kbd}>Shift A</kbd>
                  <span className={s.hint}>ask the assistant</span>
                </div>
              </>
            )}
          </div>
        </div>

        <div className={s.panelFoot}>
          <button
            type="button"
            className={s.back}
            style={{ visibility: at > 0 ? 'visible' : 'hidden' }}
            onClick={() => setStep(visible[Math.max(0, at - 1)])}
          >
            Back
          </button>
          <div className={s.footRight}>
            {/*
              The Account step has no primary button, matching the canvas. The
              form owns its own submit, so a second bright button beside it
              would be a competing answer to the same question. Once signed in
              there is nothing left to type, so Continue comes back.
            */}
            {step === STEP.account && !account.signedIn ? (
              <button type="button" className={s.ghost} onClick={next} title="Continue without an account">
                Continue without account
              </button>
            ) : (
              <button type="button" className={s.cta} disabled={saving} onClick={next}>
                {saving ? <Spinner /> : null}
                {step === STEP.welcome
                  ? 'Get started'
                  : at === visible.length - 1
                    ? 'Open AutoSermon'
                    : step === STEP.plan && plan.id === 'free'
                      ? 'Continue on Free'
                      : 'Continue'}
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4">
                  <path d="M5 12h14M13 6l6 6-6 6" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </button>
            )}
          </div>
        </div>
      </div>
    </div>,
    document.body
  )
}

/* ------------------------------------------------------------- helpers */

/** The theme's own background, so the swatch shows the real thing. */
function themePreview(t: Theme): React.CSSProperties {
  const bg = t.background
  if (bg.type === 'solid') return { background: bg.value }
  if (bg.type === 'gradient') return { backgroundImage: bg.value }
  return { background: '#000' }
}

function themeTextStyle(t: Theme): React.CSSProperties {
  return {
    color: t.textStyle.color,
    fontFamily: t.textStyle.fontFamily,
    fontWeight: t.textStyle.fontWeight,
    fontStyle: t.textStyle.italic ? 'italic' : undefined
  }
}

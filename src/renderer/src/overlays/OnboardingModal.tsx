/**
 * First-run setup, from the ONBOARDING screen of the design canvas.
 *
 * A full-screen split: an animated illustration on the left, seven steps on
 * the right. Every step does real work — it signs the operator in, sets the
 * default translation and sermon language, picks the audience display, asks
 * the OS for microphone and camera access, and chooses the theme new items
 * are built with. Nothing here is decorative except the illustration.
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
 * This flow owns `ui.onboardingDone` and nothing else. It must never write
 * `ui.tourDone`: dismissing setup used to mark the walkthrough as seen, so
 * closing this window with Escape silently burned the tour forever.
 */
import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import type { BibleTranslation, DisplayInfo, Theme } from '@shared/types'
import type { FormStep, PermissionState } from '@shared/ipc'
import { effectivePlan } from '@shared/entitlements'
import { useStore } from '@/store'
import { Button, Spinner, cx } from '@/components/ui'
import s from './onboarding.module.css'

const STEP_NAMES = ['Welcome', 'Account', 'Bible', 'Display', 'Permissions', 'Theme', 'Ready'] as const
const STEP = { welcome: 0, account: 1, bible: 2, display: 3, permissions: 4, theme: 5, ready: 6 } as const
const COUNT = STEP_NAMES.length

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
      <span className={s.mark}>
        <span />
      </span>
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
  const [saving, setSaving] = useState(false)

  const language = settings?.transcription.language ?? 'en'
  const themeId = settings?.ui.defaultThemeId ?? null
  const pickable = useMemo(() => themes.filter((t) => t.active), [themes])

  useEffect(() => setDisplays(storeDisplays), [storeDisplays])

  useEffect(() => {
    if (open) setStep(0)
  }, [open])

  /* Installed translations come straight from the bible service. */
  useEffect(() => {
    if (!open) return
    let alive = true
    void (async () => {
      try {
        const list = await window.autosermon['bible:translations']()
        if (alive) setTranslations(list.filter((t) => t.installed))
      } catch {
        if (alive) setTranslations([])
      }
    })()
    return () => {
      alive = false
    }
  }, [open])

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
    if (step < COUNT - 1) setStep(step + 1)
    else void finish(true)
  }, [step, finish])

  const chooseDisplay = useCallback(
    async (id: number | null) => {
      setWebChosen(false)
      await setDisplay(id)
      await patchSettings({ display: { displayId: id, secondDisplay: id !== null } })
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
    ['Translation', translation],
    ['Sermon language', LANGUAGES.find(([v]) => v === language)?.[1] ?? language],
    ['Audience display', displayName],
    ['Permissions', `${granted} of 3 granted`],
    ['Theme', pickable.find((t) => t.id === themeId)?.name ?? 'None']
  ]

  return createPortal(
    <div className={s.root} role="dialog" aria-modal="true" aria-label="Set up AutoSermon">
      <Illustration />

      <div className={s.panel}>
        <div className={s.panelTop}>
          <div className={s.dots}>
            {STEP_NAMES.map((name, i) => (
              <button
                key={name}
                type="button"
                title={name}
                aria-label={`Step ${i + 1}: ${name}`}
                aria-current={i === step}
                className={cx(s.dot, i === step && s.dotOn, i < step && s.dotDone)}
                onClick={() => setStep(i)}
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
              Step {step + 1} of {COUNT} · {STEP_NAMES[step]}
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
                  across devices. Optional — slides, the Bible, timers, recording and the audience display all work
                  offline without one.
                </p>
                <AccountStep />
              </>
            )}

            {step === STEP.bible && (
              <>
                <h1 className={s.h1}>Your Bible</h1>
                <p className={s.lede}>
                  Pick the translation detected verses appear in. Add more in Settings → Bible &amp; AI at any time.
                </p>
                {translations.length === 0 ? (
                  <p className={s.hint}>No translations are installed yet. You can add them from Settings.</p>
                ) : (
                  <div className={s.trGrid}>
                    {translations.map((t) => (
                      <button
                        key={t.id}
                        type="button"
                        title={t.name}
                        aria-pressed={translation === t.id}
                        className={cx(s.tr, translation === t.id && s.trOn)}
                        onClick={() => void setTranslation(t.id)}
                      >
                        <span className={s.trId}>{t.id}</span>
                        <span className={s.trName}>{t.name}</span>
                        <span className={s.radio} />
                      </button>
                    ))}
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
                <h1 className={s.h1}>Audience display</h1>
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
                  <kbd className={s.kbd}>Ctrl K</kbd>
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
            style={{ visibility: step > 0 ? 'visible' : 'hidden' }}
            onClick={() => setStep(Math.max(0, step - 1))}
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
                {step === 0 ? 'Get started' : step === COUNT - 1 ? 'Open AutoSermon' : 'Continue'}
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

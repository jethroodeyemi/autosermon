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
import { APP_LANGUAGES, appLanguage, tr, trn } from '@shared/i18n'
import { sermonLanguage, serviceLanguageName } from '@shared/languages'
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { BibleTranslation, DisplayInfo } from '@shared/types'
import { CANVAS } from '@shared/defaults'
import { themeSampleSlide } from '@shared/theming'
import { NOTES_CATEGORY_ID, SCRIPTURE_CATEGORY_ID, categoryOf } from '@shared/theme-categories'
import { SCRIPTURE_THEME_IDS } from '@shared/scripture-themes'
import type { PermissionState } from '@shared/ipc'
import {
  CONTACT_EMAIL,
  effectivePlan,
  formatPlanPrice,
  offeredPlans,
  planOf,
  sellablePlans
} from '@shared/entitlements'
import { APP_STORE } from '@/lib/appStore'
import { useStore } from '@/store'
import { useEntitlement } from '@/hooks/useEntitlement'
import { Spinner, cx, useEscapeLayer } from '@/components/ui'
import { LogoMark } from '@/components/LogoMark'
import { SermonLanguageSelect } from '@/components/SermonLanguage'
import { SlideViewAuto } from '@/components/slide/SlideView'
import { useAssetResolver } from '@/lib/assets'
import { SignInForm } from './SignInForm'
import s from './onboarding.module.css'
import { useHotkeyLabel } from '@/hooks/useHotkeyLabel'

const stepNames = () => [tr('Welcome'), tr('Account'), tr('Plan'), tr('Bible'), tr('Output'), tr('Permissions'), tr('Theme'), tr('Ready')] as const
const STEP = { welcome: 0, account: 1, plan: 2, bible: 3, display: 4, permissions: 5, theme: 6, ready: 7 } as const

/** A licensed translation the store sells this account, at a price: the translations window's Buy. */
const buyable = (t: BibleTranslation): boolean =>
  !APP_STORE && !!t.licensed && t.store?.state === 'buy' && t.store.price !== undefined

const features = (): Array<[string, string, string]> => [
  ['T', tr('Live transcription'), tr('Captions your sermon as it is preached')],
  ['§', tr('Scripture detection'), tr('Puts quoted verses on screen automatically')],
  ['▣', tr('Slides & media'), tr('Lyrics, announcements, timers, images and video')]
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
              {tr('For God so loved the world,\nthat he gave his only begotten Son.')}
            </div>
            <div className={s.verseRef}>{tr('John 3:16 (KJV)').toLocaleUpperCase()}</div>
          </div>
        </div>
        <div className={s.verseRise}>
          <div className={s.verseText}>
            {tr('The Lord is my shepherd;\nI shall not want.')}
          </div>
          <div className={s.verseRef}>{tr('Psalm 23:1 (KJV)').toLocaleUpperCase()}</div>
        </div>
      </div>

      <div className={s.beam} />

      <div className={s.bible}>
        <div className={s.spineBlock} />
        <div className={s.pages}>
          <div className={s.pageLeft}>
            <div className={s.pageHead}>{tr('Psalm 23').toLocaleUpperCase()}</div>
            {[88, 95, 80, 92, 70, 90].map((w, i) => (
              <i key={i} className={s.rule} style={{ width: `${w}%` }} />
            ))}
          </div>
          <div className={s.pageRight}>
            <div className={s.pageVerse}>
              <sup>1</sup> {tr('The Lord is my shepherd;\nI shall not want.').replace('\n', ' ')}
            </div>
            {[90, 96, 84, 60].map((w, i) => (
              <i key={i} className={s.rule} style={{ width: `${w}%` }} />
            ))}
          </div>
          <div className={s.pageTurn}>
            <div className={s.pageHead}>{tr('Psalm 22').toLocaleUpperCase()}</div>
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
        {tr('Listening…')}
      </div>
    </div>

    <div className={s.artFoot}>
      <LogoMark size={16} style={{ color: 'var(--fg)' }} />
      <span className={s.artName}>AutoSermon</span>
    </div>
  </div>
)

/* ----------------------------------------------------------- plan step */

/**
 * The tiers, on the account just created.
 *
 * Picking a paid tier opens Stripe checkout in the operator's browser, which
 * is the only correct place for it: a desktop app must never be on the path of
 * a card. Free — that is, a downgrade or cancellation — opens Stripe's portal,
 * where the card and invoices already live.
 *
 * Each card is the plan's name, price and blurb from the plan table (the live
 * one once read), which say what the plan adds in the website's own words.
 * The derived "Adds …" feature list and the allowances are not repeated here:
 * AI credits show on Settings → Account and the AutoSermon Cloud card once
 * signed in, and cloud transcription minutes are not live.
 */
const PlanStep: React.FC = () => {
  const account = useStore((st) => st.account)
  const inForce = effectivePlan(account)
  const billed = planOf(account.plan, account)
  const lapsed = account.active === false && billed.id !== 'free'
  const plans = sellablePlans(account)
  // A tier sold by conversation (Scale) is named under the cards, as the way
  // past the most devices on sale, rather than shown as one that cannot be chosen.
  const quoted = offeredPlans(account).find((p) => p.quoted && p.active) ?? null
  const mostDevices = Math.max(...plans.map((p) => p.limits.devices))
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
        setError(err instanceof Error ? err.message : tr('Could not open the billing portal.'))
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
      setError(err instanceof Error ? err.message : tr('Could not start checkout.'))
    } finally {
      setBusy(null)
    }
  }

  return (
    <>
      {lapsed && (
        <p className={s.warn} role="status">
          {tr('Your {plan} subscription is inactive; {current} limits apply until you renew.', { plan: billed.name, current: inForce.name })}
        </p>
      )}

      <div className={s.plans}>
        {plans.map((p) => {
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
                  ? undefined
                  : p.cents.monthly > 0
                    ? tr('Subscribe in your browser')
                    : tr('Change plan in your browser')
              }
            >
              <div className={s.planTop}>
                <span className={s.planName}>{p.name}</span>
                {p.id === inForce.id && <span className={s.badge}>{tr('current')}</span>}
                {/* `$0` rather than "Free", which would just repeat the name. */}
                <span className={s.planPrice}>
                  {formatPlanPrice(p.cents.monthly, p.cents.currency)}
                  {p.cents.monthly > 0 && <span className={s.planPer}> {tr('/ mo')}</span>}
                </span>
              </div>
              <div className={s.planBlurb}>{p.blurb}</div>
            </button>
          )
        })}
      </div>

      {error && (
        <p className={s.error} role="alert">
          {error}
        </p>
      )}

      {quoted && (
        <p className={s.hint}>
          {trn(mostDevices, 'Need more than {n} device?', 'Need more than {n} devices?')}{' '}
          <button
            type="button"
            className={s.linkBtn}
            onClick={() =>
              void window.autosermon['app:openExternal'](
                `mailto:${CONTACT_EMAIL}?subject=${encodeURIComponent(`AutoSermon ${quoted.name} enquiry`)}`
              )
            }
          >
            {tr('Contact us about {plan}', { plan: quoted.name })}
          </button>
        </p>
      )}

      <button
        type="button"
        className={s.formCta}
        disabled={busy !== null}
        onClick={() => void window.autosermon['account:openWorkspace']('billing')}
      >
        {busy ? <Spinner /> : null}
        {tr('View plan details')}
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden>
          <path d="M14 4h6v6M20 4l-9 9" strokeLinecap="round" strokeLinejoin="round" />
          <path d="M19 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1h5" strokeLinecap="round" />
        </svg>
      </button>

      {account.offlineReason && <p className={s.hint}>{account.offlineReason}</p>}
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
  const themeCategories = useStore((st) => st.themeCategories)
  const settings = useStore((st) => st.settings)
  const translation = useStore((st) => st.translation)
  const account = useStore((st) => st.account)
  const currentDisplayId = useStore((st) => st.program.displayId)
  // "Not now" makes the first output a movable window; a monitor row un-does it.
  const firstWindowed = useStore((st) => st.program.outputs[0]?.windowed ?? false)
  const refreshServer = useStore((st) => st.refreshServer)
  // The same plan check Settings → Outputs makes before the web display starts.
  const webGate = useEntitlement('webOutput')

  const [step, setStep] = useState(0)
  const [displays, setDisplays] = useState<DisplayInfo[]>([])
  const [translations, setTranslations] = useState<BibleTranslation[]>([])
  const [perms, setPerms] = useState<PermissionState | null>(null)
  const [asking, setAsking] = useState<'microphone' | 'camera' | null>(null)
  const [webChosen, setWebChosen] = useState(false)
  const [installing, setInstalling] = useState<string | null>(null)
  const [installError, setInstallError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [displayError, setDisplayError] = useState<string | null>(null)

  const language = settings ? sermonLanguage(settings) : appLanguage()
  const themeId = settings?.ui.defaultThemeId ?? null
  // A theme for songs and slides: the ones verses and AI notes are set in are not offered for new items.
  const pickable = useMemo(
    () =>
      themes.filter((t) => {
        if (!t.active || SCRIPTURE_THEME_IDS.has(t.id)) return false
        const filed = categoryOf(t, themeCategories)
        return filed !== SCRIPTURE_CATEGORY_ID && filed !== NOTES_CATEGORY_ID
      }),
    [themes, themeCategories]
  )
  // Each theme on its own sample words, as Settings → Themes shows it: a card, a lower third, a font.
  const samples = useMemo(
    () => new Map(pickable.map((t) => [t.id, themeSampleSlide(t)])),
    [pickable]
  )
  const resolveAsset = useAssetResolver()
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
    () => stepNames().map((_, i) => i).filter((i) => i !== STEP.plan || (account.signedIn && !APP_STORE)),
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
        /*
         * A licensed translation is offered only as the store has it for this
         * account: owned ones install here, ones on sale open the translations
         * window to buy, and ones not on sale are left out. Offered as plain
         * downloads, they all failed.
         */
        const offered = (t: BibleTranslation): boolean =>
          !t.licensed || t.store?.state === 'owned' || buyable(t)
        setTranslations([...installed, ...catalog.filter((t) => !have.has(t.id) && offered(t))])
      } catch {
        /* installed-only is still a usable step */
      }
    } catch {
      setTranslations([])
    }
  }, [])

  // Read again when the translations window closes over setup: a translation bought there is installed now.
  const translationsOpen = useStore((st) => st.translationsModal)
  // And as the sermon's language changes, whose translations come first, or as the one for it arrives.
  useEffect(() => {
    if (open && !translationsOpen) void loadTranslations()
  }, [open, translationsOpen, loadTranslations, language, translation])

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
        setInstallError(err instanceof Error ? err.message : tr('Could not install {translation}.', { translation: id }))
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
        // The sermon's language is kept as it was here: the app can be read in another one afterwards.
        await patchSettings({ ui: { onboardingDone: true }, transcription: { language } })
      } finally {
        setSaving(false)
        const seen = useStore.getState().settings?.ui.tourDone ?? false
        setOverlay({ onboardingOpen: false, tourOpen: startTour && !seen })
      }
    },
    [language, patchSettings, setOverlay]
  )

  const next = useCallback(() => {
    const i = visible.indexOf(step)
    if (i > -1 && i < visible.length - 1) setStep(visible[i + 1])
    else void finish(true)
  }, [step, visible, finish])

  /**
   * The first output — the one turning the output on shows — created on first use.
   *
   * "Not now" used to pin no monitor, which the main process reads as "pick
   * one automatically": full screen, and on a one-screen computer that is the
   * operator's own screen, covered by an always-on-top window. It now makes
   * this output a movable window, which is what the row says it does.
   */
  const firstOutput = async (): Promise<{ id: string; windowed: boolean; enabled: boolean } | null> =>
    (await window.autosermon['program:outputs']())[0] ?? null

  const chooseDisplay = useCallback(
    async (id: number) => {
      setWebChosen(false)
      setDisplayError(null)
      try {
        // A movable window ignores the monitor it is given, so leave it first.
        const first = await firstOutput()
        if (first && (first.windowed || !first.enabled)) {
          await window.autosermon['program:updateOutput'](first.id, { windowed: false, enabled: true })
        }
        await setDisplay(id)
      } catch (err) {
        setDisplayError(err instanceof Error ? err.message : tr('Could not use that screen.'))
      }
    },
    [setDisplay]
  )

  const chooseWindow = useCallback(async () => {
    setWebChosen(false)
    setDisplayError(null)
    try {
      const first = await firstOutput()
      if (first) await window.autosermon['program:updateOutput'](first.id, { windowed: true, enabled: true })
    } catch (err) {
      setDisplayError(err instanceof Error ? err.message : tr('Could not set up the output window.'))
    }
  }, [])

  /** Starts the web display the way Settings → Outputs does: plan first, then the server. */
  const chooseWeb = useCallback(async () => {
    if (!webGate.allowed) return
    setDisplayError(null)
    setWebChosen(true)
    try {
      await patchSettings({ display: { web: { enabled: true } } })
      const now = await window.autosermon['server:start']()
      await refreshServer()
      if (!now.running) throw new Error(tr('The local server could not start; check the port in Settings → Network.'))
    } catch (err) {
      setWebChosen(false)
      await patchSettings({ display: { web: { enabled: false } } }).catch(() => undefined)
      setDisplayError(err instanceof Error ? err.message : tr('Could not start the web display.'))
    }
  }, [patchSettings, refreshServer, webGate.allowed])

  /** The screen AutoSermon itself is on, where the congregation should not be sent. */
  const operatorScreenId = displays.find((d) => d.operator)?.id ?? displays.find((d) => d.primary)?.id ?? null

  /*
   * The first time the Output step opens, it never leaves the operator's own
   * screen chosen: most people press Continue, and turning the output on would
   * then cover AutoSermon with an always-on-top window. Another monitor when
   * there is one, a non-primary first; otherwise a movable window. A choice
   * already made elsewhere (a movable window, the web display, another
   * screen) is left alone.
   */
  const defaulted = useRef(false)
  useEffect(() => {
    if (!open) {
      defaulted.current = false
      return
    }
    if (step !== STEP.display || defaulted.current || displays.length === 0) return
    defaulted.current = true
    if (webChosen || firstWindowed) return
    if (currentDisplayId !== null && currentDisplayId !== operatorScreenId) return
    const others = displays.filter((d) => d.id !== operatorScreenId)
    const pick = others.find((d) => !d.primary) ?? others[0]
    if (pick) void chooseDisplay(pick.id)
    else void chooseWindow()
  }, [open, step, displays, webChosen, firstWindowed, currentDisplayId, operatorScreenId, chooseDisplay, chooseWindow])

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

  /*
   * Escape closes setup without pretending the tour was seen. The translations
   * sheet or a menu opened over it takes the key first and closes alone.
   */
  useEscapeLayer(open, () => void finish(false))

  /*
   * Setup takes the keyboard when it opens, unless a field in it already has,
   * so Space and the arrows pressed in it are not the live deck's.
   */
  const rootRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const root = rootRef.current
    if (open && root && !root.contains(document.activeElement)) root.focus({ preventScroll: true })
  }, [open])

  const searchKey = useHotkeyLabel('slideSearch')
  const assistantKey = useHotkeyLabel('openAssistant')

  if (!open) return null

  const displayName =
    webChosen
      ? tr('Web display')
      : firstWindowed
        ? tr('Movable window')
        : (displays.find((d) => d.id === currentDisplayId)?.label ?? tr('Window on this screen'))

  const granted = perms ? [perms.microphone, perms.camera, perms.network].filter((v) => v === 'granted').length : 0

  const summary: Array<[string, string]> = [
    [tr('Account'), account.signedIn ? (account.email ?? tr('Signed in')) : tr('Not signed in')],
    // Only claimed when there is an account, because signed out the plan is
    // not "Free" — there is no subscription at all to report.
    ...(account.signedIn
      ? [[tr('Plan'), account.active ? plan.name : tr('{plan} · inactive', { plan: planOf(account.plan, account).name })] as [string, string]]
      : []),
    [tr('Translation'), translation],
    [tr('Sermon language'), serviceLanguageName(language)],
    [tr('Output'), displayName],
    [tr('Permissions'), trn(granted, '{n} of 3 granted', '{n} of 3 granted')],
    [tr('Theme'), pickable.find((t) => t.id === themeId)?.name ?? tr('None')]
  ]

  return createPortal(
    <div
      ref={rootRef}
      className={s.root}
      role="dialog"
      aria-modal="true"
      aria-label={tr('Set up AutoSermon')}
      tabIndex={-1}
      style={{ outline: 'none' }}
    >
      <Illustration />

      <div className={s.panel}>
        <div className={s.panelTop}>
          <div className={s.dots}>
            {visible.map((id, i) => (
              <button
                key={id}
                type="button"
                title={stepNames()[id]}
                aria-label={tr('Step {number}: {name}', { number: i + 1, name: stepNames()[id] })}
                aria-current={id === step}
                className={cx(s.dot, id === step && s.dotOn, i < at && s.dotDone)}
                onClick={() => setStep(id)}
              />
            ))}
          </div>
          <button type="button" className={s.skip} onClick={() => void finish(false)}>
            {tr('Skip setup')}
          </button>
        </div>

        <div className={s.body}>
          <div key={step} className={s.stepIn}>
            <div className={s.counter}>
              {tr('Step {number} of {total}', { number: at + 1, total: visible.length })} · {stepNames()[step]}
            </div>

            {step === STEP.welcome && (
              <>
                <h1 className={s.h1}>{tr('Welcome to AutoSermon')}</h1>
                <div className={s.features}>
                  {features().map(([glyph, title, desc]) => (
                    <div key={title} className={s.feature}>
                      <span className={s.glyph}>{glyph}</span>
                      <div>
                        <div className={s.featureTitle}>{title}</div>
                        <div className={s.featureDesc}>{desc}</div>
                      </div>
                    </div>
                  ))}
                </div>
                <label className={s.field}>
                  {tr('Language')}
                  <select
                    className={s.select}
                    value={appLanguage()}
                    onChange={(e) => void patchSettings({ appLanguage: e.target.value })}
                  >
                    {APP_LANGUAGES.map(({ value, label }) => (
                      <option key={value} value={value}>
                        {label}
                      </option>
                    ))}
                  </select>
                </label>
              </>
            )}

            {step === STEP.account && (
              <>
                <h1 className={s.h1}>{account.signedIn ? tr('You are signed in') : tr('Sign in')}</h1>
                <p className={s.lede}>{tr('Optional. Needed for a paid plan')}</p>
                <SignInForm />
              </>
            )}

            {step === STEP.plan && (
              <>
                <h1 className={s.h1}>{tr('Your plan')}</h1>
                <PlanStep />
              </>
            )}

            {step === STEP.bible && (
              <>
                <h1 className={s.h1}>{tr('Your Bible')}</h1>
                <label className={s.field}>
                  {tr('Sermon language')}
                  <SermonLanguageSelect className={s.select} />
                </label>
                <p className={s.lede}>{tr('Detected verses appear in this translation')}</p>
                {installError && (
                  <p className={s.error} role="alert">
                    {installError}
                  </p>
                )}
                {translations.length === 0 ? (
                  <p className={s.hint}>{tr('No translations available')}</p>
                ) : (
                  <div className={s.trGrid}>
                    {translations.map((t) => {
                      const busy = installing === t.id
                      // On sale and not bought: the translations window sells it, signing in first if need be.
                      const toBuy = !t.installed && buyable(t)
                      return (
                        <button
                          key={t.id}
                          type="button"
                          title={t.installed ? t.name : toBuy ? tr('Buy {name}', { name: t.name }) : tr('Download {name}', { name: t.name })}
                          aria-pressed={translation === t.id}
                          disabled={installing !== null}
                          className={cx(s.tr, translation === t.id && s.trOn)}
                          onClick={() =>
                            t.installed
                              ? void setTranslation(t.id)
                              : toBuy
                                ? setOverlay({ translationsModal: true })
                                : void installTranslation(t.id)
                          }
                        >
                          <span className={s.trId}>{t.id}</span>
                          <span className={s.trName}>{t.name}</span>
                          {busy ? (
                            <Spinner />
                          ) : t.installed ? (
                            <span className={s.radio} />
                          ) : toBuy ? (
                            <span className={s.trBuy}>{tr('Buy')}</span>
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
              </>
            )}

            {step === STEP.display && (
              <>
                <h1 className={s.h1}>{tr('Output')}</h1>
                <p className={s.lede}>{tr('Choose the screen the congregation sees')}</p>
                {displayError && (
                  <p className={s.error} role="alert">
                    {displayError}
                  </p>
                )}
                <div className={s.list}>
                  {displays.map((d) => (
                    <button
                      key={d.id}
                      type="button"
                      aria-pressed={!webChosen && !firstWindowed && currentDisplayId === d.id}
                      className={cx(s.row, !webChosen && !firstWindowed && currentDisplayId === d.id && s.rowOn)}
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
                      {d.id === operatorScreenId && <span className={s.badge}>{tr('This screen')}</span>}
                    </button>
                  ))}

                  <button
                    type="button"
                    aria-pressed={webChosen}
                    className={cx(s.row, webChosen && s.rowOn)}
                    disabled={!webGate.allowed}
                    title={webGate.allowed ? undefined : webGate.message}
                    onClick={() => void chooseWeb()}
                  >
                    <span className={s.thumb}>
                      <span />
                    </span>
                    <span className={s.rowMain}>
                      <span className={s.rowName}>{tr('Web display')}</span>
                      <span className={cx(s.rowMeta, s.prose)}>
                        {webGate.allowed ? tr('Opens in a browser on your network') : webGate.message}
                      </span>
                    </span>
                    {/* Only when locked: the plan it needs. Open, the line above says it all. */}
                    {!webGate.allowed && <span className={s.badge}>{webGate.needs?.name ?? tr('Locked')}</span>}
                  </button>

                  <button
                    type="button"
                    aria-pressed={!webChosen && firstWindowed}
                    className={cx(s.row, !webChosen && firstWindowed && s.rowOn)}
                    onClick={() => void chooseWindow()}
                  >
                    <span className={s.thumb}>
                      <span />
                    </span>
                    <span className={s.rowMain}>
                      <span className={s.rowName}>{tr('Not now')}</span>
                      <span className={cx(s.rowMeta, s.prose)}>{tr('Output opens in a movable window')}</span>
                    </span>
                  </button>
                </div>
              </>
            )}

            {step === STEP.permissions && (
              <>
                <h1 className={s.h1}>{tr('Permissions')}</h1>
                <div className={s.list}>
                  {[
                    ['microphone', 'M', tr('Microphone'), tr('Live transcription and verse detection')] as const,
                    ['camera', 'C', tr('Camera'), tr('Recording and streaming')] as const,
                    ['network', 'N', tr('Network'), tr('Web display, AI providers and updates')] as const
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
                          <span className={cx(s.permBtn, s.permOk)}>{tr('Granted')}</span>
                        ) : askable ? (
                          <button
                            type="button"
                            className={cx(s.permBtn, s.permAsk)}
                            disabled={asking === key || state === 'restricted'}
                            onClick={() => void request(key)}
                            title={state === 'restricted' ? tr('Blocked by system policy') : undefined}
                          >
                            {asking === key ? <Spinner /> : null}
                            {state === 'restricted' ? tr('Blocked') : tr('Allow')}
                          </button>
                        ) : (
                          <button
                            type="button"
                            className={cx(s.permBtn, s.permAsk)}
                            onClick={() => void readPerms()}
                          >
                            {tr('Check')}
                          </button>
                        )}
                      </div>
                    )
                  })}
                </div>
                <p className={s.hint}>{tr('Allow it in system privacy settings')}</p>
              </>
            )}

            {step === STEP.theme && (
              <>
                <h1 className={s.h1}>{tr('Default theme')}</h1>
                <p className={s.lede}>{tr('New presentations start with this theme')}</p>
                <div className={s.themeGrid}>
                  {pickable.map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      aria-pressed={themeId === t.id}
                      className={cx(s.theme, themeId === t.id && s.themeOn)}
                      onClick={() => void patchSettings({ ui: { defaultThemeId: t.id } })}
                    >
                      <span className={s.themePreview}>
                        <SlideViewAuto transparency still frame={CANVAS} slide={samples.get(t.id)!} resolveAsset={resolveAsset} />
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
                <h1 className={s.h1}>{tr('You’re ready')}</h1>
                <div className={s.summary}>
                  {summary.map(([k, v]) => (
                    <div key={k} className={s.summaryRow}>
                      <span className={s.summaryKey}>{k}</span>
                      <span className={s.summaryVal}>{v}</span>
                    </div>
                  ))}
                </div>
                {/* The keys Settings → Hotkeys holds now; one switched off is not offered. */}
                {(searchKey || assistantKey) && (
                  <div className={s.keys}>
                    {searchKey && (
                      <>
                        <kbd className={s.kbd}>{searchKey}</kbd>
                        <span className={s.hint}>{tr('search anything')}</span>
                      </>
                    )}
                    {assistantKey && (
                      <>
                        <kbd className={s.kbd}>{assistantKey}</kbd>
                        <span className={s.hint}>{tr('ask the assistant')}</span>
                      </>
                    )}
                  </div>
                )}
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
            {tr('Back')}
          </button>
          <div className={s.footRight}>
            {/*
              The Account step has no primary button, matching the canvas. The
              form owns its own submit, so a second bright button beside it
              would be a competing answer to the same question. Once signed in
              there is nothing left to type, so Continue comes back.
            */}
            {step === STEP.account && !account.signedIn ? (
              <button type="button" className={s.ghost} onClick={next}>
                {tr('Continue without account')}
              </button>
            ) : (
              <button type="button" className={s.cta} disabled={saving} onClick={next}>
                {saving ? <Spinner /> : null}
                {step === STEP.welcome
                  ? tr('Get started')
                  : at === visible.length - 1
                    ? tr('Open AutoSermon')
                    : step === STEP.plan && plan.id === 'free'
                      ? tr('Continue on {plan}', { plan: plan.name })
                      : tr('Continue')}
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

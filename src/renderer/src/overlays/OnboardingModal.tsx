/**
 * The guided walkthrough shown on first run (and re-openable from Settings →
 * Version). Four steps, each one doing real work: it picks the audience
 * display, sets the default Bible translation, and points at AI configuration.
 */
import React, { useCallback, useEffect, useState } from 'react'
import type { BibleTranslation, DisplayInfo } from '@shared/types'
import { useStore } from '@/store'
import { Badge, Button, Modal, Spinner, cx } from '@/components/ui'
import { effectivePlan } from '@shared/entitlements'
import s from './overlays.module.css'

const STEPS = [
  { id: 'welcome', title: 'Welcome to AutoSermon', sub: 'A quick tour — about a minute.' },
  { id: 'account', title: 'Sign in or keep going', sub: 'An account unlocks cloud transcription, the AI slide builder and the assistant.' },
  { id: 'display', title: 'Choose your audience display', sub: 'Where the congregation sees slides and scripture.' },
  { id: 'bible', title: 'Pick your Bible translation', sub: 'Used for search, slides and live detection.' },
  { id: 'ai', title: 'Connect AI', sub: 'Optional — powers notes, paraphrase detection and the assistant.' }
] as const

/** Index of each step, so the bodies below stay readable as steps move. */
const STEP = { welcome: 0, account: 1, display: 2, bible: 3, ai: 4 } as const

export const OnboardingModal: React.FC = () => {
  const open = useStore((st) => st.onboardingOpen)
  const setOverlay = useStore((st) => st.setOverlay)
  const setSettingsPage = useStore((st) => st.setSettingsPage)
  const patchSettings = useStore((st) => st.patchSettings)
  const setDisplay = useStore((st) => st.setDisplay)
  const setTranslation = useStore((st) => st.setTranslation)
  const refreshProviders = useStore((st) => st.refreshProviders)
  const storeDisplays = useStore((st) => st.displays)
  const providers = useStore((st) => st.aiProviders)
  const currentDisplayId = useStore((st) => st.program.displayId)
  const translation = useStore((st) => st.translation)

  const [step, setStep] = useState(0)
  const [displays, setDisplays] = useState<DisplayInfo[]>([])
  const [detecting, setDetecting] = useState(false)
  const [translations, setTranslations] = useState<BibleTranslation[]>([])
  const [loadingBibles, setLoadingBibles] = useState(false)
  const [saving, setSaving] = useState(false)

  useEffect(() => setDisplays(storeDisplays), [storeDisplays])

  useEffect(() => {
    if (open) setStep(0)
  }, [open])

  /* Installed translations are read straight from the bible service. */
  useEffect(() => {
    if (!open || step !== STEP.bible) return
    let alive = true
    setLoadingBibles(true)
    void (async () => {
      try {
        const list = await window.autosermon['bible:translations']()
        if (alive) setTranslations(list.filter((t) => t.installed))
      } catch {
        if (alive) setTranslations([])
      } finally {
        if (alive) setLoadingBibles(false)
      }
    })()
    return () => {
      alive = false
    }
  }, [open, step])

  useEffect(() => {
    if (open && step === STEP.ai) void refreshProviders()
  }, [open, step, refreshProviders])

  const finish = useCallback(
    async (startTour: boolean) => {
      setSaving(true)
      try {
        await patchSettings({ ui: { onboardingDone: true, ...(startTour ? {} : { tourDone: true }) } })
      } finally {
        setSaving(false)
        setOverlay({ onboardingOpen: false, tourOpen: startTour })
      }
    },
    [patchSettings, setOverlay]
  )

  const detect = useCallback(async () => {
    setDetecting(true)
    try {
      setDisplays(await window.autosermon['program:displays']())
    } finally {
      setDetecting(false)
    }
  }, [])

  const chooseDisplay = useCallback(
    async (id: number | null) => {
      await setDisplay(id)
      await patchSettings({ display: { displayId: id, secondDisplay: id !== null } })
    },
    [setDisplay, patchSettings]
  )

  const current = STEPS[step]
  const last = step === STEPS.length - 1

  return (
    <Modal
      open={open}
      onClose={() => {
        // Esc reaches every open modal; do not finish when the translations
        // sheet opened on top of us and is the thing being dismissed.
        if (useStore.getState().translationsModal) return
        void finish(false)
      }}
      width={720}
      title={current.title}
      sub={current.sub}
      footer={
        <>
          <span className={s.obSteps}>
            {STEPS.map((st2, i) => (
              <button
                key={st2.id}
                type="button"
                className={cx(s.obDot, i === step && s.obDotOn)}
                title={st2.title}
                aria-label={`Step ${i + 1}: ${st2.title}`}
                aria-current={i === step}
                onClick={() => setStep(i)}
              />
            ))}
          </span>
          <Button onClick={() => void finish(false)} title="Skip setup and the walkthrough">
            Skip
          </Button>
          <Button disabled={step === 0} onClick={() => setStep((n) => Math.max(0, n - 1))} title="Previous step">
            Back
          </Button>
          <Button
            variant="primary"
            disabled={saving}
            onClick={() => (last ? void finish(true) : setStep((n) => n + 1))}
            title={last ? 'Finish setup and start the walkthrough' : 'Next step'}
          >
            {saving ? <Spinner /> : null}
            {last ? 'Finish and take the tour' : 'Next'}
          </Button>
        </>
      }
    >
      <div className={s.stack}>
        {step === STEP.welcome && (
          <>
            <div className={s.obArt} aria-hidden>
              <div style={{ textAlign: 'center', padding: 20 }}>
                <div style={{ fontSize: 26, fontWeight: 600, letterSpacing: '-.02em' }}>
                  For God so loved the world
                </div>
                <div className="mono" style={{ fontSize: 12, color: 'var(--warning)', marginTop: 10 }}>
                  John 3:16 (KJV)
                </div>
              </div>
            </div>
            <p className={s.copy}>
              AutoSermon runs the screens for a service. Build slides and playlists on the Service screen, search
              and project scripture on the Bible screen, keep the platform on time with the Timer, and record the
              service as you go.
            </p>
            <p className={s.copy}>
              While someone is preaching, AutoSermon can listen to the sermon, spot the verses being quoted or
              paraphrased, and offer them for the audience display in one click. The next few steps set that up.
            </p>
          </>
        )}

        {step === STEP.account && <AccountStep />}

        {step === STEP.display && (
          <>
            <p className={s.copy}>
              Pick the monitor, TV or projector the congregation sees. You can change it later in Settings →
              Audience display.
            </p>
            {displays.length === 0 ? (
              <div className={`${s.noteBox} ${s.noteBoxDashed}`}>
                No displays were reported. Connect a second screen, then detect again.
              </div>
            ) : (
              displays.map((d) => (
                <button
                  key={d.id}
                  type="button"
                  className={cx(s.obOption, currentDisplayId === d.id && s.obOptionOn)}
                  title={`Use ${d.label} for the audience`}
                  aria-pressed={currentDisplayId === d.id}
                  onClick={() => void chooseDisplay(d.id)}
                >
                  <span className={cx(s.obCheck, currentDisplayId === d.id && s.obCheckOn)} aria-hidden>
                    {currentDisplayId === d.id ? '✓' : ''}
                  </span>
                  <span className={s.obOptionMain}>
                    <span>{d.label}</span>
                    <span className={s.obOptionMeta}>
                      {d.bounds.width}×{d.bounds.height}
                      {d.scaleFactor !== 1 ? ` · ${d.scaleFactor}x` : ''}
                    </span>
                  </span>
                  {d.primary && <Badge title="Your main desktop screen">Primary</Badge>}
                </button>
              ))
            )}
            <button
              type="button"
              className={cx(s.obOption, currentDisplayId === null && s.obOptionOn)}
              title="Keep the output in a window for now"
              aria-pressed={currentDisplayId === null}
              onClick={() => void chooseDisplay(null)}
            >
              <span className={cx(s.obCheck, currentDisplayId === null && s.obCheckOn)} aria-hidden>
                {currentDisplayId === null ? '✓' : ''}
              </span>
              <span className={s.obOptionMain}>
                <span>Not now</span>
                <span className={s.obOptionMeta}>Output stays in a window you can move yourself</span>
              </span>
            </button>
            <div className={s.rowBetween}>
              <span className={s.copySm}>Just plugged something in?</span>
              <Button size="sm" disabled={detecting} onClick={() => void detect()} title="Look for displays again">
                {detecting ? <Spinner /> : null}
                Detect again
              </Button>
            </div>
          </>
        )}

        {step === STEP.bible && (
          <>
            <p className={s.copy}>
              Your default translation is used for search results, verse slides and live detection. Install as many
              as you like — comparing them takes one click later.
            </p>
            {loadingBibles && (
              <div className={s.busyRow}>
                <Spinner />
                Looking for installed translations…
              </div>
            )}
            {!loadingBibles && translations.length === 0 && (
              <div className={`${s.noteBox} ${s.noteBoxDashed}`}>
                No translations are installed yet. Add one to search and project scripture.
              </div>
            )}
            {!loadingBibles &&
              translations.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  className={cx(s.obOption, translation === t.id && s.obOptionOn)}
                  title={`Use ${t.name} by default`}
                  aria-pressed={translation === t.id}
                  onClick={() => void setTranslation(t.id)}
                >
                  <span className={cx(s.obCheck, translation === t.id && s.obCheckOn)} aria-hidden>
                    {translation === t.id ? '✓' : ''}
                  </span>
                  <span className={s.obOptionMain}>
                    <span>{t.name}</span>
                    <span className={s.obOptionMeta}>
                      {t.id} · {t.language.toLowerCase()}
                    </span>
                  </span>
                </button>
              ))}
            <div className={s.rowBetween}>
              <span className={s.copySm}>Need another translation?</span>
              <Button
                size="sm"
                title="Open the translation manager"
                onClick={() => setOverlay({ translationsModal: true })}
              >
                Get more translations
              </Button>
            </div>
          </>
        )}

        {step === STEP.ai && (
          <>
            <p className={s.copy}>
              AI is optional. With a provider connected, AutoSermon can detect paraphrased scripture, write live
              sermon notes, turn pasted text into slides and answer questions in the assistant. Without one,
              everything else still works — scripture search simply runs offline.
            </p>
            {providers.length === 0 ? (
              <div className={`${s.noteBox} ${s.noteBoxDashed}`}>
                No AI providers are configured yet.
              </div>
            ) : (
              providers.map((p) => (
                <div key={p.id} className={s.obOption} style={{ cursor: 'default' }}>
                  <span className={cx(s.obCheck, p.configured && s.obCheckOn)} aria-hidden>
                    {p.configured ? '✓' : ''}
                  </span>
                  <span className={s.obOptionMain}>
                    <span>{p.name}</span>
                    <span className={s.obOptionMeta}>
                      {p.configured
                        ? `${p.models.length} model${p.models.length === 1 ? '' : 's'} available`
                        : p.error ?? 'Not configured'}
                    </span>
                  </span>
                  {p.configured && <Badge title="Ready to use">Connected</Badge>}
                </div>
              ))
            )}
            <div className={s.rowBetween}>
              <span className={s.copySm}>Add a key or point at a local model.</span>
              <Button
                variant="primary"
                size="sm"
                title="Open the AI providers settings page"
                onClick={() => {
                  setSettingsPage('ai')
                  void finish(false)
                }}
              >
                Open AI providers
              </Button>
            </div>
          </>
        )}
      </div>
    </Modal>
  )
}

/* --------------------------------------------------------- account step */

/**
 * Device-code sign-in, or skip.
 *
 * A desktop app should never render a password field, and a volunteer at a
 * media desk should not type credentials into a kiosk window. The app shows a
 * short code, the operator approves it in a browser, and main polls until the
 * token arrives.
 */
const AccountStep: React.FC = () => {
  const account = useStore((st) => st.account)
  const [pending, setPending] = useState<{ url: string; code: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const plan = effectivePlan(account)

  /* Main pushes the outcome once the browser half finishes. */
  useEffect(() => {
    return window.autosermon.on((event) => {
      if (event.type !== 'account:signInResult') return
      setPending(null)
      setBusy(false)
      setError(event.ok ? null : (event.message ?? 'Sign-in did not complete.'))
    })
  }, [])

  const start = async (): Promise<void> => {
    setBusy(true)
    setError(null)
    try {
      const res = await window.autosermon['account:signIn']()
      setPending({ url: res.url, code: res.code })
      await window.autosermon['app:openExternal'](res.url)
    } catch (err) {
      setBusy(false)
      setError(err instanceof Error ? err.message : 'Could not reach AutoSermon.')
    }
  }

  const cancel = async (): Promise<void> => {
    await window.autosermon['account:cancelSignIn']()
    setPending(null)
    setBusy(false)
  }

  if (account.signedIn) {
    return (
      <>
        <p className={s.copy}>
          Signed in as <strong>{account.email}</strong> on the {plan.name} plan.
        </p>
        <p className={s.copySm}>
          Cloud transcription, the AI slide builder and the assistant are ready to use.
        </p>
      </>
    )
  }

  if (pending) {
    return (
      <>
        <p className={s.copy}>Approve this code in the browser window that just opened.</p>
        <div className={s.obArt} aria-live="polite">
          <div style={{ textAlign: 'center' }}>
            <div className="mono" style={{ fontSize: 34, letterSpacing: '.18em', fontWeight: 600 }}>
              {pending.code}
            </div>
            <div style={{ fontSize: 12, color: 'var(--fg-subtle)', marginTop: 10 }}>
              Waiting for approval…
            </div>
          </div>
        </div>
        <div className={s.rowBetween}>
          <span className={s.copySm}>{pending.url}</span>
          <Button size="sm" onClick={() => void cancel()} title="Stop waiting for the browser">
            Cancel
          </Button>
        </div>
      </>
    )
  }

  return (
    <>
      <p className={s.copy}>
        AutoSermon runs without an account: slides, the Bible, timers, recording and the audience display are all
        yours offline. An account adds cloud transcription, the AI slide builder, the assistant and syncing between
        machines.
      </p>
      {error && (
        <div className={s.rowBetween}>
          <span className={s.copySm} style={{ color: 'var(--warning)' }}>
            {error}
          </span>
        </div>
      )}
      <div className={s.rowBetween}>
        <span className={s.copySm}>You can sign in later from the account menu.</span>
        <Button variant="primary" size="sm" disabled={busy} onClick={() => void start()} title="Sign in or create an account">
          {busy ? <Spinner /> : null}
          Sign in
        </Button>
      </div>
    </>
  )
}

/**
 * Transcription.
 *
 * Three listening modes. Local is the default and needs a model on disk; Cloud
 * needs a provider key (written straight into the encrypted store and never
 * read back) or the AutoSermon account; Remote needs the address of another
 * AutoSermon, which Test connects to exactly as Remote mode will.
 */
import React, { useCallback, useEffect, useRef, useState } from 'react'
import type { AiProviderId, Settings, TranscriptionMode } from '@shared/types'
import type { LocalEngineInfo } from '@shared/ipc'
import { useStore } from '@/store'
import { effectivePlan } from '@shared/entitlements'
import { Badge, Button, Card, ConfirmDialog, Row, Spinner, useToast } from '@/components/ui'
import { bytes } from '@/lib/format'
import { isMac } from '@/lib/chord'
import { useModelSetup } from '@/hooks/useModelSetup'
import { CLOUD_TRANSCRIPTION_LIVE, CLOUD_SOON } from '@shared/cloud'
import {
  ActionRow,
  NoteRow,
  NumberRow,
  PageBusy,
  PageHead,
  PageTabs,
  SecretRow,
  SegRow,
  SelectRow,
  Stack,
  StatusRow,
  SwitchRow,
  TextRow,
  useSettings,
  useSettingsTab
} from '../SettingsScreen'
import c from '../settings.module.css'

const TABS = ['Transcription', 'Microphone', 'Advanced']

/*
 * Taken from the setting rather than restated here: this list was a second
 * copy of the service's own union, and a provider added to one and not the
 * other is a provider the page cannot offer.
 */
type CloudProvider = Settings['transcription']['cloudProvider']

const CLOUD_PROVIDERS: Array<{ value: CloudProvider; label: string; disabled?: boolean }> = [
  { value: 'autosermon', label: CLOUD_TRANSCRIPTION_LIVE ? 'AutoSermon Cloud' : `AutoSermon Cloud (${CLOUD_SOON.toLowerCase()})`, disabled: !CLOUD_TRANSCRIPTION_LIVE },
  { value: 'openai', label: 'OpenAI' },
  { value: 'groq', label: 'Groq' },
  { value: 'gemini', label: 'Google Gemini' }
]

/**
 * Which encrypted key slot a cloud transcriber shares.
 *
 * AutoSermon Cloud has none: it runs on the signed-in account, and the key
 * field it used to show was read by nothing.
 */
const KEY_SLOT: Partial<Record<CloudProvider, AiProviderId>> = {
  openai: 'openai',
  groq: 'groq',
  gemini: 'gemini'
}

/** The two-letter code a regional choice such as "en-GB" belongs to. */
const baseLanguage = (code: string | undefined): string => (code?.trim().split('-')[0] || 'en').toLowerCase()

const LANGUAGES: Array<{ value: string; label: string }> = [
  { value: 'en', label: 'English (US)' },
  { value: 'en-GB', label: 'English (UK)' },
  { value: 'es', label: 'Spanish' },
  { value: 'fr', label: 'French' },
  { value: 'de', label: 'German' },
  { value: 'pt', label: 'Portuguese' },
  { value: 'it', label: 'Italian' },
  { value: 'nl', label: 'Dutch' },
  { value: 'id', label: 'Indonesian' },
  { value: 'ko', label: 'Korean' },
  { value: 'zh', label: 'Chinese' }
]

interface LocalModel {
  id: string
  name: string
  /** How good it is: fastest, fast, accurate, most accurate. Fixed. */
  tag: string
  size: number
  installed: boolean
  /** Whether this computer should use it, which is a different question. */
  recommended: boolean
  /** The model Local mode runs, which a language can make differ from the one chosen. */
  active: boolean
  /** Installed and not in use, so it can be removed. */
  removable: boolean
  /** This computer has fewer processor threads than the model needs to keep up. */
  needsFasterComputer?: boolean
}

export const TranscriptionPage: React.FC = () => {
  const [tab, setTab] = useSettingsTab(TABS)
  return (
    <>
      <PageHead id="transcription" />
      <PageTabs tabs={TABS} value={tab} onChange={setTab} />
      {tab === 'Microphone' ? <MicrophoneTab /> : tab === 'Advanced' ? <AdvancedTab /> : <ModeTab />}
    </>
  )
}

/* ------------------------------------------------------------ mode tab */

const ModeTab: React.FC = () => {
  const settings = useSettings()
  const patchSettings = useStore((s) => s.patchSettings)
  const setSettingsPage = useStore((s) => s.setSettingsPage)
  const running = useStore((s) => s.transcription.state)
  if (!settings) return <PageBusy />
  const t = settings.transcription

  return (
    <Stack>
      <Card title="Transcription mode">
        <SegRow
          label="Mode"
          value={t.mode}
          options={[
            { value: 'cloud' as TranscriptionMode, label: 'Cloud', title: 'Send audio to a cloud provider' },
            { value: 'local' as TranscriptionMode, label: 'Local', title: 'Run a model on this computer' },
            { value: 'remote' as TranscriptionMode, label: 'Remote', title: 'Use a server on your network' }
          ]}
          onChange={(mode) => void patchSettings({ transcription: { mode } })}
        />
        {running === 'listening' || running === 'starting' ? (
          <NoteRow tone="warn">Applies the next time transcription starts</NoteRow>
        ) : null}

        {t.mode === 'cloud' ? <CloudSection provider={t.cloudProvider} settings={settings} /> : null}
        {t.mode === 'local' ? <LocalSection current={t.localModel} language={t.language} /> : null}
        {t.mode === 'remote' ? <RemoteSection url={t.remoteUrl} /> : null}

        <SelectRow
          label="Recognition language"
          value={t.language}
          options={LANGUAGES}
          onChange={(language) => void patchSettings({ transcription: { language } })}
        />
        {/* Cloud and the microphone take it at once; a running engine keeps the old language until it restarts. */}
        {running === 'listening' || running === 'starting' ? (
          <NoteRow tone="warn">Takes full effect the next time transcription starts</NoteRow>
        ) : null}
        <ActionRow label="AI providers" button="Open" onClick={() => setSettingsPage('ai')} />
      </Card>
    </Stack>
  )
}

const CloudSection: React.FC<{ provider: CloudProvider; settings: Settings }> = ({
  provider,
  settings
}) => {
  const patchSettings = useStore((s) => s.patchSettings)
  const setSettingsPage = useStore((s) => s.setSettingsPage)
  const account = useStore((s) => s.account)
  const plan = effectivePlan(account)
  const slot = KEY_SLOT[provider]
  const label = CLOUD_PROVIDERS.find((p) => p.value === provider)?.label ?? provider

  return (
    <>
      <SelectRow
        label="Provider"
        value={provider}
        options={CLOUD_PROVIDERS}
        onChange={(next) => void patchSettings({ transcription: { cloudProvider: next as CloudProvider } })}
      />
      {provider === 'autosermon' && CLOUD_TRANSCRIPTION_LIVE ? (
        /*
         * Read from the account service, not from settings.
         *
         * settings.account.signedIn is a shadow copy that nothing ever wrote,
         * so this row said "Disconnected" to an operator who was signed in and
         * paying. The live state is the one the gateway answers with.
         */
        <StatusRow
          label="AutoSermon Cloud"
          desc={account.signedIn ? `${account.email ?? 'Signed in'} · ${plan.name}` : undefined}
          status={account.signedIn ? (account.active ? 'Connected' : 'Subscription inactive') : 'Signed out'}
          tone={account.signedIn && account.active ? 'ok' : account.signedIn ? 'warn' : 'bad'}
          button={account.signedIn ? 'Account' : 'Sign in'}
          onClick={() => setSettingsPage('account')}
          title="Open account settings"
        />
      ) : null}
      {slot ? (
        <SecretRow
          label={`${label} API key`}
          provider={slot}
          hasKey={settings.ai.providers[slot]?.hasKey ?? false}
          placeholder={provider === 'openai' ? 'sk-…' : 'Paste an API key'}
        />
      ) : null}
    </>
  )
}

/**
 * What a measured speed means for a live service.
 *
 * `ratio` is audio seconds handled per second of wall clock. Anything under 1
 * falls behind and starts dropping audio; near 1 keeps up until the machine is busy with anything
 * else, which during a service it will be.
 */
const toneColour = (tone: 'ok' | 'warn' | 'bad'): string =>
  tone === 'ok' ? 'var(--success)' : tone === 'warn' ? 'var(--warning)' : 'var(--danger)'

const speedVerdict = (
  ratio: number
): { text: string; tone: 'ok' | 'warn' | 'bad' } => {
  if (ratio >= 2) return { text: 'Runs comfortably here', tone: 'ok' }
  if (ratio >= 1.2) return { text: 'Keeps up here', tone: 'ok' }
  // Around parity it survives a quiet room and falls behind the moment the
  // machine is doing anything else — which during a service it is.
  if (ratio >= 0.9) return { text: 'Only just keeps up here', tone: 'warn' }
  return { text: `Too slow here — ${(1 / ratio).toFixed(1)}× slower than real time`, tone: 'bad' }
}

/**
 * NVIDIA's pair is a different engine in the same list: it brings its own
 * library, needs no whisper.cpp, and runs on the processor.
 */
const ownEngine = (id: string): boolean => id.startsWith('nvidia-')

const LocalSection: React.FC<{ current: string; language: string }> = ({ current, language }) => {
  const patchSettings = useStore((s) => s.patchSettings)
  const settings = useStore((s) => s.settings)
  const speeds = settings?.transcription.modelSpeed ?? {}
  const [timing, setTiming] = useState<string | null>(null)
  const [removing, setRemoving] = useState<string | null>(null)
  const [confirmRemove, setConfirmRemove] = useState<LocalModel | null>(null)
  const { push } = useToast()

  /*
   * Measured, not guessed. A model that cannot keep up loses most of the
   * audio, and the transcript that results is indistinguishable from a bad
   * model unless the page says which it is.
   */
  const measure = useCallback(
    async (id: string, quiet = false) => {
      setTiming(id)
      try {
        const res = await window.autosermon['transcribe:benchmarkModel'](id)
        if (!res.ok) {
          if (!quiet) push('error', res.error ?? 'That model could not be timed.')
          return
        }
        if (!quiet && typeof res.ratio === 'number') {
          push(
            'info',
            `${speedVerdict(res.ratio).text}. ${Math.round(res.ms ?? 0)} ms for ${res.seconds ?? 10} seconds of audio.`
          )
        }
      } catch (err) {
        if (!quiet) push('error', `Could not time that model. ${err instanceof Error ? err.message : ''}`.trim())
      } finally {
        setTiming(null)
      }
    },
    [push]
  )
  const [models, setModels] = useState<LocalModel[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [installing, setInstalling] = useState<string | null>(null)
  const [engine, setEngine] = useState<LocalEngineInfo | null>(null)
  const [locating, setLocating] = useState(false)
  const [gettingEngine, setGettingEngine] = useState(false)
  const [canInstallEngine, setCanInstallEngine] = useState(false)
  /** What this computer's graphics hardware can do for the engine, if anything. */
  const [gpu, setGpu] = useState<{ accelerable: boolean; reason: string } | null>(null)

  /** Counts reads, so that a slow one finishing late cannot replace a newer answer. */
  const reads = useRef(0)
  const load = useCallback(async () => {
    const mine = ++reads.current
    try {
      const [list, found, installable, graphics] = await Promise.all([
        window.autosermon['transcribe:localModels'](),
        window.autosermon['transcribe:localEngine'](),
        window.autosermon['transcribe:engineInstallable'](),
        window.autosermon['transcribe:gpu']().catch(() => null)
      ])
      if (mine !== reads.current) return
      setModels(list)
      setEngine(found)
      setCanInstallEngine(installable)
      setGpu(graphics)
      setError(null)
    } catch (err) {
      if (mine !== reads.current) return
      setError(err instanceof Error ? err.message : String(err))
      setModels([])
    }
  }, [])

  /** Downloads a build for this platform, where the project publishes one. */
  const getEngine = useCallback(async (replace = false) => {
    setGettingEngine(true)
    try {
      const res = await window.autosermon['transcribe:installLocalEngine']({ replace })
      if (!res.ok) push('error', res.error ?? 'The speech engine could not be installed.')
      setEngine(await window.autosermon['transcribe:localEngine']())
    } catch (err) {
      push('error', `Could not install the engine. ${err instanceof Error ? err.message : String(err)}`)
    } finally {
      setGettingEngine(false)
    }
  }, [push])

  const locate = useCallback(async () => {
    setLocating(true)
    try {
      const found = await window.autosermon['transcribe:chooseLocalEngine']()
      setEngine(found)
      if (found.error && found.error !== 'Cancelled') push('error', found.error)
      else if (found.path) push('success', 'Local transcription is ready.')
    } catch (err) {
      push('error', `Could not read that program. ${err instanceof Error ? err.message : String(err)}`)
    } finally {
      setLocating(false)
    }
  }, [push])

  /*
   * Read again when the model or the language changes. In use, Recommended,
   * the stand-in note and Remove all come from main's list, which weighs both
   * settings, so a list read on opening would keep showing the old answer.
   */
  useEffect(() => {
    void load()
  }, [load, current, language])

  /*
   * The model a new install fetches by itself (main's auto-model.ts), shown on
   * its row and above the list. The list is read again when it stops
   * downloading, so the row says Installed without the page being reopened.
   */
  const { setup, retry: retrySetup } = useModelSetup()
  const setupState = setup?.state
  const settingUp = setupState === 'downloading'
  const lastSetupState = useRef(setupState)
  useEffect(() => {
    if (lastSetupState.current === 'downloading' && setupState !== 'downloading') void load()
    lastSetupState.current = setupState
  }, [setupState, load])

  const install = async (id: string): Promise<void> => {
    setInstalling(id)
    try {
      const res = await window.autosermon['transcribe:installLocalModel'](id)
      // Timed as soon as it lands, so the picker can say whether it will run
      // here before the operator finds out mid-service.
      if (res.ok && !ownEngine(id)) void measure(id, true)
      if (res.ok) {
        push('success', 'Model installed.')
        await patchSettings({ transcription: { localModel: id } })
      } else {
        push('error', res.error ?? 'The model could not be installed.')
      }
    } catch (err) {
      push('error', `Install failed. ${err instanceof Error ? err.message : String(err)}`)
    } finally {
      setInstalling(null)
      await load()
    }
  }

  /** Deletes the model's files; main refuses the one in use. */
  const remove = async (m: LocalModel): Promise<void> => {
    setRemoving(m.id)
    try {
      const res = await window.autosermon['transcribe:removeLocalModel'](m.id)
      if (res.ok) push('success', `${m.name} removed.`)
      else push('error', res.error ?? `Could not remove ${m.name}.`)
    } catch (err) {
      push('error', `Could not remove ${m.name}. ${err instanceof Error ? err.message : String(err)}`)
    } finally {
      setRemoving(null)
      await load()
    }
  }

  if (models === null) {
    return (
      <div className={c.note}>
        <span className={c.noteInner}>
          <Spinner />
          Looking for local models…
        </span>
      </div>
    )
  }

  if (error) {
    return (
      <NoteRow tone="warn" right={<Button size="sm" onClick={() => void load()}>Retry</Button>}>
        Could not read the local model list. {error}
      </NoteRow>
    )
  }

  /*
   * The engine comes first, because without it no model can run.
   *
   * AutoSermon downloads the models and does not ship the whisper.cpp program
   * that reads them. This page used to show only models, so an operator with
   * Tiny installed saw "In use" and a green Selected — and then every attempt
   * to start Local failed with "install it from Settings", pointing back at
   * this page, which had no such control. Now the page says which half is
   * missing and offers the one that can fix it.
   */
  /*
   * What Local mode will actually run. NVIDIA's pair hears English only, so
   * for any other language main puts a Whisper model in its place (modes.ts),
   * and the page says so rather than showing the pair as in use.
   */
  const running = models.find((m) => m.active)?.id ?? current
  const englishOnly = ownEngine(current) && baseLanguage(language) !== 'en'
  const chosenName = models.find((m) => m.id === current)?.name ?? 'NVIDIA Nemotron + Parakeet'
  const standIn = englishOnly ? models.find((m) => m.active && !ownEngine(m.id)) : undefined
  const languageName = LANGUAGES.find((l) => l.value === language)?.label ?? language
  const languageNote = englishOnly ? (
    <NoteRow tone="warn">
      {standIn?.installed
        ? `${chosenName} is English only; ${standIn.name} is used for ${languageName}`
        : `${chosenName} is English only; install ${standIn?.name ?? 'Small'} for ${languageName}`}
    </NoteRow>
  ) : null

  const engineRow = (
    <div className={c.listRow}>
      <span className={c.listMain}>
        <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          {/* Named for what it runs: NVIDIA's pair brings its own and never uses it. */}
          Speech engine
          {engine?.path ? (
            /*
             * What it is actually running on, asked of the engine rather than
             * inferred from the hardware: a machine with a perfectly good
             * graphics chip may still be transcribing on its cores, because a
             * backend that fails to load says nothing at all.
             */
            engine.backend !== 'cpu' ? (
              <Badge color="var(--accent)">Ready · graphics card</Badge>
            ) : engine.resident ? (
              <Badge>Ready · fast</Badge>
            ) : (
              <Badge color="var(--warn)" title="Reinstall the engine to speed it up">
                Ready · slow
              </Badge>
            )
          ) : ownEngine(running) ? (
            <Badge>For Base and Small</Badge>
          ) : (
            <Badge color="var(--warn)">Needed</Badge>
          )}
        </span>
        {engine?.path ? (
          <span className={c.listSub}>{engine.path}</span>
        ) : engine?.missingChosen ? (
          <span className={c.listSub}>The chosen engine is missing</span>
        ) : ownEngine(running) || canInstallEngine ? null : (
          /* Where there is a download, it comes with the first model, so there is nothing to say. */
          <span className={c.listSub}>No download available for this computer</span>
        )}
        {/*
          What the machine can do, in one line — and only while it is not
          already doing it. Once the engine has said it loaded a graphics
          backend, the badge above says so and repeating that no build exists
          for this hardware would be flatly untrue.
        */}
        {gpu && engine?.backend === 'cpu' ? <span className={c.listSub}>{gpu.reason}</span> : null}
      </span>
      <span style={{ display: 'flex', gap: 8 }}>
        {!engine?.path && canInstallEngine && (
          <Button variant="primary" disabled={gettingEngine} onClick={() => void getEngine()}>
            {gettingEngine ? <Spinner /> : null}
            {gettingEngine ? 'Getting…' : gpu?.accelerable ? 'Get engine · graphics card' : 'Get engine'}
          </Button>
        )}
        {engine?.source === 'chosen' && (
          <Button
            variant="ghost"
            title="Forget the chosen engine"
            onClick={() =>
              void window.autosermon['transcribe:clearLocalEngine']()
                .then(setEngine)
                .catch((err: unknown) =>
                  push('error', `Could not clear the engine. ${err instanceof Error ? err.message : String(err)}`)
                )
            }
          >
            Clear
          </Button>
        )}
        <Button disabled={locating} onClick={() => void locate()}>
          {locating ? <Spinner /> : null}
          {engine?.path ? 'Change engine' : 'Locate engine'}
        </Button>
      </span>
    </div>
  )

  const setupNote =
    setup && setup.state !== 'downloading' ? (
      <NoteRow
        tone="warn"
        right={
          <Button size="sm" onClick={retrySetup}>
            {setup.state === 'failed' ? 'Retry' : 'Check again'}
          </Button>
        }
      >
        {setup.message}
      </NoteRow>
    ) : null

  return (
    <>
      {setupNote}
      {languageNote}
      {engineRow}
      {models.map((m) => (
        <div key={m.id} className={c.listRow}>
          <span className={c.listMain}>
            <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              {m.name}
              {/*
                Two badges answering two questions. The tag is what the model
                is — fixed, true on any computer. Recommended is what this
                computer should use, which is why the most accurate model is
                not always the recommended one.
              */}
              <Badge>{m.tag}</Badge>
              {m.recommended ? (
                <Badge
                  color="var(--accent)"
                  title={speeds[m.id] ? `Measured at ${speeds[m.id].ratio.toFixed(1)}× real time` : undefined}
                >
                  Recommended
                </Badge>
              ) : null}
              {m.active && m.installed && (engine?.path || ownEngine(m.id)) ? <Badge>In use</Badge> : null}
            </span>
            <span className={c.listSub}>
              {bytes(m.size)} ·{' '}
              {m.installed
                ? 'Installed'
                : settingUp && setup?.model === m.id
                  ? `Downloading · ${setup.percent}%`
                  : 'Not installed'}
              {m.installed && speeds[m.id] ? (
                <>
                  {' · '}
                  <span style={{ color: toneColour(speedVerdict(speeds[m.id].ratio).tone) }}>
                    {speedVerdict(speeds[m.id].ratio).text}
                  </span>
                </>
              ) : null}
              {m.needsFasterComputer ? (
                <>
                  {' · '}
                  <span style={{ color: toneColour('warn') }}>Needs a faster computer</span>
                </>
              ) : null}
            </span>
          </span>
          {/*
            The speed check drives whisper's own engine, so it cannot time the
            others. Offered again once measured: the answer changes with the
            engine (a graphics card build) and with what else the computer runs.
          */}
          {m.installed && !ownEngine(m.id) ? (
            <Button
              disabled={timing !== null || !engine?.path}
              onClick={() => void measure(m.id)}
              title={engine?.path ? undefined : 'Install the engine first'}
            >
              {timing === m.id ? <Spinner /> : null}
              {timing === m.id ? 'Timing…' : 'Check speed'}
            </Button>
          ) : null}
          {m.removable ? (
            <Button
              variant="ghost"
              disabled={removing !== null || installing !== null || timing === m.id}
              onClick={() => setConfirmRemove(m)}
            >
              {removing === m.id ? <Spinner /> : null}
              {removing === m.id ? 'Removing…' : 'Remove'}
            </Button>
          ) : null}
          {m.installed ? (
            <Button
              variant={m.id === current ? 'ghost' : 'default'}
              disabled={m.id === current}
              onClick={() => void patchSettings({ transcription: { localModel: m.id } })}
            >
              {m.id === current ? 'Selected' : 'Use'}
            </Button>
          ) : (
            <Button onClick={() => void install(m.id)} disabled={installing !== null || settingUp}>
              {installing === m.id || (settingUp && setup?.model === m.id) ? <Spinner /> : null}
              {installing === m.id || (settingUp && setup?.model === m.id) ? 'Installing…' : 'Install'}
            </Button>
          )}
        </div>
      ))}
      {engine?.path && !engine.resident ? (
        /*
         * An engine installed before AutoSermon started keeping the resident
         * server has only the command line tool, which reloads the whole model
         * for every three seconds of audio. It still works; it is about four
         * times slower, and words cannot appear until a window is complete.
         */
        <NoteRow
          tone="warn"
          right={
            // Only an engine AutoSermon installed can be updated from here; one the operator chose is theirs.
            engine.source === 'installed' ? (
              <Button size="sm" disabled={gettingEngine || installing !== null} onClick={() => void getEngine(true)}>
                Update engine
              </Button>
            ) : undefined
          }
        >
          This engine is outdated and slow
        </NoteRow>
      ) : null}
      {engine?.path ? null : ownEngine(running) ? (
        /*
         * NVIDIA's pair carries its own engine, so the whisper warning below is
         * not true of it: it would tell an operator their working setup is
         * about to fall back to Cloud.
         */
        null
      ) : (
        <NoteRow tone="warn">
          {/*
             * Cloud only takes over when it can start, which needs a saved
             * key, so that is what is said. And the Homebrew advice is for a
             * Mac: the whisper.cpp project publishes no command-line build for
             * macOS, only a library, while any other computer without a build
             * is simply pointed at Locate engine.
             */}
          {canInstallEngine
            ? 'Without an engine, Local uses Cloud if a key is saved'
            : isMac
              ? 'Without an engine, Local uses Cloud if a key is saved. Run “brew install whisper.cpp”, then Locate engine.'
              : 'Without an engine, Local uses Cloud if a key is saved. Use Locate engine to choose one.'}
        </NoteRow>
      )}
      <ConfirmDialog
        open={confirmRemove !== null}
        title={confirmRemove ? `Remove ${confirmRemove.name}?` : ''}
        danger
        confirmLabel="Remove"
        message={confirmRemove ? `Frees ${bytes(confirmRemove.size)}` : ''}
        onConfirm={() => {
          if (confirmRemove) void remove(confirmRemove)
        }}
        onClose={() => setConfirmRemove(null)}
      />
    </>
  )
}

const RemoteSection: React.FC<{ url: string }> = ({ url }) => {
  const patchSettings = useStore((s) => s.patchSettings)
  const { push } = useToast()
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null)
  const [busy, setBusy] = useState(false)
  /*
   * What is in the field, which is not yet what is saved: the text is saved
   * when the field loses focus, and that is an asynchronous write. A click on
   * Test also takes the focus, so it could run before the write landed and
   * test the address that was there before.
   */
  const typed = useRef(url)

  /*
   * Asked of main, which connects exactly as Remote mode will. A fetch from
   * here reached a different URL over a different protocol, and the other
   * computer's server refuses it anyway (no CORS headers), so every AutoSermon
   * tested Unreachable.
   */
  const test = async (): Promise<void> => {
    const address = typed.current
    if (!address.trim()) {
      push('warn', 'Enter the other computer’s address first.')
      return
    }
    setBusy(true)
    setResult(null)
    try {
      const res = await window.autosermon['transcribe:testRemote'](address)
      setResult({
        ok: res.ok,
        text: res.ok ? `Responded in ${Math.round(res.ms ?? 0)} ms` : (res.error ?? 'No answer')
      })
    } catch (err) {
      setResult({ ok: false, text: err instanceof Error ? err.message : String(err) })
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <TextRow
        label="Server address"
        desc="Another AutoSermon with its server on"
        value={url}
        placeholder="192.168.1.20:9876"
        onDraft={(text) => {
          typed.current = text
        }}
        onCommit={(remoteUrl) => void patchSettings({ transcription: { remoteUrl } })}
        right={
          <Button onClick={() => void test()} disabled={busy}>
            {busy ? <Spinner /> : null}
            Test
          </Button>
        }
      />
      {result ? (
        <StatusRow
          label="Connection"
          desc={result.text}
          status={result.ok ? 'Reachable' : 'Unreachable'}
          tone={result.ok ? 'ok' : 'bad'}
        />
      ) : null}
    </>
  )
}

/* ------------------------------------------------------ microphone tab */

const MicrophoneTab: React.FC = () => {
  const settings = useSettings()
  const patchSettings = useStore((s) => s.patchSettings)
  const { push } = useToast()
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([])
  const [listed, setListed] = useState(false)
  const [needsPermission, setNeedsPermission] = useState(false)
  const [level, setLevel] = useState(0)
  const [testing, setTesting] = useState(false)
  const testRef = useRef<{ stream: MediaStream; ctx: AudioContext; raf: number } | null>(null)

  const enumerate = useCallback(async () => {
    try {
      const list = await navigator.mediaDevices.enumerateDevices()
      const inputs = list.filter((d) => d.kind === 'audioinput')
      setDevices(inputs)
      setNeedsPermission(inputs.length > 0 && inputs.every((d) => !d.label))
      setListed(true)
    } catch {
      setDevices([])
    }
  }, [])

  useEffect(() => {
    void enumerate()
  }, [enumerate])

  const stopTest = useCallback(() => {
    const t = testRef.current
    if (!t) return
    cancelAnimationFrame(t.raf)
    t.stream.getTracks().forEach((track) => track.stop())
    void t.ctx.close()
    testRef.current = null
    setTesting(false)
    setLevel(0)
  }, [])

  useEffect(() => stopTest, [stopTest])

  const startTest = async (deviceId: string): Promise<void> => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: deviceId && deviceId !== 'default' ? { deviceId: { exact: deviceId } } : true
      })
      const ctx = new AudioContext()
      /*
       * Resume before reading anything.
       *
       * This context is constructed after an await, so Chromium no longer
       * counts it as created during the click and starts it suspended. A
       * suspended analyser hands back the neutral 128-fill forever, which is
       * exactly what the meter was drawing: a flat bar, on a working
       * microphone, with no error anywhere to explain it.
       */
      if (ctx.state === 'suspended') await ctx.resume()
      const source = ctx.createMediaStreamSource(stream)
      const analyser = ctx.createAnalyser()
      analyser.fftSize = 1024
      source.connect(analyser)
      const buffer = new Uint8Array(analyser.frequencyBinCount)
      /*
       * Fast attack, slow release — what every audio meter does.
       *
       * This used to render the instantaneous RMS of a single animation
       * frame. Speech is mostly gaps, so the bar spent almost every frame at
       * zero and the peaks between them lasted 16ms: an operator tapping the
       * microphone saw a flat bar and concluded the test was broken. Holding
       * the peak and letting it fall makes the same signal legible.
       */
      let peak = 0
      const tick = (): void => {
        analyser.getByteTimeDomainData(buffer)
        let sum = 0
        for (const v of buffer) sum += (v - 128) ** 2
        const instant = Math.min(1, Math.sqrt(sum / buffer.length) / 32)
        peak = instant > peak ? instant : peak * 0.94
        setLevel(peak < 0.004 ? 0 : peak)
        if (testRef.current) testRef.current.raf = requestAnimationFrame(tick)
      }
      testRef.current = { stream, ctx, raf: requestAnimationFrame(tick) }
      setTesting(true)
      await enumerate()
    } catch (err) {
      push('error', `Could not open the microphone. ${err instanceof Error ? err.message : String(err)}`)
    }
  }

  if (!settings) return <PageBusy />
  const t = settings.transcription

  const found = [
    { value: 'default', label: 'Default system microphone' },
    ...devices
      .filter((d) => d.deviceId && d.deviceId !== 'default')
      .map((d) => ({ value: d.deviceId, label: d.label || `Microphone ${d.deviceId.slice(0, 6)}` }))
  ]
  /*
   * The microphone that is saved but not plugged in.
   *
   * Capture asks for that exact device and fails when it is gone, but the
   * picker showed "Default system microphone", as though the default were in
   * use. It says so now. Device ids are blank until the browser has been given
   * access, so nothing is claimed before they are visible.
   */
  const idsVisible = devices.length === 0 || devices.some((d) => d.deviceId)
  const missing =
    listed && idsVisible && t.microphoneId !== 'default' && !found.some((o) => o.value === t.microphoneId)
  const options = missing ? [...found, { value: t.microphoneId, label: 'Not connected' }] : found

  return (
    <Stack>
      <Card title="Input">
        <SelectRow
          label="Microphone"
          desc={needsPermission ? 'Run the test once to show device names' : undefined}
          value={options.some((o) => o.value === t.microphoneId) ? t.microphoneId : 'default'}
          options={options}
          onChange={(microphoneId) => void patchSettings({ transcription: { microphoneId } })}
        />
        <SwitchRow
          label="Noise reduction"
          desc="Can cut held notes; leave off for choirs"
          checked={t.noiseReduction}
          onChange={(noiseReduction) => void patchSettings({ transcription: { noiseReduction } })}
        />
        <SegRow
          label="Sample rate"
          desc="Asked of the microphone; some use their own"
          value={String(t.sampleRate)}
          options={[
            { value: '16000', label: '16 kHz' },
            { value: '44100', label: '44.1 kHz' },
            { value: '48000', label: '48 kHz', title: 'Matches most USB interfaces' }
          ]}
          onChange={(v) => void patchSettings({ transcription: { sampleRate: Number(v) as 16000 | 44100 | 48000 } })}
        />
        <Row label="Input level">
          <span className={c.controls}>
            <span className={c.meter} aria-hidden>
              <span className={c.meterFill} style={{ width: `${Math.round(level * 100)}%` }} />
            </span>
            <Button onClick={() => (testing ? stopTest() : void startTest(t.microphoneId))}>
              {testing ? 'Stop test' : 'Test'}
            </Button>
          </span>
        </Row>
      </Card>
    </Stack>
  )
}

/* -------------------------------------------------------- advanced tab */

const AdvancedTab: React.FC = () => {
  const settings = useSettings()
  const patchSettings = useStore((s) => s.patchSettings)
  const setOverlay = useStore((s) => s.setOverlay)
  const [confirmOff, setConfirmOff] = useState<number | null>(null)
  const { push } = useToast()
  if (!settings) return <PageBusy />
  const t = settings.transcription

  const r = settings.voice.requests
  const patchRequests = (next: Partial<typeof r>): void => void patchSettings({ voice: { requests: next } })

  /*
   * Turning history off deletes what was kept, so it asks first when there is
   * something to lose. It used to delete everything at the next launch with
   * nothing said, which is not what a switch reads as.
   */
  const setHistory = async (keepHistory: boolean): Promise<void> => {
    if (!keepHistory) {
      let saved = 0
      try {
        saved = (await window.autosermon['transcribe:sessions']()).length
      } catch (err) {
        push('error', `Could not read the saved transcripts. ${err instanceof Error ? err.message : String(err)}`)
        return
      }
      if (saved > 0) {
        setConfirmOff(saved)
        return
      }
    }
    await patchSettings({ transcription: { keepHistory } })
  }

  return (
    <Stack>
      {/*
       * Suggest is the default because fifteen recorded
       * services show what the room asks for but never what the operator did
       * about it, so a church watches the rail before it lets the app act.
       */}
      <Card title="Requests from the room">
        <SegRow
          label="Mode"
          value={r.mode}
          options={[
            { value: 'off', label: 'Ignore', title: 'Never listen for requests' },
            { value: 'suggest', label: 'Suggest', title: 'Offer changes on the transcript rail; a verse still stays up while it is read' },
            { value: 'act', label: 'Act', title: 'Carry out requests, with undo' }
          ]}
          onChange={(mode) => patchRequests({ mode: mode as typeof r.mode })}
        />
        <SwitchRow
          label="Scripture"
          desc="“Media, can you give us Zechariah 4:7”"
          checked={r.scripture}
          disabled={r.mode === 'off'}
          onChange={(scripture) => patchRequests({ scripture })}
        />
        <SwitchRow
          label="Slides"
          desc="“Next slide please”"
          checked={r.deck}
          disabled={r.mode === 'off'}
          onChange={(deck) => patchRequests({ deck })}
        />
        <SwitchRow
          label="Translations"
          desc="“In the Amplified”"
          checked={r.translation}
          disabled={r.mode === 'off'}
          onChange={(translation) => patchRequests({ translation })}
        />
        <SwitchRow
          label="Keep a verse up when asked"
          desc="“Leave it up”"
          checked={r.holdTimer}
          disabled={r.mode === 'off'}
          onChange={(holdTimer) => patchRequests({ holdTimer })}
        />
        <NumberRow
          label="Holds per verse"
          desc="Each hold restarts the clear timer"
          value={r.holdRenewals}
          min={1}
          max={10}
          disabled={r.mode === 'off' || !r.holdTimer}
          onCommit={(holdRenewals) => patchRequests({ holdRenewals })}
        />
        <SwitchRow
          label="Clear the screen when asked"
          checked={r.takeDown}
          disabled={r.mode === 'off'}
          onChange={(takeDown) => patchRequests({ takeDown })}
        />
        <SwitchRow
          label="Follow spoken verse numbers"
          desc="“Verse 7”, within the passage on screen"
          checked={r.followReader}
          disabled={r.mode === 'off' || !r.scripture}
          onChange={(followReader) => patchRequests({ followReader })}
        />
      </Card>
      <Card title="Advanced">
        <SwitchRow
          label="Keep transcript history"
          checked={t.keepHistory}
          onChange={(keepHistory) => void setHistory(keepHistory)}
        />
        <NumberRow
          label="Retention"
          value={t.historyDays}
          min={1}
          max={3650}
          disabled={!t.keepHistory}
          onCommit={(historyDays) => void patchSettings({ transcription: { historyDays } })}
          right={<span style={{ fontSize: 12, color: 'var(--fg-subtle)' }}>days</span>}
        />
        <NumberRow
          label="Silence timeout"
          desc="Pause before a paragraph break"
          value={t.silenceTimeout}
          min={1}
          max={120}
          onCommit={(silenceTimeout) => void patchSettings({ transcription: { silenceTimeout } })}
          right={<span style={{ fontSize: 12, color: 'var(--fg-subtle)' }}>seconds</span>}
        />
        <ActionRow
          label="Transcript history"
          button="Open"
          onClick={() => setOverlay({ transcriptHistoryOpen: true })}
        />
      </Card>
      <ConfirmDialog
        open={confirmOff !== null}
        title="Turn off transcript history?"
        danger
        confirmLabel="Turn off"
        message={confirmOff ? `${confirmOff} saved ${confirmOff === 1 ? 'transcript is' : 'transcripts are'} deleted` : ''}
        onConfirm={() => void patchSettings({ transcription: { keepHistory: false } })}
        onClose={() => setConfirmOff(null)}
      />
    </Stack>
  )
}

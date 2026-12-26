/**
 * Transcription.
 *
 * Three listening modes. Local is the default and needs a model on disk; Cloud
 * needs a provider key (written straight into the encrypted store and never
 * read back) or the AutoSermon account; Remote needs the address of another
 * AutoSermon, which Test connects to exactly as Remote mode will.
 *
 * Under them the microphone, whether the app acts on what the room asks for,
 * and how long transcripts are kept.
 */
import { tr, trn, trx } from '@shared/i18n'
import { fixed } from '@shared/units'
import { SERVICE_LANGUAGES, baseLanguage, sermonLanguage, serviceLanguageName } from '@shared/languages'
import React, { useCallback, useEffect, useRef, useState } from 'react'
import type { AiProviderId, Settings, TranscriptionMode } from '@shared/types'
import type { LocalEngineInfo } from '@shared/ipc'
import { useStore } from '@/store'
import { effectivePlan } from '@shared/entitlements'
import { spokenExamples } from '@shared/spoken-examples'
import { Badge, Button, Card, ConfirmDialog, Row, Spinner, useToast } from '@/components/ui'
import { bytes } from '@/lib/format'
import { isMac } from '@/lib/chord'
import { useModelSetup } from '@/hooks/useModelSetup'
import { CLOUD_TRANSCRIPTION_LIVE } from '@shared/cloud'
import { AccessRow } from '../AccessRow'
import {
  NoteRow,
  PageBusy,
  PageHead,
  SecretRow,
  SegRow,
  SelectRow,
  Stack,
  StatusRow,
  SwitchRow,
  TextRow,
  useSettings
} from '../SettingsScreen'
import c from '../settings.module.css'

/*
 * Taken from the setting rather than restated here: this list was a second
 * copy of the service's own union, and a provider added to one and not the
 * other is a provider the page cannot offer.
 */
type CloudProvider = Settings['transcription']['cloudProvider']

const CLOUD_PROVIDERS: Array<{ value: CloudProvider; label: string; disabled?: boolean }> = [
  { value: 'autosermon', get label() { return CLOUD_TRANSCRIPTION_LIVE ? 'AutoSermon Cloud' : tr('AutoSermon Cloud (coming soon)') }, disabled: !CLOUD_TRANSCRIPTION_LIVE },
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

/** What each model is good at, as the main process names it. */
const TAG_LABEL: Record<string, string> = {
  get fast() { return tr('fast') },
  get accurate() { return tr('accurate') },
  get 'fast, accurate'() { return tr('fast, accurate') },
  get fastest() { return tr('fastest') },
  get multilingual() { return tr('multilingual') }
}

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
  const settings = useSettings()
  if (!settings) return <PageBusy />
  return (
    <>
      <PageHead id="transcription" />
      <Stack>
        <ModeCard settings={settings} />
        <MicrophoneCard settings={settings} />
        <OptionsCard settings={settings} />
      </Stack>
    </>
  )
}

/* ---------------------------------------------------------------- mode */

const ModeCard: React.FC<{ settings: Settings }> = ({ settings }) => {
  const patchSettings = useStore((s) => s.patchSettings)
  const running = useStore((s) => s.transcription.state)
  const t = settings.transcription

  return (
    <Card title={trx('transcription', 'Speech')}>
      <SegRow
        label={tr('Mode')}
        value={t.mode}
        options={[
          { value: 'cloud' as TranscriptionMode, label: trx('transcription', 'Cloud'), title: tr('Send audio to a cloud provider') },
          { value: 'local' as TranscriptionMode, label: tr('Local'), title: tr('Run a model on this computer') },
          { value: 'remote' as TranscriptionMode, label: tr('Remote'), title: tr('Use a server on your network') }
        ]}
        onChange={(mode) => void patchSettings({ transcription: { mode } })}
      />

      {t.mode === 'cloud' ? <CloudSection provider={t.cloudProvider} settings={settings} /> : null}
      {t.mode === 'local' ? <LocalSection current={t.localModel} language={sermonLanguage(settings)} /> : null}
      {t.mode === 'remote' ? <RemoteSection url={t.remoteUrl} /> : null}

      <SelectRow
        label={tr('Sermon language')}
        value={sermonLanguage(settings)}
        options={[...SERVICE_LANGUAGES]}
        onChange={(language) => void patchSettings({ transcription: { language, askLanguage: false } })}
      />
      {/* The running engine keeps the mode, model and language it started with. */}
      {running === 'listening' || running === 'starting' ? (
        <NoteRow tone="warn">{tr('Restart transcription to apply changes')}</NoteRow>
      ) : null}
    </Card>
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
        label={tr('Provider')}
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
          desc={account.signedIn ? `${account.email ?? tr('Signed in')} · ${plan.name}` : undefined}
          status={account.signedIn ? (account.active ? tr('Connected') : tr('Subscription inactive')) : tr('Signed out')}
          tone={account.signedIn && account.active ? 'ok' : account.signedIn ? 'warn' : 'bad'}
          button={account.signedIn ? tr('Account') : tr('Sign in')}
          onClick={() => setSettingsPage('account')}
          title={tr('Open account settings')}
        />
      ) : null}
      {slot ? (
        <SecretRow
          label={tr('{label} API key', { label })}
          provider={slot}
          hasKey={settings.ai.providers[slot]?.hasKey ?? false}
          placeholder={provider === 'openai' ? 'sk-…' : tr('Paste an API key')}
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
  if (ratio >= 2) return { text: tr('Fast on this computer'), tone: 'ok' }
  if (ratio >= 1.2) return { text: tr('Fast enough on this computer'), tone: 'ok' }
  // Around parity it survives a quiet room and falls behind the moment the
  // machine is doing anything else — which during a service it is.
  if (ratio >= 0.9) return { text: tr('Barely fast enough on this computer'), tone: 'warn' }
  return { text: tr('Too slow on this computer ({times}× slower than real time)', { times: fixed(1 / ratio, 1) }), tone: 'bad' }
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
          if (!quiet) push('error', res.error ?? tr('That model could not be timed.'))
          return
        }
        if (!quiet && typeof res.ratio === 'number') {
          push(
            'info',
            `${speedVerdict(res.ratio).text}.`
          )
        }
      } catch (err) {
        if (!quiet) push('error', tr('Could not time that model. {reason}', { reason: err instanceof Error ? err.message : '' }).trim())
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
      if (!res.ok) push('error', res.error ?? tr('The speech engine could not be installed.'))
      setEngine(await window.autosermon['transcribe:localEngine']())
    } catch (err) {
      push('error', tr('Could not install the engine. {reason}', { reason: err instanceof Error ? err.message : String(err) }))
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
      else if (found.path) push('success', tr('Local transcription is ready.'))
    } catch (err) {
      push('error', tr('Could not read that program. {reason}', { reason: err instanceof Error ? err.message : String(err) }))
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
        push('success', tr('Model installed.'))
        await patchSettings({ transcription: { localModel: id } })
      } else {
        push('error', res.error ?? tr('The model could not be installed.'))
      }
    } catch (err) {
      push('error', tr('Install failed. {reason}', { reason: err instanceof Error ? err.message : String(err) }))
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
      if (res.ok) push('success', tr('{name} removed.', { name: m.name }))
      else push('error', res.error ?? tr('Could not remove {name}.', { name: m.name }))
    } catch (err) {
      push('error', tr('Could not remove {name}. {reason}', { name: m.name, reason: err instanceof Error ? err.message : String(err) }))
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
          {tr('Looking for local models…')}
        </span>
      </div>
    )
  }

  if (error) {
    return (
      <NoteRow tone="warn" right={<Button size="sm" onClick={() => void load()}>{tr('Retry')}</Button>}>
        {tr('Could not read the local model list. {reason}', { reason: error })}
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
   * What Local mode will actually run. NVIDIA's first pairs hear English only,
   * so for any other language main puts one that hears it in their place
   * (modes.ts), and the page says so rather than showing the pair as in use.
   */
  const running = models.find((m) => m.active)?.id ?? current
  const standIn = running !== current && baseLanguage(language) !== 'en' ? models.find((m) => m.active) : undefined
  const chosenName = models.find((m) => m.id === current)?.name ?? 'NVIDIA Nemotron + Parakeet'
  const languageName = serviceLanguageName(language)
  const languageNote = standIn ? (
    <NoteRow tone="warn">
      {standIn.installed
        ? tr('{model} is English only; {other} is used for {language}', { model: chosenName, other: standIn.name, language: languageName })
        : tr('{model} is English only; install {other} for {language}', { model: chosenName, other: standIn.name, language: languageName })}
    </NoteRow>
  ) : null

  const engineRow = (
    <div className={c.listRow}>
      <span className={c.listMain}>
        <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          {/* Named for what it runs: NVIDIA's pair brings its own and never uses it. */}
          {tr('Speech engine')}
          {engine?.path ? (
            /*
             * What it is actually running on, asked of the engine rather than
             * inferred from the hardware: a machine with a perfectly good
             * graphics chip may still be transcribing on its cores, because a
             * backend that fails to load says nothing at all.
             */
            engine.backend !== 'cpu' ? (
              <Badge>{tr('Ready · graphics card')}</Badge>
            ) : engine.resident ? (
              <Badge>{tr('Ready · fast')}</Badge>
            ) : (
              <Badge color="var(--warning)" title={tr('Reinstall the engine to speed it up')}>
                {tr('Ready · slow')}
              </Badge>
            )
          ) : (
            <Badge color="var(--warning)">{tr('Needed')}</Badge>
          )}
        </span>
        {engine?.path ? (
          <span className={c.listSub}>{engine.path}</span>
        ) : engine?.missingChosen ? (
          <span className={c.listSub}>{tr('The chosen engine is missing')}</span>
        ) : canInstallEngine ? null : (
          /* Where there is a download, it comes with the first model, so there is nothing to say. */
          <span className={c.listSub}>{tr('No download available for this computer')}</span>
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
            {gettingEngine ? tr('Getting…') : gpu?.accelerable ? tr('Get engine · graphics card') : tr('Get engine')}
          </Button>
        )}
        {engine?.source === 'chosen' && (
          <Button
            variant="ghost"
            title={tr('Forget the chosen engine')}
            onClick={() =>
              void window.autosermon['transcribe:clearLocalEngine']()
                .then(setEngine)
                .catch((err: unknown) =>
                  push('error', tr('Could not clear the engine. {reason}', { reason: err instanceof Error ? err.message : String(err) }))
                )
            }
          >
            {tr('Clear')}
          </Button>
        )}
        <Button disabled={locating} onClick={() => void locate()}>
          {locating ? <Spinner /> : null}
          {engine?.path ? tr('Change engine') : tr('Locate engine')}
        </Button>
      </span>
    </div>
  )

  /*
   * Only while a Whisper model needs it, or has one to change: NVIDIA's pair
   * brings its own, and a row for an engine nothing runs is a row to wonder
   * about.
   */
  const showEngine = !ownEngine(running) || Boolean(engine?.path)

  const setupNote =
    setup && setup.state !== 'downloading' ? (
      <NoteRow
        tone="warn"
        right={
          <Button size="sm" onClick={retrySetup}>
            {setup.state === 'failed' ? tr('Retry') : tr('Check again')}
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
      {showEngine ? engineRow : null}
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
              <Badge>{TAG_LABEL[m.tag] ?? m.tag}</Badge>
              {m.recommended ? (
                <Badge
                  color="var(--fg)"
                  title={speeds[m.id] ? tr('Measured at {times}× real time', { times: fixed(speeds[m.id].ratio, 1) }) : undefined}
                >
                  {tr('Recommended')}
                </Badge>
              ) : null}
              {m.active && m.installed && (engine?.path || ownEngine(m.id)) ? <Badge>{tr('In use')}</Badge> : null}
            </span>
            <span className={c.listSub}>
              {bytes(m.size)} ·{' '}
              {m.installed
                ? tr('Installed')
                : settingUp && setup?.model === m.id
                  ? tr('Downloading · {percent}%', { percent: setup.percent })
                  : tr('Not installed')}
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
                  <span style={{ color: toneColour('warn') }}>{tr('Needs a faster computer')}</span>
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
              title={engine?.path ? undefined : tr('Install the engine first')}
            >
              {timing === m.id ? <Spinner /> : null}
              {timing === m.id ? tr('Timing…') : tr('Check speed')}
            </Button>
          ) : null}
          {m.removable ? (
            <Button
              variant="ghost"
              disabled={removing !== null || installing !== null || timing === m.id}
              onClick={() => setConfirmRemove(m)}
            >
              {removing === m.id ? <Spinner /> : null}
              {removing === m.id ? tr('Removing…') : tr('Remove')}
            </Button>
          ) : null}
          {m.installed ? (
            <Button
              variant={m.id === current ? 'ghost' : 'default'}
              disabled={m.id === current}
              onClick={() => void patchSettings({ transcription: { localModel: m.id } })}
            >
              {m.id === current ? tr('Selected') : tr('Use')}
            </Button>
          ) : (
            <Button onClick={() => void install(m.id)} disabled={installing !== null || settingUp}>
              {installing === m.id || (settingUp && setup?.model === m.id) ? <Spinner /> : null}
              {installing === m.id || (settingUp && setup?.model === m.id) ? tr('Installing…') : tr('Install')}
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
                {tr('Update engine')}
              </Button>
            ) : undefined
          }
        >
          {tr('This engine is outdated and slow')}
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
            ? tr('No speech engine installed')
            : isMac
              ? tr('Run “brew install whisper.cpp”, then choose Locate engine')
              : tr('Use Locate engine to choose one')}
        </NoteRow>
      )}
      <ConfirmDialog
        open={confirmRemove !== null}
        title={confirmRemove ? tr('Remove {name}?', { name: confirmRemove.name }) : ''}
        danger
        confirmLabel={tr('Remove')}
        message={confirmRemove ? tr('Frees {size}', { size: bytes(confirmRemove.size) }) : ''}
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
      push('warn', tr('Enter the other computer’s address first.'))
      return
    }
    setBusy(true)
    setResult(null)
    try {
      const res = await window.autosermon['transcribe:testRemote'](address)
      setResult({
        ok: res.ok,
        text: res.ok ? tr('Responded in {ms} ms', { ms: Math.round(res.ms ?? 0) }) : (res.error ?? tr('No answer'))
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
        label={tr('Server address')}
        desc={tr('Computer running AutoSermon')}
        value={url}
        placeholder="192.168.1.20:9876"
        onDraft={(text) => {
          typed.current = text
        }}
        onCommit={(remoteUrl) => void patchSettings({ transcription: { remoteUrl } })}
        right={
          <Button onClick={() => void test()} disabled={busy}>
            {busy ? <Spinner /> : null}
            {tr('Test')}
          </Button>
        }
      />
      {result ? (
        <StatusRow
          label={tr('Connection')}
          desc={result.text}
          status={result.ok ? tr('Reachable') : tr('Unreachable')}
          tone={result.ok ? 'ok' : 'bad'}
        />
      ) : null}
    </>
  )
}

/* ---------------------------------------------------------- microphone */

const MicrophoneCard: React.FC<{ settings: Settings }> = ({ settings }) => {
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
      push('error', tr('Could not open the microphone. {reason}', { reason: err instanceof Error ? err.message : String(err) }))
    }
  }

  const t = settings.transcription

  const found = [
    { value: 'default', label: tr('Default system microphone') },
    ...devices
      .filter((d) => d.deviceId && d.deviceId !== 'default')
      .map((d) => ({ value: d.deviceId, label: d.label || tr('Microphone {id}', { id: d.deviceId.slice(0, 6) }) }))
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
  const options = missing ? [...found, { value: t.microphoneId, label: tr('Not connected') }] : found

  return (
    <Card title={tr('Microphone')}>
      <AccessRow kind="microphone" onGranted={() => void enumerate()} />
      <SelectRow
        label={tr('Microphone')}
        desc={needsPermission ? tr('Press Test to show device names') : undefined}
        value={options.some((o) => o.value === t.microphoneId) ? t.microphoneId : 'default'}
        options={options}
        onChange={(microphoneId) => void patchSettings({ transcription: { microphoneId } })}
      />
      <SwitchRow
        label={tr('Noise reduction')}
        desc={tr('Leave off for choirs')}
        checked={t.noiseReduction}
        onChange={(noiseReduction) => void patchSettings({ transcription: { noiseReduction } })}
      />
      <Row label={tr('Input level')}>
        <span className={c.controls}>
          <span className={c.meter} aria-hidden>
            <span className={c.meterFill} style={{ width: `${Math.round(level * 100)}%` }} />
          </span>
          <Button onClick={() => (testing ? stopTest() : void startTest(t.microphoneId))}>
            {testing ? tr('Stop test') : tr('Test')}
          </Button>
        </span>
      </Row>
    </Card>
  )
}

/* ------------------------------------------------- requests and history */

/** How long transcripts can be kept, in days; 0 keeps none. */
const KEEP: Array<{ days: number; label: string }> = [
  { days: 0, get label() { return tr('Never') } },
  { days: 7, get label() { return tr('7 days') } },
  { days: 30, get label() { return tr('30 days') } },
  { days: 90, get label() { return tr('90 days') } },
  { days: 365, get label() { return tr('1 year') } },
  { days: 3650, get label() { return tr('10 years') } }
]

const DAY_MS = 86_400_000

const OptionsCard: React.FC<{ settings: Settings }> = ({ settings }) => {
  const patchSettings = useStore((s) => s.patchSettings)
  const [losing, setLosing] = useState<{ days: number; count: number } | null>(null)
  const { push } = useToast()
  const t = settings.transcription
  const r = settings.voice.requests
  const said = spokenExamples(sermonLanguage(settings))

  const kept = t.keepHistory ? t.historyDays : 0
  // A number of days set before this was a list, or by the assistant, stays on it.
  const options = KEEP.some((o) => o.days === kept)
    ? KEEP
    : [...KEEP, { days: kept, label: trn(kept, '{n} day', '{n} days') }].sort((a, b) => a.days - b.days)

  const keep = (days: number): Promise<void> =>
    patchSettings({ transcription: days > 0 ? { keepHistory: true, historyDays: days } : { keepHistory: false } })

  /*
   * A shorter time deletes what is older at once, and Never deletes them all,
   * so it asks first when there is something to lose.
   */
  const choose = async (days: number): Promise<void> => {
    if (days === kept) return
    if (days < kept) {
      let count = 0
      try {
        const cutoff = days > 0 ? Date.now() - days * DAY_MS : Infinity
        count = (await window.autosermon['transcribe:sessions']()).filter((s) => s.startedAt < cutoff).length
      } catch (err) {
        push('error', tr('Could not read the saved transcripts. {reason}', { reason: err instanceof Error ? err.message : String(err) }))
        return
      }
      if (count > 0) {
        setLosing({ days, count })
        return
      }
    }
    await keep(days)
  }

  return (
    <>
      <Card title={tr('Options')}>
        {/*
         * Suggest is the default because fifteen recorded
         * services show what the room asks for but never what the operator did
         * about it, so a church watches the rail before it lets the app act.
         */}
        <SegRow
          label={tr('Requests from the room')}
          desc={tr('Such as “{first}” or “{second}”', { first: said.asksSlide, second: said.asksPassage })}
          value={r.mode}
          options={[
            { value: 'off', label: tr('Ignore') },
            { value: 'suggest', label: tr('Suggest'), title: tr('Suggest changes beside the transcript') },
            { value: 'act', label: tr('Act'), title: tr('Make the change') }
          ]}
          onChange={(mode) => void patchSettings({ voice: { requests: { mode } } })}
        />
        <SelectRow
          label={tr('Keep transcripts')}
          value={String(kept)}
          options={options.map((o) => ({ value: String(o.days), label: o.label }))}
          onChange={(days) => void choose(Number(days))}
        />
      </Card>
      <ConfirmDialog
        open={losing !== null}
        title={losing ? trn(losing.count, 'Delete {n} saved transcript?', 'Delete {n} saved transcripts?') : ''}
        danger
        confirmLabel={tr('Delete')}
        onConfirm={() => {
          if (losing) void keep(losing.days)
        }}
        onClose={() => setLosing(null)}
      />
    </>
  )
}

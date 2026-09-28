/**
 * Transcription.
 *
 * Four listening modes. Browser is the default because it needs no key and no
 * download; Cloud needs a provider key (written straight into the encrypted
 * store and never read back); Local needs a model on disk; Remote needs a URL
 * that we actually probe before claiming it works.
 */
import React, { useCallback, useEffect, useRef, useState } from 'react'
import type { AiProviderId, Settings, TranscriptionMode } from '@shared/types'
import type { LocalEngineInfo } from '@shared/ipc'
import { useStore } from '@/store'
import { effectivePlan } from '@shared/entitlements'
import { Badge, Button, Card, Empty, Row, Spinner, useToast, Textarea } from '@/components/ui'
import { bytes } from '@/lib/format'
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

const CLOUD_PROVIDERS: Array<{ value: CloudProvider; label: string }> = [
  { value: 'autosermon', label: 'AutoSermon Cloud' },
  { value: 'deepgram', label: 'Deepgram' },
  { value: 'openai', label: 'OpenAI' },
  { value: 'groq', label: 'Groq' },
  { value: 'assemblyai', label: 'AssemblyAI' },
  { value: 'gemini', label: 'Google Gemini' }
]

/** Which encrypted key slot a cloud transcriber shares. */
const KEY_SLOT: Partial<Record<CloudProvider, AiProviderId>> = {
  autosermon: 'cloud',
  openai: 'openai',
  groq: 'groq',
  gemini: 'gemini'
}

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
            { value: 'cloud' as TranscriptionMode, label: 'Cloud', title: 'Send audio to a cloud speech provider' },
            { value: 'local' as TranscriptionMode, label: 'Local', title: 'Run a Whisper model on this computer' },
            { value: 'remote' as TranscriptionMode, label: 'Remote', title: 'Use a transcription server on your network' }
          ]}
          onChange={(mode) => void patchSettings({ transcription: { mode } })}
        />
        {running === 'listening' || running === 'starting' ? (
          <NoteRow tone="warn">Transcription is running. The new mode takes effect on the next session.</NoteRow>
        ) : null}

        {t.mode === 'cloud' ? <CloudSection provider={t.cloudProvider} settings={settings} /> : null}
        {t.mode === 'local' ? <LocalSection current={t.localModel} /> : null}
        {t.mode === 'remote' ? <RemoteSection url={t.remoteUrl} /> : null}

        <SelectRow
          label="Recognition language"
          desc="Used by every mode that supports a language hint."
          value={t.language}
          options={LANGUAGES}
          onChange={(language) => void patchSettings({ transcription: { language } })}
        />
        <ActionRow
          label="Model providers"
          desc="API keys for AI search, notes and slide generation."
          button="Open AI providers"
          title="Go to the AI providers page"
          onClick={() => setSettingsPage('ai')}
        />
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
        desc="Where the audio is transcribed."
        value={provider}
        options={CLOUD_PROVIDERS}
        onChange={(next) => void patchSettings({ transcription: { cloudProvider: next as CloudProvider } })}
      />
      {provider === 'autosermon' ? (
        /*
         * Read from the account service, not from settings.
         *
         * settings.account.signedIn is a shadow copy that nothing ever wrote,
         * so this row said "Disconnected" to an operator who was signed in and
         * paying. The live state is the one the gateway answers with.
         */
        <StatusRow
          label="AutoSermon Cloud"
          desc={
            account.signedIn
              ? `Signed in as ${account.email ?? 'your account'} on the ${plan.name} plan.`
              : 'Sign in to transcribe with your subscription.'
          }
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
          desc="Stored encrypted on this computer and never shown again."
          provider={slot}
          hasKey={settings.ai.providers[slot]?.hasKey ?? false}
          placeholder={provider === 'openai' ? 'sk-…' : 'Paste an API key'}
        />
      ) : (
        <NoteRow
          tone="warn"
          right={
            <Button
              size="sm"
              onClick={() => void patchSettings({ transcription: { cloudProvider: 'openai' } })}
              title="Switch to a provider this build can store a key for"
            >
              Use OpenAI instead
            </Button>
          }
        >
          AutoSermon cannot store a {label} key in this build — the encrypted key store covers AutoSermon Cloud,
          OpenAI, Anthropic, Gemini, Groq and Ollama. Pick one of those, or run a Local model.
        </NoteRow>
      )}
      {provider === 'autosermon' && !account.signedIn ? (
        <NoteRow>
          AutoSermon Cloud transcribes against your subscription, so it needs an account. Local mode runs on
          this computer with no account and no allowance.
        </NoteRow>
      ) : null}
    </>
  )
}

/**
 * What a measured speed means for a live service.
 *
 * `ratio` is audio seconds handled per second of wall clock. The driver works
 * in three second windows, so anything under 1 falls behind and starts
 * dropping audio; near 1 keeps up until the machine is busy with anything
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

const LocalSection: React.FC<{ current: string }> = ({ current }) => {
  const patchSettings = useStore((s) => s.patchSettings)
  const settings = useStore((s) => s.settings)
  const speeds = settings?.transcription.modelSpeed ?? {}
  const [timing, setTiming] = useState<string | null>(null)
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
            `${speedVerdict(res.ratio).text}. ${Math.round(res.ms ?? 0)} ms for ${res.seconds ?? 3} seconds of audio.`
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

  const load = useCallback(async () => {
    try {
      const [list, found, installable, graphics] = await Promise.all([
        window.autosermon['transcribe:localModels'](),
        window.autosermon['transcribe:localEngine'](),
        window.autosermon['transcribe:engineInstallable'](),
        window.autosermon['transcribe:gpu']().catch(() => null)
      ])
      setModels(list)
      setEngine(found)
      setCanInstallEngine(installable)
      setGpu(graphics)
      setError(null)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
      setModels([])
    }
  }, [])

  /** Downloads a build for this platform, where the project publishes one. */
  const getEngine = useCallback(async () => {
    setGettingEngine(true)
    try {
      const res = await window.autosermon['transcribe:installLocalEngine']()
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

  useEffect(() => {
    void load()
  }, [load])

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

  if (models.length === 0) {
    return (
      <div style={{ padding: '8px 20px 16px' }}>
        <Empty dashed>
          No local models are available for this platform yet.
          <Button size="sm" onClick={() => void load()} title="Look again">
            Check again
          </Button>
        </Empty>
      </div>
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
  const engineRow = (
    <div className={c.listRow}>
      <span className={c.listMain}>
        <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          {/* Named for what it runs: NVIDIA's pair brings its own and never uses it. */}
          Whisper engine
          {engine?.path ? (
            /*
             * What it is actually running on, asked of the engine rather than
             * inferred from the hardware: a machine with a perfectly good
             * graphics chip may still be transcribing on its cores, because a
             * backend that fails to load says nothing at all.
             */
            engine.backend !== 'cpu' ? (
              <Badge
                color="var(--accent)"
                title={`Running on the graphics chip through ${engine.backend === 'cuda' ? 'CUDA' : engine.backend === 'vulkan' ? 'Vulkan' : 'Metal'} — the largest model is usable here`}
              >
                Ready · graphics card
              </Badge>
            ) : engine.resident ? (
              <Badge title="The engine stays loaded, so a window costs about a quarter as much">
                Ready · fast
              </Badge>
            ) : (
              <Badge
                color="var(--warn)"
                title="Reinstall the engine to get the resident server, which is about four times faster"
              >
                Ready · slow
              </Badge>
            )
          ) : ownEngine(current) ? (
            <Badge title="Only the whisper models run on it">For Base and Small</Badge>
          ) : (
            <Badge color="var(--warn)" title="Local transcription cannot start without it">
              Needed
            </Badge>
          )}
        </span>
        <span className={c.listSub}>
          {engine?.path
            ? engine.source === 'chosen'
              ? engine.path
              : engine.source === 'env'
                ? `${engine.path} · from AUTOSERMON_WHISPER_BIN`
                : engine.source === 'installed'
                  ? `${engine.path} · downloaded from the whisper.cpp releases`
                  : `${engine.path} · shipped with this build`
            : engine?.missingChosen
              ? 'The program you chose is no longer there. Locate it again, or clear it.'
              : ownEngine(current)
                ? 'Runs Base and Small, and is downloaded with either of them.'
                : canInstallEngine
                ? 'A whisper.cpp program runs the model. It is downloaded with your first model, or get it now.'
                : 'A whisper.cpp program runs the model, and none is published for this computer. Install one yourself, then locate it.'}
        </span>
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
          <Button
            variant="primary"
            disabled={gettingEngine}
            onClick={() => void getEngine()}
            title="Download a whisper.cpp build for this computer"
          >
            {gettingEngine ? <Spinner /> : null}
            {gettingEngine ? 'Getting…' : gpu?.accelerable ? 'Get engine · graphics card' : 'Get engine'}
          </Button>
        )}
        {engine?.source === 'chosen' && (
          <Button
            variant="ghost"
            title="Forget this program and look next to the models again"
            onClick={() => void window.autosermon['transcribe:clearLocalEngine']().then(setEngine)}
          >
            Clear
          </Button>
        )}
        <Button
          disabled={locating}
          onClick={() => void locate()}
          title="Choose a whisper.cpp program on this computer"
        >
          {locating ? <Spinner /> : null}
          {engine?.path ? 'Change engine' : 'Locate engine'}
        </Button>
      </span>
    </div>
  )

  return (
    <>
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
              <Badge title="How accurate this model is, on any computer">{m.tag}</Badge>
              {m.recommended ? (
                <Badge
                  color="var(--accent)"
                  title={
                    speeds[m.id]
                      ? `Measured at ${speeds[m.id].ratio.toFixed(1)}× real time on this computer`
                      : "Fits this computer's memory and cores"
                  }
                >
                  Recommended
                </Badge>
              ) : null}
              {m.id === current && m.installed && (engine?.path || ownEngine(m.id)) ? (
                <Badge title="Used for local transcription">In use</Badge>
              ) : null}
            </span>
            <span className={c.listSub}>
              {bytes(m.size)} · {m.installed ? 'Installed' : 'Not installed'}
              {/*
                NVIDIA's pair brings its own library, so it needs no
                whisper.cpp — and it does not use the graphics chip, so it runs
                on the processor whatever the machine has. Both facts change
                what an operator should expect, so both are on the row rather
                than in a help page.
              */}
              {ownEngine(m.id) ? ' · brings its own engine, runs on the processor' : null}
              {m.installed && speeds[m.id] ? (
                <>
                  {' · '}
                  <span style={{ color: toneColour(speedVerdict(speeds[m.id].ratio).tone) }}>
                    {speedVerdict(speeds[m.id].ratio).text}
                  </span>
                </>
              ) : null}
            </span>
          </span>
          {/* The speed check drives whisper's own engine, so it cannot time the others. */}
          {m.installed && !speeds[m.id] && !ownEngine(m.id) ? (
            <Button
              disabled={timing !== null || !engine?.path}
              onClick={() => void measure(m.id)}
              title={
                engine?.path
                  ? 'Time this model on this computer'
                  : 'The speech engine has to be installed first'
              }
            >
              {timing === m.id ? <Spinner /> : null}
              {timing === m.id ? 'Timing…' : 'Check speed'}
            </Button>
          ) : null}
          {m.installed ? (
            <Button
              variant={m.id === current ? 'ghost' : 'default'}
              disabled={m.id === current}
              onClick={() => void patchSettings({ transcription: { localModel: m.id } })}
              title="Use this model for local transcription"
            >
              {m.id === current ? 'Selected' : 'Use'}
            </Button>
          ) : (
            <Button
              onClick={() => void install(m.id)}
              disabled={installing !== null}
              title={`Download ${m.name} (${bytes(m.size)})`}
            >
              {installing === m.id ? <Spinner /> : null}
              {installing === m.id ? 'Installing…' : 'Install'}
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
            <Button size="sm" disabled={installing !== null} onClick={() => void install(current)}>
              Update engine
            </Button>
          }
        >
          This engine reloads the model for every window, which is about four times slower than it needs
          to be. Updating it lets words appear while somebody is still speaking.
        </NoteRow>
      ) : null}
      {engine?.path ? (
        <NoteRow>Local models run entirely on this computer. Nothing leaves the building.</NoteRow>
      ) : ownEngine(current) ? (
        /*
         * NVIDIA's pair carries its own engine, so the whisper warning below is
         * not true of it: it would tell an operator their working setup is
         * about to fall back to Cloud.
         */
        <NoteRow>
          NVIDIA's models bring their own engine, so whisper.cpp is not needed. Local models run entirely on this
          computer.
        </NoteRow>
      ) : (
        <NoteRow tone="warn">
          {canInstallEngine
            ? 'A model on its own cannot transcribe. Installing a model gets the engine too — until then, starting Local falls back to Cloud.'
            : /*
               * Said plainly because it is true: the whisper.cpp project
               * publishes no command-line build for macOS, only a library.
               * Claiming otherwise would send an operator looking for a
               * download that does not exist.
               */
              'A model on its own cannot transcribe, and whisper.cpp publishes no ready-made program for this computer. On a Mac, “brew install whisper-cpp” provides one; then use Locate engine. Until then, starting Local falls back to Cloud.'}
        </NoteRow>
      )}
    </>
  )
}

const RemoteSection: React.FC<{ url: string }> = ({ url }) => {
  const patchSettings = useStore((s) => s.patchSettings)
  const { push } = useToast()
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null)
  const [busy, setBusy] = useState(false)

  const test = async (): Promise<void> => {
    if (!url.trim()) {
      push('warn', 'Enter a server URL first.')
      return
    }
    setBusy(true)
    setResult(null)
    const started = performance.now()
    const controller = new AbortController()
    const timer = window.setTimeout(() => controller.abort(), 5000)
    try {
      const res = await fetch(url, { method: 'GET', signal: controller.signal, mode: 'cors' })
      const ms = Math.round(performance.now() - started)
      setResult({ ok: res.ok, text: res.ok ? `Responded in ${ms} ms (HTTP ${res.status})` : `HTTP ${res.status}` })
    } catch (err) {
      setResult({
        ok: false,
        text: controller.signal.aborted ? 'No response within 5 seconds' : err instanceof Error ? err.message : String(err)
      })
    } finally {
      window.clearTimeout(timer)
      setBusy(false)
    }
  }

  return (
    <>
      <TextRow
        label="Server URL"
        desc="A transcription server on your network, for example http://10.0.0.20:8080/asr"
        value={url}
        type="url"
        placeholder="http://10.0.0.20:8080/asr"
        onCommit={(remoteUrl) => void patchSettings({ transcription: { remoteUrl } })}
        right={
          <Button onClick={() => void test()} disabled={busy} title="Send a request to this URL">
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

/**
 * Taking the band out of the feed while the room sings.
 *
 * Installed on demand, like the NVIDIA models: a graphics-card runtime and a
 * model, 134 MB on disk. Only the NVIDIA engine reads from the voices.
 */
const VoiceSeparationRow: React.FC<{ checked: boolean; nvidia: boolean; onChange: (on: boolean) => void }> = ({
  checked,
  nvidia,
  onChange
}) => {
  const { push } = useToast()
  const [status, setStatus] = useState<{ supported: boolean; installed: boolean } | null>(null)
  const [busy, setBusy] = useState(false)
  const refresh = useCallback(async () => setStatus(await window.autosermon['transcribe:separationStatus']()), [])
  useEffect(() => {
    void refresh()
  }, [refresh])
  const desc =
    'While the room sings, takes the band out of the feed on the graphics card, so the lyrics that settle are read from the voices alone. Speech is left as it is.'
  if (status && !status.supported) {
    return <SwitchRow label="Separate voices while singing" desc="Needs Windows on a 64-bit processor." checked={false} disabled onChange={() => undefined} />
  }
  if (status && !status.installed) {
    return (
      <ActionRow
        label="Separate voices while singing"
        desc={`${desc} Installs a graphics-card runtime and a model, 134 MB.`}
        button="Install"
        busy={busy}
        onClick={() => {
          setBusy(true)
          void window.autosermon['transcribe:installSeparation']()
            .then(async (res) => {
              if (!res.ok) push('error', res.error ?? 'The voice separator could not be installed.')
              await refresh()
            })
            .finally(() => setBusy(false))
        }}
      />
    )
  }
  return (
    <SwitchRow
      label="Separate voices while singing"
      desc={nvidia ? desc : `${desc} Only the NVIDIA speech engine uses it.`}
      checked={checked}
      disabled={!status}
      onChange={onChange}
    />
  )
}

const MicrophoneTab: React.FC = () => {
  const settings = useSettings()
  const patchSettings = useStore((s) => s.patchSettings)
  const { push } = useToast()
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([])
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

  const options = [
    { value: 'default', label: 'Default system microphone' },
    ...devices
      .filter((d) => d.deviceId && d.deviceId !== 'default')
      .map((d) => ({ value: d.deviceId, label: d.label || `Microphone ${d.deviceId.slice(0, 6)}` }))
  ]

  return (
    <Stack>
      <Card title="Input">
        <SelectRow
          label="Microphone"
          desc={needsPermission ? 'Allow microphone access to see device names.' : `${devices.length} input device${devices.length === 1 ? '' : 's'} found`}
          value={options.some((o) => o.value === t.microphoneId) ? t.microphoneId : 'default'}
          options={options}
          onChange={(microphoneId) => void patchSettings({ transcription: { microphoneId } })}
        />
        <SwitchRow
          label="Noise reduction"
          desc="Filters steady background noise out of the microphone. Leave it off for a choir: it treats a held note as noise."
          checked={t.noiseReduction}
          onChange={(noiseReduction) => void patchSettings({ transcription: { noiseReduction } })}
        />
        <VoiceSeparationRow
          checked={t.separateVoices}
          nvidia={t.localModel.startsWith('nvidia')}
          onChange={(separateVoices) => void patchSettings({ transcription: { separateVoices } })}
        />
        <SegRow
          label="Sample rate"
          value={String(t.sampleRate)}
          options={[
            { value: '16000', label: '16 kHz', title: 'Smallest bandwidth; fine for speech models' },
            { value: '44100', label: '44.1 kHz' },
            { value: '48000', label: '48 kHz', title: 'Matches most USB interfaces' }
          ]}
          onChange={(v) => void patchSettings({ transcription: { sampleRate: Number(v) as 16000 | 44100 | 48000 } })}
        />
        <Row label="Input level" desc="Opens the selected microphone and shows the live signal.">
          <span className={c.controls}>
            <span className={c.meter} aria-hidden>
              <span className={c.meterFill} style={{ width: `${Math.round(level * 100)}%` }} />
            </span>
            <Button
              onClick={() => (testing ? stopTest() : void startTest(t.microphoneId))}
              title={testing ? 'Stop the microphone test' : 'Start a microphone test'}
            >
              {testing ? 'Stop test' : 'Test'}
            </Button>
          </span>
        </Row>
        {needsPermission ? (
          <NoteRow tone="warn">
            Device names are hidden until microphone access is granted. Run the test once to grant it.
          </NoteRow>
        ) : null}
      </Card>
    </Stack>
  )
}

/* -------------------------------------------------------- advanced tab */

const AdvancedTab: React.FC = () => {
  const settings = useSettings()
  const patchSettings = useStore((s) => s.patchSettings)
  const setOverlay = useStore((s) => s.setOverlay)
  if (!settings) return <PageBusy />
  const t = settings.transcription

  const r = settings.voice.requests
  const patchRequests = (next: Partial<typeof r>): void => void patchSettings({ voice: { requests: next } })

  return (
    <Stack>
      {/*
       * Suggest is the default, and the copy says why: fifteen recorded
       * services show what the room asks for but never what the operator did
       * about it, so a church watches the rail before it lets the app act.
       */}
      <Card title="Requests from the room">
        <SegRow
          label="When someone asks the desk for something"
          desc="“Media, can you give us Zechariah 4:7”, “next verse please”, “bring it back”. Heard from settled words only, so a verse the preacher simply cites still goes up in under a second either way."
          value={r.mode}
          options={[
            { value: 'off', label: 'Ignore', title: 'Never listen for requests' },
            { value: 'suggest', label: 'Suggest', title: 'Write what it would do on the transcript rail, and change nothing' },
            { value: 'act', label: 'Act', title: 'Carry them out, with an undo for a minute afterwards' }
          ]}
          onChange={(mode) => patchRequests({ mode: mode as typeof r.mode })}
        />
        <SwitchRow
          label="Scripture"
          desc="Show a passage asked for, move inside it, put back what was replaced."
          checked={r.scripture}
          disabled={r.mode === 'off'}
          onChange={(scripture) => patchRequests({ scripture })}
        />
        <SwitchRow
          label="Slides"
          desc="“Next slide please” moves inside the deck that is live. It never loads another item."
          checked={r.deck}
          disabled={r.mode === 'off'}
          onChange={(deck) => patchRequests({ deck })}
        />
        <SwitchRow
          label="Translations"
          desc="“In the Amplified” re-reads the verse that is up. A version that is not installed is reported, not guessed at."
          checked={r.translation}
          disabled={r.mode === 'off'}
          onChange={(translation) => patchRequests({ translation })}
        />
        <SwitchRow
          label="Keep a verse up when asked"
          desc="“Leave it up”, and while the passage is still being read aloud, extends the clear time instead of letting it time out."
          checked={r.holdTimer}
          disabled={r.mode === 'off'}
          onChange={(holdTimer) => patchRequests({ holdTimer })}
        />
        <NumberRow
          label="Times one verse may be held"
          desc="Each hold adds another clear time. Three at two minutes is six minutes, and then it clears."
          value={r.holdRenewals}
          min={1}
          max={10}
          disabled={r.mode === 'off' || !r.holdTimer}
          onCommit={(holdRenewals) => patchRequests({ holdRenewals })}
        />
        <SwitchRow
          label="Clear the screen when asked"
          desc="Off by design: nobody asked for it in fifteen recorded services, and a blank screen is the one mistake a whole congregation sees."
          checked={r.takeDown}
          disabled={r.mode === 'off'}
          onChange={(takeDown) => patchRequests({ takeDown })}
        />
        <SwitchRow
          label="Follow a reader who says a bare verse number"
          desc="Off by design: “Verse 7.” is an instruction in one service and preaching in another. On, it may only step inside the passage already up."
          checked={r.followReader}
          disabled={r.mode === 'off' || !r.scripture}
          onChange={(followReader) => patchRequests({ followReader })}
        />
      </Card>
      <Card title="Advanced">
        <SwitchRow
          label="Keep sermon history"
          desc={`Store transcripts locally for ${t.historyDays} days`}
          checked={t.keepHistory}
          onChange={(keepHistory) => void patchSettings({ transcription: { keepHistory } })}
        />
        <NumberRow
          label="Retention"
          desc="Days a transcript is kept before it is deleted."
          value={t.historyDays}
          min={1}
          max={3650}
          disabled={!t.keepHistory}
          onCommit={(historyDays) => void patchSettings({ transcription: { historyDays } })}
          right={<span style={{ fontSize: 12, color: 'var(--fg-subtle)' }}>days</span>}
        />
        <NumberRow
          label="Silence timeout"
          desc="Seconds before a paragraph break"
          value={t.silenceTimeout}
          min={1}
          max={120}
          onCommit={(silenceTimeout) => void patchSettings({ transcription: { silenceTimeout } })}
          right={<span style={{ fontSize: 12, color: 'var(--fg-subtle)' }}>seconds</span>}
        />
        <SwitchRow
          label="Punctuation"
          desc="Ask the provider for punctuation and capitalisation where it supports it."
          checked={t.punctuation}
          onChange={(punctuation) => void patchSettings({ transcription: { punctuation } })}
        />
        <ActionRow
          label="Transcript history"
          desc="Browse, export and delete past sessions."
          button="Open transcript history"
          title="Open the transcript history"
          onClick={() => setOverlay({ transcriptHistoryOpen: true })}
        />
      </Card>
    </Stack>
  )
}

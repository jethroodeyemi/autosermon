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
import { useStore } from '@/store'
import { effectivePlan } from '@shared/entitlements'
import { Badge, Button, Card, Empty, Row, Spinner, useToast } from '@/components/ui'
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

type CloudProvider = 'autosermon' | 'deepgram' | 'openai' | 'groq' | 'assemblyai'

const CLOUD_PROVIDERS: Array<{ value: CloudProvider; label: string }> = [
  { value: 'autosermon', label: 'AutoSermon Cloud' },
  { value: 'deepgram', label: 'Deepgram' },
  { value: 'openai', label: 'OpenAI' },
  { value: 'groq', label: 'Groq' },
  { value: 'assemblyai', label: 'AssemblyAI' }
]

/** Which encrypted key slot a cloud transcriber shares. */
const KEY_SLOT: Partial<Record<CloudProvider, AiProviderId>> = {
  autosermon: 'cloud',
  openai: 'openai',
  groq: 'groq'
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
  size: number
  installed: boolean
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

const LocalSection: React.FC<{ current: string }> = ({ current }) => {
  const patchSettings = useStore((s) => s.patchSettings)
  const { push } = useToast()
  const [models, setModels] = useState<LocalModel[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [installing, setInstalling] = useState<string | null>(null)

  const load = useCallback(async () => {
    try {
      setModels(await window.autosermon['transcribe:localModels']())
      setError(null)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
      setModels([])
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const install = async (id: string): Promise<void> => {
    setInstalling(id)
    try {
      const res = await window.autosermon['transcribe:installLocalModel'](id)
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

  return (
    <>
      {models.map((m) => (
        <div key={m.id} className={c.listRow}>
          <span className={c.listMain}>
            <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              {m.name}
              {m.id === current && m.installed ? <Badge title="Used for local transcription">In use</Badge> : null}
            </span>
            <span className={c.listSub}>
              {bytes(m.size)} · {m.installed ? 'Installed' : 'Not installed'}
            </span>
          </span>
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
      <NoteRow>Local models run entirely on this computer. Nothing leaves the building.</NoteRow>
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
      const source = ctx.createMediaStreamSource(stream)
      const analyser = ctx.createAnalyser()
      analyser.fftSize = 1024
      source.connect(analyser)
      const buffer = new Uint8Array(analyser.frequencyBinCount)
      const tick = (): void => {
        analyser.getByteTimeDomainData(buffer)
        let sum = 0
        for (const v of buffer) sum += (v - 128) ** 2
        setLevel(Math.min(1, Math.sqrt(sum / buffer.length) / 48))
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
          desc="Applies the browser echo and noise suppression filters to the captured audio."
          checked={t.noiseReduction}
          onChange={(noiseReduction) => void patchSettings({ transcription: { noiseReduction } })}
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

  return (
    <Stack>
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

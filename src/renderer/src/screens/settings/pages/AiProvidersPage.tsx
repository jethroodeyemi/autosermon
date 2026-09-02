/**
 * AI providers.
 *
 * One card per provider. Keys are written straight into the encrypted store and
 * never read back; Test really calls the provider and reports the round trip;
 * the model list is whatever the provider actually returned.
 */
import React, { useEffect, useState } from 'react'
import type { AiModelInfo, AiProviderId, Settings } from '@shared/types'
import type { DeepPartial } from '@shared/ipc'
import { useStore } from '@/store'
import { Badge, Button, Card, Dot, Row, Spinner, useToast } from '@/components/ui'
import {
  ActionRow,
  NoteRow,
  PageBusy,
  PageHead,
  SecretRow,
  SelectRow,
  Stack,
  StatusRow,
  SwitchRow,
  TextRow,
  useSettings,
  type StatusTone
} from '../SettingsScreen'
import c from '../settings.module.css'

type ProvidersPatch = NonNullable<NonNullable<DeepPartial<Settings>['ai']>['providers']>

interface ProviderMeta {
  id: AiProviderId
  name: string
  blurb: string
  placeholder: string
  keyUrl?: string
}

const PROVIDERS: ProviderMeta[] = [
  {
    id: 'cloud',
    name: 'AutoSermon Cloud',
    blurb: 'Managed models billed with your AutoSermon plan.',
    placeholder: 'Organisation key (optional)'
  },
  { id: 'openai', name: 'OpenAI', blurb: 'GPT models for search, notes and slide generation.', placeholder: 'sk-…', keyUrl: 'https://platform.openai.com/api-keys' },
  { id: 'anthropic', name: 'Anthropic', blurb: 'Claude models — strong at long sermon transcripts.', placeholder: 'sk-ant-…', keyUrl: 'https://console.anthropic.com/settings/keys' },
  { id: 'gemini', name: 'Gemini', blurb: 'Google models with a generous free tier.', placeholder: 'AIza…', keyUrl: 'https://aistudio.google.com/app/apikey' },
  { id: 'groq', name: 'Groq', blurb: 'Very fast inference — good for live paraphrase detection.', placeholder: 'gsk_…', keyUrl: 'https://console.groq.com/keys' },
  { id: 'ollama', name: 'Ollama', blurb: 'Models running on this machine or another computer on your network.', placeholder: 'http://127.0.0.1:11434' }
]

interface TestResult {
  ok: boolean
  text: string
}

export const AiProvidersPage: React.FC = () => {
  const settings = useSettings()
  const providers = useStore((s) => s.aiProviders)
  const refreshProviders = useStore((s) => s.refreshProviders)
  const patchSettings = useStore((s) => s.patchSettings)
  const [results, setResults] = useState<Partial<Record<AiProviderId, TestResult>>>({})
  const [models, setModels] = useState<Partial<Record<AiProviderId, AiModelInfo[]>>>({})
  const [busy, setBusy] = useState<AiProviderId | null>(null)
  const [refreshing, setRefreshing] = useState(false)
  const { push } = useToast()

  useEffect(() => {
    void refreshProviders()
  }, [refreshProviders])

  if (!settings) return <PageBusy />

  const info = (id: AiProviderId): { configured: boolean; models: AiModelInfo[]; error?: string } => {
    const live = providers.find((p) => p.id === id)
    return {
      configured: live?.configured ?? settings.ai.providers[id]?.hasKey ?? false,
      models: models[id] ?? live?.models ?? [],
      error: live?.error
    }
  }

  const patchProvider = (id: AiProviderId, cfg: { baseUrl?: string; defaultModel?: string }): void => {
    const next: ProvidersPatch = {}
    next[id] = cfg
    void patchSettings({ ai: { providers: next } })
  }

  const test = async (id: AiProviderId): Promise<void> => {
    setBusy(id)
    const started = performance.now()
    try {
      const res = await window.autosermon['ai:testProvider'](id)
      const ms = Math.round(performance.now() - started)
      setResults((r) => ({
        ...r,
        [id]: {
          ok: res.ok,
          text: res.ok
            ? `Responded in ${ms} ms · ${res.models} model${res.models === 1 ? '' : 's'}`
            : res.error ?? 'The provider did not accept the request.'
        }
      }))
      if (res.ok) push('success', `${PROVIDERS.find((p) => p.id === id)?.name ?? id} is reachable.`)
    } catch (err) {
      setResults((r) => ({ ...r, [id]: { ok: false, text: err instanceof Error ? err.message : String(err) } }))
    } finally {
      setBusy(null)
      await refreshProviders()
    }
  }

  const loadModels = async (id: AiProviderId): Promise<void> => {
    setBusy(id)
    try {
      const res = await window.autosermon['ai:models'](id)
      setModels((m) => ({ ...m, [id]: res.models }))
      if (res.models.length === 0) push('warn', `${res.name} returned no models.`)
    } catch (err) {
      setResults((r) => ({ ...r, [id]: { ok: false, text: err instanceof Error ? err.message : String(err) } }))
    } finally {
      setBusy(null)
    }
  }

  const makeDefault = (id: AiProviderId): void => {
    const model = settings.ai.providers[id]?.defaultModel ?? info(id).models[0]?.id ?? ''
    void patchSettings({ ai: { defaultProvider: id, defaultModel: model } })
    push('success', `${PROVIDERS.find((p) => p.id === id)?.name ?? id} is now the default provider.`)
  }

  const defaultModels = info(settings.ai.defaultProvider).models

  return (
    <>
      <PageHead
        id="ai"
        actions={
          <Button
            disabled={refreshing}
            title="Read the provider status again"
            onClick={() => {
              setRefreshing(true)
              void refreshProviders().finally(() => setRefreshing(false))
            }}
          >
            {refreshing ? <Spinner /> : null}
            Refresh
          </Button>
        }
      />
      <Stack>
        <Card title="Defaults" desc="Used by scripture search, AI notes, slide generation and the assistant.">
          <SelectRow
            label="Default provider"
            value={settings.ai.defaultProvider}
            options={PROVIDERS.map((p) => ({ value: p.id, label: p.name }))}
            onChange={(id) => void patchSettings({ ai: { defaultProvider: id as AiProviderId, defaultModel: '' } })}
          />
          <SelectRow
            label="Default model"
            desc={defaultModels.length === 0 ? 'Test the provider to load its model list.' : undefined}
            value={settings.ai.defaultModel}
            options={[
              { value: '', label: defaultModels.length === 0 ? 'Provider default' : 'Provider default (recommended)' },
              ...defaultModels.map((m) => ({ value: m.id, label: m.name }))
            ]}
            onChange={(defaultModel) => void patchSettings({ ai: { defaultModel } })}
          />
          <SwitchRow
            label="AI assistant"
            desc="The assistant drawer in the header can run actions on your behalf."
            checked={settings.ai.assistantEnabled}
            onChange={(assistantEnabled) => void patchSettings({ ai: { assistantEnabled } })}
          />
        </Card>

        {PROVIDERS.map((p) => {
          const state = info(p.id)
          const result = results[p.id]
          const isDefault = settings.ai.defaultProvider === p.id
          const cfg = settings.ai.providers[p.id]
          const tone: StatusTone = result ? (result.ok ? 'ok' : 'bad') : state.configured ? 'warn' : 'idle'
          const status = result ? (result.ok ? 'Connected' : 'Failed') : state.configured ? 'Configured' : 'Not configured'

          return (
            <Card
              key={p.id}
              title={
                <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <Dot color={tone === 'ok' ? 'var(--success)' : tone === 'bad' ? 'var(--danger)' : state.configured ? 'var(--warning)' : 'var(--fg-ghost)'} />
                  {p.name}
                  {isDefault ? <Badge title="Used unless a template overrides it">Default</Badge> : null}
                </span>
              }
              desc={p.blurb}
            >
              {p.id === 'ollama' ? (
                <TextRow
                  label="Base URL"
                  desc="Where the Ollama server is listening."
                  value={cfg?.baseUrl ?? 'http://127.0.0.1:11434'}
                  type="url"
                  placeholder={p.placeholder}
                  onCommit={(baseUrl) => patchProvider('ollama', { baseUrl })}
                />
              ) : (
                <SecretRow
                  label="API key"
                  desc={
                    cfg?.hasKey
                      ? 'Stored encrypted on this computer. Clear it to replace the key.'
                      : p.id === 'cloud'
                        ? 'Optional — AutoSermon Cloud normally uses your account.'
                        : 'Pasted keys are encrypted immediately and never shown again.'
                  }
                  provider={p.id}
                  hasKey={cfg?.hasKey ?? false}
                  placeholder={p.placeholder}
                />
              )}

              <StatusRow
                label="Connection"
                desc={result?.text ?? state.error ?? (state.configured ? 'Not tested yet.' : 'Add a key, then test the connection.')}
                status={status}
                tone={tone}
                button="Test"
                busy={busy === p.id}
                onClick={() => void test(p.id)}
                title={`Send a probe request to ${p.name}`}
              />

              {state.models.length > 0 ? (
                <SelectRow
                  label="Model"
                  desc={`${state.models.length} model${state.models.length === 1 ? '' : 's'} available`}
                  value={cfg?.defaultModel ?? ''}
                  options={[
                    { value: '', label: 'Provider default' },
                    ...state.models.map((m) => ({ value: m.id, label: m.name }))
                  ]}
                  onChange={(defaultModel) => patchProvider(p.id, { defaultModel })}
                />
              ) : (
                <NoteRow
                  tone="warn"
                  right={
                    <Button size="sm" disabled={busy === p.id} onClick={() => void loadModels(p.id)} title="Load the model list">
                      {busy === p.id ? <Spinner /> : null}↻ Retry
                    </Button>
                  }
                >
                  Unable to load {p.name} models. Retry when the backend is ready.
                </NoteRow>
              )}

              <Row
                label="Use for everything"
                desc={isDefault ? 'This provider already runs AI features by default.' : 'Make this the provider used by search, notes and slides.'}
              >
                <span className={c.controls}>
                  {p.keyUrl ? (
                    <Button
                      variant="ghost"
                      onClick={() => void window.autosermon['app:openExternal'](p.keyUrl as string)}
                      title={`Open the ${p.name} key page`}
                    >
                      Get a key
                    </Button>
                  ) : null}
                  <Button variant={isDefault ? 'ghost' : 'default'} disabled={isDefault} onClick={() => makeDefault(p.id)}>
                    {isDefault ? 'Default provider' : 'Make default'}
                  </Button>
                </span>
              </Row>
            </Card>
          )
        })}

        <Card title="Where keys live">
          <NoteRow>
            Keys are encrypted with your operating system keychain. A saved key is never returned to this window, so it
            shows as “Key saved” rather than the key itself.
          </NoteRow>
          <ActionRow
            label="Ollama"
            desc="Runs models locally with no key at all."
            button="Ollama downloads"
            title="Open the Ollama site"
            onClick={() => void window.autosermon['app:openExternal']('https://ollama.com/download')}
          />
        </Card>
      </Stack>
    </>
  )
}

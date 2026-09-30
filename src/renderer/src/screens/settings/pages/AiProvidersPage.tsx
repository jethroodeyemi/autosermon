/**
 * AI providers.
 *
 * One card per provider. Keys are written straight into the encrypted store and
 * never read back; Test really calls the provider and reports the round trip;
 * the model list is whatever the provider actually returned.
 *
 * AutoSermon Cloud has no key: it runs on the signed-in account's AI credits,
 * so its card shows the credits left and a way to sign in instead. A fresh
 * install has no default provider; AI features then use the church's own
 * connected provider first, and Cloud only when there is none (see
 * `pickAiProvider`). While Cloud AI is not live (`CLOUD_AI_LIVE`) its card is
 * a "Coming soon" badge and nothing else.
 */
import React, { useEffect, useState } from 'react'
import type { AiModelInfo, AiProviderId, Settings } from '@shared/types'
import type { DeepPartial } from '@shared/ipc'
import { CLOUD_AI_LIVE, CLOUD_SOON } from '@shared/cloud'
import { useStore } from '@/store'
import { effectiveAiProvider } from '@/hooks/useAiProvider'
import { useAllowance, usePlan } from '@/hooks/useEntitlement'
import { Badge, Button, Card, Dot, Row, Spinner, useToast } from '@/components/ui'
import {
  ActionRow,
  InfoRow,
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
  blurb?: string
  placeholder: string
  keyUrl?: string
}

const PROVIDERS: ProviderMeta[] = [
  { id: 'openai', name: 'OpenAI', placeholder: 'sk-…', keyUrl: 'https://platform.openai.com/api-keys' },
  { id: 'anthropic', name: 'Anthropic', placeholder: 'sk-ant-…', keyUrl: 'https://console.anthropic.com/settings/keys' },
  { id: 'gemini', name: 'Gemini', placeholder: 'AIza…', keyUrl: 'https://aistudio.google.com/app/apikey' },
  { id: 'groq', name: 'Groq', placeholder: 'gsk_…', keyUrl: 'https://console.groq.com/keys' },
  {
    id: 'ollama',
    name: 'Ollama',
    blurb: 'Models on your computer or network',
    placeholder: 'http://127.0.0.1:11434',
    keyUrl: 'https://ollama.com/download'
  },
  {
    id: 'cloud',
    name: 'AutoSermon Cloud',
    blurb: CLOUD_AI_LIVE ? 'Uses your plan’s AI credits, no key needed' : undefined,
    placeholder: ''
  }
]

/**
 * The cards in page order. Live, Cloud comes first: it is the one that needs no
 * key. Until then it sits last, as the one that cannot be chosen.
 */
const CARDS: ProviderMeta[] = CLOUD_AI_LIVE
  ? [...PROVIDERS.filter((p) => p.id === 'cloud'), ...PROVIDERS.filter((p) => p.id !== 'cloud')]
  : PROVIDERS

/** Whether a provider can be picked at all. Cloud cannot until Cloud AI is live. */
const choosable = (id: AiProviderId): boolean => id !== 'cloud' || CLOUD_AI_LIVE

interface TestResult {
  ok: boolean
  text: string
}

export const AiProvidersPage: React.FC = () => {
  const settings = useSettings()
  const providers = useStore((s) => s.aiProviders)
  const refreshProviders = useStore((s) => s.refreshProviders)
  const patchSettings = useStore((s) => s.patchSettings)
  const setSettingsPage = useStore((s) => s.setSettingsPage)
  const account = useStore((s) => s.account)
  const credits = useAllowance('credits')
  const plan = usePlan()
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
      configured: choosable(id) && (live?.configured ?? settings.ai.providers[id]?.hasKey ?? false),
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

  // '' follows the first connected provider, so the model list is that one's.
  const inUse = effectiveAiProvider(providers, settings.ai.defaultProvider)
  const defaultModels = inUse ? info(inUse.id).models : []
  const noneConnected = providers.length > 0 && !inUse

  return (
    <>
      <PageHead
        id="ai"
        actions={
          <Button
            disabled={refreshing}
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
        <Card title="Defaults">
          {noneConnected ? <NoteRow tone="warn">No AI provider connected</NoteRow> : null}
          <SelectRow
            label="Default provider"
            desc={settings.ai.defaultProvider === '' && inUse ? `Using ${inUse.name}` : undefined}
            value={settings.ai.defaultProvider}
            options={[
              { value: '', label: inUse ? 'First connected' : 'None' },
              ...PROVIDERS.map((p) => ({
                value: p.id,
                label: choosable(p.id) ? p.name : `${p.name} (${CLOUD_SOON})`,
                disabled: !choosable(p.id)
              }))
            ]}
            onChange={(id) => void patchSettings({ ai: { defaultProvider: id as AiProviderId | '', defaultModel: '' } })}
          />
          <SelectRow
            label="Default model"
            desc={inUse && defaultModels.length === 0 ? 'Test the provider to load its models' : undefined}
            value={settings.ai.defaultModel}
            disabled={!inUse}
            options={[
              { value: '', label: defaultModels.length === 0 ? 'Provider default' : 'Provider default (recommended)' },
              ...defaultModels.map((m) => ({ value: m.id, label: m.name }))
            ]}
            onChange={(defaultModel) => void patchSettings({ ai: { defaultModel } })}
          />
          <SwitchRow
            label="AI assistant"
            desc="Can run actions on your behalf"
            checked={settings.ai.assistantEnabled}
            onChange={(assistantEnabled) => void patchSettings({ ai: { assistantEnabled } })}
          />
        </Card>

        {CARDS.map((p) => {
          if (!choosable(p.id)) {
            return (
              <Card
                key={p.id}
                title={
                  <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <Dot color="var(--fg-ghost)" />
                    {p.name}
                    <Badge>{CLOUD_SOON}</Badge>
                  </span>
                }
              />
            )
          }

          const state = info(p.id)
          const result = results[p.id]
          const isDefault = settings.ai.defaultProvider === p.id
          const cfg = settings.ai.providers[p.id]
          const tone: StatusTone = result ? (result.ok ? 'ok' : 'bad') : state.configured ? 'warn' : 'idle'
          const status = result ? (result.ok ? 'Connected' : 'Failed') : state.configured ? 'Configured' : 'Not configured'

          const makeDefaultRow = (
            <Row label="Use for everything">
              <span className={c.controls}>
                <Button variant={isDefault ? 'ghost' : 'default'} disabled={isDefault} onClick={() => makeDefault(p.id)}>
                  {isDefault ? 'Default provider' : 'Make default'}
                </Button>
              </span>
            </Row>
          )

          if (p.id === 'cloud') {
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
                {account.signedIn ? (
                  <>
                    <InfoRow
                      label="AI credits"
                      value={
                        <span className="mono" data-testid="cloud-credits">
                          {credits.left.toLocaleString()} of {credits.cap.toLocaleString()} left this {plan.limits.creditPeriod}
                        </span>
                      }
                    />
                    {!account.active ? <NoteRow tone="warn">Subscription inactive</NoteRow> : null}
                    <StatusRow
                      label="Connection"
                      desc={result?.text ?? state.error}
                      status={status}
                      tone={tone}
                      button="Test"
                      busy={busy === p.id}
                      onClick={() => void test(p.id)}
                    />
                  </>
                ) : (
                  <ActionRow label="Account" desc="Not signed in" button="Sign in" onClick={() => setSettingsPage('account')} />
                )}
                {makeDefaultRow}
              </Card>
            )
          }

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
                  value={cfg?.baseUrl ?? 'http://127.0.0.1:11434'}
                  type="url"
                  placeholder={p.placeholder}
                  onCommit={(baseUrl) => patchProvider('ollama', { baseUrl })}
                />
              ) : (
                <SecretRow
                  label="API key"
                  desc={cfg?.hasKey ? undefined : 'Stored encrypted'}
                  provider={p.id}
                  hasKey={cfg?.hasKey ?? false}
                  placeholder={p.placeholder}
                />
              )}

              <StatusRow
                label="Connection"
                desc={result?.text ?? state.error}
                status={status}
                tone={tone}
                button="Test"
                busy={busy === p.id}
                onClick={() => void test(p.id)}
              />

              {state.models.length > 0 ? (
                <SelectRow
                  label="Model"
                  value={cfg?.defaultModel ?? ''}
                  options={[
                    { value: '', label: 'Provider default' },
                    ...state.models.map((m) => ({ value: m.id, label: m.name }))
                  ]}
                  onChange={(defaultModel) => patchProvider(p.id, { defaultModel })}
                />
              ) : state.configured ? (
                <NoteRow
                  tone="warn"
                  right={
                    <Button size="sm" disabled={busy === p.id} onClick={() => void loadModels(p.id)}>
                      {busy === p.id ? <Spinner /> : null}↻ Retry
                    </Button>
                  }
                >
                  Could not load {p.name} models
                </NoteRow>
              ) : null}

              <Row label="Use for everything">
                <span className={c.controls}>
                  {p.keyUrl ? (
                    <Button
                      variant="ghost"
                      onClick={() => void window.autosermon['app:openExternal'](p.keyUrl as string)}
                    >
                      {p.id === 'ollama' ? 'Download Ollama' : 'Get a key'}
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
      </Stack>
    </>
  )
}

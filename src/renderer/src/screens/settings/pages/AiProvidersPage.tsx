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
import React, { useEffect, useRef, useState } from 'react'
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
  { id: 'anthropic', name: 'Anthropic', placeholder: 'sk-ant-…', keyUrl: 'https://platform.claude.com/settings/keys' },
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
    blurb: CLOUD_AI_LIVE ? 'Uses your plan’s AI credits' : undefined,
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

  /*
   * A test result describes the key (or server) it was run with. Saving or
   * clearing a key, or pointing Ollama somewhere else, makes it stale, and a
   * card that went on saying "Connected" for a key that had just been cleared
   * was telling the operator something untrue.
   */
  const lastSetup = useRef<Partial<Record<AiProviderId, string>>>({})
  useEffect(() => {
    if (!settings) return
    const stale: AiProviderId[] = []
    for (const p of PROVIDERS) {
      const cfg = settings.ai.providers[p.id]
      const now = `${cfg?.hasKey ? 1 : 0}|${p.id === 'ollama' ? cfg?.baseUrl ?? '' : ''}`
      const was = lastSetup.current[p.id]
      lastSetup.current[p.id] = now
      if (was !== undefined && was !== now) stale.push(p.id)
    }
    if (stale.length === 0) return
    setResults((r) => {
      const next = { ...r }
      for (const id of stale) delete next[id]
      return next
    })
  }, [settings])

  if (!settings) return <PageBusy />

  const info = (id: AiProviderId): { configured: boolean; models: AiModelInfo[]; error?: string } => {
    const live = providers.find((p) => p.id === id)
    return {
      configured: choosable(id) && (live?.configured ?? settings.ai.providers[id]?.hasKey ?? false),
      models: models[id] ?? live?.models ?? [],
      error: live?.error
    }
  }

  const patchProvider = (id: AiProviderId, cfg: { baseUrl?: string; defaultModel?: string }): Promise<void> => {
    const next: ProvidersPatch = {}
    next[id] = cfg
    return patchSettings({ ai: { providers: next } })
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

  // The provider's own Model choice then applies, as it does when the provider is picked in the list above.
  const makeDefault = (id: AiProviderId): void => {
    void patchSettings({ ai: { defaultProvider: id, defaultModel: '' } })
    push('success', `${PROVIDERS.find((p) => p.id === id)?.name ?? id} is now the default provider.`)
  }

  // '' follows the first connected provider.
  const inUse = effectiveAiProvider(providers, settings.ai.defaultProvider)
  const noneConnected = providers.length > 0 && !inUse
  /*
   * The Default model belongs to the provider chosen above and goes with it,
   * so it can be set only for a provider that is chosen and connected. With
   * "First connected" or a provider that cannot answer, a model picked here
   * would be kept and never used, and its list would be another provider's.
   */
  const chosenId = settings.ai.defaultProvider
  const modelChoosable = chosenId !== '' && inUse?.id === chosenId
  const defaultModels = modelChoosable ? info(chosenId).models : []
  const defaultModel = modelChoosable ? settings.ai.defaultModel : ''
  const chosenName = PROVIDERS.find((p) => p.id === chosenId)?.name ?? chosenId
  const modelDesc =
    chosenId === ''
      ? 'Choose a default provider first'
      : !modelChoosable
        ? `${chosenName} is not connected`
        : defaultModels.length === 0
          ? 'Test the provider to load its models'
          : undefined
  /** The list with a saved model that the provider no longer lists kept visible, so the select never shows a different one. */
  const withCurrent = (list: AiModelInfo[], current: string): Array<{ value: string; label: string }> => [
    ...list.map((m) => ({ value: m.id, label: m.name })),
    ...(current && !list.some((m) => m.id === current) ? [{ value: current, label: current }] : [])
  ]

  return (
    <>
      <PageHead
        id="ai"
        actions={
          <Button
            disabled={refreshing}
            onClick={() => {
              setRefreshing(true)
              void refreshProviders(true).finally(() => setRefreshing(false))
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
            desc={modelDesc}
            value={defaultModel}
            disabled={!modelChoosable}
            options={[
              { value: '', label: defaultModels.length === 0 ? 'Provider default' : 'Provider default (recommended)' },
              ...withCurrent(defaultModels, defaultModel)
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
          // For the default provider the Default model is the one in force, so this select shows it.
          const modelOf = isDefault && settings.ai.defaultModel ? settings.ai.defaultModel : cfg?.defaultModel ?? ''
          const tone: StatusTone = result ? (result.ok ? 'ok' : 'bad') : state.configured ? 'warn' : 'idle'
          const status = result ? (result.ok ? 'Connected' : 'Failed') : state.configured ? 'Configured' : 'Not configured'

          const makeDefaultRow = (
            <Row style={{ justifyContent: 'flex-end' }}>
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
                  onCommit={(baseUrl) => void patchProvider('ollama', { baseUrl }).then(() => refreshProviders())}
                />
              ) : (
                <SecretRow
                  label="API key"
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
                  value={modelOf}
                  options={[{ value: '', label: 'Provider default' }, ...withCurrent(state.models, modelOf)]}
                  onChange={(defaultModel) => {
                    // The Default model, when set, wins over this choice for the default provider; the latest choice should be the one in force.
                    if (isDefault && settings.ai.defaultModel) {
                      void patchSettings({ ai: { defaultModel: '', providers: { [p.id]: { defaultModel } } } })
                    } else {
                      void patchProvider(p.id, { defaultModel })
                    }
                  }}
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

              <Row style={{ justifyContent: 'flex-end' }}>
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

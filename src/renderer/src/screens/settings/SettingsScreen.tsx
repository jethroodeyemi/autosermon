/**
 * Settings.
 *
 * A resizable nav column plus a scrolling content column, exactly as the design
 * draws it. This module owns three things: the page table (labels and tab
 * names), the row kit every page composes
 * from (one component per row renderer in the design's `rowMap`), and the
 * routing between the seventeen pages.
 *
 * Every page reads from `store.settings` and writes with a narrow
 * `store.patchSettings` patch, so a change made here is on disk before the row
 * finishes animating.
 */
import React, { useCallback, useEffect, useState } from 'react'
import type { AiProviderId, Settings } from '@shared/types'
import { useStore } from '@/store'
import { PanelGroup, Pane, useLocalPanelSizes, type PanelSpec } from '@/components/layout/Panels'
import {
  Button,
  ColorField,
  Dot,
  Input,
  RangeField,
  Row,
  Segmented,
  Select,
  Spinner,
  Tabs,
  cx,
  useToast
} from '@/components/ui'
import c from './settings.module.css'

import { AccountPage } from './pages/AccountPage'
import { PermissionsPage } from './pages/PermissionsPage'
import { TranscriptionPage } from './pages/TranscriptionPage'
import { BibleAiPage } from './pages/BibleAiPage'
import { AiProvidersPage } from './pages/AiProvidersPage'
import { DisplayPage } from './pages/DisplayPage'
import { ThemesPage } from './pages/ThemesPage'
import { SongsPage } from './pages/SongsPage'
import { RecoveryPage } from './pages/RecoveryPage'
import { TemplatesPage } from './pages/TemplatesPage'
import { IntegrationsPage } from './pages/IntegrationsPage'
import { RecorderPage } from './pages/RecorderPage'
import { StreamPage } from './pages/StreamPage'
import { InputsPage } from './pages/InputsPage'
import { NetworkPage } from './pages/NetworkPage'
import { FeaturesPage } from './pages/FeaturesPage'
import { MidiPage } from './pages/MidiPage'
import { HotkeysPage } from './pages/HotkeysPage'
import { VersionPage } from './pages/VersionPage'

/* --------------------------------------------------------- page table */

export interface SettingsPageMeta {
  id: string
  label: string
  sub?: string
  tabs?: string[]
}

/** Page labels and tab names. A subtitle is optional; a page shows one only when its label needs it. */
export const SETTINGS_PAGES: SettingsPageMeta[] = [
  { id: 'account', label: 'Account' },
  { id: 'permissions', label: 'Permissions' },
  {
    id: 'transcription',
    label: 'Transcription',
    tabs: ['Transcription', 'Microphone', 'Advanced']
  },
  {
    id: 'bible',
    label: 'Bible & AI',
    tabs: ['Detection', 'Search', 'AI notes', 'General', 'Translations']
  },
  {
    id: 'ai',
    label: 'AI providers'
  },
  {
    id: 'display',
    /*
     * "Outputs", not "Audience display".
     *
     * There is never only one, and they are not all an audience: a stage
     * screen faces the platform, a foyer television faces neither, and a
     * windowed output faces the operator. The NDI tab went with the feature.
     */
    label: 'Outputs',
    tabs: ['Screens', 'Web display', 'Timer']
  },
  // The cameras, capture cards and sound inputs the screens can take live.
  { id: 'inputs', label: 'Inputs', tabs: ['Video', 'Audio'] },
  { id: 'themes', label: 'Themes', tabs: ['Slides', 'Props', 'Messages', 'Stage'] },
  { id: 'songs', label: 'Songs & lyrics' },
  { id: 'recovery', label: 'Recovery' },
  { id: 'templates', label: 'Text import templates' },
  {
    id: 'integrations',
    label: 'Integrations',
    /*
     * Two tabs because the two halves point opposite ways: Services is what
     * AutoSermon sends out to ProPresenter and the rest, and ProPresenter
     * import is a whole workspace coming the other way. Sharing one column of
     * switches with a folder picker, three lists and a progress bar buried the
     * switches.
     */
    tabs: ['Services', 'ProPresenter import']
  },
  { id: 'recorder', label: 'Recorder' },
  { id: 'stream', label: 'Stream', tabs: ['Stream', 'Switcher', 'Automatic switching'] },
  { id: 'network', label: 'Network' },
  { id: 'features', label: 'Features' },
  /*
   * Says what the page does, not what it might one day.
   *
   * It read "Map MIDI controls to AutoSermon timer actions", and no such
   * mapping exists anywhere: MIDI input is never even requested — only
   * outputs are read — and nothing sends MIDI on a timer event.
   */
  { id: 'midi', label: 'MIDI' },
  { id: 'hotkeys', label: 'Hotkeys' },
  { id: 'version', label: 'Version' }
]

/* ------------------------------------------------------- page chrome */

export const PageHead: React.FC<{ id: string; actions?: React.ReactNode }> = ({ id, actions }) => {
  const meta = SETTINGS_PAGES.find((p) => p.id === id)
  return (
    <div className={c.head}>
      <div className={c.headText}>
        <h1 className={c.title}>{meta?.label ?? 'Settings'}</h1>
        {meta?.sub ? <p className={c.sub}>{meta.sub}</p> : null}
      </div>
      {actions ? <div className={c.headActions}>{actions}</div> : null}
    </div>
  )
}

/** Page tab strip, persisted through `store.settingsTab`. */
export function useSettingsTab(tabs: string[]): [string, (tab: string) => void] {
  const page = useStore((s) => s.settingsPage)
  const stored = useStore((s) => s.settingsTab)
  const setSettingsPage = useStore((s) => s.setSettingsPage)
  const current = stored && tabs.includes(stored) ? stored : tabs[0]
  const set = useCallback((tab: string) => setSettingsPage(page, tab), [page, setSettingsPage])
  return [current, set]
}

export const PageTabs: React.FC<{ tabs: string[]; value: string; onChange: (tab: string) => void }> = ({
  tabs,
  value,
  onChange
}) => (
  <div className={c.tabsWrap}>
    <Tabs bordered value={value} options={tabs.map((t) => ({ value: t, label: t }))} onChange={onChange} />
  </div>
)

export const Stack: React.FC<React.PropsWithChildren> = ({ children }) => <div className={c.stack}>{children}</div>

/** Settings are loaded before any screen renders; the guard keeps types honest. */
export const useSettings = (): Settings | null => useStore((s) => s.settings)

export const PageBusy: React.FC = () => (
  <div style={{ display: 'flex', alignItems: 'center', gap: 10, color: 'var(--fg-subtle)', fontSize: 13 }}>
    <Spinner />
    Loading settings…
  </div>
)

/* ------------------------------------------------------------ row kit */

/** Visual half of the toggle; the enclosing Row is the real button. */
export const Switch: React.FC<{ on: boolean }> = ({ on }) => (
  <span className={cx(c.switch, on && c.switchOn)} aria-hidden>
    <span className={cx(c.knob, on && c.knobOn)} />
  </span>
)

export const SwitchRow: React.FC<{
  label: React.ReactNode
  desc?: React.ReactNode
  checked: boolean
  onChange: (next: boolean) => void
  disabled?: boolean
  title?: string
}> = ({ label, desc, checked, onChange, disabled, title }) => {
  const name = typeof label === 'string' ? label : ''
  return (
    <Row
      label={label}
      desc={desc}
      className={disabled ? c.disabledBlock : undefined}
      title={title ?? `${name} — currently ${checked ? 'on' : 'off'}`}
      disabled={disabled}
      onClick={disabled ? undefined : () => onChange(!checked)}
    >
      <Switch on={checked} />
    </Row>
  )
}

export const SelectRow: React.FC<{
  label: React.ReactNode
  desc?: React.ReactNode
  value: string
  options: Array<string | { value: string; label: string; disabled?: boolean }>
  onChange: (value: string) => void
  disabled?: boolean
  title?: string
}> = ({ label, desc, value, options, onChange, disabled, title }) => (
  <Row label={label} desc={desc}>
    <Select
      value={value}
      options={options}
      disabled={disabled}
      title={title ?? (typeof label === 'string' ? label : undefined)}
      onChange={(e) => onChange(e.target.value)}
      style={{ maxWidth: 320 }}
    />
  </Row>
)

export const SegRow = <T extends string,>({
  label,
  desc,
  value,
  options,
  onChange,
  disabled
}: {
  label: React.ReactNode
  desc?: React.ReactNode
  value: T
  options: Array<{ value: T; label: string; title?: string; disabled?: boolean }>
  onChange: (next: T) => void
  disabled?: boolean
}): React.ReactElement => (
  <Row label={label} desc={desc} className={disabled ? c.disabledBlock : undefined}>
    <Segmented value={value} options={options} onChange={onChange} />
  </Row>
)

/** Text field row. Commits on blur and Enter so a half-typed value never lands. */
export const TextRow: React.FC<{
  label: React.ReactNode
  desc?: React.ReactNode
  value: string
  onCommit: (value: string) => void
  placeholder?: string
  mono?: boolean
  width?: number
  type?: 'text' | 'password' | 'url' | 'email'
  disabled?: boolean
  title?: string
  right?: React.ReactNode
  /** Called as the text changes, for a button beside the field that acts on what is typed. */
  onDraft?: (value: string) => void
}> = ({ label, desc, value, onCommit, placeholder, mono = true, width = 260, type = 'text', disabled, title, right, onDraft }) => {
  const [draft, setDraft] = useState(value)
  useEffect(() => {
    setDraft(value)
    onDraft?.(value)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value])
  const commit = (): void => {
    if (draft !== value) onCommit(draft)
  }
  return (
    <Row label={label} desc={desc}>
      <span className={c.controls}>
        <Input
          mono={mono}
          type={type}
          value={draft}
          disabled={disabled}
          placeholder={placeholder}
          title={title ?? (typeof label === 'string' ? label : undefined)}
          onChange={(e) => {
            setDraft(e.target.value)
            onDraft?.(e.target.value)
          }}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.currentTarget.blur()
            } else if (e.key === 'Escape') {
              setDraft(value)
              onDraft?.(value)
            }
          }}
          style={{ width, height: 26 }}
        />
        {right}
      </span>
    </Row>
  )
}

export const NumberRow: React.FC<{
  label: React.ReactNode
  desc?: React.ReactNode
  value: number
  onCommit: (value: number) => void
  min?: number
  max?: number
  width?: number
  disabled?: boolean
  right?: React.ReactNode
}> = ({ label, desc, value, onCommit, min = 0, max = Number.MAX_SAFE_INTEGER, width = 120, disabled, right }) => {
  const [draft, setDraft] = useState(String(value))
  useEffect(() => setDraft(String(value)), [value])
  const commit = (): void => {
    const n = Number(draft)
    if (!Number.isFinite(n)) {
      setDraft(String(value))
      return
    }
    const clamped = Math.min(max, Math.max(min, Math.round(n)))
    setDraft(String(clamped))
    if (clamped !== value) onCommit(clamped)
  }
  return (
    <Row label={label} desc={desc}>
      <span className={c.controls}>
        <Input
          mono
          inputMode="numeric"
          value={draft}
          disabled={disabled}
          title={typeof label === 'string' ? `${label} (${min}–${max})` : undefined}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.currentTarget.blur()
            if (e.key === 'Escape') setDraft(String(value))
          }}
          style={{ width, height: 26, textAlign: 'right' }}
        />
        {right}
      </span>
    </Row>
  )
}

export const RangeRow: React.FC<{
  label: React.ReactNode
  desc?: React.ReactNode
  value: number
  onChange: (value: number) => void
  min?: number
  max?: number
  step?: number
  unit?: string
  disabled?: boolean
}> = ({ label, desc, value, onChange, min = 0, max = 100, step = 1, unit = '', disabled }) => (
  <Row label={label} desc={desc} className={disabled ? c.disabledBlock : undefined}>
    <RangeField
      value={value}
      min={min}
      max={max}
      step={step}
      unit={unit}
      onChange={onChange}
      disabled={disabled}
      title={typeof label === 'string' ? label : undefined}
    />
  </Row>
)

export const InfoRow: React.FC<{ label: React.ReactNode; value: React.ReactNode; right?: React.ReactNode }> = ({
  label,
  value,
  right
}) => (
  <Row style={{ minHeight: 34, padding: '6px 14px' }}>
    <span style={{ flex: 1, color: 'var(--fg-muted)', minWidth: 0 }}>{label}</span>
    <span className={c.controls}>
      <span className={c.value}>{value}</span>
      {right}
    </span>
  </Row>
)

export const ActionRow: React.FC<{
  label: React.ReactNode
  desc?: React.ReactNode
  button: React.ReactNode
  onClick: () => void
  danger?: boolean
  disabled?: boolean
  busy?: boolean
  title?: string
  extra?: React.ReactNode
}> = ({ label, desc, button, onClick, danger, disabled, busy, title, extra }) => (
  <Row label={label} desc={desc}>
    <span className={c.controls}>
      {extra}
      <Button variant={danger ? 'danger' : 'default'} disabled={disabled || busy} onClick={onClick} title={title}>
        {busy ? <Spinner /> : null}
        {button}
      </Button>
    </span>
  </Row>
)

const HEX_COLOR = /^#[0-9a-f]{6}$/i

/**
 * A colour row. The hex box keeps what is typed and saves only a whole colour
 * (`#rrggbb`), so a half-typed `#12` is never stored and painted as invalid
 * CSS; leaving the box with anything else puts the saved colour back.
 */
export const ColorRow: React.FC<{ label: React.ReactNode; value: string; onChange: (hex: string) => void }> = ({
  label,
  value,
  onChange
}) => {
  const [draft, setDraft] = useState(value)
  useEffect(() => setDraft(value), [value])
  return (
    <Row label={label}>
      <span onBlur={() => setDraft(value)}>
        <ColorField
          value={draft}
          onChange={(hex) => {
            setDraft(hex)
            if (HEX_COLOR.test(hex)) onChange(hex.toLowerCase())
          }}
          title={typeof label === 'string' ? label : 'Color'}
        />
      </span>
    </Row>
  )
}

export type StatusTone = 'ok' | 'bad' | 'warn' | 'idle'

const toneColor = (tone: StatusTone): string =>
  tone === 'ok' ? 'var(--success)' : tone === 'bad' ? 'var(--danger)' : tone === 'warn' ? 'var(--warning)' : 'var(--fg-subtle)'

/** The design's `perm` row: bold label, description, status dot, action button. */
export const StatusRow: React.FC<{
  label: React.ReactNode
  desc?: React.ReactNode
  status: string
  tone: StatusTone
  button?: React.ReactNode
  onClick?: () => void
  busy?: boolean
  disabled?: boolean
  title?: string
}> = ({ label, desc, status, tone, button, onClick, busy, disabled, title }) => (
  <Row style={{ minHeight: 40 }}>
    <span style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0 }}>
      <span style={{ fontWeight: 500 }}>{label}</span>
      {desc ? <span style={{ fontSize: 12, color: 'var(--fg-subtle)' }}>{desc}</span> : null}
    </span>
    <span className={c.status} style={{ color: toneColor(tone) }}>
      {busy ? <Spinner /> : <Dot color={toneColor(tone)} />}
      {status}
    </span>
    {button ? (
      <Button onClick={onClick} disabled={disabled || busy} title={title}>
        {button}
      </Button>
    ) : null}
  </Row>
)

export const NoteRow: React.FC<React.PropsWithChildren<{ tone?: 'plain' | 'warn'; right?: React.ReactNode }>> = ({
  children,
  tone = 'plain',
  right
}) => (
  <div className={cx(c.note, tone === 'warn' && c.noteWarn)}>
    <span className={c.noteInner}>
      {tone === 'warn' ? <Dot color="var(--warning)" /> : null}
      <span style={{ flex: 1 }}>{children}</span>
      {right}
    </span>
  </div>
)

/**
 * API-key row. The key is written straight through to the encrypted store and
 * never read back — only `hasKey` ever crosses IPC, so a saved key shows as
 * "Key saved" with a Clear button.
 */
export const SecretRow: React.FC<{
  label: React.ReactNode
  desc?: React.ReactNode
  provider: AiProviderId
  hasKey: boolean
  placeholder?: string
}> = ({ label, desc, provider, hasKey, placeholder = 'Paste an API key' }) => {
  const [draft, setDraft] = useState('')
  const [busy, setBusy] = useState(false)
  const { push } = useToast()

  const save = async (): Promise<void> => {
    const key = draft.trim()
    if (!key) {
      push('warn', 'Enter a key before saving.')
      return
    }
    setBusy(true)
    try {
      await window.autosermon['settings:setSecret'](provider, key)
      setDraft('')
      push('success', 'API key saved.')
      // Every AI entry point reads the provider list; a new key must reach it now.
      void useStore.getState().refreshProviders()
    } catch (err) {
      push('error', `Could not save the key. ${err instanceof Error ? err.message : String(err)}`)
    } finally {
      setBusy(false)
    }
  }

  const clear = async (): Promise<void> => {
    setBusy(true)
    try {
      await window.autosermon['settings:clearSecret'](provider)
      push('info', 'API key removed.')
      void useStore.getState().refreshProviders()
    } catch (err) {
      push('error', `Could not remove the key. ${err instanceof Error ? err.message : String(err)}`)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Row label={label} desc={desc}>
      <span className={c.controls}>
        {hasKey ? (
          <>
            <span className={c.status} style={{ color: 'var(--success)' }}>
              <Dot color="var(--success)" />
              Key saved
            </span>
            <Button onClick={() => void clear()} disabled={busy} title="Remove the stored key">
              Clear
            </Button>
          </>
        ) : (
          <>
            <Input
              mono
              type="password"
              value={draft}
              placeholder={placeholder}
              autoComplete="off"
              title="API key"
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void save()
              }}
              style={{ width: 220, height: 26 }}
            />
            <Button variant="primary" onClick={() => void save()} disabled={busy || !draft.trim()}>
              Save
            </Button>
          </>
        )}
      </span>
    </Row>
  )
}

/* ------------------------------------------------------------- shell */

const PANELS: PanelSpec[] = [
  { id: 'nav', defaultSize: 240, minSize: 180, maxSize: 380 },
  { id: 'body', flex: true }
]
const PANEL_IDS = ['nav', 'body']

export const SettingsScreen: React.FC = () => {
  const settingsPage = useStore((s) => s.settingsPage)
  const setSettingsPage = useStore((s) => s.setSettingsPage)
  const panels = useStore((s) => s.settings?.panels)
  const savePanelSizes = useStore((s) => s.savePanelSizes)
  const settings = useStore((s) => s.settings)
  const { initialSizes, onSizes } = useLocalPanelSizes('settings', panels, savePanelSizes, PANEL_IDS)

  const current = SETTINGS_PAGES.find((p) => p.id === settingsPage) ?? SETTINGS_PAGES[0]

  return (
    <PanelGroup id="settings" panels={PANELS} initialSizes={initialSizes} onSizes={onSizes} style={{ flex: 1, minHeight: 0 }}>
      <Pane>
        <nav className={c.nav} aria-label="Settings sections">
          <div className={c.navLabel}>Settings</div>
          {SETTINGS_PAGES.map((p) => (
            <button
              key={p.id}
              type="button"
              title={p.sub}
              aria-current={p.id === current.id ? 'page' : undefined}
              className={cx(c.navItem, p.id === current.id && c.navItemOn)}
              onClick={() => setSettingsPage(p.id)}
            >
              {p.label}
            </button>
          ))}
        </nav>
      </Pane>
      <Pane>
        <section className={c.content}>{settings ? <SettingsRoute page={current.id} /> : <PageBusy />}</section>
      </Pane>
    </PanelGroup>
  )
}

const SettingsRoute: React.FC<{ page: string }> = ({ page }) => {
  switch (page) {
    case 'account':
      return <AccountPage />
    case 'permissions':
      return <PermissionsPage />
    case 'transcription':
      return <TranscriptionPage />
    case 'bible':
      return <BibleAiPage />
    case 'ai':
      return <AiProvidersPage />
    case 'display':
      return <DisplayPage />
    case 'inputs':
      return <InputsPage />
    case 'themes':
      return <ThemesPage />
    case 'songs':
      return <SongsPage />
    case 'recovery':
      return <RecoveryPage />
    case 'templates':
      return <TemplatesPage />
    case 'integrations':
      return <IntegrationsPage />
    case 'recorder':
      return <RecorderPage />
    case 'stream':
      return <StreamPage />
    case 'network':
      return <NetworkPage />
    case 'features':
      return <FeaturesPage />
    case 'midi':
      return <MidiPage />
    case 'hotkeys':
      return <HotkeysPage />
    case 'version':
      return <VersionPage />
    default:
      return <AccountPage />
  }
}

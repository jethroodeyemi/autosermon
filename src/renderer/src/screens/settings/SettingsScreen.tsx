/**
 * Settings.
 *
 * A resizable nav column plus a scrolling content column, exactly as the design
 * draws it. This module owns three things: the page table (labels and tab
 * names), the row kit every page composes
 * from (one component per row renderer in the design's `rowMap`), and the
 * routing between the pages.
 *
 * Every page reads from `store.settings` and writes with a narrow
 * `store.patchSettings` patch, so a change made here is on disk before the row
 * finishes animating.
 */
import { tr, trx } from '@shared/i18n'
import React, { useCallback, useEffect, useRef, useState } from 'react'
import type { AiProviderId, Settings } from '@shared/types'
import { useStore } from '@/store'
import { PanelGroup, Pane, useLocalPanelSizes, type PanelSpec } from '@/components/layout/Panels'
import {
  Button,
  ColorField,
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
import { GeneralPage } from './pages/GeneralPage'
import { TranscriptionPage } from './pages/TranscriptionPage'
import { BibleAiPage } from './pages/BibleAiPage'
import { AiProvidersPage } from './pages/AiProvidersPage'
import { DisplayPage } from './pages/DisplayPage'
import { ThemesPage } from './pages/ThemesPage'
import { SongsPage } from './pages/SongsPage'
import { RecoveryPage } from './pages/RecoveryPage'
import { TemplatesPage } from './pages/TemplatesPage'
import { IntegrationsPage } from './pages/IntegrationsPage'
import { LivePage } from './pages/LivePage'
import { InputsPage } from './pages/InputsPage'
import { NetworkPage } from './pages/NetworkPage'
import { MidiPage } from './pages/MidiPage'
import { HotkeysPage } from './pages/HotkeysPage'

/* --------------------------------------------------------- page table */

export interface SettingsPageMeta {
  id: string
  label: string
  sub?: string
  tabs?: string[]
}

/** Page labels and tab names. A subtitle is optional; a page shows one only when its label needs it. */
export const SETTINGS_PAGES: SettingsPageMeta[] = [
  { id: 'account', get label() { return tr('Account') } },
  // Its id stays `version`, which it was before it took in the pages to show (pages/GeneralPage.tsx).
  { id: 'version', get label() { return tr('General') } },
  { id: 'transcription', get label() { return tr('Transcription') } },
  {
    id: 'bible',
    get label() { return tr('Bible & AI') },
    tabs: ['Detection', 'AI notes', 'General', 'Translations']
  },
  {
    id: 'ai',
    get label() { return tr('AI providers') }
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
    get label() { return tr('Outputs') },
    tabs: ['Screens', 'Web display']
  },
  // The cameras, capture cards and sound inputs the screens can take live.
  { id: 'inputs', get label() { return tr('Inputs') }, tabs: ['Video', 'Audio'] },
  { id: 'themes', get label() { return tr('Themes') }, tabs: ['Slides', 'Props', 'Messages', 'Stage'] },
  { id: 'songs', get label() { return tr('Songs & lyrics') } },
  { id: 'recovery', get label() { return tr('Recovery') } },
  { id: 'templates', get label() { return tr('Text import templates') } },
  {
    id: 'integrations',
    get label() { return tr('Integrations') },
    /*
     * Two tabs because the two halves point opposite ways: Services is what
     * AutoSermon sends out to ProPresenter and the rest, and ProPresenter
     * import is a whole workspace coming the other way. Sharing one column of
     * switches with a folder picker, three lists and a progress bar buried the
     * switches.
     */
    tabs: ['Services', 'ProPresenter import']
  },
  { id: 'live', get label() { return trx('page', 'Live') }, tabs: ['Switcher', 'Recording', 'Streaming', 'Automatic switching'] },
  { id: 'network', get label() { return tr('Network') } },
  { id: 'midi', label: 'MIDI' },
  { id: 'hotkeys', get label() { return tr('Hotkeys') } }
]

/** What each tab says. The tab itself is its English name everywhere: the store keeps it, and links open it by it. */
const TAB_LABEL: Record<string, string> = {
  get Detection() { return tr('Detection') },
  get 'AI notes'() { return tr('AI notes') },
  get General() { return tr('General') },
  get Translations() { return tr('Translations') },
  get Screens() { return tr('Screens') },
  get 'Web display'() { return tr('Web display') },
  get Video() { return tr('Video') },
  get Audio() { return tr('Audio') },
  get Slides() { return tr('Slides') },
  get Props() { return tr('Props') },
  get Messages() { return tr('Messages') },
  get Stage() { return tr('Stage') },
  get Services() { return tr('Services') },
  get 'ProPresenter import'() { return tr('ProPresenter import') },
  get Switcher() { return tr('Switcher') },
  get Recording() { return tr('Recording') },
  get Streaming() { return tr('Streaming') },
  get 'Automatic switching'() { return tr('Automatic switching') }
}

/* ------------------------------------------------------- page chrome */

export const PageHead: React.FC<{ id: string; actions?: React.ReactNode }> = ({ id, actions }) => {
  const meta = SETTINGS_PAGES.find((p) => p.id === id)
  return (
    <div className={c.head}>
      <div className={c.headText}>
        <h1 className={c.title}>{meta?.label ?? tr('Settings')}</h1>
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
    <Tabs bordered value={value} options={tabs.map((t) => ({ value: t, label: TAB_LABEL[t] ?? t }))} onChange={onChange} />
  </div>
)

export const Stack: React.FC<React.PropsWithChildren> = ({ children }) => <div className={c.stack}>{children}</div>

/** Settings are loaded before any screen renders; the guard keeps types honest. */
export const useSettings = (): Settings | null => useStore((s) => s.settings)

export const PageBusy: React.FC = () => (
  <div style={{ display: 'flex', alignItems: 'center', gap: 10, color: 'var(--fg-subtle)', fontSize: 13 }}>
    <Spinner />
    {tr('Loading settings…')}
  </div>
)

/* ------------------------------------------------------------ row kit */

/**
 * Runs a field's commit when its page goes away or the window closes: a value
 * typed and never left is saved as leaving the field would have saved it.
 */
const useCommitOnLeave = (commit: () => void): void => {
  const latest = useRef(commit)
  latest.current = commit
  useEffect(() => {
    const run = (): void => latest.current()
    window.addEventListener('beforeunload', run)
    return () => {
      window.removeEventListener('beforeunload', run)
      run()
    }
  }, [])
}

/** How long a slider or a colour rests before it is saved. */
const HOLD_MS = 200

/**
 * A setting that changes many times a second — a slider dragged, a colour
 * picked — shown as it moves and saved once it rests: after a moment still,
 * when it is let go, and at once when the page changes or the window closes.
 *
 * Saving each step sent dozens of whole-settings writes a second to every
 * window, and a slider bound to the saved value jumped back between them.
 * What is shown stays the moved value until the save has answered, and then
 * is the saved value, which is what was kept if the save changed it.
 */
export function useHeldSetting<T>(value: T, save: (next: T) => Promise<unknown>): { shown: T; change: (next: T) => void; flush: () => void } {
  const [draft, setDraft] = useState<{ value: T } | null>(null)
  const pending = useRef<{ value: T; timer: number } | null>(null)
  const latest = useRef(save)
  latest.current = save
  // Counted up with each save, so an older one answering late does not put back what a newer one replaced.
  const saving = useRef(0)
  const flush = useCallback(() => {
    const due = pending.current
    if (!due) return
    pending.current = null
    window.clearTimeout(due.timer)
    const mine = ++saving.current
    const settle = (): void => {
      // A newer change since, waiting or being saved, stands until its own save answers.
      if (!pending.current && saving.current === mine) setDraft(null)
    }
    latest.current(due.value).then(settle, settle)
  }, [])
  const change = useCallback(
    (next: T) => {
      setDraft({ value: next })
      if (pending.current) window.clearTimeout(pending.current.timer)
      pending.current = { value: next, timer: window.setTimeout(flush, HOLD_MS) }
    },
    [flush]
  )
  useCommitOnLeave(flush)
  return { shown: draft ? draft.value : value, change, flush }
}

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
      title={title ?? (checked ? tr('{name} — currently on', { name }) : tr('{name} — currently off', { name }))}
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

/**
 * Text field row. Commits on blur and Enter so a half-typed value never lands,
 * and when the page goes away with a value typed and not yet left.
 *
 * `validate` says what is wrong with a value, under the label in place of the
 * description; a value with something wrong is not saved. When `onCommit`
 * answers with the save, the field then shows what the settings kept, which
 * is not what was typed when they tidied it or refused it. Either way the
 * field never shows a value the settings do not hold.
 */
export const TextRow: React.FC<{
  label: React.ReactNode
  desc?: React.ReactNode
  value: string
  onCommit: (value: string) => void | Promise<unknown>
  placeholder?: string
  mono?: boolean
  width?: number
  type?: 'text' | 'password' | 'url' | 'email'
  disabled?: boolean
  title?: string
  right?: React.ReactNode
  /** Called as the text changes, for a button beside the field that acts on what is typed. */
  onDraft?: (value: string) => void
  validate?: (value: string) => string | null
}> = ({ label, desc, value, onCommit, placeholder, mono = true, width = 260, type = 'text', disabled, title, right, onDraft, validate }) => {
  const [draft, setDraft] = useState(value)
  const [problem, setProblem] = useState<string | null>(null)
  // What was last sent, so leaving the page does not send it again before it is back.
  const sent = useRef<string | null>(null)
  const stored = useRef(value)
  stored.current = value
  useEffect(() => {
    setDraft(value)
    setProblem(null)
    sent.current = null
    onDraft?.(value)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value])
  const commit = (): void => {
    if (draft === value || draft === sent.current) return
    const wrong = validate?.(draft) ?? null
    setProblem(wrong)
    if (wrong) return
    const typed = draft
    sent.current = typed
    const saved = onCommit(typed)
    if (!saved) return
    // Saved and still the same value: the settings did not take what was typed, so what they hold is shown.
    const settle = (): void => {
      if (sent.current !== typed) return
      sent.current = null
      setDraft((d) => (d === typed ? stored.current : d))
      onDraft?.(stored.current)
    }
    saved.then(settle, settle)
  }
  useCommitOnLeave(commit)
  return (
    <Row label={label} desc={problem ? <span style={{ color: 'var(--danger)' }}>{problem}</span> : desc}>
      <span className={c.controls}>
        <Input
          mono={mono}
          type={type}
          value={draft}
          disabled={disabled}
          placeholder={placeholder}
          aria-invalid={problem ? true : undefined}
          title={title ?? (typeof label === 'string' ? label : undefined)}
          onChange={(e) => {
            setDraft(e.target.value)
            sent.current = null
            // A problem said goes once the value is right.
            if (problem && !validate?.(e.target.value)) setProblem(null)
            onDraft?.(e.target.value)
          }}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.currentTarget.blur()
            } else if (e.key === 'Escape') {
              setDraft(value)
              setProblem(null)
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
  const sent = useRef<number | null>(null)
  useEffect(() => {
    setDraft(String(value))
    sent.current = null
  }, [value])
  const commit = (): void => {
    const n = Number(draft)
    if (!Number.isFinite(n)) {
      setDraft(String(value))
      return
    }
    const clamped = Math.min(max, Math.max(min, Math.round(n)))
    setDraft(String(clamped))
    if (clamped === value || clamped === sent.current) return
    sent.current = clamped
    onCommit(clamped)
  }
  useCommitOnLeave(commit)
  return (
    <Row label={label} desc={desc}>
      <span className={c.controls}>
        <Input
          mono
          inputMode="numeric"
          value={draft}
          disabled={disabled}
          title={typeof label === 'string' ? `${label} (${min}–${max})` : undefined}
          onChange={(e) => {
            setDraft(e.target.value)
            sent.current = null
          }}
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

/** A slider, saved once it rests or is let go (useHeldSetting); `onChange` answers when the value is saved. */
export const RangeRow: React.FC<{
  label: React.ReactNode
  desc?: React.ReactNode
  value: number
  onChange: (value: number) => Promise<unknown>
  min?: number
  max?: number
  step?: number
  unit?: string
  disabled?: boolean
}> = ({ label, desc, value, onChange, min = 0, max = 100, step = 1, unit = '', disabled }) => {
  const held = useHeldSetting(value, onChange)
  return (
    <Row label={label} desc={desc} className={disabled ? c.disabledBlock : undefined}>
      <span style={{ display: 'contents' }} onPointerUp={held.flush} onKeyUp={held.flush} onBlur={held.flush}>
        <RangeField
          value={held.shown}
          min={min}
          max={max}
          step={step}
          unit={unit}
          onChange={held.change}
          disabled={disabled}
          title={typeof label === 'string' ? label : undefined}
        />
      </span>
    </Row>
  )
}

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
 * CSS; leaving the box with anything else puts the saved colour back. A colour
 * dragged in the picker is saved once it rests (useHeldSetting), not at every
 * step; `onChange` answers when it is saved.
 */
export const ColorRow: React.FC<{ label: React.ReactNode; value: string; onChange: (hex: string) => Promise<unknown> }> = ({
  label,
  value,
  onChange
}) => {
  const held = useHeldSetting(value, onChange)
  return (
    <Row label={label}>
      <span onBlur={held.flush}>
        <ColorField
          value={held.shown}
          onChange={(hex) => {
            if (HEX_COLOR.test(hex)) held.change(hex.toLowerCase())
          }}
          title={typeof label === 'string' ? label : tr('Color')}
        />
      </span>
    </Row>
  )
}

export type StatusTone = 'ok' | 'bad' | 'warn' | 'idle'

const toneColor = (tone: StatusTone): string =>
  tone === 'ok' ? 'var(--success)' : tone === 'bad' ? 'var(--danger)' : tone === 'warn' ? 'var(--warning)' : 'var(--fg-subtle)'

/** The design's `perm` row: bold label, description, status in its color, action button. */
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
      {busy ? <Spinner /> : null}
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
}> = ({ label, desc, provider, hasKey, placeholder = tr('Paste an API key') }) => {
  const [draft, setDraft] = useState('')
  const [busy, setBusy] = useState(false)
  const { push } = useToast()

  const save = async (): Promise<void> => {
    const key = draft.trim()
    if (!key) {
      push('warn', tr('Enter a key before saving.'))
      return
    }
    setBusy(true)
    try {
      await window.autosermon['settings:setSecret'](provider, key)
      setDraft('')
      push('success', tr('API key saved.'))
      // Every AI entry point reads the provider list; a new key must reach it now.
      void useStore.getState().refreshProviders()
    } catch (err) {
      push('error', tr('Could not save the key. {reason}', { reason: err instanceof Error ? err.message : String(err) }))
    } finally {
      setBusy(false)
    }
  }

  const clear = async (): Promise<void> => {
    setBusy(true)
    try {
      await window.autosermon['settings:clearSecret'](provider)
      push('info', tr('API key removed.'))
      void useStore.getState().refreshProviders()
    } catch (err) {
      push('error', tr('Could not remove the key. {reason}', { reason: err instanceof Error ? err.message : String(err) }))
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
              {tr('Key saved')}
            </span>
            <Button onClick={() => void clear()} disabled={busy} title={tr('Remove the stored key')}>
              {tr('Clear')}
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
              title={tr('API key')}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void save()
              }}
              style={{ width: 220, height: 26 }}
            />
            <Button variant="primary" onClick={() => void save()} disabled={busy || !draft.trim()}>
              {tr('Save')}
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
        <nav className={c.nav} aria-label={tr('Settings sections')}>
          <div className={c.navLabel}>{tr('Settings')}</div>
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
        {/* A new one for each page, so a page opens at its top and not where the last was scrolled to. */}
        <section key={current.id} className={c.content}>
          {settings ? <SettingsRoute page={current.id} /> : <PageBusy />}
        </section>
      </Pane>
    </PanelGroup>
  )
}

const SettingsRoute: React.FC<{ page: string }> = ({ page }) => {
  switch (page) {
    case 'account':
      return <AccountPage />
    case 'version':
      return <GeneralPage />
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
    case 'live':
      return <LivePage />
    case 'network':
      return <NetworkPage />
    case 'midi':
      return <MidiPage />
    case 'hotkeys':
      return <HotkeysPage />
    default:
      return <AccountPage />
  }
}

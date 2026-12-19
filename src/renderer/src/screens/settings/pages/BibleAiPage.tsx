/**
 * Bible & AI.
 *
 * Detection tuning, the AI-notes workflow, the nine behaviour toggles the
 * operators live in, and the installed translation list.
 */
import React, { useCallback, useEffect, useRef, useState } from 'react'
import type { AutoLiveKind, BibleTranslation, Settings } from '@shared/types'
import { AUTO_LIVE_KINDS } from '@shared/types'
import { defaultSettings } from '@shared/defaults'
import { useStore } from '@/store'
import { effectiveAiProvider } from '@/hooks/useAiProvider'
import { useAiEntitlement } from '@/hooks/useEntitlement'
import { Badge, Button, Card, ConfirmDialog, Empty, Modal, Row, Spinner, Textarea, useToast } from '@/components/ui'
import { bytes } from '@/lib/format'
import {
  ActionRow,
  ColorRow,
  NoteRow,
  NumberRow,
  PageBusy,
  PageHead,
  PageTabs,
  RangeRow,
  SegRow,
  SelectRow,
  Stack,
  SwitchRow,
  useSettings,
  useSettingsTab
} from '../SettingsScreen'
import c from '../settings.module.css'

/*
 * "Detection", not "AI detection": live detection never asks an AI provider.
 * It reads the transcript against the installed translation on this
 * computer. What does use a provider is Online search, so its settings live
 * under Search, not beside detection's.
 */
const TABS = ['Detection', 'Search', 'AI notes', 'General', 'Translations']

/** The shipped guidance, so "Reset to recommended" restores the real default. */
const RECOMMENDED_GUIDANCE = defaultSettings().bible.aiNotes.guidance


/** The switches in `bible.general`. */
type GeneralBoolKey = {
  [K in keyof Settings['bible']['general']]-?: Settings['bible']['general'][K] extends boolean ? K : never
}[keyof Settings['bible']['general']]

export const BibleAiPage: React.FC = () => {
  const [tab, setTab] = useSettingsTab(TABS)
  return (
    <>
      <PageHead id="bible" />
      <PageTabs tabs={TABS} value={tab} onChange={setTab} />
      {tab === 'AI notes' ? (
        <NotesTab />
      ) : tab === 'Search' ? (
        <SearchTab />
      ) : tab === 'General' ? (
        <GeneralTab />
      ) : tab === 'Translations' ? (
        <TranslationsTab />
      ) : (
        <DetectionTab />
      )}
    </>
  )
}

/* ----------------------------------------------------------- detection */

/**
 * Live paraphrase detection (transcription/detect.ts, tier 2). Every control
 * here is read by the detector, on this computer, as the transcript arrives.
 */
const DetectionTab: React.FC = () => {
  const settings = useSettings()
  const patchSettings = useStore((s) => s.patchSettings)
  if (!settings) return <PageBusy />
  const p = settings.bible.paraphrase

  return (
    <Stack>
      <Card title="Paraphrase detection">
        <SwitchRow
          label="Enable"
          desc="Detect verses quoted loosely, and match searches by meaning"
          checked={p.enabled}
          onChange={(enabled) => void patchSettings({ bible: { paraphrase: { enabled } } })}
        />
        {/* The same number as the % beside Paraphrase in the Detected panel. */}
        <RangeRow
          label="Match threshold"
          desc="Hide paraphrases that score below this"
          value={p.threshold}
          unit="%"
          disabled={!p.enabled}
          onChange={(threshold) => patchSettings({ bible: { paraphrase: { threshold } } })}
        />
        <SwitchRow
          label="Strict matching"
          desc="Require closer wording before suggesting a verse"
          checked={p.strict}
          disabled={!p.enabled}
          onChange={(strict) => void patchSettings({ bible: { paraphrase: { strict } } })}
        />
        <Row label="Phrase length (min / max)" desc="In words; 0 means no maximum">
          <span className={c.controls}>
            <ChunkField
              value={p.minChunkWords}
              limit={p.maxChunkWords > 0 ? Math.min(100, p.maxChunkWords) : 100}
              disabled={!p.enabled}
              title="Minimum phrase length"
              onCommit={(minChunkWords) => void patchSettings({ bible: { paraphrase: { minChunkWords } } })}
            />
            <span style={{ color: 'var(--fg-subtle)' }}>/</span>
            <ChunkField
              value={p.maxChunkWords}
              limit={200}
              disabled={!p.enabled}
              title="Maximum phrase length (0 = no limit)"
              onCommit={(maxChunkWords) => void patchSettings({ bible: { paraphrase: { maxChunkWords } } })}
            />
          </span>
        </Row>
        {/*
          How many earlier transcript lines the detector keeps with the newest,
          so a quotation split by a pause still matches. Nothing is sent
          anywhere; the setting is still called `priorChunks`.
        */}
        <NumberRow
          label="Context lines"
          desc="Earlier transcript lines checked with each new line"
          value={p.priorChunks}
          min={0}
          max={20}
          disabled={!p.enabled}
          onCommit={(priorChunks) => void patchSettings({ bible: { paraphrase: { priorChunks } } })}
        />
      </Card>
      {/* A passage put up a verse at a time and followed as it is read (bible/read-along.ts). */}
      <Card title="Reading">
        <SwitchRow
          label="Show a passage one verse at a time"
          desc="With Auto live on, the next verse goes up as it is read"
          checked={settings.bible.general.followReading !== false}
          onChange={(followReading) => void patchSettings({ bible: { general: { followReading } } })}
        />
      </Card>
      {/* The version the preacher reads from, when they name one that is installed (version-named.ts). */}
      <Card title="Versions">
        <SwitchRow
          label="Switch to a version the preacher names"
          desc="With Auto live on, the verse on screen switches too"
          checked={settings.bible.general.followNamedVersion}
          onChange={(followNamedVersion) => void patchSettings({ bible: { general: { followNamedVersion } } })}
        />
      </Card>
    </Stack>
  )
}

/* -------------------------------------------------------------- search */

/**
 * Scripture search: the Search tab on the Bible screen, and the verses the
 * command palette finds.
 *
 * `paraphrase.mode` and `paraphrase.model` keep their names in settings but
 * belong here: they decide whether a search that matches by meaning has its
 * candidates ranked by the AI provider (bible/search.ts, bible/rerank.ts).
 * Live detection reads neither.
 */
const SearchTab: React.FC = () => {
  const settings = useSettings()
  const patchSettings = useStore((s) => s.patchSettings)
  const setBibleSearchLocal = useStore((s) => s.setBibleSearchLocal)
  const { push } = useToast()
  // The Bible screen's Chat tab asks the same question before it goes Online.
  const smartSearch = useAiEntitlement()
  if (!settings) return <PageBusy />
  const b = settings.bible
  const ranked = b.paraphrase.mode !== 'offline'

  return (
    <Stack>
      <Card title="Scripture search">
        <SegRow
          label="Mode"
          value={b.searchMode}
          options={[
            { value: 'offline' as const, label: 'Offline', title: 'Match words and references' },
            {
              value: 'online' as const,
              label: 'Online',
              title: smartSearch.allowed ? 'Also match by meaning' : smartSearch.message
            }
          ]}
          onChange={(searchMode) => {
            if (searchMode === 'online' && !smartSearch.allowed) {
              push('info', smartSearch.message)
              return
            }
            setBibleSearchLocal(searchMode === 'offline')
          }}
        />
        <RangeRow
          label="Match threshold"
          desc="Hide results below this score; word matches use 55 at most"
          value={b.threshold}
          unit="%"
          onChange={(threshold) => patchSettings({ bible: { threshold } })}
        />
        <SwitchRow
          label="AI ranking"
          desc="Rank meaning matches with your AI provider"
          checked={ranked}
          onChange={(on) => void patchSettings({ bible: { paraphrase: { mode: on ? 'online' : 'offline' } } })}
        />
        {/*
          The ranking runs while the operator waits. With Gemini the
          provider's usual model took 7–13 s to answer and Flash-Lite under
          one, so the quickest is the default.
        */}
        <SelectRow
          label="AI ranking model"
          value={b.paraphrase.model === 'default' ? 'default' : 'fast'}
          disabled={!ranked}
          options={[
            { value: 'fast', label: 'Fastest for the provider' },
            { value: 'default', label: 'The model in AI providers' }
          ]}
          onChange={(model) => void patchSettings({ bible: { paraphrase: { model } } })}
        />
      </Card>
    </Stack>
  )
}

/** A word count from 0 to `limit`: the most the setting keeps, so what is typed is what is stored. */
const ChunkField: React.FC<{
  value: number
  limit: number
  onCommit: (n: number) => void
  title: string
  disabled?: boolean
}> = ({ value, limit, onCommit, title, disabled }) => {
  const [draft, setDraft] = useState(String(value))
  useEffect(() => setDraft(String(value)), [value])
  return (
    <input
      className={c.value}
      inputMode="numeric"
      title={title}
      disabled={disabled}
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => {
        const n = Number(draft)
        if (!Number.isFinite(n)) {
          setDraft(String(value))
          return
        }
        const clamped = Math.max(0, Math.min(limit, Math.round(n)))
        setDraft(String(clamped))
        if (clamped !== value) onCommit(clamped)
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur()
      }}
      style={{
        width: 60,
        height: 30,
        padding: '0 10px',
        textAlign: 'right',
        border: '1px solid var(--border-strong)',
        borderRadius: 'var(--r)',
        background: 'var(--surface)',
        color: 'var(--fg)',
        outline: 0
      }}
    />
  )
}

/* ------------------------------------------------------------ AI notes */

const NotesTab: React.FC = () => {
  const settings = useSettings()
  const patchSettings = useStore((s) => s.patchSettings)
  const setSettingsPage = useStore((s) => s.setSettingsPage)
  const providers = useStore((s) => s.aiProviders)
  const { push } = useToast()
  const [open, setOpen] = useState(false)
  const [draft, setDraft] = useState('')

  if (!settings) return <PageBusy />
  const notes = settings.bible.aiNotes
  const custom = notes.guidance.trim() !== RECOMMENDED_GUIDANCE.trim()
  // The provider notes will actually use, which is not always the one chosen:
  // the first connected provider stands in until a default is picked.
  const notesProvider = effectiveAiProvider(providers, settings.ai.defaultProvider)

  return (
    <Stack>
      <Card title="AI notes">
        <SwitchRow
          label="Enable AI notes"
          desc="Take notes from the live transcript"
          checked={notes.enabled}
          onChange={(enabled) => void patchSettings({ bible: { aiNotes: { enabled } } })}
        />
        <ActionRow
          label="Note guidance"
          desc={custom ? 'Custom' : 'Recommended'}
          button="Edit"
          onClick={() => {
            setDraft(notes.guidance)
            setOpen(true)
          }}
        />
        <Row label="Notes provider" desc="Uses your default AI provider">
          <span className={c.controls}>
            <Badge>{notesProvider?.name ?? 'None'}</Badge>
            <Button onClick={() => setSettingsPage('ai')} title="Go to AI providers">
              {notesProvider ? 'Change' : 'Set up AI provider'}
            </Button>
          </span>
        </Row>
        {providers.length > 0 && !notesProvider ? (
          <NoteRow tone="warn">AI notes need an AI provider</NoteRow>
        ) : null}
      </Card>

      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title="Note guidance"
        width={640}
        footer={
          <>
            <Button variant="subtle" onClick={() => setDraft(RECOMMENDED_GUIDANCE)}>
              Reset to recommended
            </Button>
            <span style={{ flex: 1 }} />
            <Button onClick={() => setOpen(false)}>Cancel</Button>
            <Button
              variant="primary"
              onClick={() => {
                void patchSettings({ bible: { aiNotes: { guidance: draft.trim() || RECOMMENDED_GUIDANCE } } })
                setOpen(false)
                push('success', 'Note guidance saved.')
              }}
            >
              Save
            </Button>
          </>
        }
      >
        <Textarea
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          style={{ height: 240, fontSize: 13, lineHeight: 1.6 }}
          title="Note guidance"
        />
      </Modal>
    </Stack>
  )
}

/* ------------------------------------------------------------- general */

const GeneralTab: React.FC = () => {
  const settings = useSettings()
  const patchSettings = useStore((s) => s.patchSettings)
  if (!settings) return <PageBusy />
  const g = settings.bible.general

  const toggle = (key: GeneralBoolKey, label: string, desc?: string): React.ReactElement => (
    <SwitchRow
      key={key}
      label={label}
      desc={desc}
      checked={g[key]}
      onChange={(next) => {
        const general: Partial<Record<GeneralBoolKey, boolean>> = {}
        general[key] = next
        void patchSettings({ bible: { general } })
      }}
    />
  )

  return (
    <Stack>
      <Card title="General">
        {/*
          What the app may put on the screens without being asked.

          A church decides what its congregation reads. Scripture is not one
          choice among these: whatever else is on, a verse cannot be pushed off
          the screen by a point written a sentence later — only by another
          verse, by the operator, or by the clear time in Outputs › Screens.
        */}
        <Row label="Auto live sends">
          <span style={{ display: 'flex', flexWrap: 'wrap', gap: 6, justifyContent: 'flex-end' }}>
            {AUTO_LIVE_KINDS.map(({ kind, label, hint }) => {
              const on = g.autoLiveKinds.includes(kind)
              return (
                <button
                  key={kind}
                  type="button"
                  title={hint}
                  aria-pressed={on}
                  onClick={() =>
                    void patchSettings({
                      bible: {
                        general: {
                          autoLiveKinds: on
                            ? g.autoLiveKinds.filter((k) => k !== kind)
                            : [...g.autoLiveKinds, kind]
                        }
                      }
                    })
                  }
                  style={{
                    height: 28,
                    padding: '0 12px',
                    borderRadius: 999,
                    border: `1px solid ${on ? 'var(--accent)' : 'var(--border-strong)'}`,
                    background: on ? 'color-mix(in srgb, var(--accent) 18%, transparent)' : 'transparent',
                    color: on ? 'var(--fg)' : 'var(--fg-muted)',
                    fontSize: 12,
                    cursor: 'pointer'
                  }}
                >
                  {label}
                </button>
              )
            })}
          </span>
        </Row>
        {/*
          What a session reaches for when it names no playlist.

          Off, a session follows its own playlist and presentation and nothing
          else, so a part of the service that names nothing puts no song up.
          Verses and notes are not songs: they go up as Auto live sends says.
        */}
        {toggle('followOutsideSession', 'Follow songs outside the session', "Sessions with no playlist use the service's songs")}
        {toggle('followNewDetections', 'Follow new detections')}
        {toggle('addDetectedToHistory', 'Add detections to the search history when found')}
        {toggle('addDetectedToChatOnGoLive', 'Add detections to the search history when sent live')}
        {toggle('followLiveInBibleTab', 'Follow live verse in Bible tab')}
        {toggle('openBibleOnGoLive', 'Open Bible tab on go live')}
        {toggle('goLiveOnEnter', 'Go live on Enter key')}
        {toggle('hoverPreview', 'Hover preview on verse buttons')}
        <ColorRow
          label="Direct reference color"
          value={g.directColor}
          onChange={(directColor) => patchSettings({ bible: { general: { directColor } } })}
        />
        <ColorRow
          label="Paraphrase reference color"
          value={g.paraphraseColor}
          onChange={(paraphraseColor) => patchSettings({ bible: { general: { paraphraseColor } } })}
        />
        {/*
          How verses read on every screen, whatever theme they are set in.
          Each scripture layout had its own; the default one's are these now.
        */}
        <SegRow
          label="Verse numbers"
          value={g.verseNumbers}
          options={[
            { value: 'superscript' as const, label: 'Superscript' },
            { value: 'inline' as const, label: 'Inline' },
            { value: 'hidden' as const, label: 'Hidden' }
          ]}
          onChange={(verseNumbers) => void patchSettings({ bible: { general: { verseNumbers } } })}
        />
        {toggle('showTranslation', 'Show translation', 'After the reference, such as John 3:16 (KJV)')}
      </Card>
    </Stack>
  )
}

/* -------------------------------------------------------- translations */

const TranslationsTab: React.FC = () => {
  const settings = useSettings()
  const setTranslation = useStore((s) => s.setTranslation)
  const setOverlay = useStore((s) => s.setOverlay)
  const windowOpen = useStore((s) => s.translationsModal)
  const { push } = useToast()
  const [list, setList] = useState<BibleTranslation[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [removing, setRemoving] = useState<BibleTranslation | null>(null)

  const load = useCallback(async () => {
    try {
      setList(await window.autosermon['bible:translations']())
      setError(null)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
      setList([])
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  // Installs and removals happen in the translations window; read the list again when it closes.
  const wasOpen = useRef(false)
  useEffect(() => {
    if (wasOpen.current && !windowOpen) void load()
    wasOpen.current = windowOpen
  }, [windowOpen, load])

  if (!settings) return <PageBusy />
  const installed = (list ?? []).filter((t) => t.installed)

  const remove = async (t: BibleTranslation): Promise<void> => {
    try {
      await window.autosermon['bible:uninstall'](t.id)
      // The service refuses the last translation and says why itself.
      const after = await window.autosermon['bible:translations']()
      setList(after)
      if (!after.some((x) => x.id === t.id)) push('success', `${t.name} removed.`)
    } catch (err) {
      push('error', `Could not remove ${t.id}. ${err instanceof Error ? err.message : String(err)}`)
    }
  }

  return (
    <Stack>
      <Card title="Bible translations">
        {list === null ? (
          <div className={c.note}>
            <span className={c.noteInner}>
              <Spinner />
              Loading translations…
            </span>
          </div>
        ) : error ? (
          <NoteRow tone="warn" right={<Button size="sm" onClick={() => void load()}>Retry</Button>}>
            Could not read the translation list. {error}
          </NoteRow>
        ) : installed.length === 0 ? (
          <div style={{ padding: '8px 20px 16px' }}>
            <Empty dashed>
              No translations installed
              <Button variant="primary" size="sm" onClick={() => setOverlay({ translationsModal: true })}>
                Get translations
              </Button>
            </Empty>
          </div>
        ) : (
          <>
            <SelectRow
              label="Default translation"
              value={settings.bible.defaultTranslation}
              options={installed.map((t) => ({ value: t.id, label: `${t.id} – ${t.name}` }))}
              onChange={(id) => void setTranslation(id)}
            />
            {installed.map((t) => (
              <div key={t.id} className={c.listRow}>
                <span className={c.listMain}>
                  <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    {t.name}
                    {t.id === settings.bible.defaultTranslation ? <Badge>Default</Badge> : null}
                  </span>
                  <span className={c.listSub}>
                    {t.id} · {t.language}
                    {typeof t.size === 'number' ? ` · ${bytes(t.size)}` : ''} · {t.source}
                  </span>
                </span>
                {/*
                  The rule the service enforces, and the translations window
                  follows: anything but the last translation. The bundled KJV
                  can go too, and stays gone; the default moves to another.
                */}
                <Button
                  variant="danger"
                  size="sm"
                  disabled={installed.length <= 1}
                  title={installed.length <= 1 ? 'Install another translation first' : undefined}
                  onClick={() => setRemoving(t)}
                >
                  Remove
                </Button>
              </div>
            ))}
          </>
        )}
        <ActionRow
          label="More translations"
          button="Browse"
          title="Browse and install translations"
          onClick={() => setOverlay({ translationsModal: true })}
        />
      </Card>

      <ConfirmDialog
        open={removing !== null}
        title="Remove translation"
        danger
        confirmLabel="Remove"
        message={`Remove ${removing?.name ?? ''}?`}
        onConfirm={() => {
          if (removing) void remove(removing)
        }}
        onClose={() => setRemoving(null)}
      />
    </Stack>
  )
}

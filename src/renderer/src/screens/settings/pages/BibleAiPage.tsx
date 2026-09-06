/**
 * Bible & AI.
 *
 * Detection tuning, the AI-notes workflow, the nine behaviour toggles the
 * operators live in, and the installed translation list.
 */
import React, { useCallback, useEffect, useState } from 'react'
import type { AutoLiveKind, BibleTranslation, Settings } from '@shared/types'
import { defaultSettings } from '@shared/defaults'
import { useStore } from '@/store'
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

const TABS = ['AI detection', 'AI notes', 'General', 'Translations']

/** The shipped guidance, so "Reset to recommended" restores the real default. */
const RECOMMENDED_GUIDANCE = defaultSettings().bible.aiNotes.guidance

/**
 * What Auto live may send, in the order a service meets them.
 *
 * "Verse" is listed with the rest because a church may not want even that
 * going out by itself, but it does not behave like the rest: nothing below it
 * can take its place on the screen.
 */
const AUTO_LIVE_KINDS: Array<{ kind: AutoLiveKind; label: string; hint: string }> = [
  { kind: 'verse', label: 'Verses', hint: 'Scripture the preacher read, or a paraphrase above the confidence bar' },
  { kind: 'point', label: 'Points', hint: 'The point being made, in a line' },
  { kind: 'application', label: 'Applications', hint: 'What the congregation is being asked to do' },
  { kind: 'quote', label: 'Quotes', hint: 'A line worth quoting, as it was said' },
  { kind: 'summary', label: 'Summaries', hint: 'A recap of the last few minutes — usually too long for a screen' }
]

/** The switches in `bible.general`; the colours and the threshold are not. */
type GeneralBoolKey = Exclude<
  keyof Settings['bible']['general'],
  'directColor' | 'paraphraseColor' | 'autoLiveThreshold' | 'autoLiveKinds'
>

export const BibleAiPage: React.FC = () => {
  const [tab, setTab] = useSettingsTab(TABS)
  return (
    <>
      <PageHead id="bible" />
      <PageTabs tabs={TABS} value={tab} onChange={setTab} />
      {tab === 'AI notes' ? (
        <NotesTab />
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

/* -------------------------------------------------------- AI detection */

const DetectionTab: React.FC = () => {
  const settings = useSettings()
  const patchSettings = useStore((s) => s.patchSettings)
  const setBibleSearchLocal = useStore((s) => s.setBibleSearchLocal)
  if (!settings) return <PageBusy />
  const b = settings.bible
  const p = b.paraphrase

  return (
    <Stack>
      <Card
        title="Smart scripture search"
        desc="These settings control how results are found when you search for Bible text."
      >
        <SegRow
          label="Mode"
          value={b.searchMode}
          options={[
            { value: 'online' as const, label: 'Online', title: 'Use the configured AI provider for semantic search' },
            { value: 'offline' as const, label: 'Offline', title: 'Match locally with the installed translation only' }
          ]}
          onChange={(searchMode) => {
            setBibleSearchLocal(searchMode === 'offline')
            void patchSettings({ bible: { searchMode } })
          }}
        />
        <SwitchRow
          label="Try Bible text search first"
          desc="Looks for direct phrase matches before using local or cloud AI search"
          checked={b.textFirst}
          onChange={(textFirst) => void patchSettings({ bible: { textFirst } })}
        />
        <RangeRow
          label="Offline match confidence"
          desc="Results below this score are dropped."
          value={b.threshold}
          unit="%"
          onChange={(threshold) => void patchSettings({ bible: { threshold } })}
        />
      </Card>

      <Card
        title="Paraphrase detection"
        desc="AutoSermon will try to find scripture references when verses are paraphrased during a sermon."
      >
        <SwitchRow
          label="Enable"
          desc="Watches the transcript for loose quotations as well as direct references."
          checked={p.enabled}
          onChange={(enabled) => void patchSettings({ bible: { paraphrase: { enabled } } })}
        />
        <SegRow
          label="Mode"
          value={p.mode}
          disabled={!p.enabled}
          options={[
            { value: 'online' as const, label: 'Online' },
            { value: 'offline' as const, label: 'Offline' }
          ]}
          onChange={(mode) => void patchSettings({ bible: { paraphrase: { mode } } })}
        />
        <SelectRow
          label="Paraphrase model"
          value={p.model}
          disabled={!p.enabled}
          options={[
            { value: 'default', label: 'Use backend default' },
            { value: 'fast', label: 'Fast' },
            { value: 'accurate', label: 'Accurate' }
          ]}
          onChange={(model) => void patchSettings({ bible: { paraphrase: { model } } })}
        />
        <SwitchRow
          label="Strict matching"
          desc="Requires a closer wording match before a paraphrase is offered."
          checked={p.strict}
          disabled={!p.enabled}
          onChange={(strict) => void patchSettings({ bible: { paraphrase: { strict } } })}
        />
        <RangeRow
          label="Online match threshold"
          value={p.threshold}
          unit="%"
          disabled={!p.enabled}
          onChange={(threshold) => void patchSettings({ bible: { paraphrase: { threshold } } })}
        />
        <Row label="Chunk words (min / max)" desc="How much transcript is considered at once. 0 means no maximum.">
          <span className={c.controls}>
            <ChunkField
              value={p.minChunkWords}
              disabled={!p.enabled}
              title="Minimum chunk words"
              onCommit={(minChunkWords) => void patchSettings({ bible: { paraphrase: { minChunkWords } } })}
            />
            <span style={{ color: 'var(--fg-subtle)' }}>/</span>
            <ChunkField
              value={p.maxChunkWords}
              disabled={!p.enabled}
              title="Maximum chunk words (0 = no limit)"
              onCommit={(maxChunkWords) => void patchSettings({ bible: { paraphrase: { maxChunkWords } } })}
            />
          </span>
        </Row>
        <NumberRow
          label="Prior transcript chunks"
          desc="How many earlier chunks are sent along for context."
          value={p.priorChunks}
          min={0}
          max={20}
          disabled={!p.enabled}
          onCommit={(priorChunks) => void patchSettings({ bible: { paraphrase: { priorChunks } } })}
        />
      </Card>
    </Stack>
  )
}

const ChunkField: React.FC<{ value: number; onCommit: (n: number) => void; title: string; disabled?: boolean }> = ({
  value,
  onCommit,
  title,
  disabled
}) => {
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
        const clamped = Math.max(0, Math.min(200, Math.round(n)))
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
  const defaultProvider = providers.find((p) => p.id === settings.ai.defaultProvider)

  return (
    <Stack>
      <Card
        title="AI notes"
        desc="AI notes follows the sermon in real time, captures concise notes, and makes them available to share live."
      >
        <SwitchRow
          label="Enable AI notes"
          desc="Start the dedicated real-time note-taking workflow when a transcript is running"
          checked={notes.enabled}
          onChange={(enabled) => void patchSettings({ bible: { aiNotes: { enabled } } })}
        />
        <ActionRow
          label="Custom note guidance"
          desc={custom ? 'Using custom guidance.' : 'Using the recommended guidance.'}
          button="Edit guidance"
          title="Edit the instructions the note-taker follows"
          onClick={() => {
            setDraft(notes.guidance)
            setOpen(true)
          }}
        />
        <Row label="Notes provider" desc="AI notes run through your default AI provider.">
          <span className={c.controls}>
            <Badge>{defaultProvider?.name ?? settings.ai.defaultProvider}</Badge>
            <Button onClick={() => setSettingsPage('ai')} title="Open AI providers">
              Change
            </Button>
          </span>
        </Row>
        {!defaultProvider?.configured ? (
          <NoteRow tone="warn">
            No AI provider is configured yet, so notes cannot be generated. Add a key on the AI providers page.
          </NoteRow>
        ) : null}
      </Card>

      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title="Custom note guidance"
        sub="Tells the note-taker what to capture and how to word it."
        width={640}
        footer={
          <>
            <Button
              variant="subtle"
              onClick={() => setDraft(RECOMMENDED_GUIDANCE)}
              title="Restore the guidance AutoSermon ships with"
            >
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
              Save guidance
            </Button>
          </>
        }
      >
        <Textarea
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          style={{ height: 240, fontSize: 13, lineHeight: 1.6 }}
          title="Guidance sent with every note request"
        />
        <p className={c.fieldHint} style={{ marginTop: 10 }}>
          Keep it short and concrete. Everything here is prepended to each request, so long guidance costs tokens on
          every note.
        </p>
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
        <Row
          label="Send live by itself"
          desc="What Auto live is allowed to put on the screens. Scripture always outranks the rest and is never replaced by them."
        >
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
        {toggle('followNewDetections', 'Follow new detections', 'Scrolls the detection list to each new result.')}
        {toggle('addDetectedToHistory', 'Add detections to the search history when found')}
        {toggle(
          'addDetectedToChatOnGoLive',
          'Add detections to the search history when sent live',
          'Detected verses only. Clicking a verse in Chat or the chapter browser never adds a section.'
        )}
        {toggle('followAlong', 'Follow along', 'Keeps the Bible reader on the verse being preached.')}
        {toggle('followLiveInBibleTab', 'Follow live verse in Bible tab')}
        {toggle('openBibleOnGoLive', 'Open Bible tab on go live')}
        {toggle('goLiveOnEnter', 'Go live on Enter key')}
        {toggle('versePredictions', 'Verse predictions while listening')}
        {toggle('hoverPreview', 'Hover preview on verse buttons')}
        <ColorRow
          label="Direct reference color"
          value={g.directColor}
          onChange={(directColor) => void patchSettings({ bible: { general: { directColor } } })}
        />
        <ColorRow
          label="Paraphrase reference color"
          value={g.paraphraseColor}
          onChange={(paraphraseColor) => void patchSettings({ bible: { general: { paraphraseColor } } })}
        />
      </Card>
    </Stack>
  )
}

/* -------------------------------------------------------- translations */

const TranslationsTab: React.FC = () => {
  const settings = useSettings()
  const setTranslation = useStore((s) => s.setTranslation)
  const setOverlay = useStore((s) => s.setOverlay)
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

  if (!settings) return <PageBusy />
  const installed = (list ?? []).filter((t) => t.installed)

  const remove = async (t: BibleTranslation): Promise<void> => {
    try {
      await window.autosermon['bible:uninstall'](t.id)
      push('success', `${t.name} removed.`)
      await load()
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
              Reading installed translations…
            </span>
          </div>
        ) : error ? (
          <NoteRow tone="warn" right={<Button size="sm" onClick={() => void load()}>Retry</Button>}>
            Could not read the translation list. {error}
          </NoteRow>
        ) : installed.length === 0 ? (
          <div style={{ padding: '8px 20px 16px' }}>
            <Empty dashed>
              No translations are installed yet.
              <Button
                variant="primary"
                size="sm"
                onClick={() => setOverlay({ translationsModal: true })}
                title="Browse translations"
              >
                Get translations
              </Button>
            </Empty>
          </div>
        ) : (
          <>
            <SelectRow
              label="Default translation"
              desc="Default for search, slides, and transcription"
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
                <Button
                  variant="danger"
                  size="sm"
                  disabled={t.source === 'builtin' || t.id === settings.bible.defaultTranslation}
                  title={
                    t.source === 'builtin'
                      ? 'Built-in translations cannot be removed'
                      : t.id === settings.bible.defaultTranslation
                        ? 'Choose a different default first'
                        : `Remove ${t.id} from this computer`
                  }
                  onClick={() => setRemoving(t)}
                >
                  Remove
                </Button>
              </div>
            ))}
          </>
        )}
        <ActionRow
          label="Installed"
          desc={installed.map((t) => `${t.id} · ${t.name}`).join(' · ') || 'Nothing installed yet'}
          button="Get more translations"
          title="Browse and install translations"
          onClick={() => setOverlay({ translationsModal: true })}
        />
      </Card>

      <ConfirmDialog
        open={removing !== null}
        title="Remove translation"
        danger
        confirmLabel="Remove"
        message={`${removing?.name ?? ''} will be deleted from this computer. You can install it again later.`}
        onConfirm={() => {
          if (removing) void remove(removing)
        }}
        onClose={() => setRemoving(null)}
      />
    </Stack>
  )
}

/**
 * Bible & AI.
 *
 * Detection and how a passage is followed, AI notes, what goes up by itself
 * and how verses read, and the installed translation list. How a search
 * matches (Offline or Online, and its Threshold) is on the Bible screen's
 * Search tab, where it is used.
 */
import { tr } from '@shared/i18n'
import React, { useCallback, useEffect, useRef, useState } from 'react'
import type { AutoLiveKind, BibleTranslation, Settings } from '@shared/types'
import { AUTO_LIVE_SETTING_KINDS } from '@shared/types'
import { defaultSettings } from '@shared/defaults'
import { sermonLanguage } from '@shared/languages'
import { spokenExamples } from '@shared/spoken-examples'
import { useStore } from '@/store'
import { effectiveAiProvider } from '@/hooks/useAiProvider'
import { Badge, Button, Card, ConfirmDialog, Empty, Modal, Row, Spinner, Textarea, useToast } from '@/components/ui'
import { languageName } from '@/lib/language'
import { bytes } from '@/lib/format'
import {
  ActionRow,
  NoteRow,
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
 * It reads the transcript against the installed translation on this computer.
 */
const TABS = ['Detection', 'AI notes', 'General', 'Translations']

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
      <Card title={tr('Paraphrase detection')}>
        <SwitchRow
          label={tr('Enable')}
          desc={tr('Detects paraphrased verses and searches by meaning')}
          checked={p.enabled}
          onChange={(enabled) => void patchSettings({ bible: { paraphrase: { enabled } } })}
        />
        {/* The same number as the % beside Paraphrase in the Detected panel. */}
        <RangeRow
          label={tr('Match threshold')}
          value={p.threshold}
          unit="%"
          disabled={!p.enabled}
          onChange={(threshold) => patchSettings({ bible: { paraphrase: { threshold } } })}
        />
      </Card>
      <Card title={tr('Reading')}>
        {/* A passage put up a verse at a time and followed as it is read (bible/read-along.ts). */}
        <SwitchRow
          label={tr('Follow passages verse by verse')}
          desc={tr('Shows each verse as it is read')}
          checked={settings.bible.general.followReading !== false}
          onChange={(followReading) => void patchSettings({ bible: { general: { followReading } } })}
        />
        {/* The version the preacher reads from, when they name one that is installed (version-named.ts). */}
        <SwitchRow
          label={tr('Switch translation when named')}
          desc={tr('Such as “{example}”', { example: spokenExamples(sermonLanguage(settings)).inVersion })}
          checked={settings.bible.general.followNamedVersion}
          onChange={(followNamedVersion) => void patchSettings({ bible: { general: { followNamedVersion } } })}
        />
      </Card>
    </Stack>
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
      <Card title={tr('AI notes')}>
        <SwitchRow
          label={tr('Enable AI notes')}
          desc={tr('Take notes from the live transcript')}
          checked={notes.enabled}
          onChange={(enabled) => void patchSettings({ bible: { aiNotes: { enabled } } })}
        />
        <ActionRow
          label={tr('Note guidance')}
          desc={custom ? tr('Custom') : tr('Recommended')}
          button={tr('Edit')}
          onClick={() => {
            setDraft(notes.guidance)
            setOpen(true)
          }}
        />
        {providers.length > 0 && !notesProvider ? (
          <NoteRow
            tone="warn"
            right={
              <Button size="sm" onClick={() => setSettingsPage('ai')}>
                {tr('Set up AI provider')}
              </Button>
            }
          >
            {tr('AI notes need an AI provider')}
          </NoteRow>
        ) : null}
      </Card>

      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title={tr('Note guidance')}
        width={640}
        footer={
          <>
            <Button variant="subtle" onClick={() => setDraft(RECOMMENDED_GUIDANCE)}>
              {tr('Reset to recommended')}
            </Button>
            <span style={{ flex: 1 }} />
            <Button onClick={() => setOpen(false)}>{tr('Cancel')}</Button>
            <Button
              variant="primary"
              onClick={() => {
                void patchSettings({ bible: { aiNotes: { guidance: draft.trim() || RECOMMENDED_GUIDANCE } } })
                setOpen(false)
                push('success', tr('Note guidance saved.'))
              }}
            >
              {tr('Save')}
            </Button>
          </>
        }
      >
        <Textarea
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          style={{ height: 240, fontSize: 13, lineHeight: 1.6 }}
          title={tr('Note guidance')}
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
      <Card title={tr('Auto live')}>
        {/*
          What the app may put on the screens without being asked.

          A church decides what its congregation reads. Scripture is not one
          choice among these: whatever else is on, a verse cannot be pushed off
          the screen by a point written a sentence later — only by another
          verse, by the operator, or by the clear time in Outputs › Screens.
        */}
        <Row label={tr('Auto live sends')}>
          <span style={{ display: 'flex', flexWrap: 'wrap', gap: 6, justifyContent: 'flex-end' }}>
            {AUTO_LIVE_SETTING_KINDS.map(({ kind, label, hint }) => {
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
                    border: `1px solid ${on ? 'var(--fg)' : 'var(--border-strong)'}`,
                    background: on ? 'var(--hover)' : 'transparent',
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
          What a session reaches for when it is linked to nothing.

          Off, a session follows what it is linked to and nothing else, so a
          part of the service linked to nothing puts no song up. Verses and
          notes are not songs: they go up as Auto live sends says.
        */}
        {toggle('followOutsideSession', tr('Follow songs outside the session'))}
      </Card>
      <Card title={tr('Verses')}>
        {/*
          How verses read on every screen, whatever theme they are set in.
          Each scripture layout had its own; the default one's are these now.
        */}
        <SegRow
          label={tr('Verse numbers')}
          value={g.verseNumbers}
          options={[
            { value: 'superscript' as const, label: tr('Superscript') },
            { value: 'inline' as const, label: tr('Inline') },
            { value: 'hidden' as const, label: tr('Hidden') }
          ]}
          onChange={(verseNumbers) => void patchSettings({ bible: { general: { verseNumbers } } })}
        />
        {toggle('showTranslation', tr('Show translation'), tr('For example, John 3:16 (KJV)'))}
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
      if (!after.some((x) => x.id === t.id)) push('success', tr('{name} removed.', { name: t.name }))
    } catch (err) {
      push('error', tr('Could not remove {id}. {reason}', { id: t.id, reason: err instanceof Error ? err.message : String(err) }))
    }
  }

  return (
    <Stack>
      <Card title={tr('Bible translations')}>
        {list === null ? (
          <div className={c.note}>
            <span className={c.noteInner}>
              <Spinner />
              {tr('Loading translations…')}
            </span>
          </div>
        ) : error ? (
          <NoteRow tone="warn" right={<Button size="sm" onClick={() => void load()}>{tr('Retry')}</Button>}>
            {tr('Could not read the translation list. {reason}', { reason: error })}
          </NoteRow>
        ) : installed.length === 0 ? (
          <div style={{ padding: '8px 20px 16px' }}>
            <Empty dashed>
              {tr('No translations installed')}
              <Button variant="primary" size="sm" onClick={() => setOverlay({ translationsModal: true })}>
                {tr('Get translations')}
              </Button>
            </Empty>
          </div>
        ) : (
          <>
            <SelectRow
              label={tr('Default translation')}
              value={settings.bible.defaultTranslation}
              options={installed.map((t) => ({ value: t.id, label: `${t.id} – ${t.name}` }))}
              onChange={(id) => void setTranslation(id)}
            />
            {installed.map((t) => (
              <div key={t.id} className={c.listRow}>
                <span className={c.listMain}>
                  <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    {t.name}
                    {t.id === settings.bible.defaultTranslation ? <Badge>{tr('Default')}</Badge> : null}
                  </span>
                  <span className={c.listSub}>
                    {t.id} · {languageName(t.language)}
                    {typeof t.size === 'number' ? ` · ${bytes(t.size)}` : ''}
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
                  title={installed.length <= 1 ? tr('Install another translation first') : undefined}
                  onClick={() => setRemoving(t)}
                >
                  {tr('Remove')}
                </Button>
              </div>
            ))}
          </>
        )}
        <ActionRow
          label={tr('More translations')}
          button={tr('Browse')}
          title={tr('Browse and install translations')}
          onClick={() => setOverlay({ translationsModal: true })}
        />
      </Card>

      <ConfirmDialog
        open={removing !== null}
        title={tr('Remove “{name}”?', { name: removing?.name ?? '' })}
        danger
        confirmLabel={tr('Remove')}
        onConfirm={() => {
          if (removing) void remove(removing)
        }}
        onClose={() => setRemoving(null)}
      />
    </Stack>
  )
}

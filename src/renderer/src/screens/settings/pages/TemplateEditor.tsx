/**
 * Template editor.
 *
 * Replaces the templates page while a template is open, as the design does.
 * The preview pane is real: it saves the draft and runs `doc:importText`, so
 * what you see is exactly what an import would produce.
 */
import React, { useCallback, useEffect, useMemo, useState } from 'react'
import type {
  AiModelInfo,
  AiProviderId,
  BibleTranslation,
  Slide,
  TemplateProcessing,
  TextTemplate
} from '@shared/types'
import { useStore } from '@/store'
import {
  Button,
  Card,
  CardBody,
  ConfirmDialog,
  Dot,
  Empty,
  Input,
  Modal,
  Segmented,
  Select,
  Spinner,
  Textarea,
  cx,
  useToast
} from '@/components/ui'
import { SlideView } from '@/components/slide/SlideView'
import c from '../settings.module.css'

const PROCESSING: Array<{ value: TemplateProcessing; label: string }> = [
  { value: 'simple', label: 'Simple' },
  { value: 'regex', label: 'Regex' },
  { value: 'javascript', label: 'JavaScript' },
  { value: 'ai', label: 'AI' }
]

const LAYOUT_NAMES = ['One', 'Two', 'Three', 'Four', 'Five', 'Six']

const PROVIDER_NAMES: Record<AiProviderId, string> = {
  cloud: 'AutoSermon Cloud',
  openai: 'OpenAI',
  anthropic: 'Anthropic',
  gemini: 'Gemini',
  groq: 'Groq',
  ollama: 'Ollama'
}

/** Glyph, name, category — the design's icon library, verbatim. */
const ICON_LIB: Array<[string, string, string]> = [
  ['▤', 'Document', 'Files'],
  ['W', 'Word file', 'Files'],
  ['P', 'PDF', 'Files'],
  ['▣', 'Image file', 'Files'],
  ['▶', 'Video file', 'Files'],
  ['♪', 'Audio file', 'Files'],
  ['⧉', 'Archive', 'Files'],
  ['</>', 'Code file', 'Files'],
  ['▥', 'Book', 'Worship'],
  ['✝', 'Cross', 'Worship'],
  ['⌂', 'Church', 'Worship'],
  ['♬', 'Music', 'Worship'],
  ['🎙', 'Microphone', 'Worship'],
  ['☺', 'Person', 'Worship'],
  ['☻', 'Group', 'Worship'],
  ['❝', 'Quote', 'Text'],
  ['≡', 'Align left', 'Text'],
  ['≣', 'Align center', 'Text'],
  ['☰', 'List', 'Text'],
  ['⒈', 'Numbered list', 'Text'],
  ['?', 'Question', 'Symbols'],
  ['!', 'Exclamation', 'Symbols'],
  ['i', 'Info', 'Symbols'],
  ['★', 'Star', 'Symbols'],
  ['♥', 'Heart', 'Symbols'],
  ['✦', 'Spark', 'Symbols'],
  ['◉', 'Target', 'Symbols'],
  ['☁', 'Cloud', 'Symbols'],
  ['⚑', 'Flag', 'Symbols'],
  ['⚙', 'Settings', 'Symbols'],
  ['✉', 'Mail', 'Symbols'],
  ['☼', 'Sun', 'Symbols']
]

const ICON_CATS = ['All', 'Files', 'Worship', 'Text', 'Symbols']

const SAMPLE_TEXT =
  'Welcome to Grace Church.\n\nOur Christmas Eve service is on 24 December at 6pm in the main hall. Bring a friend and arrive early for coffee.\n\nWe will read John 3:16 together before the message.'

export const TemplateEditor: React.FC<{ template: TextTemplate; onClose: () => void }> = ({ template, onClose }) => {
  const saveTemplate = useStore((s) => s.saveTemplate)
  const providers = useStore((s) => s.aiProviders)
  const settings = useStore((s) => s.settings)
  const { push } = useToast()

  const [draft, setDraft] = useState<TextTemplate>(template)
  const [iconOpen, setIconOpen] = useState(false)
  const [scriptureOpen, setScriptureOpen] = useState(false)
  const [discardOpen, setDiscardOpen] = useState(false)
  const [translations, setTranslations] = useState<BibleTranslation[]>([])
  const [modelsBusy, setModelsBusy] = useState(false)
  const [models, setModels] = useState<Record<string, AiModelInfo[]>>({})

  const [sample, setSample] = useState(SAMPLE_TEXT)
  const [preview, setPreview] = useState<Slide[] | null>(null)
  const [previewBusy, setPreviewBusy] = useState(false)
  const [previewError, setPreviewError] = useState<string | null>(null)

  // Re-seed only when a different template is opened, so a background library
  // refresh cannot discard in-progress edits.
  useEffect(() => {
    setDraft(template)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [template.id])

  useEffect(() => {
    let alive = true
    void window.autosermon['bible:translations']()
      .then((list) => {
        if (alive) setTranslations(list.filter((t) => t.installed))
      })
      .catch(() => undefined)
    return () => {
      alive = false
    }
  }, [])

  const dirty = useMemo(() => JSON.stringify(draft) !== JSON.stringify(template), [draft, template])

  const set = <K extends keyof TextTemplate,>(key: K, value: TextTemplate[K]): void =>
    setDraft((d) => ({ ...d, [key]: value }))

  const regexError = useMemo(() => {
    if (draft.processing !== 'regex') return null
    try {
      new RegExp(draft.regex)
      return null
    } catch (err) {
      return err instanceof Error ? err.message : 'Invalid regular expression'
    }
  }, [draft.processing, draft.regex])

  const save = async (close: boolean): Promise<void> => {
    if (regexError) {
      push('error', 'Fix the split pattern before saving.')
      return
    }
    await saveTemplate({ ...draft, name: draft.name.trim() || 'Untitled template', updatedAt: Date.now() })
    push('success', 'Template saved.')
    if (close) onClose()
  }

  const runPreview = useCallback(async () => {
    setPreviewBusy(true)
    setPreviewError(null)
    try {
      // Import runs against the stored template, so the draft is saved first.
      await saveTemplate({ ...draft, updatedAt: Date.now() })
      const res = await window.autosermon['doc:importText'](sample, draft.id)
      setPreview(res.slides)
    } catch (err) {
      setPreviewError(err instanceof Error ? err.message : String(err))
      setPreview(null)
    } finally {
      setPreviewBusy(false)
    }
  }, [draft, sample, saveTemplate])

  // '' means "follow the operator's default", so resolve it for display.
  const effectiveProvider: AiProviderId =
    (draft.aiProvider as AiProviderId) || (settings?.ai.defaultProvider ?? 'cloud')
  const providerInfo = providers.find((p) => p.id === effectiveProvider)
  const providerModels = models[effectiveProvider] ?? providerInfo?.models ?? []

  const loadModels = async (): Promise<void> => {
    setModelsBusy(true)
    try {
      const res = await window.autosermon['ai:models'](effectiveProvider)
      setModels((m) => ({ ...m, [effectiveProvider]: res.models }))
    } catch (err) {
      push('error', `Could not load models. ${err instanceof Error ? err.message : String(err)}`)
    } finally {
      setModelsBusy(false)
    }
  }

  const back = (): void => {
    if (dirty) setDiscardOpen(true)
    else onClose()
  }

  return (
    <div>
      <div className={c.editorHead}>
        <Button variant="subtle" onClick={back} title="Back to templates">
          ← Back
        </Button>
        <h1 className={c.editorTitle}>Edit template</h1>
        <span className={c.editorName}>· {draft.name}</span>
        <span style={{ flex: 1 }} />
        {dirty ? <span style={{ fontSize: 12, color: 'var(--fg-subtle)' }}>Unsaved changes</span> : null}
        <Button variant="primary" onClick={() => void save(true)} title="Save template">
          Save template
        </Button>
      </div>

      <div className={c.stack}>
        <Card title="Title & icon">
          <CardBody style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <label className={c.field}>
              Name
              <Input
                size="md"
                value={draft.name}
                title="Template name"
                onChange={(e) => set('name', e.target.value)}
              />
            </label>
            <div className={c.fieldRow}>
              <span className={c.field}>
                Icon
                <button
                  type="button"
                  className={c.tplTileLg}
                  style={{ background: draft.color }}
                  title="Choose an icon from the library"
                  onClick={() => setIconOpen(true)}
                >
                  {draft.glyph || draft.initials}
                </button>
              </span>
              <label className={c.field}>
                Initials
                <Input
                  mono
                  size="md"
                  maxLength={2}
                  value={draft.initials}
                  title="Shown when no icon is chosen"
                  onChange={(e) => set('initials', e.target.value)}
                  style={{ width: 64 }}
                />
              </label>
              <span className={c.field}>
                Color
                <span style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                  <input
                    type="color"
                    value={draft.color}
                    title="Pick a color"
                    aria-label="Template colour"
                    onChange={(e) => set('color', e.target.value)}
                    style={{
                      width: 34,
                      height: 34,
                      padding: 0,
                      border: '1px solid var(--border-strong)',
                      borderRadius: 'var(--r)',
                      background: 'transparent',
                      cursor: 'pointer'
                    }}
                  />
                  <Input
                    mono
                    size="md"
                    value={draft.color}
                    title="Hex colour"
                    onChange={(e) => set('color', e.target.value)}
                    style={{ width: 110 }}
                  />
                </span>
              </span>
              {draft.glyph ? (
                <Button variant="subtle" onClick={() => set('glyph', undefined)} title="Use the initials instead">
                  Clear icon
                </Button>
              ) : null}
            </div>
          </CardBody>
        </Card>

        <Card title="Configuration">
          <CardBody style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <span style={{ fontSize: 12, color: 'var(--fg-muted)' }}>Processing type</span>
              <div className={c.radioRow} role="radiogroup" aria-label="Processing type">
                {PROCESSING.map((p) => (
                  <button
                    key={p.value}
                    type="button"
                    role="radio"
                    aria-checked={draft.processing === p.value}
                    className={cx(c.radio, draft.processing === p.value && c.radioOn)}
                    title={`${p.label} processing`}
                    onClick={() => set('processing', p.value)}
                  >
                    <span className={c.radioMark}>
                      <span className={cx(c.radioDot, draft.processing === p.value && c.radioDotOn)} />
                    </span>
                    {p.label}
                  </button>
                ))}
              </div>
            </div>

            {draft.processing === 'simple' ? (
              <label className={c.field}>
                Simple split
                <Select
                  size="md"
                  value={draft.simpleSplit}
                  title="How to split text into slides"
                  onChange={(e) => set('simpleSplit', e.target.value as TextTemplate['simpleSplit'])}
                  options={[
                    { value: 'line', label: 'By line break' },
                    { value: 'paragraph', label: 'By blank line (paragraph)' },
                    { value: 'sentence', label: 'By sentence' },
                    { value: 'everyN', label: 'Every N lines' }
                  ]}
                />
                <span className={c.fieldHint}>Choose a simple way to split your text into slides.</span>
                {draft.simpleSplit === 'everyN' ? (
                  <span style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 4 }}>
                    <span className={c.fieldHint}>Lines per slide</span>
                    <Input
                      mono
                      inputMode="numeric"
                      value={String(draft.everyN)}
                      title="Lines per slide"
                      onChange={(e) => set('everyN', Math.max(1, Math.min(50, Number(e.target.value) || 1)))}
                      style={{ width: 72, height: 30, textAlign: 'right' }}
                    />
                  </span>
                ) : null}
              </label>
            ) : null}

            {draft.processing === 'regex' ? (
              <label className={c.field}>
                Split pattern
                <Input
                  mono
                  size="md"
                  value={draft.regex}
                  title="Regular expression that starts a new slide"
                  onChange={(e) => set('regex', e.target.value)}
                />
                {regexError ? (
                  <span className={c.fieldError}>{regexError}</span>
                ) : (
                  <span className={c.fieldHint}>A new slide starts wherever this regular expression matches.</span>
                )}
              </label>
            ) : null}

            {draft.processing === 'javascript' ? (
              <label className={c.field}>
                Transform function
                <Textarea
                  value={draft.javascript}
                  title="Runs in the main process sandbox and returns slide strings"
                  onChange={(e) => set('javascript', e.target.value)}
                  style={{ height: 120, fontFamily: 'var(--font-mono)', fontSize: 11, background: 'var(--sunken)' }}
                />
                <span className={c.fieldHint}>
                  Export a function that takes the pasted text and returns an array of slide strings.
                </span>
              </label>
            ) : null}

            {draft.processing === 'ai' ? (
              <label className={c.field}>
                AI prompt
                <Textarea
                  value={draft.aiPrompt}
                  title="Instructions sent with the text"
                  onChange={(e) => set('aiPrompt', e.target.value)}
                  style={{ height: 140, fontSize: 12, background: 'var(--sunken)' }}
                />
                <span className={c.fieldHint}>
                  Describe how the AI should process the text. The more detailed your instruction, the better the
                  result.
                </span>
              </label>
            ) : null}

            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <span style={{ fontSize: 12, color: 'var(--fg-muted)' }}>Available layouts</span>
              <div className={c.radioRow}>
                {LAYOUT_NAMES.map((label, i) => {
                  const n = i + 1
                  const on = draft.layouts.includes(n)
                  return (
                    <button
                      key={label}
                      type="button"
                      aria-pressed={on}
                      className={cx(c.pill, on && c.pillSolid)}
                      title={`Toggle layout ${label}`}
                      onClick={() =>
                        set(
                          'layouts',
                          on ? draft.layouts.filter((x) => x !== n) : [...draft.layouts, n].sort((a, b) => a - b)
                        )
                      }
                    >
                      {label}
                    </button>
                  )
                })}
              </div>
              {draft.layouts.length === 0 ? (
                <span className={c.fieldError}>Pick at least one layout, or the importer has nothing to build.</span>
              ) : null}
            </div>
          </CardBody>
        </Card>

        {draft.processing === 'ai' ? (
          <Card title="Template AI">
            <CardBody>
              <div className={c.grid2}>
                <label className={c.field}>
                  AI provider
                  <Select
                    size="md"
                    value={draft.aiProvider}
                    title="Which service runs this template"
                    onChange={(e) => {
                      set('aiProvider', e.target.value as AiProviderId | '')
                      set('aiModel', '')
                    }}
                    options={[
                      // Empty follows whatever the operator set as their
                      // default, so a template does not go stale when they
                      // switch providers.
                      { value: '', label: 'Use my default provider' },
                      ...(Object.keys(PROVIDER_NAMES) as AiProviderId[]).map((id) => ({
                        value: id,
                        label: PROVIDER_NAMES[id]
                      }))
                    ]}
                  />
                </label>
                <label className={c.field}>
                  AI model
                  <Select
                    size="md"
                    value={draft.aiModel}
                    title="Model used for this template"
                    disabled={providerModels.length === 0}
                    onChange={(e) => set('aiModel', e.target.value)}
                    options={[
                      { value: '', label: 'Provider default' },
                      ...providerModels.map((m) => ({ value: m.id, label: m.name }))
                    ]}
                  />
                </label>
                {providerModels.length === 0 ? (
                  <div
                    style={{
                      gridColumn: '1/-1',
                      display: 'flex',
                      alignItems: 'center',
                      gap: 10,
                      fontSize: 12,
                      color: 'var(--warning)'
                    }}
                  >
                    <Dot color="var(--warning)" />
                    Unable to load {PROVIDER_NAMES[effectiveProvider]} models. Retry when the backend is ready.
                    <Button size="xs" disabled={modelsBusy} onClick={() => void loadModels()} title="Retry loading models">
                      {modelsBusy ? <Spinner /> : null}↻ Retry
                    </Button>
                  </div>
                ) : null}
              </div>
            </CardBody>
          </Card>
        ) : null}

        <Card>
          <button
            type="button"
            className={c.collapse}
            aria-expanded={scriptureOpen}
            title={scriptureOpen ? 'Collapse scripture settings' : 'Expand scripture settings'}
            onClick={() => setScriptureOpen((v) => !v)}
          >
            <span className={c.collapseChevron}>{scriptureOpen ? '⌄' : '›'}</span>
            Scripture settings
            <span className={c.collapseHint}>Detect references · default translation · verse numbers</span>
          </button>
          {scriptureOpen ? (
            <div style={{ borderTop: '1px solid var(--border)' }}>
              <button
                type="button"
                className={c.tplRow}
                style={{ width: '100%', background: 'transparent', border: 0, color: 'var(--fg)', textAlign: 'left', cursor: 'pointer' }}
                title="Insert the verse text whenever a reference is detected"
                onClick={() => set('scripture', { ...draft.scripture, autoLoad: !draft.scripture.autoLoad })}
              >
                <span style={{ flex: 1 }}>
                  Auto-load Bible verses ({draft.scripture.translation}) by default
                </span>
                <span className={cx(c.switch, draft.scripture.autoLoad && c.switchOn)} aria-hidden>
                  <span className={cx(c.knob, draft.scripture.autoLoad && c.knobOn)} />
                </span>
              </button>
              <div className={c.tplRow}>
                <span style={{ flex: 1 }}>Default translation</span>
                <Select
                  value={draft.scripture.translation}
                  title="Translation used when verses are auto-loaded"
                  onChange={(e) => set('scripture', { ...draft.scripture, translation: e.target.value })}
                  options={
                    translations.length
                      ? translations.map((t) => ({ value: t.id, label: `${t.id} – ${t.name}` }))
                      : [{ value: draft.scripture.translation, label: draft.scripture.translation }]
                  }
                />
              </div>
              <div className={c.tplRow}>
                <span style={{ flex: 1 }}>Verse numbers</span>
                <Segmented
                  value={draft.scripture.verseNumbers}
                  options={[
                    { value: 'superscript' as const, label: 'Superscript' },
                    { value: 'inline' as const, label: 'Inline' },
                    { value: 'hidden' as const, label: 'Hidden' }
                  ]}
                  onChange={(verseNumbers) => set('scripture', { ...draft.scripture, verseNumbers })}
                />
              </div>
            </div>
          ) : null}
        </Card>

        <Card
          title="Preview"
          desc="Runs the real importer against a sample paragraph, so this is exactly what an import produces."
          actions={
            <Button variant="primary" onClick={() => void runPreview()} disabled={previewBusy} title="Save and run the importer">
              {previewBusy ? <Spinner /> : null}
              Run preview
            </Button>
          }
        >
          <CardBody style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <label className={c.field}>
              Sample text
              <Textarea
                value={sample}
                onChange={(e) => setSample(e.target.value)}
                title="Text fed to the importer"
                style={{ height: 90, fontSize: 12 }}
              />
            </label>
            {previewError ? (
              <span className={c.fieldError}>Preview failed. {previewError}</span>
            ) : preview === null ? (
              <Empty dashed>Run the preview to see the slides this template produces.</Empty>
            ) : preview.length === 0 ? (
              <Empty dashed>The importer returned no slides for this sample.</Empty>
            ) : (
              <>
                <span className={c.fieldHint}>
                  {preview.length} slide{preview.length === 1 ? '' : 's'}
                </span>
                <div className={c.previewStrip}>
                  {preview.map((slide, i) => (
                    <div key={slide.id} className={c.previewSlide}>
                      <SlideView slide={slide} width={168} />
                      <div className={c.previewIndex}>{i + 1}</div>
                    </div>
                  ))}
                </div>
              </>
            )}
          </CardBody>
        </Card>
      </div>

      <IconLibrary
        open={iconOpen}
        current={draft.glyph ?? ''}
        onClose={() => setIconOpen(false)}
        onPick={(glyph) => {
          set('glyph', glyph)
          setIconOpen(false)
        }}
      />

      <ConfirmDialog
        open={discardOpen}
        title="Discard changes"
        danger
        confirmLabel="Discard"
        message="This template has unsaved changes. Leaving now loses them."
        onConfirm={onClose}
        onClose={() => setDiscardOpen(false)}
      />
    </div>
  )
}

/* ------------------------------------------------------- icon library */

const IconLibrary: React.FC<{
  open: boolean
  current: string
  onClose: () => void
  onPick: (glyph: string) => void
}> = ({ open, current, onClose, onPick }) => {
  const [cat, setCat] = useState('All')
  const [query, setQuery] = useState('')

  const q = query.trim().toLowerCase()
  const icons = ICON_LIB.filter(
    ([glyph, name, category]) =>
      (cat === 'All' || category === cat) && (q === '' || name.toLowerCase().includes(q) || glyph === q)
  )

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Select an icon"
      sub="Shown on the template in lists and menus."
      width={720}
      footer={
        <Button onClick={onClose} title="Cancel (Esc)">
          Cancel
        </Button>
      }
      beforeBody={
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12, padding: '14px 20px 0' }}>
          <Input
            size="md"
            value={query}
            placeholder="Search icons"
            title="Search icons by name"
            onChange={(e) => setQuery(e.target.value)}
          />
          <div className={c.iconCats}>
            {ICON_CATS.map((k) => (
              <button
                key={k}
                type="button"
                className={cx(c.pill, cat === k && c.pillOn)}
                aria-pressed={cat === k}
                onClick={() => setCat(k)}
              >
                {k}
              </button>
            ))}
          </div>
        </div>
      }
    >
      {icons.length === 0 ? (
        <Empty dashed>No icons match “{query}”.</Empty>
      ) : (
        <div className={c.iconGrid}>
          {icons.map(([glyph, name]) => (
            <button
              key={name}
              type="button"
              className={cx(c.iconCell, current === glyph && c.iconCellOn)}
              title={name}
              aria-label={name}
              onClick={() => onPick(glyph)}
            >
              {glyph}
            </button>
          ))}
        </div>
      )}
    </Modal>
  )
}

/**
 * Import text (Shift+I).
 *
 * Paste or drop lyrics, notes or any other text, see the resulting slides
 * before committing, then send them to a new presentation or the open one.
 * Splitting runs through `doc:importText`; AI templates run through
 * `ai:slidesFromText`, which costs a round trip, so those preview on request
 * rather than on every keystroke.
 *
 * One window for every kind of text, and it does not ask which (22 Dec): the
 * words say whether they are lyrics (shared/lyrics.ts), and lyrics and other
 * text each keep their own template, Lines per slide and folder, so a song
 * comes up two lines a slide with the songs and notes a paragraph a slide
 * with the rest. Section labels in pasted lyrics become the slides' groups.
 * The AI slide builder is the same window started on an AI template.
 *
 * Import always works from the text in the box. The preview on screen is only
 * reused when it was made from exactly that text and template, so an import
 * clicked a moment after a keystroke does not bring in the text as it was. And
 * closing the dialog by any route — Cancel, Esc, the backdrop, ✕ — ends an
 * import that is still waiting on the AI: nothing is made after it closed.
 */
import { sectionInEnglish } from '@shared/section-names'
import { tr, trn } from '@shared/i18n'
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { Slide } from '@shared/types'
import { textIsLyrics } from '@shared/lyrics'
import { folderTree, indentedName } from '@/lib/folders'
import { useAiEntitlement } from '@/hooks/useEntitlement'
import { LockNote } from '@/components/Locked'
import { AiProviderNeeded } from '@/components/AiProviderNeeded'
import { useAiProvider } from '@/hooks/useAiProvider'
import { useStore } from '@/store'
import { Button, Input, Modal, Select, Spinner, Textarea, useToast, cx } from '@/components/ui'
import { SlideView } from '@/components/slide/SlideView'
import { keepDrawn } from './previewSlides'
import {
  QUICK_IMPORT_LINES,
  folderFor,
  rememberAddTo,
  rememberQuickImport,
  rememberedPlaylist,
  rememberedQuickImport,
  rememberedTextImport,
  textWay,
  type QuickImportWay
} from '@/lib/addTo'
import s from './overlays.module.css'

type Destination = 'active' | 'new'
/** What the dialog was opened as: see the header. */
type Mode = 'text' | 'ai'

const THUMB = 132

/** A section label such as "[Chorus]", "Verse 2:" or "Bridge", which names no song. */
const SECTION_LABEL =
  /^\[[^\]]+\]$|^\p{L}[\p{L}\p{M} -]{0,18}\s*\d{0,2}\s*[:：]$|^(verse|chorus|bridge|pre-?chorus|tag|intro|ending|outro|interlude|vamp|refrain)\s*\d*$/iu

/** What a preview was made from: it is only current while neither the text nor how it is split changed. */
const previewKey = (body: string, templateId: string, lines: number): string => `${templateId}\n${templateId ? 0 : lines}\n${body}`

/** How the text is split with no template: Lines per slide, or a whole block a slide. */
const splitOptions = (templateId: string, lines: number): { linesPerSlide: number } | undefined =>
  !templateId && lines > 0 ? { linesPerSlide: lines } : undefined

const firstLine = (text: string): string => {
  const line = text
    .split('\n')
    .map((l) => l.trim())
    .find((l) => l && !SECTION_LABEL.test(sectionInEnglish(l))) ?? ''
  return line.slice(0, 60)
}

/** A thumbnail's slide: drawn again only for a slide that changed, not for its number moving. */
const PreviewSlide = React.memo(function PreviewSlide({ slide }: { slide: Slide }) {
  return <SlideView transparency still deferFit slide={slide} width={THUMB} />
})

/**
 * The slides the text makes, side by side. Its own component, so a key typed
 * in the box does not draw the thumbnails again; a new split draws only the
 * slides that changed (previewSlides.ts). The strip shows five or so at a
 * time, and those beyond it are fitted as they are scrolled near.
 */
const PreviewStrip = React.memo(function PreviewStrip({ slides }: { slides: Slide[] }) {
  const drawn = useRef<Slide[]>([])
  const shown = useMemo(() => keepDrawn(drawn.current, slides), [slides])
  useEffect(() => {
    drawn.current = shown
  }, [shown])
  return (
    <div className={s.qiPreview} data-fit-root="">
      {shown.map((slide, i) => (
        <div key={slide.id} className={s.qiThumb} data-fit-cell="">
          <span className={s.qiThumbFrame}>
            <PreviewSlide slide={slide} />
          </span>
          <span className={s.qiThumbLabel}>{String(i + 1).padStart(2, '0')}</span>
        </div>
      ))}
    </div>
  )
})

export const QuickImportModal: React.FC = () => {
  const open = useStore((st) => st.quickImportOpen)
  const setOverlay = useStore((st) => st.setOverlay)
  const templates = useStore((st) => st.templates)
  const slideBuilder = useAiEntitlement()
  const ai = useAiProvider()
  const items = useStore((st) => st.items)
  const activeItemId = useStore((st) => st.activeItemId)
  const folders = useStore((st) => st.folders)
  const playlists = useStore((st) => st.playlists)
  const { push } = useToast()

  const activeItem = items.find((i) => i.id === activeItemId) ?? null

  const [mode, setMode] = useState<Mode>('text')
  const [text, setText] = useState('')
  const [templateId, setTemplateId] = useState('')
  /** Lines per slide with no template; 0 is a whole blank-line separated block a slide. */
  const [lines, setLines] = useState(0)
  const [dest, setDest] = useState<Destination>('new')
  /** What was imported last, lyrics or other text: offered again until the words say. */
  const [last, setLast] = useState<Exclude<QuickImportWay, 'ai'>>('song')
  /*
   * A new item needs a home. The library is the entry point — nothing exists
   * outside a folder — and a running order is a separate, optional question.
   */
  const [folderId, setFolderId] = useState('')
  const [playlistId, setPlaylistId] = useState('')
  const [name, setName] = useState('')
  const [slides, setSlides] = useState<Slide[]>([])
  const [previewBusy, setPreviewBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [importing, setImporting] = useState(false)
  const [dragOver, setDragOver] = useState(false)
  const [reload, setReload] = useState(0)
  /** Why the splitter fell back, when it did. */
  const [warning, setWarning] = useState<string | null>(null)
  const requestRef = useRef(0)
  /** Counts opens, closes and imports: an import that finds it changed has been cancelled. */
  const runRef = useRef(0)
  /** The text and template the slides on screen came from. */
  const previewOf = useRef('')
  /** What the operator set in this opening, which the words leave alone. */
  const chosen = useRef({ template: false, lines: false, folder: false })

  const template = templates.find((t) => t.id === templateId) ?? null
  const isAi = template?.processing === 'ai'
  /** Whether the words are lyrics; null with none, or too few to say. */
  const lyrics = useMemo(() => textIsLyrics(text), [text])
  /** Whose template, Lines per slide and folder are offered. */
  const way: QuickImportWay =
    mode === 'ai' ? 'ai' : lyrics !== null ? (lyrics ? 'song' : 'text') : dest === 'active' && activeItem ? textWay(activeItem.kind) : last

  const close = useCallback(() => setOverlay({ quickImportOpen: false }), [setOverlay])

  /** The template, Lines per slide and folder this kind of text used last, but for those already set by hand. */
  const applyChoicesOf = useCallback((way: QuickImportWay) => {
    const st = useStore.getState()
    const last = rememberedQuickImport(way)
    // The first time, the AI template for the builder and none otherwise.
    if (!chosen.current.template) setTemplateId(last.templateId ?? (way === 'ai' ? (st.templates.find((t) => t.processing === 'ai')?.id ?? '') : ''))
    if (!chosen.current.lines) setLines(last.lines)
    if (!chosen.current.folder) setFolderId(folderFor(way === 'song'))
  }, [])

  useEffect(() => {
    // Opening or closing ends whatever import was waiting.
    runRef.current += 1
    setImporting(false)
    // And whatever preview was: an AI answer from before a close would fill the next one's empty box.
    requestRef.current += 1
    setPreviewBusy(false)
    if (!open) return
    const opened: Mode = open === 'ai' ? 'ai' : 'text'
    setMode(opened)
    setText('')
    setSlides([])
    setError(null)
    setWarning(null)
    previewOf.current = ''
    setDragOver(false)
    setName('')
    chosen.current = { template: false, lines: false, folder: false }
    const st = useStore.getState()
    // What was chosen last time comes back (13 Dec: every open started over); the template, lines and folder below.
    const before = rememberedTextImport()
    setLast(textWay(before.kind ?? 'song'))
    setDest(opened === 'text' && st.activeItemId ? (before.dest ?? 'new') : st.activeItemId ? 'active' : 'new')
    setPlaylistId(rememberedPlaylist() ?? st.activePlaylistId ?? '')
  }, [open])

  // After the above, which clears what was set by hand; and again when the words say it is the other kind.
  useEffect(() => {
    if (open) applyChoicesOf(way)
  }, [open, way, applyChoicesOf])

  /* Live preview for the cheap, local splitters. */
  useEffect(() => {
    if (!open) return
    const body = text.trim()
    if (!body || isAi) {
      setSlides([])
      setWarning(null)
      previewOf.current = ''
      setPreviewBusy(false)
      return
    }
    const id = ++requestRef.current
    setPreviewBusy(true)
    const timer = setTimeout(() => {
      void (async () => {
        try {
          const res = await window.autosermon['doc:importText'](body, templateId || null, null, splitOptions(templateId, lines))
          if (requestRef.current !== id) return
          setSlides(res.slides)
          setWarning(res.warning ?? null)
          previewOf.current = previewKey(body, templateId, lines)
          setError(null)
        } catch (err) {
          if (requestRef.current !== id) return
          setSlides([])
          setWarning(null)
          previewOf.current = ''
          setError(err instanceof Error ? err.message : String(err))
        } finally {
          if (requestRef.current === id) setPreviewBusy(false)
        }
      })()
    }, 350)
    return () => clearTimeout(timer)
  }, [open, text, templateId, lines, isAi, reload])

  const runAiPreview = useCallback(async () => {
    const body = text.trim()
    if (!body) return
    // The toolbar badge is only a hint; this is the check that actually holds.
    // Splitting templates still work, so a Free operator keeps a usable import.
    if (!slideBuilder.allowed) {
      setSlides([])
      setError(slideBuilder.message)
      return
    }
    const id = ++requestRef.current
    setPreviewBusy(true)
    setError(null)
    setWarning(null)
    try {
      const made = await window.autosermon['ai:slidesFromText'](body, templateId || null)
      if (requestRef.current === id) {
        setSlides(made)
        previewOf.current = previewKey(body, templateId, lines)
      }
    } catch (err) {
      if (requestRef.current === id) {
        setSlides([])
        setError(err instanceof Error ? err.message : String(err))
      }
    } finally {
      if (requestRef.current === id) setPreviewBusy(false)
    }
  }, [text, templateId, lines, slideBuilder])

  const readFile = useCallback(async (file: File) => {
    try {
      const body = await file.text()
      setText(body)
      setName((n) => n || file.name.replace(/\.[^.]+$/, ''))
    } catch {
      setError(tr('Could not read {name}.', { name: file.name }))
    }
  }, [])

  const doImport = useCallback(async () => {
    const body = text.trim()
    if (!body) return
    // The same check as the preview's: the badge on the toolbar is only a hint.
    if (isAi && !slideBuilder.allowed) {
      setError(slideBuilder.message)
      return
    }
    const run = ++runRef.current
    setImporting(true)
    setError(null)
    try {
      let made = slides
      // The preview is reused only when it came from this very text, template and Lines per slide.
      if (!made.length || previewOf.current !== previewKey(body, templateId, lines)) {
        made = isAi
          ? await window.autosermon['ai:slidesFromText'](body, templateId || null)
          : (await window.autosermon['doc:importText'](body, templateId || null, null, splitOptions(templateId, lines))).slides
      }
      // Cancelled while it was working: make nothing.
      if (runRef.current !== run) return
      if (!made.length) {
        setError(tr('No slides from this text. Try another template.'))
        return
      }
      const st = useStore.getState()
      const itemName = name.trim() || firstLine(body) || tr('Imported text')
      const intoOpen = dest === 'active' && st.activeItemId !== null
      if (!intoOpen) rememberAddTo(way === 'song', folderId || null, playlistId || null)
      rememberQuickImport(way, templateId, intoOpen ? 'active' : 'new', lines)
      const targetId =
        intoOpen && st.activeItemId
          ? st.activeItemId
          : (
              await st.createItem({
                name: itemName,
                folderId: folderId || st.folders[0]?.id || null,
                playlistId: playlistId || null
              })
            ).id
      // Made from text, so they take the presentation's theme — the default one, for a new one.
      await st.addNewSlides(targetId, made)
      st.setActiveItem(targetId)
      st.setScreen('service')
      push('success', trn(made.length, 'Imported {n} slide.', 'Imported {n} slides.'))
      close()
    } catch (err) {
      if (runRef.current === run) setError(err instanceof Error ? err.message : String(err))
    } finally {
      if (runRef.current === run) setImporting(false)
    }
  }, [text, slides, isAi, slideBuilder, templateId, lines, name, dest, way, folderId, playlistId, push, close])

  return (
    <Modal
      open={open !== false}
      onClose={close}
      width={720}
      title={mode === 'ai' ? tr('AI slide builder') : tr('Import text')}
      footer={
        <>
          <span style={{ flex: 1, fontSize: 12, color: 'var(--fg-subtle)' }}>
            {previewBusy
              ? tr('Building preview…')
              : slides.length
                ? trn(slides.length, '{n} slide ready', '{n} slides ready')
                : ''}
          </span>
          <Button onClick={close} title={tr('Cancel (Esc)')}>
            {tr('Cancel')}
          </Button>
          <Button
            variant="primary"
            disabled={!text.trim() || importing}
            onClick={() => void doImport()}
          >
            {importing ? <Spinner /> : null}
            {tr('Import')}
          </Button>
        </>
      }
    >
      <div className={s.stack}>
        <div
          className={cx(s.qiDrop, dragOver && s.qiDropOn)}
          onDragOver={(e) => {
            e.preventDefault()
            setDragOver(true)
          }}
          onDragLeave={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragOver(false)
          }}
          onDrop={(e) => {
            e.preventDefault()
            setDragOver(false)
            const file = e.dataTransfer.files[0]
            if (file) void readFile(file)
          }}
        >
          <Textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder={tr('Paste text or drop a .txt or .md file\nUse [Chorus] on its own line to start a section')}
            style={{ height: 200, fontSize: 13 }}
            aria-label={tr('Text to import')}
          />
        </div>

        <div className={s.qiOptions}>
          <label className={s.fieldLabel}>
            {tr('Import into')}
            <Select
              size="md"
              value={dest}
              onChange={(e) => setDest(e.target.value as Destination)}
            >
              <option value="new">{tr('New presentation')}</option>
              <option value="active" disabled={!activeItem}>
                {activeItem ? tr('Add to “{name}”', { name: activeItem.name }) : tr('No presentation is open')}
              </option>
            </Select>
          </label>

          <label className={s.fieldLabel}>
            {tr('Template')}
            <Select
              size="md"
              value={templateId}
              onChange={(e) => {
                chosen.current.template = true
                setTemplateId(e.target.value)
              }}
            >
              <option value="">{tr('No template')}</option>
              {templates.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                  {t.processing === 'ai' ? ` · ${tr('AI')}` : t.processing === 'regex' ? ' · Regex' : t.processing === 'javascript' ? ` · ${tr('Script')}` : ''}
                </option>
              ))}
            </Select>
          </label>

          {!templateId && (
            <label className={s.fieldLabel}>
              {tr('Lines per slide')}
              <Select
                size="md"
                value={String(lines)}
                onChange={(e) => {
                  chosen.current.lines = true
                  setLines(Number(e.target.value) || 0)
                }}
                title={tr('A blank line also starts a new slide')}
              >
                {QUICK_IMPORT_LINES.map((n) => (
                  <option key={n} value={String(n)}>
                    {n === 0 ? tr('No limit') : n}
                  </option>
                ))}
              </Select>
            </label>
          )}

          {dest === 'new' && (
            <>
              <label className={s.fieldLabel}>
                {tr('Name')}
                <Input
                  size="md"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder={firstLine(text) || tr('Imported text')}
                  aria-label={tr('Presentation name')}
                />
              </label>
              <label className={s.fieldLabel}>
                {tr('Library folder')}
                <Select
                  size="md"
                  value={folderId}
                  aria-label={tr('Library folder')}
                  onChange={(e) => {
                    chosen.current.folder = true
                    setFolderId(e.target.value)
                  }}
                >
                  {folderTree(folders).map((row) => (
                    <option key={row.folder.id} value={row.folder.id}>
                      {indentedName(row)}
                    </option>
                  ))}
                </Select>
              </label>
              <label className={s.fieldLabel}>
                {tr('Playlist (optional)')}
                <Select
                  size="md"
                  value={playlistId}
                  aria-label={tr('Playlist')}
                  onChange={(e) => setPlaylistId(e.target.value)}
                >
                  <option value="">{tr('Not in a playlist')}</option>
                  {playlists.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </Select>
              </label>
            </>
          )}
        </div>

        {error && (
          <div className={s.errorBox}>
            <span style={{ flex: 1 }}>{error}</span>
            <Button size="xs" onClick={() => (isAi ? void runAiPreview() : setReload((n) => n + 1))}>
              {tr('Retry')}
            </Button>
          </div>
        )}

        {warning && !error && <div className={s.noteBox}>{warning}</div>}

        {isAi && !slideBuilder.allowed && <LockNote gate={slideBuilder} />}

        {isAi && slideBuilder.allowed && !ai.ready && (
          <AiProviderNeeded
            message={template ? tr('{name} needs an AI provider', { name: template.name }) : tr('This template needs an AI provider')}
            onNavigate={() => setOverlay({ quickImportOpen: false })}
          />
        )}

        {isAi && slideBuilder.allowed && ai.ready && (
          <div className={s.noteBox}>
            <div className={s.rowBetween}>
              <span>{tr('{name} uses AI', { name: template?.name ?? '' })}</span>
              <Button size="sm" disabled={!text.trim() || previewBusy} onClick={() => void runAiPreview()}>
                {previewBusy ? <Spinner /> : null}
                {tr('Preview with AI')}
              </Button>
            </div>
          </div>
        )}

        <div className={s.sectionLabel}>{tr('Preview')}</div>
        {previewBusy && !slides.length ? (
          <div className={s.busyRow}>
            <Spinner />
            {tr('Building slides…')}
          </div>
        ) : slides.length ? (
          <PreviewStrip slides={slides} />
        ) : (
          <div className={`${s.noteBox} ${s.noteBoxDashed}`}>
            {text.trim()
              ? isAi
                ? tr('Preview with AI to see the slides')
                : tr('No slides from this text')
              : tr('Slides appear here as you type')}
          </div>
        )}
      </div>
    </Modal>
  )
}

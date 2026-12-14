/**
 * Quick import (Shift+I).
 *
 * Paste or drop sermon notes, pick the template that shapes them, see the
 * resulting slides before committing, then send them to the active item or a
 * brand new one. Splitting runs through `doc:importText`; AI templates run
 * through `ai:slidesFromText`, which costs a round trip, so those preview on
 * request rather than on every keystroke.
 *
 * The same dialog opens three ways, and each opens it set up for its job: as
 * New song it makes a song — the only kind of item the song follower follows,
 * and one the app could not make at all before — with section labels in the
 * pasted lyrics read as the slides' groups; as the AI slide builder it starts
 * on an AI template; as Quick import it is as it always was.
 *
 * Import always works from the text in the box. The preview on screen is only
 * reused when it was made from exactly that text and template, so an import
 * clicked a moment after a keystroke does not bring in the text as it was. And
 * closing the dialog by any route — Cancel, Esc, the backdrop, ✕ — ends an
 * import that is still waiting on the AI: nothing is made after it closed.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ItemKind, Slide } from '@shared/types'
import { folderTree, indentedName } from '@/lib/folders'
import { useAiEntitlement } from '@/hooks/useEntitlement'
import { LockNote } from '@/components/Locked'
import { AiProviderNeeded } from '@/components/AiProviderNeeded'
import { useAiProvider } from '@/hooks/useAiProvider'
import { useStore } from '@/store'
import { Button, Input, Modal, Select, Spinner, Textarea, useToast, cx } from '@/components/ui'
import { SlideView } from '@/components/slide/SlideView'
import { keepDrawn } from './previewSlides'
import { rememberAddTo, rememberQuickImport, rememberedFolder, rememberedPlaylist, rememberedQuickImport } from '@/lib/addTo'
import s from './overlays.module.css'

type Destination = 'active' | 'new'
/** What the dialog was opened as: see the header. */
type Mode = 'text' | 'song' | 'ai'

const THUMB = 132
/** A song's accent in the sidebar, as the importers give one. */
const SONG_COLOR = '#e0407a'

/** A section label such as "[Chorus]", "Verse 2:" or "Bridge", which names no song. */
const SECTION_LABEL =
  /^\[[^\]]+\]$|^[A-Za-z][A-Za-z -]{0,18}\s*\d{0,2}\s*:$|^(verse|chorus|bridge|pre-?chorus|tag|intro|ending|outro|interlude|vamp|refrain)\s*\d*$/i

/** What a preview was made from: it is only current while neither the text nor the template changed. */
const previewKey = (body: string, templateId: string): string => `${templateId}\n${body}`

const firstLine = (text: string): string => {
  const line = text
    .split('\n')
    .map((l) => l.trim())
    .find((l) => l && !SECTION_LABEL.test(l)) ?? ''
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
  const [dest, setDest] = useState<Destination>('active')
  /** What a new item is made as. */
  const [kind, setKind] = useState<Extract<ItemKind, 'presentation' | 'song'>>('presentation')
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

  const template = templates.find((t) => t.id === templateId) ?? null
  const isAi = template?.processing === 'ai'

  const close = useCallback(() => setOverlay({ quickImportOpen: false }), [setOverlay])

  useEffect(() => {
    // Opening or closing ends whatever import was waiting.
    runRef.current += 1
    setImporting(false)
    // And whatever preview was: an AI answer from before a close would fill the next one's empty box.
    requestRef.current += 1
    setPreviewBusy(false)
    if (!open) return
    const opened: Mode = open === 'song' ? 'song' : open === 'ai' ? 'ai' : 'text'
    setMode(opened)
    setText('')
    setSlides([])
    setError(null)
    setWarning(null)
    previewOf.current = ''
    setDragOver(false)
    setName('')
    const st = useStore.getState()
    /*
     * What this way in chose last time comes back: the template, where the
     * text went and a new item's type (13 Dec: every open started over).
     */
    const last = rememberedQuickImport(opened)
    // A new song is always a new item, filed with the songs unless the operator says otherwise.
    setKind(opened === 'song' ? 'song' : (last.kind ?? 'presentation'))
    setDest(opened === 'song' || !activeItemId ? 'new' : (last.dest ?? 'active'))
    const songs = st.folders.find((f) => f.parentId === null && f.name.toLowerCase() === 'songs')
    // The folder and playlist chosen last time come first, kept in Settings across restarts.
    setFolderId(
      rememberedFolder(opened === 'song') ??
        (opened === 'song' ? songs?.id : st.items.find((i) => i.id === activeItemId)?.folderId) ??
        st.folders[0]?.id ??
        ''
    )
    const playlist = rememberedPlaylist()
    setPlaylistId(playlist ?? st.activePlaylistId ?? '')
    // Each way in starts on the template it used last; the first time, the AI one for the builder and none otherwise.
    setTemplateId(last.templateId ?? (opened === 'ai' ? (st.templates.find((t) => t.processing === 'ai')?.id ?? '') : ''))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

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
          const res = await window.autosermon['doc:importText'](body, templateId || null)
          if (requestRef.current !== id) return
          setSlides(res.slides)
          setWarning(res.warning ?? null)
          previewOf.current = previewKey(body, templateId)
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
  }, [open, text, templateId, isAi, reload])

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
        previewOf.current = previewKey(body, templateId)
      }
    } catch (err) {
      if (requestRef.current === id) {
        setSlides([])
        setError(err instanceof Error ? err.message : String(err))
      }
    } finally {
      if (requestRef.current === id) setPreviewBusy(false)
    }
  }, [text, templateId, slideBuilder])

  const readFile = useCallback(async (file: File) => {
    try {
      const body = await file.text()
      setText(body)
      setName((n) => n || file.name.replace(/\.[^.]+$/, ''))
    } catch {
      setError(`Could not read ${file.name}.`)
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
      // The preview is reused only when it came from this very text and template.
      if (!made.length || previewOf.current !== previewKey(body, templateId)) {
        made = isAi
          ? await window.autosermon['ai:slidesFromText'](body, templateId || null)
          : (await window.autosermon['doc:importText'](body, templateId || null)).slides
      }
      // Cancelled while it was working: make nothing.
      if (runRef.current !== run) return
      if (!made.length) {
        setError('That text produced no slides; try a different template.')
        return
      }
      const st = useStore.getState()
      const itemName = name.trim() || firstLine(body) || 'Imported text'
      if (dest !== 'active' || !st.activeItemId) rememberAddTo(kind === 'song', folderId || null, playlistId || null)
      rememberQuickImport(mode, templateId, dest === 'active' && st.activeItemId ? 'active' : 'new', kind)
      const targetId =
        dest === 'active' && st.activeItemId
          ? st.activeItemId
          : (
              await st.createItem({
                name: itemName,
                kind,
                ...(kind === 'song' ? { color: SONG_COLOR } : {}),
                folderId: folderId || st.folders[0]?.id || null,
                playlistId: playlistId || null
              })
            ).id
      // Made from text, so they take the item's theme — the default one, for a new item.
      await st.addNewSlides(targetId, made)
      st.setActiveItem(targetId)
      st.setScreen('service')
      push('success', `Imported ${made.length} slide${made.length === 1 ? '' : 's'}.`)
      close()
    } catch (err) {
      if (runRef.current === run) setError(err instanceof Error ? err.message : String(err))
    } finally {
      if (runRef.current === run) setImporting(false)
    }
  }, [text, slides, isAi, slideBuilder, templateId, name, dest, kind, folderId, playlistId, push, close, mode])

  return (
    <Modal
      open={open !== false}
      onClose={close}
      width={720}
      title={mode === 'song' ? 'New song' : mode === 'ai' ? 'AI slide builder' : 'Quick import'}
      footer={
        <>
          <span style={{ flex: 1, fontSize: 12, color: 'var(--fg-subtle)' }}>
            {previewBusy
              ? 'Building preview…'
              : slides.length
                ? `${slides.length} slide${slides.length === 1 ? '' : 's'} ready`
                : ''}
          </span>
          <Button onClick={close} title="Cancel (Esc)">
            Cancel
          </Button>
          <Button
            variant="primary"
            disabled={!text.trim() || importing}
            onClick={() => void doImport()}
          >
            {importing ? <Spinner /> : null}
            Import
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
            placeholder={
              mode === 'song'
                ? 'Paste lyrics, with section names like [Chorus] on their own line'
                : 'Paste text or drop a .txt or .md file'
            }
            style={{ height: 200, fontSize: 13 }}
            aria-label="Text to import"
          />
        </div>

        <div className={s.qiOptions}>
          <label className={s.fieldLabel}>
            Template
            <Select
              size="md"
              value={templateId}
              onChange={(e) => setTemplateId(e.target.value)}
              title="How the text is split into slides"
            >
              <option value="">No template — split on blank lines</option>
              {templates.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                  {t.processing === 'ai' ? ' · AI' : t.processing === 'regex' ? ' · Regex' : t.processing === 'javascript' ? ' · Script' : ''}
                </option>
              ))}
            </Select>
          </label>

          {mode !== 'song' && (
            <label className={s.fieldLabel}>
              Import into
              <Select
                size="md"
                value={dest}
                onChange={(e) => setDest(e.target.value as Destination)}
              >
                <option value="active" disabled={!activeItem}>
                  {activeItem ? `Append to “${activeItem.name}”` : 'No item is open'}
                </option>
                <option value="new">New service item…</option>
              </Select>
            </label>
          )}

          {dest === 'new' && (
            <>
              {mode !== 'song' && (
                <label className={s.fieldLabel}>
                  Type
                  <Select
                    size="md"
                    value={kind}
                    aria-label="Item type"
                    onChange={(e) => setKind(e.target.value === 'song' ? 'song' : 'presentation')}
                  >
                    <option value="presentation">Presentation</option>
                    <option value="song">Song</option>
                  </Select>
                </label>
              )}
              <label className={s.fieldLabel}>
                {kind === 'song' ? 'Song title' : 'Item name'}
                <Input
                  size="md"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder={firstLine(text) || (kind === 'song' ? 'Song title' : 'Imported text')}
                  aria-label="New item name"
                />
              </label>
              <label className={s.fieldLabel}>
                Library folder
                <Select
                  size="md"
                  value={folderId}
                  aria-label="Library folder"
                  onChange={(e) => setFolderId(e.target.value)}
                >
                  {folderTree(folders).map((row) => (
                    <option key={row.folder.id} value={row.folder.id}>
                      {indentedName(row)}
                    </option>
                  ))}
                </Select>
              </label>
              <label className={s.fieldLabel}>
                Playlist (optional)
                <Select
                  size="md"
                  value={playlistId}
                  aria-label="Playlist"
                  onChange={(e) => setPlaylistId(e.target.value)}
                >
                  <option value="">Not in a playlist</option>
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
              Retry
            </Button>
          </div>
        )}

        {warning && !error && <div className={s.noteBox}>{warning}</div>}

        {isAi && !slideBuilder.allowed && <LockNote gate={slideBuilder} />}

        {isAi && slideBuilder.allowed && !ai.ready && (
          <AiProviderNeeded
            message={`${template?.name ?? 'This template'} needs an AI provider`}
            onNavigate={() => setOverlay({ quickImportOpen: false })}
          />
        )}

        {isAi && slideBuilder.allowed && ai.ready && (
          <div className={s.noteBox}>
            <div className={s.rowBetween}>
              <span>{template?.name} uses AI</span>
              <Button size="sm" disabled={!text.trim() || previewBusy} onClick={() => void runAiPreview()}>
                {previewBusy ? <Spinner /> : null}
                Preview with AI
              </Button>
            </div>
          </div>
        )}

        <div className={s.sectionLabel}>Preview</div>
        {previewBusy && !slides.length ? (
          <div className={s.busyRow}>
            <Spinner />
            Building slides…
          </div>
        ) : slides.length ? (
          <PreviewStrip slides={slides} />
        ) : (
          <div className={`${s.noteBox} ${s.noteBoxDashed}`}>
            {text.trim()
              ? isAi
                ? 'Preview with AI to see the slides'
                : 'That text produced no slides'
              : 'Slides appear here as you type'}
          </div>
        )}
      </div>
    </Modal>
  )
}

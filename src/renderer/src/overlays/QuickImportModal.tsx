/**
 * Quick import (Shift+I).
 *
 * Paste or drop sermon notes, pick the template that shapes them, see the
 * resulting slides before committing, then send them to the active item or a
 * brand new one. Splitting runs through `doc:importText`; AI templates run
 * through `ai:slidesFromText`, which costs a round trip, so those preview on
 * request rather than on every keystroke.
 */
import React, { useCallback, useEffect, useRef, useState } from 'react'
import type { Slide } from '@shared/types'
import { useAiEntitlement } from '@/hooks/useEntitlement'
import { LockNote } from '@/components/Locked'
import { useStore } from '@/store'
import { Button, Input, Modal, Select, Spinner, Textarea, useToast, cx } from '@/components/ui'
import { SlideView } from '@/components/slide/SlideView'
import s from './overlays.module.css'

type Destination = 'active' | 'new'

const THUMB = 132

const firstLine = (text: string): string => {
  const line = text.split('\n').map((l) => l.trim()).find(Boolean) ?? ''
  return line.slice(0, 60)
}

export const QuickImportModal: React.FC = () => {
  const open = useStore((st) => st.quickImportOpen)
  const setOverlay = useStore((st) => st.setOverlay)
  const templates = useStore((st) => st.templates)
  const slideBuilder = useAiEntitlement('aiSlideBuilder', 'credits')
  const items = useStore((st) => st.items)
  const activeItemId = useStore((st) => st.activeItemId)
  const folders = useStore((st) => st.folders)
  const playlists = useStore((st) => st.playlists)
  const { push } = useToast()

  const activeItem = items.find((i) => i.id === activeItemId) ?? null

  const [text, setText] = useState('')
  const [templateId, setTemplateId] = useState('')
  const [dest, setDest] = useState<Destination>('active')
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
  const requestRef = useRef(0)

  const template = templates.find((t) => t.id === templateId) ?? null
  const isAi = template?.processing === 'ai'

  const close = useCallback(() => setOverlay({ quickImportOpen: false }), [setOverlay])

  useEffect(() => {
    if (!open) return
    setText('')
    setSlides([])
    setError(null)
    setDragOver(false)
    setName('')
    setDest(activeItemId ? 'active' : 'new')
    const st = useStore.getState()
    setFolderId(st.items.find((i) => i.id === activeItemId)?.folderId ?? st.folders[0]?.id ?? '')
    setPlaylistId(st.activePlaylistId ?? '')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  /* Live preview for the cheap, local splitters. */
  useEffect(() => {
    if (!open) return
    const body = text.trim()
    if (!body || isAi) {
      setSlides([])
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
          setError(null)
        } catch (err) {
          if (requestRef.current !== id) return
          setSlides([])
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
    try {
      const made = await window.autosermon['ai:slidesFromText'](body, templateId || null)
      if (requestRef.current === id) setSlides(made)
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
    setImporting(true)
    setError(null)
    try {
      let made = slides
      if (!made.length) {
        made = isAi
          ? await window.autosermon['ai:slidesFromText'](body, templateId || null)
          : (await window.autosermon['doc:importText'](body, templateId || null)).slides
      }
      if (!made.length) {
        setError('That text produced no slides. Try a different template.')
        return
      }
      const st = useStore.getState()
      const itemName = name.trim() || firstLine(body) || 'Imported text'
      const targetId =
        dest === 'active' && st.activeItemId
          ? st.activeItemId
          : (
              await st.createItem({
                name: itemName,
                kind: 'presentation',
                folderId: folderId || st.folders[0]?.id || null,
                playlistId: playlistId || null
              })
            ).id
      await st.addSlides(targetId, made)
      st.setActiveItem(targetId)
      st.setScreen('service')
      push('success', `Imported ${made.length} slide${made.length === 1 ? '' : 's'}.`)
      close()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setImporting(false)
    }
  }, [text, slides, isAi, templateId, name, dest, folderId, playlistId, push, close])

  return (
    <Modal
      open={open}
      onClose={close}
      width={720}
      title="Quick import"
      sub="Paste or drop text, choose how it should be split, then send it to a service item."
      footer={
        <>
          <span style={{ flex: 1, fontSize: 12, color: 'var(--fg-subtle)' }}>
            {previewBusy ? 'Building preview…' : slides.length ? `${slides.length} slides ready` : ''}
          </span>
          <Button onClick={close} title="Cancel (Esc)">
            Cancel
          </Button>
          <Button
            variant="primary"
            disabled={!text.trim() || importing}
            onClick={() => void doImport()}
            title="Create the slides"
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
            placeholder={'Paste your notes here.\n\nBlank lines separate slides unless the template says otherwise. You can also drop a .txt or .md file onto this box.'}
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

          <label className={s.fieldLabel}>
            Import into
            <Select
              size="md"
              value={dest}
              onChange={(e) => setDest(e.target.value as Destination)}
              title="Where the new slides go"
            >
              <option value="active" disabled={!activeItem}>
                {activeItem ? `Append to “${activeItem.name}”` : 'No item is open'}
              </option>
              <option value="new">New service item…</option>
            </Select>
          </label>

          {dest === 'new' && (
            <>
              <label className={s.fieldLabel}>
                Item name
                <Input
                  size="md"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder={firstLine(text) || 'Imported text'}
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
                  {folders.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.name}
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
            <Button
              size="xs"
              title="Try again"
              onClick={() => (isAi ? void runAiPreview() : setReload((n) => n + 1))}
            >
              Retry
            </Button>
          </div>
        )}

        {isAi && !slideBuilder.allowed && <LockNote gate={slideBuilder} />}

        {isAi && slideBuilder.allowed && (
          <div className={s.noteBox}>
            <div className={s.rowBetween}>
              <span>
                {template?.name} builds slides with AI, so the preview runs on request.
              </span>
              <Button
                size="sm"
                disabled={!text.trim() || previewBusy}
                onClick={() => void runAiPreview()}
                title="Ask the AI to build a preview"
              >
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
            Building the slides…
          </div>
        ) : slides.length ? (
          <div className={s.qiPreview}>
            {slides.map((slide, i) => (
              <div key={slide.id} className={s.qiThumb}>
                <span className={s.qiThumbFrame}>
                  <SlideView slide={slide} width={THUMB} />
                </span>
                <span className={s.qiThumbLabel}>{String(i + 1).padStart(2, '0')}</span>
              </div>
            ))}
          </div>
        ) : (
          <div className={`${s.noteBox} ${s.noteBoxDashed}`}>
            {text.trim()
              ? isAi
                ? 'Run the AI preview to see the slides this text will produce.'
                : 'That text produced no slides yet.'
              : 'Slides appear here as you type.'}
          </div>
        )}
      </div>
    </Modal>
  )
}

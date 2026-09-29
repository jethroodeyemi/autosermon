/**
 * Quick edit — change a slide's words without leaving the service.
 *
 * The full editor is for design work: layers, geometry, backgrounds. Mid-week
 * an operator mostly wants to fix a typo or reword a line, and opening the
 * whole editor for that loses their place in the running order.
 *
 * So this edits text only. It shows every text layer on the slide, because a
 * lower third or a reference line is often the thing that needs correcting,
 * and it leaves everything else about the slide untouched.
 */
import React, { useEffect, useRef, useState } from 'react'
import type { Slide, TextLayer } from '@shared/types'
import { Button, Modal, useToast } from '@/components/ui'
import { useStore } from '@/store'
import s from './overlays.module.css'
import { keyLabel } from '@/lib/chord'

const textLayersOf = (slide: Slide): TextLayer[] =>
  slide.layers.filter((l): l is TextLayer => l.kind === 'text')

export const QuickEditModal: React.FC = () => {
  const target = useStore((st) => st.quickEdit)
  const setOverlay = useStore((st) => st.setOverlay)
  const items = useStore((st) => st.items)
  const updateSlide = useStore((st) => st.updateSlide)
  const openEditor = useStore((st) => st.openEditor)
  const { push } = useToast()

  const item = items.find((i) => i.id === target?.itemId) ?? null
  const slide = target ? (item?.slides[target.slideIndex] ?? null) : null
  const layers = slide ? textLayersOf(slide) : []

  const [drafts, setDrafts] = useState<Record<string, string>>({})
  const [saving, setSaving] = useState(false)
  const first = useRef<HTMLTextAreaElement>(null)

  /* Reload the drafts whenever a different slide is opened. */
  useEffect(() => {
    if (!slide) return
    const next: Record<string, string> = {}
    for (const layer of textLayersOf(slide)) next[layer.id] = layer.text
    setDrafts(next)
    // Focus and select, so typing replaces the line straight away.
    window.setTimeout(() => {
      first.current?.focus()
      first.current?.select()
    }, 40)
  }, [target?.itemId, target?.slideIndex]) // eslint-disable-line react-hooks/exhaustive-deps

  if (!target || !item || !slide) return null

  const dirty = layers.some((l) => (drafts[l.id] ?? l.text) !== l.text)

  const close = (): void => setOverlay({ quickEdit: null })

  const save = async (): Promise<void> => {
    if (!dirty) {
      close()
      return
    }
    setSaving(true)
    try {
      await updateSlide(item.id, target.slideIndex, (sl) => ({
        ...sl,
        layers: sl.layers.map((l) =>
          l.kind === 'text' && drafts[l.id] !== undefined ? { ...l, text: drafts[l.id] } : l
        )
      }))
      close()
    } catch (err) {
      push('error', `Could not save that edit. ${err instanceof Error ? err.message : ''}`.trim())
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal
      open
      onClose={close}
      width={560}
      title="Quick edit"
      sub={`Slide ${target.slideIndex + 1} of ${item.name} · text only`}
      footer={
        <>
          <Button
            title="Open the full editor for layout, media and layers"
            onClick={() => {
              close()
              openEditor(item.id, target.slideIndex)
            }}
          >
            Open full editor
          </Button>
          <span style={{ flex: 1 }} />
          <Button onClick={close} title="Discard this edit">
            Cancel
          </Button>
          <Button variant="primary" disabled={saving} onClick={() => void save()} title={`Save (${keyLabel('Mod+Enter')})`}>
            Save
          </Button>
        </>
      }
    >
      <div
        className={s.qeBody}
        onKeyDown={(e) => {
          // Enter alone inserts a line break — slide text is multi-line.
          if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
            e.preventDefault()
            void save()
          }
        }}
      >
        {layers.length === 0 ? (
          <p className={s.qeNone}>
            This slide has no text to edit. Use the full editor to add a text box, or to change its media and
            layout.
          </p>
        ) : (
          layers.map((layer, i) => (
            <label key={layer.id} className={s.qeField}>
              <span className={s.qeLabel}>{layer.name || (i === 0 ? 'Body' : `Text ${i + 1}`)}</span>
              <textarea
                ref={i === 0 ? first : undefined}
                className={s.qeInput}
                value={drafts[layer.id] ?? layer.text}
                rows={Math.min(10, Math.max(3, (drafts[layer.id] ?? layer.text).split('\n').length + 1))}
                spellCheck
                onChange={(e) => setDrafts((d) => ({ ...d, [layer.id]: e.target.value }))}
              />
            </label>
          ))
        )}
        <p className={s.qeHint}>
          {keyLabel('Mod+Enter')} saves. Everything else about the slide — background, size, position — is left alone.
        </p>
      </div>
    </Modal>
  )
}

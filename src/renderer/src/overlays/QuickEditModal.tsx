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
 *
 * What is typed is not thrown away quietly: leaving by Cancel, Esc, the ✕ or
 * a click outside asks first, and Open full editor saves the words on the way
 * so the editor opens on them.
 */
import React, { useEffect, useRef, useState } from 'react'
import type { Slide, TextLayer } from '@shared/types'
import { Button, ConfirmDialog, Modal, useToast } from '@/components/ui'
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
  /**
   * A save that failed. The slide in the store already shows the words (the
   * store applies a change before it is written), so without this the next
   * Save would find nothing different and close with the words never written.
   */
  const [unwritten, setUnwritten] = useState(false)
  /** Leaving with unsaved words waits on "Discard changes?". */
  const [confirming, setConfirming] = useState(false)
  const first = useRef<HTMLTextAreaElement>(null)

  /* Reload the drafts whenever a different slide is opened. */
  useEffect(() => {
    if (!slide) return
    const next: Record<string, string> = {}
    for (const layer of textLayersOf(slide)) next[layer.id] = layer.text
    setDrafts(next)
    setConfirming(false)
    setUnwritten(false)
    // Focus and select, so typing replaces the line straight away.
    window.setTimeout(() => {
      first.current?.focus()
      first.current?.select()
    }, 40)
  }, [target?.itemId, target?.slideIndex]) // eslint-disable-line react-hooks/exhaustive-deps

  if (!target || !item || !slide) return null

  const dirty = unwritten || layers.some((l) => (drafts[l.id] ?? l.text) !== l.text)

  const close = (): void => setOverlay({ quickEdit: null })

  /** Every way out that does not save goes through here. */
  const requestClose = (): void => {
    if (dirty) setConfirming(true)
    else close()
  }

  /** Writes the words into the slide; false when it could not. */
  const commit = async (): Promise<boolean> => {
    if (!dirty) return true
    setSaving(true)
    try {
      await updateSlide(item.id, target.slideIndex, (sl) => ({
        ...sl,
        layers: sl.layers.map((l) =>
          l.kind === 'text' && drafts[l.id] !== undefined ? { ...l, text: drafts[l.id] } : l
        )
      }))
      setUnwritten(false)
      return true
    } catch (err) {
      setUnwritten(true)
      push('error', `Could not save that edit. ${err instanceof Error ? err.message : ''}`.trim())
      return false
    } finally {
      setSaving(false)
    }
  }

  const save = async (): Promise<void> => {
    if (await commit()) close()
  }

  const openFullEditor = async (): Promise<void> => {
    if (!(await commit())) return
    close()
    openEditor(item.id, target.slideIndex)
  }

  return (
    <Modal
      open
      // While the question is up, Esc and the backdrop belong to it.
      onClose={confirming ? () => undefined : requestClose}
      width={560}
      title="Quick edit"
      sub={`Slide ${target.slideIndex + 1} of ${item.name}`}
      footer={
        <>
          <Button disabled={saving} onClick={() => void openFullEditor()}>
            Open full editor
          </Button>
          <span style={{ flex: 1 }} />
          <Button onClick={requestClose}>Cancel</Button>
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
          <p className={s.qeNone}>This slide has no text</p>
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
      </div>
      <ConfirmDialog
        open={confirming}
        title="Discard changes?"
        message="The words you typed on this slide are not saved"
        confirmLabel="Discard"
        danger
        onConfirm={close}
        onClose={() => setConfirming(false)}
      />
    </Modal>
  )
}

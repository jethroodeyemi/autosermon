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
 * What is typed is saved on the way out, as in ProPresenter's: Esc, the ✕, a
 * click outside and Open full editor all save it. Cancel lets it go, and asks
 * first.
 */
import { tr } from '@shared/i18n'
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
  /** Cancel with words typed, or leaving with words that could not be saved, waits on "Discard changes?". */
  const [confirming, setConfirming] = useState(false)
  const first = useRef<HTMLTextAreaElement>(null)

  /* Reload the drafts whenever a different slide is opened. */
  useEffect(() => {
    if (!slide) return
    const next: Record<string, string> = {}
    for (const layer of textLayersOf(slide)) next[layer.id] = layer.text
    setDrafts(next)
    setConfirming(false)
    // Focus and select, so typing replaces the line straight away.
    window.setTimeout(() => {
      first.current?.focus()
      first.current?.select()
    }, 40)
  }, [target?.itemId, target?.slideIndex]) // eslint-disable-line react-hooks/exhaustive-deps

  if (!target || !item || !slide) return null

  const dirty = layers.some((l) => (drafts[l.id] ?? l.text) !== l.text)

  const close = (): void => setOverlay({ quickEdit: null })

  /** Cancel: the words typed go, once the operator has said so. */
  const cancel = (): void => {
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
      return true
    } catch (err) {
      push('error', tr('Could not save that edit. {reason}', { reason: err instanceof Error ? err.message : '' }).trim())
      return false
    } finally {
      setSaving(false)
    }
  }

  const save = async (): Promise<void> => {
    if (await commit()) close()
  }

  /** Esc, the ✕ and a click outside. Words that could not be saved are asked about rather than kept in the way. */
  const leave = async (): Promise<void> => {
    if (saving) return
    if (await commit()) close()
    else setConfirming(true)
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
      onClose={confirming ? () => undefined : () => void leave()}
      width={560}
      title={tr('Quick edit')}
      sub={tr('Slide {number} of {name}', { number: target.slideIndex + 1, name: item.name })}
      footer={
        <>
          <Button disabled={saving} onClick={() => void openFullEditor()}>
            {tr('Open full editor')}
          </Button>
          <span style={{ flex: 1 }} />
          <Button onClick={cancel}>{tr('Cancel')}</Button>
          <Button variant="primary" disabled={saving} onClick={() => void save()} title={tr('Save ({key})', { key: keyLabel('Mod+Enter') })}>
            {tr('Save')}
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
          <p className={s.qeNone}>{tr('This slide has no text')}</p>
        ) : (
          layers.map((layer, i) => (
            <label key={layer.id} className={s.qeField}>
              <span className={s.qeLabel}>{layer.name || (i === 0 ? tr('Body') : tr('Text {number}', { number: i + 1 }))}</span>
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
        title={tr('Discard changes?')}
        confirmLabel={tr('Discard')}
        danger
        onConfirm={close}
        onClose={() => setConfirming(false)}
      />
    </Modal>
  )
}

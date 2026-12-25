/**
 * The notes under a slide, where PowerPoint keeps its speaker notes.
 *
 * They are more than a reminder for whoever is presenting. A presentation the
 * service follows is followed by what is said: the director compares the
 * words arriving from the room with each slide's notes and moves to the one
 * being preached. An imported slide starts with its own text here, which is
 * what makes that work on a deck nobody wrote notes for, and anything added
 * is more for it to go on — the point the slide makes, the verse it leads to.
 */
import { tr } from '@shared/i18n'
import React, { useCallback, useRef, useState } from 'react'
import s from './editor.module.css'

export const NOTES_MIN_HEIGHT = 72
export const NOTES_MAX_HEIGHT = 420

export interface SlideNotesProps {
  /** Null when there is no slide to take notes on. */
  value: string | null
  onChange: (next: string) => void
  height: number
  onHeight: (next: number) => void
}

export const SlideNotes: React.FC<SlideNotesProps> = ({ value, onChange, height, onHeight }) => {
  const drag = useRef<{ from: number; start: number; at: number } | null>(null)
  /*
   * The height while the edge is dragged, held here and handed on when it is
   * let go: handed on at every move, it drew the whole editor again and saved
   * the editor’s preferences on every frame of the drag.
   */
  const [dragged, setDragged] = useState<number | null>(null)

  /*
   * Dragged by its top edge, the way a panel under a canvas is everywhere else:
   * up for more room to write, down for more canvas.
   */
  const startDrag = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      e.preventDefault()
      drag.current = { from: e.clientY, start: height, at: height }
      e.currentTarget.setPointerCapture(e.pointerId)
    },
    [height]
  )
  const moveDrag = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    const d = drag.current
    if (!d) return
    const next = Math.min(NOTES_MAX_HEIGHT, Math.max(NOTES_MIN_HEIGHT, Math.round(d.start + (d.from - e.clientY))))
    d.at = next
    setDragged(next)
  }, [])
  const endDrag = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      const d = drag.current
      drag.current = null
      if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId)
      setDragged(null)
      if (d && d.at !== d.start) onHeight(d.at)
    },
    [onHeight]
  )

  return (
    <div className={s.notesPane} style={{ height: dragged ?? height }} data-testid="slide-notes">
      <div
        className={s.notesGrip}
        role="separator"
        aria-orientation="horizontal"
        aria-label={tr('Resize the notes')}
        title={tr('Drag to resize')}
        onPointerDown={startDrag}
        onPointerMove={moveDrag}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        onDoubleClick={() => onHeight(height > NOTES_MIN_HEIGHT ? NOTES_MIN_HEIGHT : 160)}
      />
      <div className={s.notesHead}>
        <span className={s.notesLabel}>{tr('Notes')}</span>
        <span className={s.notesHint}>{tr('Used to follow the preacher')}</span>
      </div>
      <textarea
        className={s.notesText}
        value={value ?? ''}
        disabled={value === null}
        spellCheck
        placeholder={tr('Add notes')}
        aria-label={tr('Slide notes')}
        onChange={(e) => onChange(e.target.value)}
      />
    </div>
  )
}

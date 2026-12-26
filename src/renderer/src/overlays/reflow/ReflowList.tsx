/**
 * The reflow editor's left pane: every slide's words, in order, each under a
 * bar with its number and its group.
 *
 * A long sermon is three hundred slides, so only the rows near the view hold
 * a text field (editor/rail-view.ts, as the editor's rail draws only the
 * thumbnails near it); the rest show their words in a block laid out exactly
 * as the field would be, so the list scrolls and measures the same. The row
 * with the keyboard, and the one about to take it, always have their field.
 *
 * A row is drawn again only when its own slide, number or group run change:
 * typing on one slide redraws that row and no other.
 */
import { tr } from '@shared/i18n'
import { shownName } from '@/lib/shownName'
import React, { useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { Slide } from '@shared/types'
import { cx } from '@/components/ui'
import { useStableCallback } from '@/lib/useStableCallback'
import { revealTo, useRail } from '../editor/rail-view'
import { mainBox, startsRun, wordsOf } from './reflow'
import s from './reflow.module.css'

/** Where the keyboard goes next: a slide's field, at a place in its words. */
export interface FocusRequest {
  id: string
  caret: number | 'end'
  /** Scrolls the row to the top of the list first: a thumbnail clicked. */
  top?: boolean
  /** Which request is newest (focusSeq): a new one for the same place is still a request. */
  seq: number
}

let seqs = 0
/** The next request's place in the order. */
export const focusSeq = (): number => ++seqs

export interface ReflowListProps {
  slides: Slide[]
  /** The slide the list is centred on as it opens. */
  openedAt: string | null
  focus: FocusRequest | null
  groupColorOf: (group: string | undefined) => string | undefined
  /* The handlers keep their identity (useStableCallback), and take the row's index. */
  onWords: (index: number, text: string) => void
  onFieldKey: (index: number, e: React.KeyboardEvent<HTMLTextAreaElement>) => void
  /**
   * By the slide's id: the list gives a field the keyboard in its layout
   * effect, before the editor around it has taken up its latest handlers,
   * and an index read there would be the last render's.
   */
  onFieldFocus: (id: string) => void
  onGroupMenu: (index: number, e: React.MouseEvent) => void
}

interface RowProps {
  slide: Slide
  index: number
  /** The name of its group runs down its side: the first of a run of slides in one group. */
  runStart: boolean
  groupColor?: string
  /** A text field, rather than its words drawn the same way. */
  field: boolean
  onWords: (index: number, text: string) => void
  onFieldKey: (index: number, e: React.KeyboardEvent<HTMLTextAreaElement>) => void
  onFieldFocus: (id: string) => void
  onGroupMenu: (index: number, e: React.MouseEvent) => void
  onStill: (id: string) => void
}

const RowView: React.FC<RowProps> = ({
  slide,
  index,
  runStart,
  groupColor,
  field,
  onWords,
  onFieldKey,
  onFieldFocus,
  onGroupMenu,
  onStill
}) => {
  const words = wordsOf(slide)
  const boxless = mainBox(slide) === null
  const label = tr('Slide {number} text', { number: index + 1 })
  return (
    <div className={s.row} data-reflow-slide={slide.id} data-index={index}>
      <div className={s.gutter} style={slide.group ? { background: groupColor ?? 'var(--fg-ghost)' } : undefined} aria-hidden>
        {runStart && <span className={s.gutterName}>{shownName(slide.group ?? '')}</span>}
      </div>
      <div className={s.body}>
        <div className={s.head}>
          <span className={s.num}>{index + 1}.</span>
          <button
            type="button"
            className={s.groupBtn}
            aria-haspopup="menu"
            aria-label={tr('Group of slide {number}', { number: index + 1 })}
            title={tr('Group')}
            onMouseDown={(e) => e.preventDefault()}
            onClick={(e) => onGroupMenu(index, e)}
          >
            <span className={cx(s.groupName, !slide.group && s.groupNone)}>{slide.group ? shownName(slide.group) : tr('No group')}</span>
            <span className={s.caret} aria-hidden>
              ▾
            </span>
          </button>
        </div>
        {field ? (
          <textarea
            className={s.field}
            data-reflow-field={slide.id}
            aria-label={label}
            value={words}
            placeholder={boxless ? tr('Type to add text') : undefined}
            spellCheck
            rows={1}
            onChange={(e) => onWords(index, e.target.value)}
            onKeyDown={(e) => onFieldKey(index, e)}
            onFocus={() => onFieldFocus(slide.id)}
          />
        ) : (
          <div
            className={cx(s.field, s.still, !words && boxless && s.stillEmpty)}
            data-reflow-still={slide.id}
            aria-label={label}
            // Pressed before its field is there (a fast scroll): the field takes the keyboard at the end of the words.
            onMouseDown={(e) => {
              e.preventDefault()
              onStill(slide.id)
            }}
          >
            {/* A last empty line shows in a field; drawn here too, so both are the same height. */}
            {words.endsWith('\n') ? `${words}​` : words || (boxless ? tr('Type to add text') : '')}
          </div>
        )}
      </div>
    </div>
  )
}

/** Memoised: typing on one slide redraws its row, not the list. */
const Row = React.memo(RowView)

const ReflowListView: React.FC<ReflowListProps> = ({
  slides,
  openedAt,
  focus,
  groupColorOf,
  onWords,
  onFieldKey,
  onFieldFocus,
  onGroupMenu
}) => {
  const scroller = useRef<HTMLDivElement>(null)
  const order = useMemo(() => slides.map((sl) => sl.id).join('\n'), [slides])
  // Centred on the slide it was opened at, once; after that the keyboard and the thumbnails move it.
  const isNear = useRail(scroller, 'data-reflow-slide', openedAt, order)

  /** The row whose field has the keyboard: kept a field however far the list scrolls from it. */
  const [held, setHeld] = useState<string | null>(null)
  /** A row pressed before its field was drawn. */
  const [pressed, setPressed] = useState<FocusRequest | null>(null)
  const want = pressed && (!focus || pressed.seq > focus.seq) ? pressed : focus

  const fieldFocus = useStableCallback((id: string) => {
    setHeld(id)
    onFieldFocus(id)
  })
  const still = useStableCallback((id: string) => setPressed({ id, caret: 'end', seq: focusSeq() }))

  // The keyboard goes where it was asked to, once the row asked for has its field.
  useLayoutEffect(() => {
    const box = scroller.current
    if (!box || !want) return
    const field = box.querySelector<HTMLTextAreaElement>(`textarea[data-reflow-field="${CSS.escape(want.id)}"]`)
    const row = field?.closest<HTMLElement>('[data-reflow-slide]')
    if (!field || !row) return
    // Set on the list itself, not with scrollIntoView, which would scroll the panes around it too.
    const top = row.getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop
    const to = want.top ? Math.max(0, top - 8) : revealTo(box, { top, height: row.offsetHeight }, false)
    if (to !== null) box.scrollTop = to
    field.focus({ preventScroll: true })
    const at = want.caret === 'end' ? field.value.length : Math.min(want.caret, field.value.length)
    field.setSelectionRange(at, at)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [want?.id, want?.seq])

  return (
    // Undo from the Edit menu is the editor's own here, not the field's (lib/edit.ts).
    <div ref={scroller} className={s.list} data-reflow-list="" data-own-undo="">
      {slides.map((slide, i) => (
        <Row
          key={slide.id}
          slide={slide}
          index={i}
          runStart={startsRun(slides, i)}
          groupColor={groupColorOf(slide.group)}
          field={isNear(slide.id) || slide.id === held || slide.id === want?.id}
          onWords={onWords}
          onFieldKey={onFieldKey}
          onFieldFocus={fieldFocus}
          onGroupMenu={onGroupMenu}
          onStill={still}
        />
      ))}
    </div>
  )
}

/** Memoised: the editor drawing again for its own reasons (a save, the header) leaves the list alone. */
export const ReflowList = React.memo(ReflowListView)

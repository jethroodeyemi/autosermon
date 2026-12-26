/**
 * Canvas inspector: the size of what is edited — every slide of a
 * presentation, or the theme, the prop or the message theme — and the guides
 * that change how the stage behaves.
 */
import { tr } from '@shared/i18n'
import { rich } from '@/lib/rich'
import React from 'react'
import type { SlideCanvas } from '@shared/types'
import { SizeSelect } from '@/components/SizePicker'
import s from './editor.module.css'

export interface InspectorCanvasProps {
  size: SlideCanvas
  onSize: (size: SlideCanvas) => void
  safeArea: boolean
  snap: boolean
  guides: boolean
  onSafeArea: (on: boolean) => void
  onSnap: (on: boolean) => void
  onGuides: (on: boolean) => void
}

export const InspectorCanvas: React.FC<InspectorCanvasProps> = ({
  size,
  onSize,
  safeArea,
  snap,
  guides,
  onSafeArea,
  onSnap,
  onGuides
}) => (
  <>
    <label className={s.fieldLabel}>
      {tr('Size')}
      <SizeSelect size="md" screens value={size} onChange={onSize} aria-label={tr('Size')} />
    </label>

    <label className={s.check}>
      <input type="checkbox" checked={safeArea} onChange={(e) => onSafeArea(e.target.checked)} />
      {tr('Show safe-area guides')}
    </label>

    <label className={s.check}>
      <input type="checkbox" checked={snap} onChange={(e) => onSnap(e.target.checked)} />
      {tr('Snap to grid')}
    </label>

    <label className={s.check}>
      <input type="checkbox" checked={guides} onChange={(e) => onGuides(e.target.checked)} />
      {tr('Snap to slide and objects')}
    </label>

    <div className={s.section}>
      <div className={s.secLabel}>{tr('Stage')}</div>
      <p className={s.note}>
        {rich('Arrow keys nudge · {key} for 10×', { key: <span className={s.mono}>Shift</span> })}
      </p>
      <p className={s.note}>
        {rich('Hold {key} while dragging to move freely', { key: <span className={s.mono}>Alt</span> })}
      </p>
    </div>
  </>
)

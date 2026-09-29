/**
 * Canvas inspector: the surface being designed for, and the two guides that
 * change how the stage behaves — safe-area framing and grid snapping.
 */
import React from 'react'
import { Select } from '@/components/ui'
import { SURFACES, type SurfaceId } from './EditorCanvas'
import s from './editor.module.css'

export interface InspectorCanvasProps {
  surfaceId: SurfaceId
  safeArea: boolean
  snap: boolean
  onSurface: (id: SurfaceId) => void
  onSafeArea: (on: boolean) => void
  onSnap: (on: boolean) => void
}

export const InspectorCanvas: React.FC<InspectorCanvasProps> = ({
  surfaceId,
  safeArea,
  snap,
  onSurface,
  onSafeArea,
  onSnap
}) => (
  <>
    <label className={`${s.fieldLabel} ${s.fieldLabelCaps}`}>
      Canvas size
      <Select
        value={surfaceId}
        style={{ height: 32, textTransform: 'none', letterSpacing: 0 }}
        onChange={(e) => onSurface(e.target.value as SurfaceId)}
        options={SURFACES.map((x) => ({ value: x.id, label: x.label }))}
      />
    </label>

    <label className={s.check}>
      <input type="checkbox" checked={safeArea} onChange={(e) => onSafeArea(e.target.checked)} />
      Show safe-area guides
    </label>

    <label className={s.check}>
      <input type="checkbox" checked={snap} onChange={(e) => onSnap(e.target.checked)} />
      Snap to grid
    </label>

    <div className={s.section}>
      <div className={s.secLabel}>Stage</div>
      <p className={s.note}>
        Arrow keys nudge · <span className={s.mono}>Shift</span> for 10×
      </p>
    </div>
  </>
)

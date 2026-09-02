/**
 * Canvas inspector: the surface being designed for, and the two guides that
 * change how the stage behaves — safe-area framing and grid snapping.
 */
import React from 'react'
import { CANVAS } from '@shared/defaults'
import { Select } from '@/components/ui'
import { GRID, SURFACES, type SurfaceId } from './EditorCanvas'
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
        title="The screen this design is composed for"
        style={{ height: 32, textTransform: 'none', letterSpacing: 0 }}
        onChange={(e) => onSurface(e.target.value as SurfaceId)}
        options={SURFACES.map((x) => ({ value: x.id, label: x.label }))}
      />
    </label>

    <p className={s.note}>
      Slides are authored in {CANVAS.width}×{CANVAS.height} canvas units and scale to any output. Choosing a taller
      surface shows how the same slide lands on a portrait screen — the amber outline marks the 16:9 area the
      audience display renders.
    </p>

    <label className={s.check} title="Dashed frame at 6% inset — keep important text inside it">
      <input type="checkbox" checked={safeArea} onChange={(e) => onSafeArea(e.target.checked)} />
      Show safe-area guides
    </label>

    <label className={s.check} title={`Snap moves and resizes to a ${GRID}-unit grid`}>
      <input type="checkbox" checked={snap} onChange={(e) => onSnap(e.target.checked)} />
      Snap to grid
    </label>

    <div className={s.section}>
      <div className={s.secLabel}>Stage</div>
      <p className={s.note}>
        Grid step <span className={s.mono}>{GRID}</span> units · arrow keys nudge by one step,{' '}
        <span className={s.mono}>Shift</span> for ten. Drag near the middle of the canvas to snap onto the centre
        guides.
      </p>
    </div>
  </>
)

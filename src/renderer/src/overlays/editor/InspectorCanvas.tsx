/**
 * Canvas inspector: the two guides that change how the stage behaves —
 * safe-area framing and grid snapping. The canvas is the 1920×1080 slide every
 * screen shows (EditorCanvas SURFACE).
 */
import React from 'react'
import s from './editor.module.css'

export interface InspectorCanvasProps {
  safeArea: boolean
  snap: boolean
  onSafeArea: (on: boolean) => void
  onSnap: (on: boolean) => void
}

export const InspectorCanvas: React.FC<InspectorCanvasProps> = ({ safeArea, snap, onSafeArea, onSnap }) => (
  <>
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

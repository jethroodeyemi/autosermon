/**
 * The left column of the Bible screen: what was detected above, the live
 * transcript below, split by a handle the operator drags. The Presentation
 * screen's left column is the library alone (9 Dec 2026, the user's call: the
 * transcript is already on the Bible screen).
 *
 * The transcript used to sit at the foot of the right column, under the
 * program and the props, messages and stage tabs, and squeezed all three.
 * Here it sits beside what it feeds — the verses it detects, the songs it
 * follows — and the right column is left to what is on the screens.
 */
import React from 'react'
import { useStore } from '@/store'
import { PanelGroup, useLocalPanelSizes, type PanelSpec } from '@/components/layout/Panels'
import { TranscriptPanel } from './TranscriptPanel'
import r from './rail.module.css'

const PANELS: PanelSpec[] = [
  // Room for the list's header and its first row: the Detected header alone is about 110 px.
  { id: 'list', flex: true, minSize: 160 },
  { id: 'transcript', defaultSize: 320, minSize: 150, maxSize: 900 }
]
const PANEL_IDS = PANELS.map((p) => p.id)

const TranscriptColumnView: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const panels = useStore((st) => st.settings?.panels)
  const savePanelSizes = useStore((st) => st.savePanelSizes)
  const split = useLocalPanelSizes('leftColumn', panels, savePanelSizes, PANEL_IDS)
  return (
    <PanelGroup
      id="leftColumn"
      direction="vertical"
      panels={PANELS}
      initialSizes={split.initialSizes}
      onSizes={split.onSizes}
    >
      {children}
      <div className={r.transcriptSlot} data-left-transcript="">
        <TranscriptPanel />
      </div>
    </PanelGroup>
  )
}

/** Memoised: the Presentation screen re-renders with its deck, and this has nothing to redraw then. */
export const TranscriptColumn = React.memo(TranscriptColumnView)

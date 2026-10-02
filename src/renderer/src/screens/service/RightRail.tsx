/**
 * The right-hand column of the Presentation and Bible screens.
 *
 * The program preview above, the Props, Messages and Stage pane below, split
 * by a handle the operator drags; the live transcript is in the left column
 * (TranscriptColumn.tsx). It is the same column on both screens, so it is one
 * component, and its sizes are one set: its width and its split are shared,
 * and dragging either on one screen moves it on the other. Each screen keeps
 * its own sizes for everything else.
 */
import React, { useCallback } from 'react'
import { useStore } from '@/store'
import { PanelGroup, useLocalPanelSizes, type PanelSpec } from '@/components/layout/Panels'
import { ProgramPanel } from './ProgramPanel'
import { RailPane } from './RailPane'

/** The column's own panel in each screen's group: the same id and bounds on both. */
export const RAIL_PANEL: PanelSpec = { id: 'rail', defaultSize: 360, minSize: 300, maxSize: 560 }

/** Where the shared width is kept in settings.panels. */
const RAIL_WIDTH = 'railWidth'

/**
 * The split inside the column, one group id for both screens. The program
 * is the fixed panel, so its height is what is remembered; the tabs below take
 * the rest of the column, to the bottom.
 */
const SPLIT_PANELS: PanelSpec[] = [
  { id: 'program', defaultSize: 290, minSize: 170, maxSize: 760 },
  { id: 'railPane', flex: true }
]
const SPLIT_PANEL_IDS = SPLIT_PANELS.map((p) => p.id)

/**
 * A screen's panel sizes, with the column's width read from and written to
 * the shared value.
 *
 * Before it was shared, each screen kept the width in its own group; the
 * Presentation screen's is the one a church has most likely set, so it seeds
 * the shared value until the column is next dragged.
 */
export function useRailPanelSizes(
  groupId: string,
  panelIds: string[]
): { initialSizes: Record<string, number>; onSizes: (sizes: Record<string, number>) => void } {
  const panels = useStore((st) => st.settings?.panels)
  const savePanelSizes = useStore((st) => st.savePanelSizes)
  const local = useLocalPanelSizes(groupId, panels, savePanelSizes, panelIds)
  const shared = panels?.[RAIL_WIDTH]?.[0] ?? panels?.service?.[2]
  const initialSizes =
    typeof shared === 'number' && shared > 0 ? { ...local.initialSizes, [RAIL_PANEL.id]: shared } : local.initialSizes
  const localOnSizes = local.onSizes
  const onSizes = useCallback(
    (sizes: Record<string, number>) => {
      localOnSizes(sizes)
      const width = sizes[RAIL_PANEL.id]
      if (typeof width === 'number' && width > 0) savePanelSizes(RAIL_WIDTH, [width])
    },
    [localOnSizes, savePanelSizes]
  )
  return { initialSizes, onSizes }
}

const RightRailView: React.FC<{ className?: string }> = ({ className }) => {
  const panels = useStore((st) => st.settings?.panels)
  const savePanelSizes = useStore((st) => st.savePanelSizes)
  const split = useLocalPanelSizes('railSplit', panels, savePanelSizes, SPLIT_PANEL_IDS)
  return (
    <div className={className} data-right-rail="">
      <PanelGroup
        id="railSplit"
        direction="vertical"
        panels={SPLIT_PANELS}
        initialSizes={split.initialSizes}
        onSizes={split.onSizes}
      >
        <ProgramPanel />
        <RailPane />
      </PanelGroup>
    </div>
  )
}

/** Memoised: the Presentation screen re-renders with its deck, and this has nothing to redraw then. */
export const RightRail = React.memo(RightRailView)

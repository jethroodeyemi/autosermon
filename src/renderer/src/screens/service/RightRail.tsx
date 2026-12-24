/**
 * The right-hand column of the Presentation and Bible screens.
 *
 * The program preview above, the Props, Messages and Stage pane below, split
 * by a handle the operator drags; the live transcript is in the Bible screen's
 * left column (TranscriptColumn.tsx). It is one column, moved between the two
 * screens (sharedPanel.tsx), and its sizes are one set: its width and its
 * split are shared, and dragging either on one screen moves it on the other.
 * So are the left column's width and the media dock's height: with sizes of
 * their own, the seams jumped every time the operator switched between the
 * two screens.
 */
import React, { useCallback } from 'react'
import { useStore } from '@/store'
import { PanelGroup, useLocalPanelSizes, type PanelSpec } from '@/components/layout/Panels'
import { sharedPanel } from '@/components/layout/sharedPanel'
import { ProgramPanel } from './ProgramPanel'
import { MediaTransport } from './MediaTransport'
import { RailPane } from './RailPane'

/** The column's own panel in each screen's group: the same id and bounds on both. */
export const RAIL_PANEL: PanelSpec = { id: 'rail', defaultSize: 360, minSize: 300, maxSize: 560 }

/** Where the shared width is kept in settings.panels. */
const RAIL_WIDTH = 'railWidth'

/** The left column's bounds, the same on both screens (the library on one, what was heard on the other). */
export const LEFT_COLUMN = { defaultSize: 288, minSize: 240, maxSize: 440 } as const
const LEFT_WIDTH = 'leftWidth'

/**
 * The media dock under the deck and under the verses, the same on both. The
 * ceiling is well under the smallest supported window: panels clamp to
 * pixels and never consult the container, so a taller one would let the dock
 * swallow the slides at 1180x700.
 */
export const MEDIA_DOCK: PanelSpec = { id: 'mediaDock', defaultSize: 180, minSize: 96, maxSize: 380 }
const DOCK_HEIGHT = 'dockHeight'

/**
 * A group's panel sizes, with some of them read from and written to values
 * both screens share. Until a shared value is first written it is seeded from
 * the Presentation screen's own, the one a church has most likely set.
 */
function useSharedSizes(
  groupId: string,
  panelIds: string[],
  shares: ReadonlyArray<{ id: string; key: string; seed: number | undefined }>
): { initialSizes: Record<string, number>; onSizes: (sizes: Record<string, number>) => void } {
  const panels = useStore((st) => st.settings?.panels)
  const savePanelSizes = useStore((st) => st.savePanelSizes)
  const local = useLocalPanelSizes(groupId, panels, savePanelSizes, panelIds)
  const initialSizes = { ...local.initialSizes }
  for (const share of shares) {
    const value = panels?.[share.key]?.[0] ?? share.seed
    if (typeof value === 'number' && value > 0) initialSizes[share.id] = value
  }
  const localOnSizes = local.onSizes
  const keys = shares.map((s) => `${s.id}=${s.key}`).join('|')
  const onSizes = useCallback(
    (sizes: Record<string, number>) => {
      localOnSizes(sizes)
      for (const share of shares) {
        const value = sizes[share.id]
        if (typeof value === 'number' && value > 0) savePanelSizes(share.key, [value])
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [localOnSizes, savePanelSizes, keys]
  )
  return { initialSizes, onSizes }
}

/** A screen's centre split, with the media dock's height the one both screens share. */
export function useDockSizes(
  groupId: string,
  panelIds: string[]
): { initialSizes: Record<string, number>; onSizes: (sizes: Record<string, number>) => void } {
  const panels = useStore((st) => st.settings?.panels)
  return useSharedSizes(groupId, panelIds, [{ id: MEDIA_DOCK.id, key: DOCK_HEIGHT, seed: panels?.serviceStage?.[1] }])
}

/**
 * The split inside the column, one group id for both screens. The program
 * and the media controls under it are fixed panels, so their heights are what
 * is remembered; the tabs below take the rest of the column, to the bottom.
 */
const SPLIT_PANELS: PanelSpec[] = [
  { id: 'program', defaultSize: 290, minSize: 170, maxSize: 760 },
  { id: 'transport', defaultSize: 104, minSize: 84, maxSize: 220 },
  { id: 'railPane', flex: true }
]
/** In the order they are saved: the media controls came later, so a saved program height still reads as one. */
const SPLIT_PANEL_IDS = ['program', 'railPane', 'transport']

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
  panelIds: string[],
  /** The screen's left column, whose width both screens share too. */
  leftId: string
): { initialSizes: Record<string, number>; onSizes: (sizes: Record<string, number>) => void } {
  const panels = useStore((st) => st.settings?.panels)
  return useSharedSizes(groupId, panelIds, [
    { id: RAIL_PANEL.id, key: RAIL_WIDTH, seed: panels?.service?.[2] },
    { id: leftId, key: LEFT_WIDTH, seed: panels?.service?.[0] }
  ])
}

const RightRailView: React.FC = () => {
  const panels = useStore((st) => st.settings?.panels)
  const savePanelSizes = useStore((st) => st.savePanelSizes)
  const split = useLocalPanelSizes('railSplit', panels, savePanelSizes, SPLIT_PANEL_IDS)
  return (
    <div data-right-rail="" style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0, height: '100%' }}>
      <PanelGroup
        id="railSplit"
        direction="vertical"
        panels={SPLIT_PANELS}
        initialSizes={split.initialSizes}
        onSizes={split.onSizes}
      >
        <ProgramPanel />
        <MediaTransport />
        <RailPane />
      </PanelGroup>
    </div>
  )
}

const shared = sharedPanel('data-rail-host', RightRailView)

/** The right column of a screen. */
export const RightRail = shared.Slot

/** The column itself, rendered once while a screen shows it; gone, with its videos, while none does. */
export const RightRailHost = shared.Host

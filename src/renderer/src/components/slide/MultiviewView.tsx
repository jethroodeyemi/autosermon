/**
 * A multiview: every other output, tiled on one screen.
 *
 * ProPresenter calls these windowed outputs, and a church uses one the same
 * way a gallery is used in a vision mixer — the operator puts it on a spare
 * monitor and watches every screen in the building at once, including the ones
 * they cannot see from the desk.
 *
 * It renders through the same `ProgramView` each real output uses, so what is
 * in a tile is what is on that wall. It is not a screenshot or an
 * approximation: it is the same component, painted small.
 */
import React from 'react'
import type { DisplayLayout, Output, ProgramState, StageLayout, Theme } from '@shared/types'
import { isStageOutput, stageLayoutFor } from '@shared/stage'
import { ProgramView } from './ProgramView'
import { StageView } from './StageView'

export interface MultiviewProps {
  state: ProgramState
  /** The multiview itself, so it can leave itself out of its own grid. */
  self: Output | null
  width: number
  layouts: DisplayLayout[]
  themes?: Theme[]
  timerSeconds?: number
  timerActive?: boolean
  timerHidden?: boolean
  resolveAsset?: (id: string) => string | undefined
  /** Rendered small inside the operator's panel rather than on a screen. */
  preview?: boolean
  /** Stage screens' tiles paint their stage layout. */
  stageLayouts?: StageLayout[]
  itemName?: (id: string) => string | undefined
}

/** Columns that keep tiles as close to square as the count allows. */
export const multiviewColumns = (count: number): number => {
  if (count <= 1) return 1
  if (count <= 4) return 2
  if (count <= 9) return 3
  return 4
}

export const MultiviewView: React.FC<MultiviewProps> = ({
  state,
  self,
  width,
  layouts,
  themes,
  timerSeconds = 0,
  timerActive = false,
  timerHidden = false,
  resolveAsset,
  preview,
  stageLayouts = [],
  itemName
}) => {
  /*
   * Everything but this screen.
   *
   * A multiview that included itself would paint itself inside itself, once
   * per frame, for as long as it was open.
   */
  const shown = state.outputs.filter((o) => o.id !== self?.id)

  const columns = multiviewColumns(shown.length)
  const gap = Math.max(2, Math.round(width * 0.006))
  const tileWidth = Math.max(0, Math.floor((width - gap * (columns - 1)) / columns))

  if (shown.length === 0) {
    return (
      <div
        style={{
          width,
          height: width * (9 / 16),
          display: 'grid',
          placeItems: 'center',
          background: '#000',
          color: 'rgba(255,255,255,.45)',
          fontSize: Math.max(11, Math.round(width * 0.018)),
          textAlign: 'center',
          padding: 16
        }}
      >
        No other outputs. Add one in Settings → Outputs.
      </div>
    )
  }

  return (
    <div
      data-multiview={self?.id ?? 'preview'}
      style={{
        width,
        display: 'grid',
        gridTemplateColumns: `repeat(${columns}, ${tileWidth}px)`,
        gap,
        background: '#000',
        justifyContent: 'center',
        alignContent: 'center'
      }}
    >
      {shown.map((output) => (
        <div key={output.id} style={{ position: 'relative', lineHeight: 0 }}>
          {isStageOutput(output) ? (
            <StageView
              layout={stageLayoutFor(stageLayouts, output)}
              state={state}
              output={output}
              themes={themes}
              width={tileWidth}
              layouts={layouts}
              timerSeconds={timerSeconds}
              timerActive={timerActive}
              resolveAsset={resolveAsset}
              itemName={itemName}
              preview={preview}
              stageLayouts={stageLayouts}
              timerHidden={timerHidden}
            />
          ) : (
            <ProgramView
              state={state}
              output={output}
              themes={themes}
              width={tileWidth}
              layouts={layouts}
              timerSeconds={timerSeconds}
              timerActive={timerActive}
              timerHidden={timerHidden}
              resolveAsset={resolveAsset}
              preview={preview}
            />
          )}
          <span
            style={{
              position: 'absolute',
              left: 0,
              right: 0,
              bottom: 0,
              padding: '2px 6px',
              background: 'rgba(0,0,0,.62)',
              color: 'rgba(255,255,255,.86)',
              font: `500 ${Math.max(9, Math.round(tileWidth * 0.038))}px/1.4 system-ui, sans-serif`,
              letterSpacing: '.01em',
              whiteSpace: 'nowrap',
              overflow: 'hidden',
              textOverflow: 'ellipsis'
            }}
          >
            {output.name}
            {!output.enabled ? ' · off' : output.blackout ? ' · black' : ''}
          </span>
        </div>
      ))}
    </div>
  )
}

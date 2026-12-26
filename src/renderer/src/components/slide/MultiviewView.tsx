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
import { tr } from '@shared/i18n'
import React from 'react'
import type { Output, ProgramState, StageLayout, Theme } from '@shared/types'
import { isAudienceOutput, isLiveOutput, isStageOutput, stageLayoutFor } from '@shared/stage'
import { sizeOf } from '@shared/sizes'
import { LivePlate } from './LivePlate'
import { ProgramView } from './ProgramView'
import { StageView } from './StageView'

export interface MultiviewProps {
  state: ProgramState
  /** The multiview itself, so it can leave itself out of its own grid. */
  self: Output | null
  width: number
  themes?: Theme[]
  timerSeconds?: number
  timerActive?: boolean
  /** The session running now, beside the time, as the screens show it. */
  timerLabel?: string
  resolveAsset?: (id: string) => string | undefined
  /** Rendered small inside the operator's panel rather than on a screen. */
  preview?: boolean
  /**
   * How many switched-on tiles open real players, audience screens first;
   * the rest are drawn still. Every one of them when not given.
   */
  live?: number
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
  themes,
  timerSeconds = 0,
  timerActive = false,
  timerLabel,
  resolveAsset,
  preview,
  live,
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
  /*
   * Which tiles move: the first `live` switched-on screens, audience screens
   * before stage ones. A stage monitor is often listed before the projector,
   * and its tile would take the one player the panel allows, leaving the
   * wall the room watches as a poster. Every other tile is drawn still.
   */
  const order = [...shown.filter((o) => o.enabled && isAudienceOutput(o)), ...shown.filter((o) => o.enabled && isStageOutput(o))]
  const moving = new Set((live === undefined ? order : order.slice(0, live)).map((o) => o.id))

  const columns = multiviewColumns(shown.length)
  const gap = Math.max(2, Math.round(width * 0.006))
  const tileWidth = Math.max(0, Math.floor((width - gap * (columns - 1)) / columns))
  // Every tile the same: a screen of another shape is whole in the middle of its own.
  const tileHeight = (tileWidth * 9) / 16
  const pictureWidth = (output: Output): number => {
    const { width: w, height: h } = sizeOf(output)
    return Math.min(tileWidth, (tileHeight * w) / h)
  }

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
        {tr('No other outputs. Add one in Settings → Outputs.')}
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
      {/*
        A screen switched off is drawn as it would be, still: its videos from
        their poster frame (ProgramView's `still`). Every computer with a
        second monitor tiles the operator's own monitor, off, and its tile
        decoded the media layer's video for nobody, on top of the projector's.
        The operator's panel lets one screen move (live): one decoder, not one
        per screen.
      */}
      {shown.map((output) => (
        <div
          key={output.id}
          style={{ position: 'relative', lineHeight: 0, height: tileHeight, overflow: 'hidden', display: 'grid', placeItems: 'center' }}
        >
          {isLiveOutput(output) ? (
            <LivePlate width={pictureWidth(output)} height={(pictureWidth(output) * sizeOf(output).height) / sizeOf(output).width} />
          ) : isStageOutput(output) ? (
            <StageView
              layout={stageLayoutFor(stageLayouts, output)}
              state={state}
              output={output}
              themes={themes}
              width={pictureWidth(output)}
              timerSeconds={timerSeconds}
              timerActive={timerActive}
              timerLabel={timerLabel}
              resolveAsset={resolveAsset}
              itemName={itemName}
              preview={preview}
              stageLayouts={stageLayouts}
              still={!moving.has(output.id)}
              live={live}
            />
          ) : (
            <ProgramView
              state={state}
              output={output}
              themes={themes}
              width={pictureWidth(output)}
              timerSeconds={timerSeconds}
              timerActive={timerActive}
              timerLabel={timerLabel}
              resolveAsset={resolveAsset}
              preview={preview}
              still={!moving.has(output.id)}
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
            {output.enabled ? output.name : tr('{name} · off', { name: output.name })}
          </span>
        </div>
      ))}
    </div>
  )
}

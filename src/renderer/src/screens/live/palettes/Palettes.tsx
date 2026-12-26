/** The palettes beside the pictures and the panel, those open as they were left. */
import { tr } from '@shared/i18n'
import React, { useEffect, useLayoutEffect, useRef } from 'react'
import { useStore } from '@/store'
import { Button } from '@/components/ui'
import { isIdList, usePref } from '@/screens/service/railPrefs'
import { Palette } from '../controls'
import type { DiskSpace } from '../disk'
import { useLive, type PaletteId } from '../live'
import { useRecording, useStreaming } from '../output'
import { AudioPalette } from './AudioPalette'
import { AutoPalette } from './AutoPalette'
import { CameraPalette } from './CameraPalette'
import { DskPalette, KeyPalette } from './KeyPalettes'
import { RecordingPalette, StreamingPalette } from './MakingPalettes'
import { ColorsPalette, MacrosPalette, OutputsPalette, PlayersPalette, SuperPalette } from './SourcePalettes'
import { TransitionPalette } from './TransitionPalette'
import css from '../live.module.css'

const OPEN_AT_FIRST: PaletteId[] = ['auto', 'transition']

/** Which palettes are open, on this computer. */
export const useOpenPalettes = (): { open: readonly string[]; toggle: (id: PaletteId) => void; show: (id: PaletteId) => void } => {
  const [open, setOpen] = usePref<string[]>('autosermon:live:palettes', OPEN_AT_FIRST, isIdList)
  return {
    open,
    toggle: (id) => setOpen((was) => (was.includes(id) ? was.filter((x) => x !== id) : [...was, id])),
    show: (id) => setOpen((was) => (was.includes(id) ? was : [...was, id]))
  }
}

/** What notifications leave of the column's width either side of them. */
const NOTICE_EDGES = 28

/**
 * Notifications stay in this column: at their usual width they reach over the
 * panel, where Auto, FTB and the fader bar are.
 */
const useNoticesInColumn = (column: React.RefObject<HTMLElement>): void =>
  useLayoutEffect(() => {
    const el = column.current
    if (!el) return
    const { style } = document.documentElement
    const fit = (): void => style.setProperty('--toast-room', `${Math.round(el.getBoundingClientRect().width) - NOTICE_EDGES}px`)
    fit()
    const watch = new ResizeObserver(fit)
    watch.observe(el)
    return () => {
      watch.disconnect()
      style.removeProperty('--toast-room')
    }
  }, [column])

export const Palettes: React.FC<{
  open: readonly string[]
  toggle: (id: PaletteId) => void
  /** The palette last asked for from the panel: brought into view, again each time. */
  shown: { id: PaletteId } | null
  disk: DiskSpace | null
  onRecord: (on: boolean) => void
  onStream: (on: boolean) => void
}> = ({ open, toggle, shown, disk, onRecord, onStream }) => {
  const { view, settings } = useLive()
  const setSettingsPage = useStore((s) => s.setSettingsPage)
  const recording = useRecording()
  const streaming = useStreaming()
  const list = useRef<HTMLDivElement>(null)
  useNoticesInColumn(list)
  useEffect(() => {
    if (shown) list.current?.querySelector(`[data-palette="${shown.id}"]`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
  }, [shown])
  const palette = (id: PaletteId, title: string, body: React.ReactNode, more: { lit?: boolean; actions?: React.ReactNode } = {}): React.ReactNode => (
    <Palette key={id} id={id} title={title} open={open.includes(id)} onToggle={toggle} {...more}>
      {body}
    </Palette>
  )
  const go = (label: string, onClick: () => void): React.ReactNode => (
    <Button size="xs" onClick={onClick}>
      {label}
    </Button>
  )
  // An ATEM that is not connected has nothing to set.
  const own = view.kind === 'app'
  const there = own || view.status === 'connected'
  return (
    <div ref={list} className={css.palettes} data-palettes="">
      {palette('auto', tr('Automatic switching'), <AutoPalette />, { actions: go(tr('Rules…'), () => settings('Automatic switching')) })}
      {there && (
        <>
          {palette('transition', tr('Transitions'), <TransitionPalette />)}
          {view.keys.map((k, i) => palette(`key${i + 1}`, tr('Key {n}', { n: i + 1 }), <KeyPalette index={i} />, { lit: k.onAir }))}
          {view.dsks.map((k, i) => palette(`dsk${i + 1}`, `DSK ${i + 1}`, <DskPalette index={i} />, { lit: k.onAir }))}
          {view.super && palette('super', tr('Super source'), <SuperPalette />)}
          {view.players.length > 0 && palette('players', tr('Media players'), <PlayersPalette />)}
          {view.colors.length > 0 && palette('colors', tr('Colors'), <ColorsPalette />)}
          {palette('camera', tr('Camera'), <CameraPalette />, own ? { actions: go(tr('Inputs…'), () => setSettingsPage('inputs', 'Video')) } : {})}
          {palette('audio', tr('Audio'), <AudioPalette />, own ? { actions: go(tr('Inputs…'), () => setSettingsPage('inputs', 'Audio')) } : {})}
          {palette('macros', tr('Macros'), <MacrosPalette />, {
            lit: view.macroRunning !== null || view.macroRecording !== null
          })}
          {(own || view.outs.length > 0) && palette('outputs', tr('Outputs'), <OutputsPalette />, own ? { actions: go(tr('Settings…'), () => setSettingsPage('display')) } : {})}
        </>
      )}
      {palette('recording', tr('Recording'), <RecordingPalette disk={disk} onRecord={onRecord} />, { lit: recording.on })}
      {palette('streaming', tr('Streaming'), <StreamingPalette onStream={onStream} />, { lit: streaming.on })}
    </div>
  )
}

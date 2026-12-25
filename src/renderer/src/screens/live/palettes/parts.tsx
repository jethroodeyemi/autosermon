/** What several palettes are made of: a hole cut by brightness, a pattern, a box, and which sources can go where. */
import React from 'react'
import {
  WIPE_PATTERNS,
  isIris,
  type BoxBorder,
  type BoxPlace,
  type LumaLevels,
  type PatternKey,
  type SwitcherSource,
  type SwitcherView,
  type WipePattern
} from '@shared/switcher'
import { ColorField } from '@/components/ui'
import { IconChoice, Line, Slider, SourceSelect, Switch, percent } from '../controls'
import { PatternIcon } from '../icons'
import css from '../live.module.css'

/** What can fill a key: any source, and here any of the app's screens. */
export const fillSources = (view: SwitcherView): SwitcherSource[] => (view.kind === 'app' ? [...view.sources, ...view.keySources] : view.sources)

const isVideo = (view: SwitcherView, key: string | null): boolean =>
  !!key && (key.startsWith('cam:') || view.players.some((p) => p.source === key && p.clip && p.media !== null))

/**
 * What can cut a luma key's hole in place of its own fill. An ATEM takes any
 * source; this computer cuts one video by another.
 */
export const holeSources = (view: SwitcherView, fill: string | null): SwitcherSource[] =>
  view.kind === 'atem' ? [...view.sources, ...view.keySources] : isVideo(view, fill) ? view.sources.filter((s) => s.key !== fill && isVideo(view, s.key)) : []

/** A luma key's source and levels: an upstream key's, or a downstream key's. */
export const LumaRows: React.FC<{
  view: SwitcherView
  name: string
  fill: string | null
  hole: string | null
  luma: LumaLevels
  onHole: (key: string | null) => void
  onLuma: (set: Partial<LumaLevels>) => void
}> = ({ view, name, fill, hole, luma, onHole, onLuma }) => {
  const holes = holeSources(view, fill)
  return (
    <>
      {!luma.preMultiplied && holes.length > 0 && (
        <Line label="Key source">
          <SourceSelect name={`${name} key source`} value={hole} sources={holes} none="Fill source" onChange={onHole} />
        </Line>
      )}
      <Switch label="Pre-multiplied" name={`${name} pre-multiplied`} on={luma.preMultiplied} onChange={(preMultiplied) => onLuma({ preMultiplied })} />
      {!luma.preMultiplied && (
        <>
          <Slider label="Clip" name={`${name} clip`} value={luma.clip} reset={0.1} onChange={(clip) => onLuma({ clip })} />
          <Slider label="Gain" name={`${name} gain`} value={luma.gain} reset={0.7} onChange={(gain) => onLuma({ gain })} />
          <Switch label="Invert" name={`${name} invert`} on={luma.invert} onChange={(invert) => onLuma({ invert })} />
        </>
      )}
    </>
  )
}

export const PatternChoice: React.FC<{ name: string; value: WipePattern; onChange: (pattern: WipePattern) => void }> = ({ name, value, onChange }) => (
  <IconChoice name={name} columns={6} value={value} options={WIPE_PATTERNS.map((p) => ({ ...p, icon: <PatternIcon pattern={p.id} /> }))} onChange={onChange} />
)

/** Where a pattern opens from, for those that open from a point. */
export const PatternPoint: React.FC<{ name: string; pattern: WipePattern; x: number; y: number; onChange: (at: { x?: number; y?: number }) => void }> = ({ name, pattern, x, y, onChange }) =>
  isIris(pattern) ? (
    <>
      <Slider label="Position X" name={`${name} position X`} value={x} reset={0.5} onChange={(v) => onChange({ x: v })} />
      <Slider label="Position Y" name={`${name} position Y`} value={y} reset={0.5} onChange={(v) => onChange({ y: v })} />
    </>
  ) : null

export const PatternRows: React.FC<{ name: string; pattern: PatternKey; onChange: (set: Partial<PatternKey>) => void }> = ({ name, pattern: p, onChange }) => (
  <>
    <PatternChoice name={`${name} pattern`} value={p.pattern} onChange={(pattern) => onChange({ pattern })} />
    <Slider label="Size" name={`${name} size`} value={p.size} reset={0.5} onChange={(size) => onChange({ size })} />
    <Slider label="Softness" name={`${name} softness`} value={p.softness} max={0.5} reset={0} show={(v) => percent(v * 2)} onChange={(softness) => onChange({ softness })} />
    <PatternPoint name={name} pattern={p.pattern} x={p.x} y={p.y} onChange={onChange} />
    <Switch label="Invert" name={`${name} invert`} on={p.invert} onChange={(invert) => onChange({ invert })} />
  </>
)

const SIDES = [
  ['left', 'Crop left'],
  ['right', 'Crop right'],
  ['top', 'Crop top'],
  ['bottom', 'Crop bottom']
] as const

/** A box's place, size and crop. */
export const BoxRows: React.FC<{ name: string; box: BoxPlace; onChange: (set: Partial<BoxPlace>) => void }> = ({ name, box, onChange }) => (
  <>
    <Slider label="Position X" name={`${name} position X`} value={box.x} step={0.005} reset={0.5} onChange={(x) => onChange({ x })} />
    <Slider label="Position Y" name={`${name} position Y`} value={box.y} step={0.005} reset={0.5} onChange={(y) => onChange({ y })} />
    <Slider label="Size" name={`${name} size`} value={box.size} min={0.05} step={0.005} reset={0.5} onChange={(size) => onChange({ size })} />
    {SIDES.map(([side, label]) => (
      <Slider
        key={side}
        label={label}
        name={`${name} ${label.toLowerCase()}`}
        value={box.crop[side]}
        max={0.5}
        step={0.005}
        reset={0}
        onChange={(v) => onChange({ crop: { ...box.crop, [side]: v } })}
      />
    ))}
  </>
)

export const BorderRows: React.FC<{ name: string; border: BoxBorder; onChange: (set: Partial<BoxBorder>) => void }> = ({ name, border, onChange }) => (
  <>
    <Switch label="Border" name={`${name} border`} on={border.on} onChange={(on) => onChange({ on })} />
    {border.on && (
      <>
        <Slider label="Border width" name={`${name} border width`} value={border.width} max={0.05} step={0.001} reset={0.003} show={(v) => `${(v * 100).toFixed(1)}%`} onChange={(width) => onChange({ width })} />
        <Line label="Border color">
          <ColorField value={border.color} title={`${name} border color`} width={84} onChange={(color) => onChange({ color })} />
        </Line>
      </>
    )}
  </>
)

export const Sub: React.FC<React.PropsWithChildren> = ({ children }) => <div className={css.sub}>{children}</div>

/** The upstream keys and the downstream keys: what fills each, how its hole is cut, and putting it on air. */
import React from 'react'
import { KEY_TYPES, PIP_POSITIONS, pipPositionOf, type ChromaLevels, type KeyPatch } from '@shared/switcher'
import { Button, ColorField, Segmented, cx } from '@/components/ui'
import { IconChoice, Line, Seconds, Slider, SourceSelect } from '../controls'
import { DropperIcon, PipIcon } from '../icons'
import { useLive } from '../live'
import { BorderRows, BoxRows, LumaRows, PatternRows, fillSources } from './parts'
import css from '../live.module.css'

const CHROMA: ReadonlyArray<{ id: Exclude<keyof ChromaLevels, 'color'>; label: string; reset: number }> = [
  { id: 'foreground', label: 'Foreground', reset: 0.5 },
  { id: 'background', label: 'Background', reset: 0.5 },
  { id: 'edge', label: 'Key edge', reset: 0.5 },
  { id: 'spill', label: 'Spill', reset: 0.5 },
  { id: 'flare', label: 'Flare', reset: 0 }
]

interface Dropper {
  open: () => Promise<{ sRGBHex: string }>
}

/** Takes the key colour off the picture itself: a green screen is never the green in the book. */
const SampleButton: React.FC<{ name: string; onPick: (color: string) => void }> = ({ name, onPick }) => {
  const Eye = (window as unknown as { EyeDropper?: new () => Dropper }).EyeDropper
  if (!Eye) return null
  return (
    <Button
      size="sm"
      icon
      title="Pick from the picture"
      aria-label={`${name} color from the picture`}
      onClick={() => {
        // Escape closes it with nothing picked.
        void new Eye().open().then(
          (r) => onPick(r.sRGBHex),
          () => undefined
        )
      }}
    >
      <DropperIcon />
    </Button>
  )
}

const OnAir: React.FC<{ name: string; on: boolean; disabled: boolean; onChange: (on: boolean) => void }> = ({ name, on, disabled, onChange }) => (
  <Button size="sm" aria-pressed={on} aria-label={`${name} on air`} className={cx(on && css.lit)} disabled={disabled} onClick={() => onChange(!on)}>
    On air
  </Button>
)

export const KeyPalette: React.FC<{ index: number }> = ({ index }) => {
  const { view, act } = useLive()
  const k = view.keys[index]
  if (!k) return null
  const name = `Key ${index + 1}`
  const set = (patch: KeyPatch): void => act({ kind: 'key', key: index, set: patch })
  return (
    <>
      <div className={css.buttons}>
        <OnAir name={name} on={k.onAir} disabled={!k.fill && !k.onAir} onChange={(on) => act({ kind: 'keyOnAir', key: index, on })} />
      </div>
      <Segmented fill size="sm" value={k.type} options={KEY_TYPES.map((t) => ({ value: t.id, label: t.label }))} onChange={(type) => set({ type })} />
      <Line label="Fill source">
        <SourceSelect name={`${name} fill source`} value={k.fill} sources={fillSources(view)} none={view.kind === 'app' ? 'None' : undefined} onChange={(fill) => set({ fill })} />
      </Line>
      {k.type === 'luma' && <LumaRows view={view} name={name} fill={k.fill} hole={k.key} luma={k.luma} onHole={(key) => set({ key })} onLuma={(luma) => set({ luma })} />}
      {k.type === 'chroma' && (
        <>
          <Line label="Key color">
            <ColorField value={k.chroma.color} title={`${name} color`} width={72} onChange={(color) => set({ chroma: { color } })} />
            <SampleButton name={name} onPick={(color) => set({ chroma: { color } })} />
          </Line>
          {CHROMA.map((c) => (
            <Slider key={c.id} label={c.label} name={`${name} ${c.label.toLowerCase()}`} value={k.chroma[c.id]} reset={c.reset} onChange={(v) => set({ chroma: { [c.id]: v } })} />
          ))}
        </>
      )}
      {k.type === 'pattern' && <PatternRows name={name} pattern={k.pattern} onChange={(pattern) => set({ pattern })} />}
      {k.type === 'dve' && (
        <>
          <IconChoice
            name={`${name} position`}
            columns={6}
            value={pipPositionOf(k)}
            options={PIP_POSITIONS.map((p) => ({ ...p, icon: <PipIcon position={p.id} /> }))}
            onChange={(id) => {
              const place = PIP_POSITIONS.find((p) => p.id === id)?.place
              if (place) set({ dve: place })
            }}
          />
          <BoxRows name={name} box={k.dve} onChange={(dve) => set({ dve })} />
          <BorderRows name={name} border={k.dve.border} onChange={(border) => set({ dve: { border } })} />
        </>
      )}
    </>
  )
}

export const DskPalette: React.FC<{ index: number }> = ({ index }) => {
  const { view, act } = useLive()
  const k = view.dsks[index]
  if (!k) return null
  const name = `DSK ${index + 1}`
  const empty = !k.fill && !k.onAir
  return (
    <>
      <div className={css.buttons}>
        <Button size="sm" aria-pressed={k.tie} aria-label={`${name} tie`} className={cx(k.tie && css.chosen)} disabled={empty} onClick={() => act({ kind: 'dskTie', dsk: index, on: !k.tie })}>
          Tie
        </Button>
        <OnAir name={name} on={k.onAir} disabled={empty} onChange={(on) => act({ kind: 'dskOnAir', dsk: index, on })} />
        <Button size="sm" aria-label={`${name} auto`} className={cx(k.active && css.lit)} disabled={empty} onClick={() => act({ kind: 'dskAuto', dsk: index })}>
          Auto
        </Button>
      </div>
      <Seconds label="Rate" name={`${name} rate`} ms={k.rateMs} min={100} max={10_000} onChange={(rateMs) => act({ kind: 'dsk', dsk: index, set: { rateMs } })} />
      <Line label="Fill source">
        <SourceSelect
          name={`${name} fill source`}
          value={k.fill}
          sources={fillSources(view)}
          none={view.kind === 'app' ? 'None' : undefined}
          onChange={(fill) => act({ kind: 'dsk', dsk: index, set: { fill } })}
        />
      </Line>
      <LumaRows
        view={view}
        name={name}
        fill={k.fill}
        hole={k.key}
        luma={k.luma}
        onHole={(key) => act({ kind: 'dsk', dsk: index, set: { key } })}
        onLuma={(luma) => act({ kind: 'dsk', dsk: index, set: { luma } })}
      />
    </>
  )
}

/** The upstream keys and the downstream keys: what fills each, how its hole is cut, and putting it on air. */
import { tr } from '@shared/i18n'
import React from 'react'
import { KEY_TYPES, PIP_POSITIONS, pipPositionOf, type ChromaLevels, type KeyPatch } from '@shared/switcher'
import { Button, ColorField, Segmented, cx } from '@/components/ui'
import { IconChoice, Line, Seconds, Slider, SourceSelect } from '../controls'
import { DropperIcon, PipIcon } from '../icons'
import { inName, useLive } from '../live'
import { BorderRows, BoxRows, LumaRows, PatternRows, fillSources } from './parts'
import css from '../live.module.css'

const CHROMA: ReadonlyArray<{ id: Exclude<keyof ChromaLevels, 'color'>; label: string; reset: number }> = [
  { id: 'foreground', get label() { return tr('Foreground') }, reset: 0.5 },
  { id: 'background', get label() { return tr('Background') }, reset: 0.5 },
  { id: 'edge', get label() { return tr('Key edge') }, reset: 0.5 },
  { id: 'spill', get label() { return tr('Spill') }, reset: 0.5 },
  { id: 'flare', get label() { return tr('Flare') }, reset: 0 }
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
      title={tr('Pick from the picture')}
      aria-label={tr('{name} color from the picture', { name })}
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
  <Button size="sm" aria-pressed={on} aria-label={tr('{name} on air', { name })} className={cx(on && css.lit)} disabled={disabled} onClick={() => onChange(!on)}>
    {tr('On air')}
  </Button>
)

export const KeyPalette: React.FC<{ index: number }> = ({ index }) => {
  const { view, act } = useLive()
  const k = view.keys[index]
  if (!k) return null
  const name = tr('Key {n}', { n: index + 1 })
  const set = (patch: KeyPatch): void => act({ kind: 'key', key: index, set: patch })
  return (
    <>
      <div className={css.buttons}>
        <OnAir name={name} on={k.onAir} disabled={!k.fill && !k.onAir} onChange={(on) => act({ kind: 'keyOnAir', key: index, on })} />
      </div>
      <Segmented fill size="sm" value={k.type} options={KEY_TYPES.map((t) => ({ value: t.id, label: t.label }))} onChange={(type) => set({ type })} />
      <Line label={tr('Fill source')}>
        <SourceSelect name={tr('{name} fill source', { name })} value={k.fill} sources={fillSources(view)} none={view.kind === 'app' ? tr('None') : undefined} onChange={(fill) => set({ fill })} />
      </Line>
      {k.type === 'luma' && <LumaRows view={view} name={name} fill={k.fill} hole={k.key} luma={k.luma} onHole={(key) => set({ key })} onLuma={(luma) => set({ luma })} />}
      {k.type === 'chroma' && (
        <>
          <Line label={tr('Key color')}>
            <ColorField value={k.chroma.color} title={tr('{name} color', { name })} width={72} onChange={(color) => set({ chroma: { color } })} />
            <SampleButton name={name} onPick={(color) => set({ chroma: { color } })} />
          </Line>
          {CHROMA.map((c) => (
            <Slider key={c.id} label={c.label} name={`${name} ${inName(c.label)}`} value={k.chroma[c.id]} reset={c.reset} onChange={(v) => set({ chroma: { [c.id]: v } })} />
          ))}
        </>
      )}
      {k.type === 'pattern' && <PatternRows name={name} pattern={k.pattern} onChange={(pattern) => set({ pattern })} />}
      {k.type === 'dve' && (
        <>
          <IconChoice
            name={tr('{name} position', { name })}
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
        <Button size="sm" aria-pressed={k.tie} aria-label={tr('{name} tie', { name })} className={cx(k.tie && css.chosen)} disabled={empty} onClick={() => act({ kind: 'dskTie', dsk: index, on: !k.tie })}>
          {tr('Tie')}
        </Button>
        <OnAir name={name} on={k.onAir} disabled={empty} onChange={(on) => act({ kind: 'dskOnAir', dsk: index, on })} />
        <Button size="sm" aria-label={tr('{name} auto', { name })} className={cx(k.active && css.lit)} disabled={empty} onClick={() => act({ kind: 'dskAuto', dsk: index })}>
          {tr('Auto')}
        </Button>
      </div>
      <Seconds label={tr('Rate')} name={tr('{name} rate', { name })} ms={k.rateMs} min={100} max={10_000} onChange={(rateMs) => act({ kind: 'dsk', dsk: index, set: { rateMs } })} />
      <Line label={tr('Fill source')}>
        <SourceSelect
          name={tr('{name} fill source', { name })}
          value={k.fill}
          sources={fillSources(view)}
          none={view.kind === 'app' ? tr('None') : undefined}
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

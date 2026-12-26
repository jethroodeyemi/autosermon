/** The page's own controls: the panel's keys, and the palettes' rows, sliders and lists. */
import { tr } from '@shared/i18n'
import { fixed } from '@shared/units'
import React, { useCallback, useEffect, useRef, useState } from 'react'
import type { SwitcherSource } from '@shared/switcher'
import { ChevronIcon, Select, Toggle, cx } from '@/components/ui'
import { NumberInput } from '@/overlays/editor/NumberInput'
import { useLive, type PaletteId } from './live'
import css from './live.module.css'

/* ----------------------------------------------------------- the panel */

/** Lit red: on air, or on. White: chosen. Green: on Preview. */
export type Lamp = 'red' | 'white' | 'green'

export interface KeyProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  lamp?: Lamp | null
  /** Pressed again and again while it is held down. */
  repeat?: boolean
}

const HOLD_MS = 400
const REPEAT_MS = 90

/**
 * A key of the panel.
 *
 * Pressed with the mouse it does not take the focus: Space and Enter stay the
 * panel's Cut and Auto rather than pressing the last key again. With no
 * switcher connected it does nothing, and is not lit.
 */
export const Key: React.FC<KeyProps> = ({ lamp: said, repeat, className, onClick, disabled, ...rest }) => {
  const { off } = useLive()
  const lamp = off && disabled === undefined && said ? null : said
  const timer = useRef<ReturnType<typeof setTimeout>>()
  const press = useRef(onClick)
  press.current = onClick
  const release = useCallback(() => clearTimeout(timer.current), [])
  useEffect(() => release, [release])
  const hold = (e: React.PointerEvent<HTMLButtonElement>): void => {
    if (!repeat || e.button !== 0) return
    const event = e as unknown as React.MouseEvent<HTMLButtonElement>
    const again = (): void => {
      press.current?.(event)
      timer.current = setTimeout(again, REPEAT_MS)
    }
    timer.current = setTimeout(again, HOLD_MS)
  }
  return (
    <button
      type="button"
      aria-pressed={lamp === undefined ? undefined : lamp !== null}
      className={cx(css.key, lamp === 'red' && css.red, lamp === 'white' && css.white, lamp === 'green' && css.green, className)}
      disabled={disabled ?? off}
      onMouseDown={(e) => e.preventDefault()}
      onPointerDown={hold}
      onPointerUp={release}
      onPointerLeave={release}
      onPointerCancel={release}
      onClick={onClick}
      {...rest}
    />
  )
}

/** Sends what a slider says no more than 25 times a second, and always the last of it. */
export const useSteady = <T,>(send: (value: T) => void, every = 40): ((value: T) => void) => {
  const now = useRef<{ at: number; timer: ReturnType<typeof setTimeout> | undefined; send: (value: T) => void }>({ at: 0, timer: undefined, send })
  now.current.send = send
  return useCallback(
    (value: T) => {
      const n = now.current
      clearTimeout(n.timer)
      const go = (): void => {
        n.at = performance.now()
        n.send(value)
      }
      const wait = n.at + every - performance.now()
      if (wait <= 0) go()
      else n.timer = setTimeout(go, wait)
    },
    [every]
  )
}

/**
 * The fader bar: dragged, it runs the transition by hand; let go at the end,
 * it is done. It follows the switcher again as soon as the hand is off it,
 * whether that was the mouse, a key or leaving the control.
 */
export const FaderBar: React.FC<{ position: number; onMove: (position: number) => void }> = ({ position, onMove }) => {
  const { off } = useLive()
  const [held, setHeld] = useState<number | null>(null)
  const send = useSteady(onMove, 16)
  const release = (): void => setHeld(null)
  return (
    <input
      type="range"
      className={css.fader}
      min={0}
      max={1000}
      value={Math.round((held ?? position) * 1000)}
      aria-label={tr('Fader bar')}
      title={tr('Fader bar')}
      disabled={off}
      onChange={(e) => {
        const p = Number(e.target.value) / 1000
        setHeld(p)
        send(p)
      }}
      onPointerUp={release}
      onPointerCancel={release}
      onKeyUp={release}
      onBlur={release}
    />
  )
}

/* -------------------------------------------------------- the palettes */

export const Palette: React.FC<React.PropsWithChildren<{ id: PaletteId; title: string; open: boolean; onToggle: (id: PaletteId) => void; lit?: boolean; actions?: React.ReactNode }>> = ({
  id,
  title,
  open,
  onToggle,
  lit,
  actions,
  children
}) => (
  <section className={css.palette} data-palette={id} aria-label={title}>
    <header className={css.paletteHead}>
      <button type="button" className={css.paletteTitle} aria-expanded={open} onClick={() => onToggle(id)}>
        <ChevronIcon dir={open ? 'down' : 'right'} size={10} color="var(--fg-subtle)" />
        {title}
        {lit && <span className={css.paletteLamp} />}
      </button>
      {open && actions}
    </header>
    {open && <div className={css.paletteBody}>{children}</div>}
  </section>
)

/** A name and what is set beside it. */
export const Line: React.FC<React.PropsWithChildren<{ label: string; title?: string }>> = ({ label, title, children }) => (
  <div className={css.line}>
    <span className={css.lineLabel} title={title ?? label}>
      {label}
    </span>
    <span className={css.lineBody}>{children}</span>
  </div>
)

export const Switch: React.FC<{ label: string; name?: string; on: boolean; disabled?: boolean; onChange: (on: boolean) => void }> = ({ label, name, on, disabled, onChange }) => (
  <Line label={label}>
    <Toggle checked={on} aria-label={name ?? label} disabled={disabled} onChange={onChange} />
  </Line>
)

/**
 * A slider and its number. It stays under the hand while it is dragged:
 * bound to what the switcher last reported, it would jump back between its
 * answers. A double-click puts it back where it began.
 */
export const Slider: React.FC<{
  label: string
  /** Said to a screen reader where the label alone is not enough. */
  name?: string
  value: number
  min?: number
  max?: number
  step?: number
  reset?: number
  show?: (value: number) => string
  disabled?: boolean
  /** After the number: a camera's Auto. */
  after?: React.ReactNode
  onChange: (value: number) => void
}> = ({ label, name, value, min = 0, max = 1, step = 0.01, reset, show = percent, disabled, after, onChange }) => {
  const [held, setHeld] = useState<number | null>(null)
  const send = useSteady(onChange)
  const release = (): void => setHeld(null)
  const shown = held ?? value
  return (
    <Line label={label}>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={shown}
        aria-label={name ?? label}
        disabled={disabled}
        onChange={(e) => {
          const v = Number(e.target.value)
          setHeld(v)
          send(v)
        }}
        onPointerUp={release}
        onPointerCancel={release}
        onKeyUp={release}
        onBlur={release}
        onDoubleClick={() => {
          if (reset !== undefined) send(reset)
        }}
      />
      <span className={css.readout}>{show(shown)}</span>
      {after}
    </Line>
  )
}
export const percent = (v: number): string => `${Math.round(v * 100)}%`
export const decibels = (v: number): string => (v <= -60 ? '-∞' : `${v > 0 ? '+' : ''}${fixed(v, 1)}`)

/** A length of time, typed in seconds and kept in ms; set when it is left or Enter is pressed, and not with Escape. */
export const Seconds: React.FC<{ label: string; name?: string; ms: number; min?: number; max?: number; disabled?: boolean; onChange: (ms: number) => void }> = ({
  label,
  name,
  ms,
  min = 0,
  max = 30_000,
  disabled,
  onChange
}) => (
  <Line label={label}>
    <SecondsField name={name ?? label} ms={ms} min={min} max={max} disabled={disabled} onChange={onChange} />
    <span className={css.unit}>{tr('s')}</span>
  </Line>
)

const SecondsField: React.FC<{ name: string; ms: number; min: number; max: number; disabled?: boolean; onChange: (ms: number) => void }> = ({ name, ms, min, max, disabled, onChange }) => {
  // Kept here until the field is left: a switcher on air would take every half-typed number.
  const [draft, setDraft] = useState<number | null>(null)
  // As last typed, drawn yet or not: the field says its last number as it is left.
  const typed = useRef<number | null>(null)
  const escaped = useRef(false)
  const settle = (): void => {
    if (!escaped.current && typed.current !== null && typed.current !== ms) onChange(typed.current)
    escaped.current = false
    typed.current = null
    setDraft(null)
  }
  return (
    <span
      onBlur={settle}
      onKeyDown={(e) => {
        if (e.key !== 'Escape') return
        // Left with the number it had.
        escaped.current = true
        ;(e.target as HTMLElement).blur()
      }}
    >
      <NumberInput
        className={css.number}
        value={(draft ?? ms) / 1000}
        min={min / 1000}
        max={max / 1000}
        aria-label={name}
        disabled={disabled}
        onCommit={(n) => {
          if (n === null) return
          typed.current = Math.round(n * 1000)
          setDraft(typed.current)
        }}
      />
    </span>
  )
}

/** A source to choose, from those that can go there. */
export const SourceSelect: React.FC<{
  name: string
  value: string | null
  sources: readonly SwitcherSource[]
  /** What none is called; without it, one has to be chosen. */
  none?: string
  disabled?: boolean
  onChange: (source: string | null) => void
}> = ({ name, value, sources, none, disabled, onChange }) => {
  const gone = value !== null && !sources.some((s) => s.key === value)
  return (
    <Select
      aria-label={name}
      value={value ?? ''}
      disabled={disabled}
      onChange={(e) => onChange(e.target.value || null)}
      options={[
        ...(none !== undefined || value === null ? [{ value: '', label: none ?? tr('Choose…'), disabled: none === undefined }] : []),
        ...sources.map((s) => ({ value: s.key, label: s.long })),
        ...(gone ? [{ value: value!, label: tr('Not connected') }] : [])
      ]}
      style={{ flex: 1, minWidth: 0 }}
    />
  )
}

/** Pictures to choose one of. */
export function IconChoice<T extends string>({
  name,
  value,
  options,
  columns,
  disabled,
  onChange
}: {
  name: string
  value: T | null
  options: ReadonlyArray<{ id: T; label: string; icon: React.ReactNode }>
  columns: number
  disabled?: boolean
  onChange: (id: T) => void
}): React.ReactElement {
  return (
    <div className={css.icons} role="group" aria-label={name} style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}>
      {options.map((o) => (
        <button
          key={o.id}
          type="button"
          title={o.label}
          aria-label={o.label}
          aria-pressed={o.id === value}
          className={cx(css.icon, o.id === value && css.iconOn)}
          disabled={disabled}
          onClick={() => onChange(o.id)}
        >
          {o.icon}
        </button>
      ))}
    </div>
  )
}

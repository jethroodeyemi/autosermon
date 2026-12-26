/**
 * The editor's Animations menu for a slide's, a theme's or a prop's layers
 * (shared/motion.ts): a timeline of when each layer comes in, and for the
 * picked layer its entrance and exit — each one or more effects played
 * together, each with its side, its timing and curve, a text box's words
 * piece by piece — how it moves while it is up, how a text box that stays up
 * takes new words, and whether it builds again with every slide. In a theme,
 * how the layers it shares with another look move into their places here.
 *
 * A layer with only the older kind of entrance (Fade, Rise or Zoom at the
 * fixed pace) shows it here as the step it plays, and is written as a step
 * of its own the first time it is changed.
 */
import { tr, trx } from '@shared/i18n'
import { fixed, inSeconds } from '@shared/units'
import { shownName } from '@/lib/shownName'
import React from 'react'
import type {
  Layer,
  LayerMotion,
  LookMove,
  MotionChange,
  MotionEase,
  MotionEffect,
  MotionLoopEffect,
  MotionOrder,
  MotionPieces,
  MotionSide,
  MotionStep
} from '@shared/types'
import { ENTRANCE_MS, ENTRANCE_STAGGER_MS } from '@shared/entrance'
import {
  ABOUT_A_POINT,
  DEFAULT_CURVE,
  LOOK_MOVE,
  LOOP_PERIOD,
  MAX_STEPS,
  MOTION_TRAVEL,
  PIECE_STAGGER,
  SIDES_OF,
  TURN_FROM,
  defaultStep,
  sideOf,
  sizeOf,
  stepSpan
} from '@shared/motion'
import { Select, cx } from '@/components/ui'
import { NumberInput } from './NumberInput'
import s from './editor.module.css'

export const EFFECT_LABEL: Record<MotionEffect, string> = {
  get fade() { return tr('Fade') },
  get rise() { return tr('Rise') },
  get drop() { return tr('Drop') },
  get slide() { return trx('motion', 'Slide') },
  get wipe() { return tr('Wipe') },
  get grow() { return tr('Grow') },
  get zoom() { return tr('Zoom') },
  get scale() { return tr('Scale') },
  get pop() { return tr('Pop') },
  get turn() { return tr('Turn') },
  get blur() { return tr('Blur') },
  get flicker() { return tr('Flicker') }
}

const SIDE_LABEL: Record<MotionSide, string> = {
  get left() { return tr('Left') },
  get right() { return tr('Right') },
  get top() { return tr('Top') },
  get bottom() { return tr('Bottom') },
  get center() { return tr('Center') },
  get 'top-left'() { return tr('Top left') },
  get 'top-right'() { return tr('Top right') },
  get 'bottom-left'() { return tr('Bottom left') },
  get 'bottom-right'() { return tr('Bottom right') }
}

const PIECES_LABEL: Record<MotionPieces, string> = { get box() { return tr('All at once') }, get line() { return tr('By line') }, get word() { return tr('By word') }, get letter() { return tr('By letter') } }

const ORDER_LABEL: Record<MotionOrder, string> = { get forward() { return tr('In order') }, get backward() { return tr('From the end') }, get random() { return tr('Random') }, get middle() { return tr('From the middle') } }

const EASE_LABEL: Record<MotionEase, string> = {
  get smooth() { return tr('Smooth') },
  get snappy() { return tr('Snappy') },
  get gentle() { return tr('Gentle') },
  get swift() { return tr('Swift') },
  get bounce() { return tr('Bounce') },
  get linear() { return tr('Linear') },
  get custom() { return tr('Custom') }
}

const LOOP_LABEL: Record<MotionLoopEffect, string> = { get pulse() { return tr('Pulse') }, get float() { return tr('Float') }, get spin() { return tr('Spin') }, get breathe() { return tr('Breathe') }, get shine() { return tr('Shine') } }

const CHANGE_LABEL: Record<MotionChange, string> = { get cut() { return trx('transition', 'Cut') }, get fade() { return tr('Cross-fade') }, get again() { return tr('Exit, then entrance') } }

/** The steps a layer's entrance plays now: its own, or its older kind at the fixed pace. */
export const shownEntrance = (layer: Layer, order: number): MotionStep[] => {
  if (layer.motion) return layer.motion.in ?? []
  if (!layer.entrance) return []
  return [{ effect: layer.entrance, delay: order * ENTRANCE_STAGGER_MS, duration: ENTRANCE_MS, ease: 'smooth' }]
}

/** A short account of a layer's motion for its row: "Wipe + Fade in · Slide out". */
export const motionSummary = (layer: Layer, order: number): string => {
  const names = (steps: readonly MotionStep[]): string => steps.map((st) => EFFECT_LABEL[st.effect]).join(' + ')
  const enter = shownEntrance(layer, order)
  const exit = layer.motion?.out ?? []
  const parts = [enter.length ? tr('{effects} in', { effects: names(enter) }) : '', exit.length ? tr('{effects} out', { effects: names(exit) }) : '', layer.motion?.loop ? LOOP_LABEL[layer.motion.loop.effect] : '']
  return parts.filter(Boolean).join(' · ') || tr('None')
}

/** The layer with its motion changed; the older entrance goes once a step stands for it, and an empty motion goes altogether. */
export const withMotion = (layer: Layer, order: number, patch: Partial<LayerMotion>): Layer => {
  const motion: LayerMotion = { ...(layer.motion ?? {}), in: shownEntrance(layer, order), ...patch }
  const { entrance: _old, motion: _was, ...rest } = layer
  const kept: LayerMotion = {}
  if (motion.in?.length) kept.in = motion.in
  if (motion.out?.length) kept.out = motion.out
  if (motion.change && motion.change !== 'cut') kept.change = motion.change
  if (motion.again) kept.again = true
  if (motion.loop) kept.loop = motion.loop
  return (Object.keys(kept).length ? { ...rest, motion: kept } : rest) as Layer
}

/** A step's effect changed: its side made sense of, and the numbers only the old effect had let go. */
const withEffect = (step: MotionStep, effect: MotionEffect): MotionStep => {
  const { side: _side, distance: _d, size: _s, angle: _a, soft: _soft, trail: _t, ...rest } = step
  const next: MotionStep = { ...rest, effect }
  if (SIDES_OF[effect]) next.side = sideOf({ ...next, side: step.side })
  return next
}

/** A number field with its label above it, in a grid cell. */
const Num: React.FC<{
  label: string
  aria: string
  value: number
  min: number
  max: number
  decimals?: number
  onCommit: (n: number | null) => void
}> = ({ label, aria, value, min, max, decimals = 0, onCommit }) => (
  <label className={s.fieldLabel}>
    {label}
    <NumberInput className={s.numInput} value={value} min={min} max={max} decimals={decimals} aria-label={aria} onCommit={onCommit} />
  </label>
)

/** A label on the left and a control on the right. */
const Row: React.FC<{ label: string; title?: string; children: React.ReactNode }> = ({ label, title, children }) => (
  <div className={s.rowBetween}>
    <span className={s.note} title={title}>
      {label}
    </span>
    {children}
  </div>
)

const WIDE = { height: 26, width: 130 }

/** A custom curve's four numbers. */
const CurveFields: React.FC<{ label: string; curve: readonly number[]; onChange: (c: [number, number, number, number]) => void }> = ({ label, curve, onChange }) => (
  <div className={s.two} style={{ gridTemplateColumns: '1fr 1fr 1fr 1fr' }} title="cubic-bezier(x1, y1, x2, y2)">
    {(['x1', 'y1', 'x2', 'y2'] as const).map((name, i) => (
      <Num
        key={name}
        label={name}
        aria={tr('{label} curve {name}', { label, name })}
        value={curve[i]}
        min={i % 2 === 0 ? 0 : -2}
        max={i % 2 === 0 ? 1 : 3}
        decimals={2}
        onCommit={(n) => {
          const c = [...curve] as [number, number, number, number]
          c[i] = n ?? DEFAULT_CURVE[i]
          onChange(c)
        }}
      />
    ))}
  </div>
)

const StepFields: React.FC<{
  /** "Entrance" or "Exit", and "Entrance 2" and on for the steps after the first. */
  label: string
  which: 'in' | 'out'
  step: MotionStep | null
  isText: boolean
  /** Where a new step starts: entrances come in one after another, back first, as they always have. */
  firstDelay: number
  /** The layer's name, for the effect's tooltip: "Entrance for Logo". */
  layerName: string
  /** One of several, after the first: it can be taken out on its own. */
  removable: boolean
  onChange: (next: MotionStep | null) => void
}> = ({ label, which, step, isText, firstDelay, layerName, removable, onChange }) => {
  const sides = step ? SIDES_OF[step.effect] : undefined
  const pieces = step?.pieces ?? 'box'
  const set = (patch: Partial<MotionStep>): void => {
    if (step) onChange({ ...step, ...patch })
  }
  const without = (key: keyof MotionStep): void => {
    if (!step) return
    const next = { ...step }
    delete next[key]
    onChange(next)
  }
  const about = step ? ABOUT_A_POINT.has(step.effect) : false
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }} data-motion-step={which}>
      <div className={s.rowBetween}>
        <span style={{ fontSize: 12, color: 'var(--fg-muted)' }}>{label}</span>
        <span style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
          <Select
            value={step?.effect ?? 'none'}
            aria-label={tr('{label} effect', { label })}
            title={tr('{label} for {layer}', { label, layer: layerName })}
            style={WIDE}
            onChange={(e) => {
              const v = e.target.value
              if (v === 'none') return onChange(null)
              const effect = v as MotionEffect
              onChange(step ? withEffect(step, effect) : { ...defaultStep(effect, which === 'out'), delay: firstDelay })
            }}
            options={[...(removable ? [] : [{ value: 'none', label: tr('None') }]), ...Object.entries(EFFECT_LABEL).map(([value, l]) => ({ value, label: l }))]}
          />
          {removable && (
            <button type="button" className={s.miniBtn} aria-label={tr('Remove {label}', { label })} title={tr('Remove')} onClick={() => onChange(null)}>
              ×
            </button>
          )}
        </span>
      </div>
      {step && (
        <>
          {sides && (
            <Row label={about ? tr('About') : which === 'in' ? tr('From') : tr('To')}>
              <Select
                value={sideOf(step)}
                aria-label={about ? tr('{label} about', { label }) : which === 'in' ? tr('{label} from', { label }) : tr('{label} to', { label })}
                style={WIDE}
                onChange={(e) => set({ side: e.target.value as MotionSide })}
                options={sides.map((v) => ({ value: v, label: SIDE_LABEL[v] }))}
              />
            </Row>
          )}
          {isText && (
            <Row label={tr('Text')}>
              <Select
                value={pieces}
                aria-label={tr('{label} text', { label })}
                style={WIDE}
                onChange={(e) => {
                  const v = e.target.value as MotionPieces
                  const next: MotionStep = { ...step }
                  if (v === 'box') {
                    delete next.pieces
                    delete next.stagger
                    delete next.order
                  } else next.pieces = v
                  onChange(next)
                }}
                options={(Object.keys(PIECES_LABEL) as MotionPieces[]).map((v) => ({ value: v, label: PIECES_LABEL[v] }))}
              />
            </Row>
          )}
          {isText && pieces !== 'box' && (
            <Row label={tr('Order')}>
              <Select
                value={step.order ?? 'forward'}
                aria-label={tr('{label} order', { label })}
                style={WIDE}
                onChange={(e) => {
                  const v = e.target.value as MotionOrder
                  if (v === 'forward') without('order')
                  else set({ order: v })
                }}
                options={(Object.keys(ORDER_LABEL) as MotionOrder[]).map((v) => ({ value: v, label: ORDER_LABEL[v] }))}
              />
            </Row>
          )}
          <div className={s.two} style={{ gridTemplateColumns: '1fr 1fr 1fr' }}>
            <Num label={tr('Delay (ms)')} aria={tr('{label} delay', { label })} value={step.delay} min={0} max={60_000} onCommit={(n) => set({ delay: n ?? 0 })} />
            <Num label={tr('Duration (ms)')} aria={tr('{label} duration', { label })} value={step.duration} min={1} max={60_000} onCommit={(n) => set({ duration: Math.max(1, n ?? 1) })} />
            <label className={s.fieldLabel}>
              {tr('Ease')}
              <Select
                value={step.ease}
                aria-label={tr('{label} ease', { label })}
                style={{ height: 28 }}
                onChange={(e) => {
                  const ease = e.target.value as MotionEase
                  if (ease === 'custom') set({ ease, curve: step.curve ?? DEFAULT_CURVE })
                  else {
                    const next: MotionStep = { ...step, ease }
                    delete next.curve
                    onChange(next)
                  }
                }}
                options={(Object.keys(EASE_LABEL) as MotionEase[]).map((v) => ({ value: v, label: EASE_LABEL[v] }))}
              />
            </label>
          </div>
          {step.ease === 'custom' && <CurveFields label={label} curve={step.curve ?? DEFAULT_CURVE} onChange={(curve) => set({ curve })} />}
          {(step.effect === 'slide' || step.effect === 'rise' || step.effect === 'drop') && (
            <Row label={tr('Distance')}>
              <NumberInput
                className={s.numInput}
                style={{ width: 130 }}
                value={step.distance ?? (step.effect === 'slide' ? null : MOTION_TRAVEL)}
                placeholder={step.effect === 'slide' ? tr('Its own size') : undefined}
                min={0}
                max={20_000}
                decimals={0}
                aria-label={tr('{label} distance', { label })}
                onCommit={(n) => (n === null ? without('distance') : set({ distance: n }))}
              />
            </Row>
          )}
          {(step.effect === 'zoom' || step.effect === 'scale' || step.effect === 'pop') && (
            <Row label={which === 'in' ? tr('From size (%)') : tr('To size (%)')}>
              <NumberInput
                className={s.numInput}
                style={{ width: 130 }}
                value={Math.round(sizeOf(step) * 100)}
                min={0}
                max={1000}
                decimals={0}
                aria-label={tr('{label} size', { label })}
                onCommit={(n) => (n === null ? without('size') : set({ size: n / 100 }))}
              />
            </Row>
          )}
          {step.effect === 'turn' && (
            <Row label={which === 'in' ? tr('From angle (°)') : tr('To angle (°)')}>
              <NumberInput
                className={s.numInput}
                style={{ width: 130 }}
                value={step.angle ?? TURN_FROM}
                min={-1080}
                max={1080}
                decimals={0}
                aria-label={tr('{label} angle', { label })}
                onCommit={(n) => (n === null ? without('angle') : set({ angle: n }))}
              />
            </Row>
          )}
          {step.effect === 'wipe' && (
            <>
              <label className={s.check}>
                <input type="checkbox" checked={step.soft === true} aria-label={tr('{label} soft edge', { label })} onChange={(e) => (e.target.checked ? set({ soft: true }) : without('soft'))} />
                {tr('Soft edge')}
              </label>
              {sideOf(step) !== 'center' && (
                <Row label={tr('Tail (ms)')} title={tr('Delay before the trailing edge')}>
                  <NumberInput
                    className={s.numInput}
                    style={{ width: 130 }}
                    value={step.trail ?? null}
                    placeholder={tr('None')}
                    min={0}
                    max={60_000}
                    decimals={0}
                    aria-label={tr('{label} tail', { label })}
                    onCommit={(n) => (n ? set({ trail: n }) : without('trail'))}
                  />
                </Row>
              )}
            </>
          )}
          {isText && pieces !== 'box' && (
            <Num
              label={tr('Between pieces (ms)')}
              aria={tr('{label} between pieces', { label })}
              value={step.stagger ?? PIECE_STAGGER[pieces]}
              min={0}
              max={5000}
              onCommit={(n) => set({ stagger: n ?? PIECE_STAGGER[pieces] })}
            />
          )}
          <label className={s.check} title={tr('Clipped to its own box')}>
            <input type="checkbox" checked={step.clip === true} aria-label={tr('{label} inside its box', { label })} onChange={(e) => (e.target.checked ? set({ clip: true }) : without('clip'))} />
            {tr('Inside its box')}
          </label>
        </>
      )}
    </div>
  )
}

/** An entrance or an exit: its steps, and a button for one more. */
const Steps: React.FC<{
  label: string
  which: 'in' | 'out'
  steps: MotionStep[]
  isText: boolean
  firstDelay: number
  layerName: string
  onChange: (steps: MotionStep[]) => void
}> = ({ label, which, steps, isText, firstDelay, layerName, onChange }) => {
  const shown: Array<MotionStep | null> = steps.length ? steps : [null]
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }} data-motion-steps={which}>
      {shown.map((step, i) => (
        <StepFields
          key={i}
          label={i === 0 ? label : `${label} ${i + 1}`}
          which={which}
          step={step}
          isText={isText}
          firstDelay={firstDelay}
          layerName={layerName}
          removable={i > 0}
          onChange={(next) => {
            if (!step) return onChange(next ? [next] : [])
            const list = steps.slice()
            if (next) list[i] = next
            else list.splice(i, 1)
            onChange(list)
          }}
        />
      ))}
      {steps.length > 0 && steps.length < MAX_STEPS && (
        <button
          type="button"
          className={s.groupBtn}
          style={{ border: '1px dashed var(--border-strong)', borderRadius: 'var(--r)' }}
          onClick={() => {
            // Another effect played with the first, on its clock: a fade with a slide, say.
            const first = steps[0]
            onChange([...steps, { ...defaultStep('fade', which === 'out'), delay: first.delay, duration: first.duration, ease: first.ease, ...(first.curve ? { curve: first.curve } : {}) }])
          }}
        >
          {which === 'in' ? tr('+ Add entrance effect') : tr('+ Add exit effect')}
        </button>
      )}
    </div>
  )
}

/** Every layer's entrance on one clock: when each comes in, and how long it takes. */
const Timeline: React.FC<{
  layers: Layer[]
  selectedId: string
  onSelect: (id: string) => void
  glyph: (layer: Layer) => React.ReactNode
}> = ({ layers, selectedId, onSelect, glyph }) => {
  const spans = layers.map((l, i) => shownEntrance(l, i).map((st) => ({ start: Math.max(0, st.delay), end: stepSpan(st, l) })))
  const total = Math.max(1000, ...spans.flat().map((b) => b.end))
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 2, maxHeight: 170, overflow: 'auto' }} role="listbox" aria-label={tr('Layers')}>
      {layers.map((l, i) => (
        <button
          key={l.id}
          type="button"
          role="option"
          aria-selected={l.id === selectedId}
          title={motionSummary(l, i)}
          className={cx(s.groupBtn, l.id === selectedId && s.groupBtnOn)}
          style={{
            display: 'grid',
            gridTemplateColumns: '22px minmax(0, 1fr) 96px',
            alignItems: 'center',
            gap: 8,
            padding: '0 8px',
            textAlign: 'left',
            borderRadius: 'var(--r)'
          }}
          onClick={() => onSelect(l.id)}
        >
          <span className={s.layerGlyph}>{glyph(l)}</span>
          <span className="truncate" style={{ minWidth: 0 }}>
            {shownName(l.name)}
            <span className={s.mono} style={{ fontSize: 10, marginLeft: 6, color: 'var(--fg-muted)' }}>
              {motionSummary(l, i)}
            </span>
          </span>
          <span data-motion-track="" style={{ position: 'relative', height: 8, borderRadius: 4, background: 'var(--hover)' }}>
            {spans[i].map((b, k) => (
              <span
                key={k}
                style={{
                  position: 'absolute',
                  top: 1,
                  bottom: 1,
                  left: `${(b.start / total) * 100}%`,
                  width: `${Math.max(2, ((b.end - b.start) / total) * 100)}%`,
                  borderRadius: 3,
                  background: 'var(--info)',
                  opacity: 0.85
                }}
              />
            ))}
          </span>
        </button>
      ))}
      <div className={s.rowBetween} style={{ fontSize: 10, color: 'var(--fg-muted)', paddingRight: 8 }}>
        <span />
        <span className={s.mono}>{inSeconds(fixed(total / 1000, 1))}</span>
      </div>
    </div>
  )
}

export const MotionPanel: React.FC<{
  layers: Layer[]
  /** The layer whose steps are shown; the first when none is picked. */
  selectedId: string | null
  onSelect: (id: string) => void
  onChange: (id: string, next: Layer) => void
  /** A change was made: the preview plays what it touched, the exit or the entrance. */
  onReplay: (mode: 'in' | 'out') => void
  glyph: (layer: Layer) => React.ReactNode
  /** In a theme: how the layers it shares with another look move into their places in this one. */
  look?: { move: LookMove | null; onChange: (move: LookMove | null) => void }
}> = ({ layers, selectedId, onSelect, onChange, onReplay, glyph, look }) => {
  if (layers.length === 0) return <p className={s.note}>{tr('No layers')}</p>
  const index = Math.max(0, layers.findIndex((l) => l.id === selectedId))
  const layer = layers[index]
  const isText = layer.kind === 'text'
  const set = (patch: Partial<LayerMotion>): void => {
    onChange(layer.id, withMotion(layer, index, patch))
    onReplay('out' in patch ? 'out' : 'in')
  }
  const loop = layer.motion?.loop ?? null
  const move = look?.move ?? null
  const shownMove = move ?? LOOK_MOVE
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }} data-motion-panel="">
      <Timeline layers={layers} selectedId={layer.id} onSelect={onSelect} glyph={glyph} />
      <Steps
        label={tr('Entrance')}
        which="in"
        steps={shownEntrance(layer, index)}
        isText={isText}
        firstDelay={index * ENTRANCE_STAGGER_MS}
        layerName={shownName(layer.name)}
        onChange={(steps) => set({ in: steps })}
      />
      <Steps label={trx('motion', 'Exit')} which="out" steps={layer.motion?.out ?? []} isText={isText} firstDelay={0} layerName={shownName(layer.name)} onChange={(steps) => set({ out: steps })} />
      <div className={s.rowBetween}>
        <span style={{ fontSize: 12, color: 'var(--fg-muted)' }}>{tr('While up')}</span>
        <Select
          value={loop?.effect ?? 'none'}
          aria-label={tr('While up')}
          style={WIDE}
          onChange={(e) => {
            const v = e.target.value
            set({ loop: v === 'none' ? undefined : { effect: v as MotionLoopEffect, period: LOOP_PERIOD[v as MotionLoopEffect] } })
          }}
          options={[{ value: 'none', label: tr('Still') }, ...(Object.keys(LOOP_LABEL) as MotionLoopEffect[]).map((v) => ({ value: v, label: LOOP_LABEL[v] }))]}
        />
      </div>
      {loop && (
        <Row label={tr('Every (s)')}>
          <NumberInput
            className={s.numInput}
            style={{ width: 130 }}
            value={loop.period / 1000}
            min={0.2}
            max={60}
            decimals={1}
            aria-label={tr('While up every seconds')}
            onCommit={(n) => set({ loop: { ...loop, period: Math.round((n ?? LOOP_PERIOD[loop.effect] / 1000) * 1000) } })}
          />
        </Row>
      )}
      {isText && (
        <div className={s.rowBetween}>
          <span style={{ fontSize: 12, color: 'var(--fg-muted)' }} title={tr('When only the text changes')}>
            {tr('New words')}
          </span>
          <Select
            value={layer.motion?.change ?? 'cut'}
            aria-label={tr('New words')}
            style={{ height: 26, width: 150 }}
            onChange={(e) => set({ change: e.target.value as MotionChange })}
            options={(Object.keys(CHANGE_LABEL) as MotionChange[]).map((v) => ({ value: v, label: CHANGE_LABEL[v] }))}
          />
        </div>
      )}
      <label className={s.check}>
        <input type="checkbox" checked={layer.motion?.again === true} aria-label={tr('Build again on each slide')} onChange={(e) => set({ again: e.target.checked || undefined })} />
        {tr('Build again on each slide')}
      </label>
      {look && (
        <div data-look-move="" style={{ display: 'flex', flexDirection: 'column', gap: 8, borderTop: '1px solid var(--border)', paddingTop: 10 }}>
          <span style={{ fontSize: 12, color: 'var(--fg-muted)' }}>{tr('Look change')}</span>
          <p className={s.note}>{tr('Moves layers with the same name')}</p>
          <div className={s.two} style={{ gridTemplateColumns: '1fr 1fr' }}>
            <Num
              label={tr('Duration (ms)')}
              aria={tr('Look change duration')}
              value={shownMove.duration}
              min={0}
              max={10_000}
              onCommit={(n) => look.onChange({ ...shownMove, duration: n ?? LOOK_MOVE.duration })}
            />
            <label className={s.fieldLabel}>
              {tr('Ease')}
              <Select
                value={shownMove.ease}
                aria-label={tr('Look change ease')}
                style={{ height: 28 }}
                onChange={(e) => {
                  const ease = e.target.value as MotionEase
                  look.onChange(ease === 'custom' ? { ...shownMove, ease, curve: shownMove.curve ?? DEFAULT_CURVE } : { duration: shownMove.duration, ease })
                }}
                options={(Object.keys(EASE_LABEL) as MotionEase[]).map((v) => ({ value: v, label: EASE_LABEL[v] }))}
              />
            </label>
          </div>
          {shownMove.ease === 'custom' && <CurveFields label={tr('Look change')} curve={shownMove.curve ?? DEFAULT_CURVE} onChange={(curve) => look.onChange({ ...shownMove, curve })} />}
        </div>
      )}
    </div>
  )
}

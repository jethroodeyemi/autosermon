/** The next transition: its style and how long it takes, what goes with it, what each style is set to, and Fade to black. */
import React from 'react'
import { DVE_MOVES, SWITCHER_STYLES } from '@shared/switcher'
import { Button, Segmented, Select, cx } from '@/components/ui'
import { IconChoice, Line, Seconds, Slider, SourceSelect, Switch, percent } from '../controls'
import { MoveIcon } from '../icons'
import { useLive } from '../live'
import { PatternChoice, PatternPoint, Sub } from './parts'
import css from '../live.module.css'

const RATE = { min: 100, max: 10_000 }

export const TransitionPalette: React.FC = () => {
  const { view, act } = useLive()
  const t = view.transition
  const styles = SWITCHER_STYLES.filter((s) => (s.id !== 'dve' || t.dve) && (s.id !== 'sting' || t.sting))
  const few = t.next.keys.length <= 2
  return (
    <>
      <Segmented fill size="sm" value={t.style} options={styles.map((s) => ({ value: s.id, label: s.label }))} onChange={(style) => act({ kind: 'style', style })} />
      {t.style !== 'sting' && <Seconds label="Rate" name="Transition rate" ms={t.rateMs} {...RATE} onChange={(ms) => act({ kind: 'rate', ms })} />}
      {t.style === 'dip' && (
        <Line label="Dip source">
          <SourceSelect name="Dip source" value={t.dip} sources={view.sources} onChange={(source) => source && act({ kind: 'dip', source })} />
        </Line>
      )}
      {t.style === 'wipe' && (
        <>
          <PatternChoice name="Wipe pattern" value={t.wipe.pattern} onChange={(pattern) => act({ kind: 'wipe', set: { pattern } })} />
          <Slider label="Softness" name="Wipe softness" value={t.wipe.softness} max={0.5} reset={0} show={(v) => percent(v * 2)} onChange={(softness) => act({ kind: 'wipe', set: { softness } })} />
          <Slider
            label="Border"
            name="Wipe border"
            value={t.wipe.border}
            max={0.1}
            step={0.002}
            reset={0}
            show={(v) => `${(v * 100).toFixed(1)}%`}
            onChange={(border) => act({ kind: 'wipe', set: { border } })}
          />
          {t.wipe.border > 0 && (
            <Line label="Border source">
              <SourceSelect name="Wipe border source" value={t.wipe.borderSource} sources={view.sources} onChange={(borderSource) => act({ kind: 'wipe', set: { borderSource } })} />
            </Line>
          )}
          <PatternPoint name="Wipe" pattern={t.wipe.pattern} x={t.wipe.x} y={t.wipe.y} onChange={(set) => act({ kind: 'wipe', set })} />
          <Switch label="Reverse" name="Wipe reverse" on={t.wipe.reverse} onChange={(reverse) => act({ kind: 'wipe', set: { reverse } })} />
          <Switch label="Flip flop" name="Wipe flip flop" on={t.wipe.flipFlop} onChange={(flipFlop) => act({ kind: 'wipe', set: { flipFlop } })} />
        </>
      )}
      {t.style === 'dve' && t.dve && (
        <>
          <IconChoice name="DVE move" columns={8} value={t.dve.move} options={DVE_MOVES.map((m) => ({ ...m, icon: <MoveIcon move={m.id} /> }))} onChange={(move) => act({ kind: 'dve', set: { move } })} />
          <Switch label="Reverse" name="DVE reverse" on={t.dve.reverse} onChange={(reverse) => act({ kind: 'dve', set: { reverse } })} />
          <Switch label="Flip flop" name="DVE flip flop" on={t.dve.flipFlop} onChange={(flipFlop) => act({ kind: 'dve', set: { flipFlop } })} />
        </>
      )}
      {t.style === 'sting' && t.sting && (
        <>
          <Line label="Source">
            <Select
              aria-label="Sting player"
              value={String(t.sting.player)}
              options={view.players.map((p, i) => ({ value: String(i), label: `Media player ${i + 1}${p.media ? `: ${p.media.name}` : ''}` }))}
              onChange={(e) => act({ kind: 'sting', set: { player: Number(e.target.value) } })}
              style={{ flex: 1, minWidth: 0 }}
            />
          </Line>
          <Seconds label="Clip duration" ms={t.sting.durationMs} min={200} onChange={(durationMs) => act({ kind: 'sting', set: { durationMs } })} />
          <Seconds label="Trigger point" ms={t.sting.triggerMs} max={t.sting.durationMs} onChange={(triggerMs) => act({ kind: 'sting', set: { triggerMs } })} />
          <Seconds label="Mix rate" ms={t.sting.mixMs} max={5000} onChange={(mixMs) => act({ kind: 'sting', set: { mixMs } })} />
        </>
      )}
      <Sub>Next transition</Sub>
      <div className={css.next} style={{ gridTemplateColumns: few ? `1.4fr repeat(${t.next.keys.length}, 1fr)` : 'repeat(4, 1fr)' }}>
        <Button
          size="sm"
          aria-pressed={t.next.background}
          className={cx(t.next.background && css.chosen)}
          style={few ? undefined : { gridColumn: '1 / -1' }}
          onClick={() => act({ kind: 'next', part: 'background', on: !t.next.background })}
        >
          Background
        </Button>
        {t.next.keys.map((on, i) => (
          <Button key={i} size="sm" aria-pressed={on} className={cx(on && css.chosen)} onClick={() => act({ kind: 'next', part: i, on: !on })}>
            Key {i + 1}
          </Button>
        ))}
      </div>
      <Switch label="Preview" name="Preview transition" on={t.preview} onChange={(on) => act({ kind: 'previewTransition', on })} />
      <Sub>Fade to black</Sub>
      <Seconds label="Rate" name="Fade to black rate" ms={view.fade.rateMs} {...RATE} onChange={(ms) => act({ kind: 'fadeRate', ms })} />
    </>
  )
}

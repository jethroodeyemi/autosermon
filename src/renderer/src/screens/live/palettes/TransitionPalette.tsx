/** The next transition: its style and how long it takes, what goes with it, what each style is set to, and Fade to black. */
import { tr } from '@shared/i18n'
import { fixed } from '@shared/units'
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
      {t.style !== 'sting' && <Seconds label={tr('Rate')} name={tr('Transition rate')} ms={t.rateMs} {...RATE} onChange={(ms) => act({ kind: 'rate', ms })} />}
      {t.style === 'dip' && (
        <Line label={tr('Dip source')}>
          <SourceSelect name={tr('Dip source')} value={t.dip} sources={view.sources} onChange={(source) => source && act({ kind: 'dip', source })} />
        </Line>
      )}
      {t.style === 'wipe' && (
        <>
          <PatternChoice name={tr('Wipe pattern')} value={t.wipe.pattern} onChange={(pattern) => act({ kind: 'wipe', set: { pattern } })} />
          <Slider label={tr('Softness')} name={tr('Wipe softness')} value={t.wipe.softness} max={0.5} reset={0} show={(v) => percent(v * 2)} onChange={(softness) => act({ kind: 'wipe', set: { softness } })} />
          <Slider
            label={tr('Border')}
            name={tr('Wipe border')}
            value={t.wipe.border}
            max={0.1}
            step={0.002}
            reset={0}
            show={(v) => `${fixed(v * 100, 1)}%`}
            onChange={(border) => act({ kind: 'wipe', set: { border } })}
          />
          {t.wipe.border > 0 && (
            <Line label={tr('Border source')}>
              <SourceSelect name={tr('Wipe border source')} value={t.wipe.borderSource} sources={view.sources} onChange={(borderSource) => act({ kind: 'wipe', set: { borderSource } })} />
            </Line>
          )}
          <PatternPoint name={tr('Wipe')} pattern={t.wipe.pattern} x={t.wipe.x} y={t.wipe.y} onChange={(set) => act({ kind: 'wipe', set })} />
          <Switch label={tr('Reverse')} name={tr('Wipe reverse')} on={t.wipe.reverse} onChange={(reverse) => act({ kind: 'wipe', set: { reverse } })} />
          <Switch label={tr('Flip flop')} name={tr('Wipe flip flop')} on={t.wipe.flipFlop} onChange={(flipFlop) => act({ kind: 'wipe', set: { flipFlop } })} />
        </>
      )}
      {t.style === 'dve' && t.dve && (
        <>
          <IconChoice name={tr('DVE move')} columns={8} value={t.dve.move} options={DVE_MOVES.map((m) => ({ ...m, icon: <MoveIcon move={m.id} /> }))} onChange={(move) => act({ kind: 'dve', set: { move } })} />
          <Switch label={tr('Reverse')} name={tr('DVE reverse')} on={t.dve.reverse} onChange={(reverse) => act({ kind: 'dve', set: { reverse } })} />
          <Switch label={tr('Flip flop')} name={tr('DVE flip flop')} on={t.dve.flipFlop} onChange={(flipFlop) => act({ kind: 'dve', set: { flipFlop } })} />
        </>
      )}
      {t.style === 'sting' && t.sting && (
        <>
          <Line label={tr('Source')}>
            <Select
              aria-label={tr('Sting player')}
              value={String(t.sting.player)}
              options={view.players.map((p, i) => ({ value: String(i), label: p.media ? tr('Media player {n}: {media}', { n: i + 1, media: p.media.name }) : tr('Media player {n}', { n: i + 1 }) }))}
              onChange={(e) => act({ kind: 'sting', set: { player: Number(e.target.value) } })}
              style={{ flex: 1, minWidth: 0 }}
            />
          </Line>
          <Seconds label={tr('Clip duration')} ms={t.sting.durationMs} min={200} onChange={(durationMs) => act({ kind: 'sting', set: { durationMs } })} />
          <Seconds label={tr('Trigger point')} ms={t.sting.triggerMs} max={t.sting.durationMs} onChange={(triggerMs) => act({ kind: 'sting', set: { triggerMs } })} />
          <Seconds label={tr('Mix rate')} ms={t.sting.mixMs} max={5000} onChange={(mixMs) => act({ kind: 'sting', set: { mixMs } })} />
        </>
      )}
      <Sub>{tr('Next transition')}</Sub>
      <div className={css.next} style={{ gridTemplateColumns: few ? `1.4fr repeat(${t.next.keys.length}, 1fr)` : 'repeat(4, 1fr)' }}>
        <Button
          size="sm"
          aria-pressed={t.next.background}
          className={cx(t.next.background && css.chosen)}
          style={few ? undefined : { gridColumn: '1 / -1' }}
          onClick={() => act({ kind: 'next', part: 'background', on: !t.next.background })}
        >
          {tr('Background')}
        </Button>
        {t.next.keys.map((on, i) => (
          <Button key={i} size="sm" aria-pressed={on} className={cx(on && css.chosen)} onClick={() => act({ kind: 'next', part: i, on: !on })}>
            {tr('Key {n}', { n: i + 1 })}
          </Button>
        ))}
      </div>
      <Switch label={tr('Preview')} name={tr('Preview transition')} on={t.preview} onChange={(on) => act({ kind: 'previewTransition', on })} />
      <Sub>{tr('Fade to black')}</Sub>
      <Seconds label={tr('Rate')} name={tr('Fade to black rate')} ms={view.fade.rateMs} {...RATE} onChange={(ms) => act({ kind: 'fadeRate', ms })} />
    </>
  )
}

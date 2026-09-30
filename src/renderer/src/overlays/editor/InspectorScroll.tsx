/**
 * Scrolling text, in the Text inspector: ProPresenter's scrolling settings,
 * for any text box — a slide's or a prop's.
 *
 * Writes the layer's `scroll`. Turning it off keeps the settings, so turning
 * it back on brings the ticker back as it was.
 */
import React from 'react'
import type { ScrollDirection, TextLayer, TextScroll } from '@shared/types'
import { DEFAULT_SCROLL, FEATHER_MAX, SCROLL_GAP_MAX, SCROLL_SPEED, scrollAxis } from '@shared/props'
import { cx, Select } from '@/components/ui'
import s from './editor.module.css'

const DIRECTIONS: Array<[ScrollDirection, string, string]> = [
  ['left', '←', 'Left'],
  ['right', '→', 'Right'],
  ['up', '↑', 'Up'],
  ['down', '↓', 'Down']
]

const clamp = (n: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, Number.isFinite(n) ? n : lo))

export const InspectorScroll: React.FC<{
  layer: TextLayer
  onScroll: (scroll: TextScroll, coalesce?: string) => void
}> = ({ layer, onScroll }) => {
  const sc: TextScroll = layer.scroll ?? { ...DEFAULT_SCROLL, enabled: false }
  const set = (patch: Partial<TextScroll>, coalesce?: string): void => onScroll({ ...sc, ...patch }, coalesce)
  const sideways = scrollAxis(sc.direction) === 'x'

  return (
    <div className={s.section} data-inspector="scrolling">
      <div className={cx(s.rowBetween, s.secLabel)}>
        Scrolling
        <label className={s.check} style={{ textTransform: 'none', letterSpacing: 0 }}>
          <input
            type="checkbox"
            aria-label="Scrolling"
            checked={sc.enabled}
            onChange={(e) => set({ enabled: e.target.checked })}
          />
        </label>
      </div>

      {sc.enabled && (
        <>
          <div className={s.group} role="group" aria-label="Direction">
            {DIRECTIONS.map(([value, glyph, title]) => (
              <button
                key={value}
                type="button"
                className={cx(s.groupBtn, sc.direction === value && s.groupBtnOn)}
                title={title}
                aria-label={title}
                aria-pressed={sc.direction === value}
                onClick={() => set({ direction: value })}
              >
                {glyph}
              </button>
            ))}
          </div>

          <label className={s.fieldLabel}>
            Start
            <Select
              value={sc.start}
              aria-label="Start"
              onChange={(e) => set({ start: e.target.value === 'visible' ? 'visible' : 'auto' })}
              style={{ height: 28 }}
              options={[
                { value: 'auto', label: 'Off screen' },
                { value: 'visible', label: 'On screen' }
              ]}
            />
          </label>

          <div className={s.fieldLabel}>
            <div className={s.rowBetween}>
              Speed
              <span className={s.mono}>{sc.speed}</span>
            </div>
            <input
              type="range"
              min={SCROLL_SPEED.min}
              max={SCROLL_SPEED.max}
              step={5}
              value={sc.speed}
              aria-label="Speed"
              onChange={(e) => set({ speed: Number(e.target.value) }, `scroll-speed:${layer.id}`)}
              style={{ width: '100%' }}
            />
          </div>

          <div className={s.two}>
            <label className={s.fieldLabel}>
              {sideways ? 'Feather left' : 'Feather top'}
              <input
                className={s.numInput}
                inputMode="numeric"
                aria-label={sideways ? 'Feather left' : 'Feather top'}
                title="Percent of the box"
                value={sc.featherStart}
                onChange={(e) =>
                  set({ featherStart: clamp(Number(e.target.value) || 0, 0, FEATHER_MAX) }, `scroll-fs:${layer.id}`)
                }
              />
            </label>
            <label className={s.fieldLabel}>
              {sideways ? 'Feather right' : 'Feather bottom'}
              <input
                className={s.numInput}
                inputMode="numeric"
                aria-label={sideways ? 'Feather right' : 'Feather bottom'}
                title="Percent of the box"
                value={sc.featherEnd}
                onChange={(e) =>
                  set({ featherEnd: clamp(Number(e.target.value) || 0, 0, FEATHER_MAX) }, `scroll-fe:${layer.id}`)
                }
              />
            </label>
          </div>

          <div className={s.two}>
            <label className={s.check} style={{ alignSelf: 'end', paddingBottom: 6 }}>
              <input type="checkbox" checked={sc.repeat} onChange={(e) => set({ repeat: e.target.checked })} />
              Repeat
            </label>
            <label className={s.fieldLabel}>
              Gap
              <input
                className={s.numInput}
                inputMode="numeric"
                aria-label="Gap"
                disabled={!sc.repeat}
                value={sc.gap}
                onChange={(e) => set({ gap: clamp(Number(e.target.value) || 0, 0, SCROLL_GAP_MAX) }, `scroll-gap:${layer.id}`)}
              />
            </label>
          </div>

          {sideways && (
            <div className={s.two}>
              <label className={s.check} style={{ alignSelf: 'end', paddingBottom: 6 }}>
                <input
                  type="checkbox"
                  checked={sc.joinLines}
                  onChange={(e) => set({ joinLines: e.target.checked })}
                />
                Replace line returns
              </label>
              <label className={s.fieldLabel}>
                Separator
                <input
                  className={s.numInput}
                  aria-label="Separator"
                  disabled={!sc.joinLines}
                  maxLength={8}
                  value={sc.separator}
                  onChange={(e) => set({ separator: e.target.value.slice(0, 8) }, `scroll-sep:${layer.id}`)}
                />
              </label>
            </div>
          )}
        </>
      )}
    </div>
  )
}

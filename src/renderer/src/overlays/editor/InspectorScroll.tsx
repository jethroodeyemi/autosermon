/**
 * Scrolling text, in the Text inspector: ProPresenter's scrolling settings,
 * for any text box — a slide's or a prop's.
 *
 * Writes the layer's `scroll`. Turning it off keeps the settings, so turning
 * it back on brings the ticker back as it was.
 */
import { tr, trx } from '@shared/i18n'
import React from 'react'
import type { ScrollDirection, TextLayer, TextScroll } from '@shared/types'
import { DEFAULT_SCROLL, FEATHER_MAX, SCROLL_GAP_MAX, SCROLL_SPEED, scrollAxis } from '@shared/props'
import { cx, Select } from '@/components/ui'
import s from './editor.module.css'
import { NumberInput } from './NumberInput'

const directions = (): Array<[ScrollDirection, string, string]> => [
  ['left', '←', tr('Left')],
  ['right', '→', tr('Right')],
  ['up', '↑', tr('Up')],
  ['down', '↓', tr('Down')]
]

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
        {tr('Scrolling')}
        <label className={s.check} style={{ textTransform: 'none', letterSpacing: 0 }}>
          <input
            type="checkbox"
            aria-label={tr('Scrolling')}
            checked={sc.enabled}
            onChange={(e) => set({ enabled: e.target.checked })}
          />
        </label>
      </div>

      {sc.enabled && (
        <>
          <div className={s.group} role="group" aria-label={tr('Direction')}>
            {directions().map(([value, glyph, title]) => (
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
            {trx('noun', 'Start')}
            <Select
              value={sc.start}
              aria-label={trx('noun', 'Start')}
              onChange={(e) => set({ start: e.target.value === 'visible' ? 'visible' : 'auto' })}
              style={{ height: 28 }}
              options={[
                { value: 'auto', label: tr('Off screen') },
                { value: 'visible', label: tr('On screen') }
              ]}
            />
          </label>

          <div className={s.fieldLabel}>
            <div className={s.rowBetween}>
              {tr('Speed')}
              <span className={s.mono}>{sc.speed}</span>
            </div>
            <input
              type="range"
              min={SCROLL_SPEED.min}
              max={SCROLL_SPEED.max}
              step={5}
              value={sc.speed}
              aria-label={tr('Speed')}
              onChange={(e) => set({ speed: Number(e.target.value) }, `scroll-speed:${layer.id}`)}
              style={{ width: '100%' }}
            />
          </div>

          <div className={s.two}>
            <label className={s.fieldLabel}>
              {sideways ? tr('Feather left') : tr('Feather top')}
              <NumberInput
                className={s.numInput}
                aria-label={sideways ? tr('Feather left') : tr('Feather top')}
                title={tr('Percent of the box')}
                value={sc.featherStart}
                min={0}
                max={FEATHER_MAX}
                decimals={0}
                onCommit={(n) => n !== null && set({ featherStart: n }, `scroll-fs:${layer.id}`)}
              />
            </label>
            <label className={s.fieldLabel}>
              {sideways ? tr('Feather right') : tr('Feather bottom')}
              <NumberInput
                className={s.numInput}
                aria-label={sideways ? tr('Feather right') : tr('Feather bottom')}
                title={tr('Percent of the box')}
                value={sc.featherEnd}
                min={0}
                max={FEATHER_MAX}
                decimals={0}
                onCommit={(n) => n !== null && set({ featherEnd: n }, `scroll-fe:${layer.id}`)}
              />
            </label>
          </div>

          <div className={s.two}>
            <label className={s.check} style={{ alignSelf: 'end', paddingBottom: 6 }}>
              <input type="checkbox" checked={sc.repeat} onChange={(e) => set({ repeat: e.target.checked })} />
              {tr('Repeat')}
            </label>
            <label className={s.fieldLabel}>
              {tr('Gap')}
              <NumberInput
                className={s.numInput}
                aria-label={tr('Gap')}
                disabled={!sc.repeat}
                value={sc.gap}
                min={0}
                max={SCROLL_GAP_MAX}
                decimals={0}
                onCommit={(n) => n !== null && set({ gap: n }, `scroll-gap:${layer.id}`)}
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
                {tr('Replace line returns')}
              </label>
              <label className={s.fieldLabel}>
                {tr('Separator')}
                <input
                  className={s.numInput}
                  aria-label={tr('Separator')}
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

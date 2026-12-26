/**
 * A theme's Then move to: the theme a reading set in it moves to after a
 * while (Theme.next), such as full screen as it is read out, then beside the
 * camera.
 *
 * Which screens set their verses and AI notes in a theme, and in which of its
 * text boxes, is each screen's look's to say (Settings › Outputs › Screens ›
 * Looks), as ProPresenter's Bible panel names a theme and maps its boxes.
 */
import { tr } from '@shared/i18n'
import React from 'react'
import type { Theme } from '@shared/types'
import { NEXT_THEME_MAX_S } from '@shared/verse-slide'
import { ThemeSelect } from '@/components/ThemePicker'
import { NumberInput } from './NumberInput'
import s from './editor.module.css'

/** How long a reading stays in this theme when a move is first chosen. */
const DEFAULT_AFTER_S = 8

export const ThemeNext: React.FC<{ theme: Theme; onNext: (next: Theme['next']) => void }> = ({ theme, onNext }) => {
  const next = theme.next ?? null
  return (
    <div className={s.section} data-theme-next>
      <div className={s.secLabel}>{tr('Verses')}</div>
      <div className={s.rowBetween}>
        <span className={s.note}>{tr('Then move to')}</span>
        <ThemeSelect
          value={next?.themeId ?? null}
          none={tr('None')}
          all
          aria-label={tr('Then move to')}
          exclude={(t) => t.id === theme.id}
          style={{ width: 150 }}
          onChange={(id) => onNext(id ? { themeId: id, after: next?.after ?? DEFAULT_AFTER_S } : null)}
        />
      </div>
      {next && (
        <label className={s.fieldLabel}>
          {tr('After (s)')}
          <NumberInput
            className={s.numInput}
            value={next.after}
            min={0}
            max={NEXT_THEME_MAX_S}
            decimals={1}
            aria-label={tr('Move after seconds')}
            onCommit={(n) => onNext({ ...next, after: n ?? DEFAULT_AFTER_S })}
          />
        </label>
      )}
    </div>
  )
}

/**
 * A slide theme's Verses and AI notes sections: the screens that set their
 * Bible verses, or their AI notes, in this theme (shared/verse-slide.ts), and
 * the theme a reading moves to after a while (Theme.next) — full screen
 * first, then beside the camera.
 *
 * Ticking a screen sets its scripture or AI notes theme to this one, as the
 * Themes window's "Attached to" does for a layout; unticking gives the
 * screen the default back.
 */
import React from 'react'
import type { Output, Theme } from '@shared/types'
import { NEXT_THEME_MAX_S } from '@shared/verse-slide'
import { Select } from '@/components/ui'
import { NumberInput } from './NumberInput'
import s from './editor.module.css'

/** How long a reading stays in this theme when a move is first chosen. */
const DEFAULT_AFTER_S = 8

export interface ThemeVersesProps {
  theme: Theme
  themes: readonly Theme[]
  /** The audience screens: a stage screen paints its stage layout instead. */
  outputs: readonly Output[]
  onAttach: (outputId: string, target: 'scripture' | 'notes', on: boolean) => void
  onNext: (next: Theme['next']) => void
}

/** A checkbox per audience screen: whether it sets this kind of content in the theme. */
const Screens: React.FC<{
  outputs: readonly Output[]
  on: (o: Output) => boolean
  onChange: (outputId: string, on: boolean) => void
}> = ({ outputs, on, onChange }) =>
  outputs.length === 0 ? (
    <p className={s.note}>No audience screens yet — add one in Settings → Outputs</p>
  ) : (
    <>
        {outputs.map((o) => (
          <label key={o.id} className={s.check}>
            <input type="checkbox" checked={on(o)} onChange={(e) => onChange(o.id, e.target.checked)} />
            {o.name}
          </label>
        ))}
    </>
  )

export const ThemeVerses: React.FC<ThemeVersesProps> = ({ theme, themes, outputs, onAttach, onNext }) => {
  const next = theme.next ?? null
  const others = themes.filter((t) => t.id !== theme.id)
  return (
    <>
      <div className={s.section} data-theme-verses>
        <div className={s.secLabel}>Verses</div>
        {outputs.length > 0 && <p className={s.note}>Show Bible verses in this theme on</p>}
        <Screens outputs={outputs} on={(o) => o.scriptureLayoutId === theme.id} onChange={(id, on) => onAttach(id, 'scripture', on)} />
        <div className={s.rowBetween}>
          <span className={s.note}>Then move to</span>
          <Select
            value={next?.themeId ?? ''}
            aria-label="Then move to"
            style={{ height: 26, width: 150 }}
            onChange={(e) => {
              const id = e.target.value
              onNext(id ? { themeId: id, after: next?.after ?? DEFAULT_AFTER_S } : null)
            }}
            options={[{ value: '', label: 'None' }, ...others.map((t) => ({ value: t.id, label: t.name || 'Untitled theme' }))]}
          />
        </div>
        {next && (
          <label className={s.fieldLabel}>
            After (s)
            <NumberInput
              className={s.numInput}
              value={next.after}
              min={0}
              max={NEXT_THEME_MAX_S}
              decimals={1}
              aria-label="Move after seconds"
              onCommit={(n) => onNext({ ...next, after: n ?? DEFAULT_AFTER_S })}
            />
          </label>
        )}
      </div>
      <div className={s.section} data-theme-notes>
        <div className={s.secLabel}>AI notes</div>
        {outputs.length > 0 && <p className={s.note}>Show AI notes in this theme on</p>}
        <Screens outputs={outputs} on={(o) => o.notesLayoutId === theme.id} onChange={(id, on) => onAttach(id, 'notes', on)} />
      </div>
    </>
  )
}

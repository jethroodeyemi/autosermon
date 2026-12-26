/**
 * The slide's actions, in the Slide inspector: what happens when it goes live,
 * in order, each with a remove button.
 *
 * Added from the slide's right-click menu on the Presentation screen; removed
 * here or there. A removal is an editor edit like any other, so it is undone
 * with Ctrl+Z and saved with the slide.
 */
import { tr } from '@shared/i18n'
import React from 'react'
import type { SlideAction } from '@shared/types'
import { describeSlideAction } from '@shared/slide-actions'
import { useActionNames } from '@/screens/service/slideActions'
import s from './editor.module.css'

export const InspectorActions: React.FC<{
  actions: SlideAction[]
  onChange: (actions: SlideAction[]) => void
}> = ({ actions, onChange }) => {
  const names = useActionNames()
  return (
    <div className={s.section} data-slide-actions-list>
      <div className={s.rowBetween}>
        <span className={s.secLabel}>{tr('Actions')}</span>
        {actions.length > 1 && (
          <button type="button" className={s.textBtn} onClick={() => onChange([])}>
            {tr('Remove all')}
          </button>
        )}
      </div>
      {actions.length === 0 ? (
        <p className={s.note}>{tr('None')}</p>
      ) : (
        actions.map((action) => {
          const label = describeSlideAction(action, names)
          return (
            <div key={action.id} className={s.rowBetween} style={{ fontSize: 12, color: 'var(--fg-muted)' }}>
              <span style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={label}>
                {label}
              </span>
              <button
                type="button"
                className={s.miniBtn}
                title={tr('Remove')}
                aria-label={tr('Remove {label}', { label })}
                onClick={() => onChange(actions.filter((a) => a.id !== action.id))}
              >
                ×
              </button>
            </div>
          )
        })
      )}
    </div>
  )
}

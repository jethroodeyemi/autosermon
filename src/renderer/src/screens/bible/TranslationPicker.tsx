/**
 * Translation picker popover: search installed translations, pick one, and
 * star up to five so they get a quick button on the tab row.
 */
import { tr, trn } from '@shared/i18n'
import React, { useMemo, useState } from 'react'
import type { BibleTranslation } from '@shared/types'
import { MAX_STARRED } from '@shared/bible-search'
import { folded } from '@shared/words'
import { Button, Popover, Spinner, cx, useToast } from '@/components/ui'
import { useStore } from '@/store'
import s from './bible.module.css'

export interface TranslationPickerProps {
  open: boolean
  onClose: () => void
  translations: BibleTranslation[]
  loading: boolean
  error: string | null
  onReload: () => void
}

export const TranslationPicker: React.FC<TranslationPickerProps> = ({
  open,
  onClose,
  translations,
  loading,
  error,
  onReload
}) => {
  const translation = useStore((st) => st.translation)
  const setTranslation = useStore((st) => st.setTranslation)
  const starred = useStore((st) => st.settings?.bible.starred ?? [])
  const patchSettings = useStore((st) => st.patchSettings)
  const setOverlay = useStore((st) => st.setOverlay)
  const { push } = useToast()
  const [query, setQuery] = useState('')

  const installed = useMemo(() => translations.filter((t) => t.installed), [translations])
  const shown = useMemo(() => {
    const q = folded(query.trim())
    if (!q) return installed
    return installed.filter((t) => t.id.toLowerCase().includes(q) || folded(t.name).includes(q))
  }, [installed, query])

  const toggleStar = (id: string): void => {
    const on = starred.includes(id)
    if (!on && starred.length >= MAX_STARRED) {
      push('warn', trn(MAX_STARRED, 'You can star up to {n} translation. Unstar one first.', 'You can star up to {n} translations. Unstar one first.'))
      return
    }
    void patchSettings({ bible: { starred: on ? starred.filter((x) => x !== id) : [...starred, id] } })
  }

  return (
    <Popover open={open} onClose={onClose} className={s.transPop} style={{ right: 20, top: 38, width: 320 }}>
      <input
        className={s.popInput}
        placeholder={tr('Search translations')}
        aria-label={tr('Search translations')}
        value={query}
        autoFocus
        onChange={(e) => setQuery(e.target.value)}
      />

      <div className={s.transHint}>
        {tr('Star translations to add quick buttons')}
        <span className={s.transCount}>
          {starred.length}/{MAX_STARRED}
        </span>
      </div>

      {loading && (
        <p className={s.popNote}>
          <Spinner /> {tr('Loading translations…')}
        </p>
      )}

      {!loading && error && (
        <div className={s.popError}>
          <span>{error}</span>
          <Button size="xs" onClick={onReload}>
            {tr('Retry')}
          </Button>
        </div>
      )}

      {!loading && !error && installed.length === 0 && (
        <p className={s.popNote}>{tr('No translations installed')}</p>
      )}

      {!loading && !error && installed.length > 0 && shown.length === 0 && (
        <p className={s.popNote}>{tr('No translation matches “{text}”', { text: query.trim() })}</p>
      )}

      {shown.length > 0 && (
        <div className={cx(s.transList, 'scroll')} role="group" aria-label={tr('Installed translations')}>
          {shown.map((t) => {
            const on = starred.includes(t.id)
            const current = t.id === translation
            return (
              <div key={t.id} className={cx(s.transItem, current && s.transItemOn)}>
                <button
                  type="button"
                  aria-current={current}
                  className={s.transPick}
                  title={t.copyright ? `${t.name} — ${t.copyright}` : tr('Use {name}', { name: t.name })}
                  onClick={() => {
                    void setTranslation(t.id)
                    onClose()
                  }}
                >
                  <span className={s.transAbbr}>{t.id}</span>
                  <span className={s.transName}>{t.name}</span>
                </button>
                <button
                  type="button"
                  className={cx(s.starBtn, on && s.starOn)}
                  title={on ? tr('Remove the {translation} quick button', { translation: t.id }) : tr('Add a {translation} quick button', { translation: t.id })}
                  aria-label={on ? tr('Unstar {name}', { name: t.id }) : tr('Star {name}', { name: t.id })}
                  aria-pressed={on}
                  onClick={() => toggleStar(t.id)}
                >
                  {on ? '★' : '☆'}
                </button>
              </div>
            )
          })}
        </div>
      )}

      <Button
        block
        size="md"
        onClick={() => {
          setOverlay({ translationsModal: true })
          onClose()
        }}
      >
        {tr('Get more translations')}
      </Button>
    </Popover>
  )
}

/**
 * Translation picker popover: search installed translations, pick one, and
 * star up to five so they get a quick button on the tab row.
 */
import React, { useMemo, useState } from 'react'
import type { BibleTranslation } from '@shared/types'
import { Button, Popover, Spinner, cx, useToast } from '@/components/ui'
import { useStore } from '@/store'
import s from './bible.module.css'

/** The design shows a "n/5" counter beside the starring hint. */
export const MAX_STARRED = 5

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
    const q = query.trim().toLowerCase()
    if (!q) return installed
    return installed.filter((t) => t.id.toLowerCase().includes(q) || t.name.toLowerCase().includes(q))
  }, [installed, query])

  const toggleStar = (id: string): void => {
    const on = starred.includes(id)
    if (!on && starred.length >= MAX_STARRED) {
      push('warn', `You can star up to ${MAX_STARRED} translations. Unstar one first.`)
      return
    }
    void patchSettings({ bible: { starred: on ? starred.filter((x) => x !== id) : [...starred, id] } })
  }

  return (
    <Popover open={open} onClose={onClose} className={s.transPop} style={{ right: 20, top: 48, width: 320 }}>
      <input
        className={s.popInput}
        placeholder="Search translations"
        aria-label="Search translations"
        value={query}
        autoFocus
        onChange={(e) => setQuery(e.target.value)}
      />

      <div className={s.transHint}>
        Star translations to add quick buttons
        <span className={s.transCount}>
          {starred.length}/{MAX_STARRED}
        </span>
      </div>

      {loading && (
        <p className={s.popNote}>
          <Spinner /> Loading translations…
        </p>
      )}

      {!loading && error && (
        <div className={s.popError}>
          <span>{error}</span>
          <Button size="xs" title="Try loading the translation list again" onClick={onReload}>
            Retry
          </Button>
        </div>
      )}

      {!loading && !error && installed.length === 0 && (
        <p className={s.popNote}>No translations are installed yet. Install one to search and project scripture.</p>
      )}

      {!loading && !error && installed.length > 0 && shown.length === 0 && (
        <p className={s.popNote}>No translation matches “{query.trim()}”.</p>
      )}

      {shown.length > 0 && (
        <div className={cx(s.transList, 'scroll')} role="group" aria-label="Installed translations">
          {shown.map((t) => {
            const on = starred.includes(t.id)
            const current = t.id === translation
            return (
              <div key={t.id} className={cx(s.transItem, current && s.transItemOn)}>
                <button
                  type="button"
                  aria-current={current}
                  className={s.transPick}
                  title={t.copyright ? `${t.name} — ${t.copyright}` : `Use ${t.name}`}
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
                  title={on ? `Remove the ${t.id} quick button` : `Add a ${t.id} quick button`}
                  aria-label={on ? `Unstar ${t.id}` : `Star ${t.id}`}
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
        title="Install more Bible translations"
        onClick={() => {
          setOverlay({ translationsModal: true })
          onClose()
        }}
      >
        Get more translations
      </Button>
    </Popover>
  )
}

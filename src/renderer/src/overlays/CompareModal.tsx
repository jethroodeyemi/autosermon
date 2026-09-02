/**
 * Compare a reference across translations.
 *
 * Opened from the Bible screen with `{ ref }`. Starts with the translation in
 * use plus anything starred, and every card can go straight to the program
 * output so a comparison can be preached from.
 */
import React, { useCallback, useEffect, useMemo, useState } from 'react'
import type { BibleTranslation, Verse } from '@shared/types'
import { useStore } from '@/store'
import { Button, Modal, Spinner, cx, useToast } from '@/components/ui'
import s from './overlays.module.css'

const plain = (id: string, verses: Verse[]): string =>
  `${verses[0]?.ref ?? ''} (${id})\n${verses.map((v) => `${v.verse} ${v.text}`).join('\n')}`

export const CompareModal: React.FC = () => {
  const compare = useStore((st) => st.compareOpen)
  const setOverlay = useStore((st) => st.setOverlay)
  const goLive = useStore((st) => st.goLive)
  const translation = useStore((st) => st.translation)
  const starred = useStore((st) => st.settings?.bible.starred) ?? []
  const { push } = useToast()

  const [installed, setInstalled] = useState<BibleTranslation[]>([])
  const [chosen, setChosen] = useState<string[]>([])
  const [data, setData] = useState<Record<string, Verse[]>>({})
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [reload, setReload] = useState(0)

  const ref = compare?.ref ?? ''
  const open = compare !== null
  const close = useCallback(() => setOverlay({ compareOpen: null }), [setOverlay])

  /* Installed translations are a screen-local read. */
  useEffect(() => {
    if (!open) return
    let alive = true
    void (async () => {
      try {
        const list = (await window.autosermon['bible:translations']()).filter((t) => t.installed)
        if (!alive) return
        setInstalled(list)
        const preferred = [translation, ...starred].filter(
          (id, i, all) => all.indexOf(id) === i && list.some((t) => t.id === id)
        )
        setChosen(preferred.length ? preferred.slice(0, 4) : list.slice(0, 2).map((t) => t.id))
      } catch (err) {
        if (alive) setError(err instanceof Error ? err.message : String(err))
      }
    })()
    return () => {
      alive = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, ref])

  useEffect(() => {
    if (!open || !ref || chosen.length === 0) {
      setData({})
      return
    }
    let alive = true
    setLoading(true)
    setError(null)
    void (async () => {
      try {
        const result = await window.autosermon['bible:compare'](ref, chosen)
        if (alive) setData(result)
      } catch (err) {
        if (alive) {
          setData({})
          setError(err instanceof Error ? err.message : String(err))
        }
      } finally {
        if (alive) setLoading(false)
      }
    })()
    return () => {
      alive = false
    }
  }, [open, ref, chosen, reload])

  const cards = useMemo(
    () =>
      chosen
        .map((id) => ({ id, name: installed.find((t) => t.id === id)?.name ?? id, verses: data[id] ?? [] }))
        .filter((c) => c.verses.length > 0 || !loading),
    [chosen, installed, data, loading]
  )

  const copyAll = useCallback(() => {
    const body = cards
      .filter((c) => c.verses.length)
      .map((c) => plain(c.id, c.verses))
      .join('\n\n')
    if (!body) return
    void window.autosermon['system:clipboardWrite'](body)
    push('success', 'Copied every translation.')
  }, [cards, push])

  return (
    <Modal
      open={open}
      onClose={close}
      width={780}
      title={ref || 'Compare translations'}
      sub="Compare this passage across the translations installed on this computer"
      footer={
        <>
          <Button
            disabled={!cards.some((c) => c.verses.length)}
            onClick={copyAll}
            title="Copy every translation shown"
          >
            Copy all
          </Button>
          <Button onClick={close} title="Close (Esc)">
            Close
          </Button>
        </>
      }
    >
      <div className={s.stack}>
        {installed.length === 0 ? (
          <div className={`${s.noteBox} ${s.noteBoxDashed}`}>
            No translations are installed yet.{' '}
            <button
              type="button"
              className={s.linkButton}
              title="Open the translations manager"
              onClick={() => setOverlay({ translationsModal: true })}
            >
              Install one
            </button>{' '}
            to compare this passage.
          </div>
        ) : (
          <>
            <div className={s.chipRow}>
              {installed.map((t) => {
                const on = chosen.includes(t.id)
                return (
                  <button
                    key={t.id}
                    type="button"
                    aria-pressed={on}
                    className={cx(s.pill, on && s.pillOn)}
                    title={`${t.name}${on ? ' — click to remove' : ' — click to add'}`}
                    onClick={() =>
                      setChosen((cur) => (on ? cur.filter((x) => x !== t.id) : [...cur, t.id]))
                    }
                  >
                    {t.id}
                    {starred.includes(t.id) && <span style={{ color: 'var(--warning)' }}> ★</span>}
                  </button>
                )
              })}
            </div>

            {chosen.length === 0 && (
              <div className={`${s.noteBox} ${s.noteBoxDashed}`}>
                Pick at least one translation above to see this passage.
              </div>
            )}

            {loading && (
              <div className={s.busyRow}>
                <Spinner />
                Loading {ref}…
              </div>
            )}

            {error && (
              <div className={s.errorBox}>
                <span style={{ flex: 1 }}>Could not load {ref}. {error}</span>
                <Button size="xs" onClick={() => setReload((n) => n + 1)} title="Try again">
                  Retry
                </Button>
              </div>
            )}

            {!loading && !error && chosen.length > 0 && (
              <div className={s.cmpGrid}>
                {cards.map((card) => (
                  <div key={card.id} className={s.cmpCard}>
                    <div className={s.cmpHead}>
                      <span className={s.cmpAbbr}>{card.id}</span>
                      <span className={s.cmpName} title={card.name}>
                        {card.name}
                      </span>
                      <Button
                        size="xs"
                        title={`Copy ${card.id}`}
                        disabled={!card.verses.length}
                        onClick={() => {
                          void window.autosermon['system:clipboardWrite'](plain(card.id, card.verses))
                          push('success', `Copied ${card.id}.`)
                        }}
                      >
                        Copy
                      </Button>
                      <Button
                        size="xs"
                        variant="primary"
                        disabled={!card.verses.length}
                        title={`Send the ${card.id} text to the audience display`}
                        onClick={() =>
                          void goLive({
                            type: 'scripture',
                            verses: card.verses,
                            ref,
                            translation: card.id
                          })
                        }
                      >
                        Go live
                      </Button>
                    </div>
                    <div className={s.cmpBody}>
                      {card.verses.length ? (
                        card.verses.map((v) => (
                          <span key={`${v.chapter}:${v.verse}`}>
                            <span className={s.verseNum}>{v.verse}</span>
                            {v.text}{' '}
                          </span>
                        ))
                      ) : (
                        <span style={{ color: 'var(--fg-subtle)', fontSize: 13 }}>
                          {card.id} has no text for this reference.
                        </span>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </>
        )}
      </div>
    </Modal>
  )
}

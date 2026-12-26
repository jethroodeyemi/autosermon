/**
 * The Bible workspace: detected verses on the left, the search / chapter
 * browser in the middle, and the shared program + live transcript rail on the
 * right.
 */
import { tr } from '@shared/i18n'
import React, { useCallback, useEffect, useRef, useState } from 'react'
import type { BibleTranslation } from '@shared/types'
import { PanelGroup, type PanelSpec } from '@/components/layout/Panels'
import { MediaDock } from '@/screens/service/MediaDock'
import { Button, Tabs, cx } from '@/components/ui'
import { useStore, type VerseTab } from '@/store'
import { LEFT_COLUMN, MEDIA_DOCK, RAIL_PANEL, RightRail, useDockSizes, useRailPanelSizes } from '@/screens/service/RightRail'
import { ChapterTab } from './ChapterTab'
import { ChatTab } from './ChatTab'
import { DetectedPanel } from './DetectedPanel'
import { TranscriptColumn } from '@/screens/service/TranscriptColumn'
import { TranslationPicker } from './TranslationPicker'
import s from './bible.module.css'

const PANELS: PanelSpec[] = [
  // The left column, as wide as the Presentation screen's: see RightRail.
  { id: 'detected', ...LEFT_COLUMN },
  { id: 'centre', flex: true },
  // The right column, shared with the Presentation screen: see RightRail.
  RAIL_PANEL
]

const PANEL_IDS = PANELS.map((p) => p.id)

/**
 * The centre pane splits vertically, the same way the Service stage does.
 *
 * Order matters: persisted sizes are stored positionally, so these two must
 * never be swapped after shipping.
 */
const CENTRE_PANELS: PanelSpec[] = [
  { id: 'verses', flex: true },
  // As tall as the Presentation screen's: see RightRail.
  MEDIA_DOCK
]
const CENTRE_PANEL_IDS = CENTRE_PANELS.map((p) => p.id)

/*
 * "Search", not "Chat": the tab is a search box and the history of what it
 * found. Nothing in it is a conversation. The store still calls it 'chat'.
 */
const TABS: Array<{ value: VerseTab; label: string; title: string }> = [
  { value: 'chat', get label() { return tr('Search') }, get title() { return tr('Search scripture') } },
  { value: 'bible', get label() { return tr('Bible') }, get title() { return tr('Chapter browser') } }
]

export const BibleScreen: React.FC = () => {
  const verseTab = useStore((st) => st.verseTab)
  const setVerseTab = useStore((st) => st.setVerseTab)
  const translation = useStore((st) => st.translation)
  const setTranslation = useStore((st) => st.setTranslation)
  const updateHistory = useStore((st) => st.updateHistory)
  const setUpdateHistory = useStore((st) => st.setUpdateHistory)
  const starred = useStore((st) => st.settings?.bible.starred ?? [])
  const translationsModal = useStore((st) => st.translationsModal)

  const [translations, setTranslations] = useState<BibleTranslation[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [pickerOpen, setPickerOpen] = useState(false)

  const { initialSizes, onSizes } = useRailPanelSizes('bible', PANEL_IDS, 'detected')
  const centrePanels = useDockSizes('bibleCentre', CENTRE_PANEL_IDS)

  /**
   * Installed translations are a screen-local read, so they come from IPC.
   *
   * `quiet` skips the loading state: a refresh triggered by a background
   * change should not blank a list the operator is already reading.
   */
  const reload = useCallback((quiet = false) => {
    if (!quiet) setLoading(true)
    window.autosermon['bible:translations']()
      .then((list) => {
        setTranslations(list)
        setError(null)
      })
      .catch((err: unknown) => {
        setTranslations([])
        setError(err instanceof Error ? err.message : String(err))
      })
      .finally(() => setLoading(false))
  }, [])

  useEffect(() => reload(), [reload])

  // The translations modal is where installs happen; refresh once it closes.
  const wasOpen = useRef(false)
  useEffect(() => {
    if (wasOpen.current && !translationsModal) reload()
    wasOpen.current = translationsModal
  }, [translationsModal, reload])

  /*
   * An install, an import or a star can also happen from elsewhere — the
   * onboarding walkthrough, a drag onto the window, the LAN API. The modal
   * closing was the only trigger, so a translation added any other way stayed
   * invisible here until the screen was remounted.
   *
   * Translations change with a library change that names nothing of the
   * library (main's bible service), or with one that names nothing at all,
   * as a restored backup does. A saved song or a moved picture names what it
   * touched, and is no reason to read the translations again.
   */
  useEffect(
    () =>
      window.autosermon.on((e) => {
        if (e.type === 'library:changed' && !e.collections?.length) reload(true)
      }),
    [reload]
  )

  const quick = starred.filter((id) => id !== translation).slice(0, 5)

  return (
    <PanelGroup
      id="bible"
      className={s.screen}
      panels={PANELS}
      initialSizes={initialSizes}
      onSizes={onSizes}
    >
      {/* What was detected, above the transcript it was detected in. */}
      <TranscriptColumn>
        <DetectedPanel />
      </TranscriptColumn>

      {/*
        The media dock, the one the Presentation screen has, under the centre
        pane. Verses are picked here and a background is chosen for them here
        too, so the library has to be reachable without leaving the screen.
      */}
      <PanelGroup
        id="bibleCentre"
        direction="vertical"
        panels={CENTRE_PANELS}
        initialSizes={centrePanels.initialSizes}
        onSizes={centrePanels.onSizes}
      >
      <section className={s.centre}>
        <div className={s.tabRow}>
          <Tabs<VerseTab> value={verseTab} options={TABS} onChange={setVerseTab} height={52} />
          <span style={{ flex: 1 }} />

          <div className={s.quickWrap}>
            {quick.map((id) => (
              <button
                key={id}
                type="button"
                className={s.quickTrans}
                title={tr('Switch to {translation}', { translation: id })}
                onClick={() => void setTranslation(id)}
              >
                {id}
              </button>
            ))}
          </div>

          <button
            type="button"
            className={cx(s.transBtn, pickerOpen && s.transBtnOn)}
            title={tr('Change Bible translation')}
            aria-expanded={pickerOpen}
            onClick={() => setPickerOpen((o) => !o)}
          >
            {translation} <span className={s.caret}>▾</span>
          </button>

          {verseTab === 'chat' && (
            <label className={s.checkLabel} title={tr('Add searched verses to history')} style={{ marginLeft: 8 }}>
              <input type="checkbox" checked={updateHistory} onChange={(e) => setUpdateHistory(e.target.checked)} />
              {tr('Update history')}
            </label>
          )}

          <TranslationPicker
            open={pickerOpen}
            onClose={() => setPickerOpen(false)}
            translations={translations}
            loading={loading}
            error={error}
            // Not `onReload={reload}`: the button's click event would land
            // in `reload`'s own `quiet` parameter — any event object is
            // truthy, so Retry always skipped the loading state it is there
            // to show.
            onReload={() => reload()}
          />
        </div>

        {error && !loading && (
          <div className={s.screenError}>
            <span style={{ flex: 1 }}>{tr('Could not load translations. {reason}', { reason: error })}</span>
            <Button size="xs" onClick={() => reload()}>
              {tr('Retry')}
            </Button>
          </div>
        )}

        {verseTab === 'chat' ? (
          <ChatTab translations={translations} />
        ) : (
          <ChapterTab translations={translations} loading={loading} />
        )}
      </section>

        <MediaDock />
      </PanelGroup>

      <RightRail className={s.rail} />
    </PanelGroup>
  )
}

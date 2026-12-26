/**
 * The pane between the program preview and the live transcript.
 *
 * ProPresenter keeps props, messages, timers and the rest as tabs of one
 * panel at the bottom right; this is that panel. Props, Messages, Stage,
 * Timer, Audio and Macros, built so another tab is one more entry in TABS. Which one is open is
 * the store's (railTab), so the assistant can open one too.
 */
import { tr } from '@shared/i18n'
import React, { useLayoutEffect, useRef } from 'react'
import { cx } from '@/components/ui'
import s from './service.module.css'
import r from './rail.module.css'
import { useStore, type RailTab } from '@/store'
import { PropsTab } from './PropsTab'
import { MessagesTab } from './MessagesTab'
import { StageTab } from './StageTab'
import { TimerTab } from './TimerTab'
import { AudioTab } from './AudioTab'
import { MacrosTab } from './MacrosTab'

/*
 * The audience's layers first, top down, as the Clear buttons above them run
 * (audio over messages over props); then the stage screens, the timer, and
 * the macros that drive all of them.
 */
const TABS: Array<{ id: RailTab; label: string }> = [
  { id: 'audio', get label() { return tr('Audio') } },
  { id: 'messages', get label() { return tr('Messages') } },
  { id: 'props', get label() { return tr('Props') } },
  { id: 'stage', get label() { return tr('Stage') } },
  { id: 'timer', get label() { return tr('Timer') } },
  { id: 'macros', get label() { return tr('Macros') } }
]

/** How far each tab's list was scrolled when it was last open. */
const scrolledTo: Partial<Record<RailTab, number>> = {}

export const RailPane: React.FC = () => {
  const tab = useStore((st) => st.railTab)
  const setTab = useStore((st) => st.setRailTab)
  const pane = useRef<HTMLElement>(null)
  // A tab is built as it is opened: its list opens where it was left, not at the top.
  useLayoutEffect(() => {
    const list = pane.current?.querySelector(`.${r.body}`)
    if (list) list.scrollTop = scrolledTo[tab] ?? 0
  }, [tab])
  return (
    <section
      ref={pane}
      className={r.pane}
      data-rail-pane={tab}
      onScrollCapture={(e) => {
        const list = e.target as HTMLElement
        if (list.classList.contains(r.body)) scrolledTo[tab] = list.scrollTop
      }}
    >
      <div className={r.tabsRow}>
        <div className={cx(s.sideTabs, r.railTabs)} role="tablist" aria-label={tr('Rail')}>
          {TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={tab === t.id}
              className={cx(s.sideTab, tab === t.id && s.sideTabOn)}
              onClick={() => setTab(t.id)}
            >
              {t.label}
              {tab === t.id && <span className={s.sideTabUnderline} />}
            </button>
          ))}
        </div>
      </div>
      {tab === 'messages' ? (
        <MessagesTab />
      ) : tab === 'stage' ? (
        <StageTab />
      ) : tab === 'timer' ? (
        <TimerTab />
      ) : tab === 'audio' ? (
        <AudioTab />
      ) : tab === 'macros' ? (
        <MacrosTab />
      ) : (
        <PropsTab />
      )}
    </section>
  )
}

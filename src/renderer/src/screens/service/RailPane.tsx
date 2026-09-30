/**
 * The pane between the program preview and the live transcript.
 *
 * ProPresenter keeps props, messages, timers and the rest as tabs of one
 * panel at the bottom right; this is that panel. Props and Messages today,
 * built so another tab is one more entry in TABS.
 */
import React from 'react'
import { cx } from '@/components/ui'
import s from './service.module.css'
import r from './rail.module.css'
import { isOneOf, usePref } from './railPrefs'
import { PropsTab } from './PropsTab'
import { MessagesTab } from './MessagesTab'

type RailTab = 'props' | 'messages'

const TABS: Array<{ id: RailTab; label: string }> = [
  { id: 'props', label: 'Props' },
  { id: 'messages', label: 'Messages' }
]

export const RailPane: React.FC = () => {
  const [tab, setTab] = usePref<RailTab>('autosermon.rail.tab', 'props', isOneOf<RailTab>('props', 'messages'))
  return (
    <section className={r.pane} data-rail-pane={tab}>
      <div className={r.tabsRow}>
        <div className={s.sideTabs} role="tablist" aria-label="Rail">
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
      {tab === 'messages' ? <MessagesTab /> : <PropsTab />}
    </section>
  )
}

/**
 * Stage, in the rail pane.
 *
 * Every stage screen with what its layout looks like now, and the layout it is
 * on, switched from a menu; below, the stage message — words for the people on
 * the platform that no one in the congregation sees. ProPresenter keeps both
 * in one tab, and so does this.
 */
import React, { useCallback, useEffect, useRef, useState } from 'react'
import type { Output } from '@shared/types'
import { isStageOutput, stageLayoutFor } from '@shared/stage'
import { useStore } from '@/store'
import { Button, Dot, useMenu, useToast, type MenuItemSpec } from '@/components/ui'
import { StageView } from '@/components/slide/StageView'
import { useAssetResolver } from './SlideCard'
import r from './rail.module.css'

const errorText = (err: unknown): string => (err instanceof Error ? err.message : String(err))

/** What was typed and not shown, kept while the tab is switched away and back. */
let draft = ''

const THUMB_WIDTH = 96

const UpDown = (): React.JSX.Element => (
  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d="M7 9l5-5 5 5M7 15l5 5 5-5" />
  </svg>
)

export const StageTab: React.FC = () => {
  const program = useStore((st) => st.program)
  const stageLayouts = useStore((st) => st.stageLayouts)
  const themes = useStore((st) => st.themes)
  const layouts = useStore((st) => st.layouts)
  const timer = useStore((st) => st.timer)
  const items = useStore((st) => st.items)
  const openStageEditor = useStore((st) => st.openStageEditor)
  const setSettingsPage = useStore((st) => st.setSettingsPage)
  const resolveAsset = useAssetResolver()
  const { push } = useToast()
  const { menu, openUnder } = useMenu()

  const itemName = useCallback((id: string) => items.find((i) => i.id === id)?.name, [items])
  const screens = program.outputs.filter((o) => isStageOutput(o))

  const switchLayout = (o: Output, layoutId: string): void => {
    void window.autosermon['program:stageLayout'](o.id, layoutId).catch((err: unknown) =>
      push('error', `Could not change ${o.name}. ${errorText(err)}`)
    )
  }

  const layoutMenu = (o: Output): MenuItemSpec[] => {
    const current = stageLayoutFor(stageLayouts, o)
    return [
      ...stageLayouts.map<MenuItemSpec>((l) => ({
        label: l.name,
        checked: l.id === current?.id,
        onSelect: () => switchLayout(o, l.id)
      })),
      { sep: true },
      { label: 'Edit layout…', onSelect: () => openStageEditor(current?.id ?? null, o.id) }
    ]
  }

  const firstLayout = screens[0] ? stageLayoutFor(stageLayouts, screens[0])?.id ?? null : null

  return (
    <>
      <div className={r.toolbar}>
        <span className={r.toolbarLabel}>Screens</span>
        <button
          type="button"
          className={r.iconBtn}
          title="Edit stage layouts"
          data-stage-edit=""
          onClick={() => openStageEditor(firstLayout, screens[0]?.id ?? null)}
        >
          Edit
        </button>
      </div>

      <div className={r.body}>
        {screens.length === 0 ? (
          <div className={r.empty} data-stage-empty="">
            <p style={{ margin: '0 0 10px' }}>No stage screens</p>
            <Button size="sm" onClick={() => setSettingsPage('display', 'Screens')}>
              Open Outputs
            </Button>
          </div>
        ) : (
          <div className={r.list}>
            {screens.map((o) => {
              const layout = stageLayoutFor(stageLayouts, o)
              return (
                <div key={o.id} className={r.stageRow} data-stage-screen={o.id}>
                  <span className={r.stageThumb} style={{ width: THUMB_WIDTH }}>
                    <StageView
                      layout={layout}
                      state={program}
                      output={o}
                      themes={themes}
                      width={THUMB_WIDTH}
                      layouts={layouts}
                      timerSeconds={timer.remaining}
                      timerActive={timer.running}
                      timerLabel={timer.currentSessionName ?? undefined}
                      resolveAsset={resolveAsset}
                      itemName={itemName}
                      preview
                      stageLayouts={stageLayouts}
                      timerHidden={timer.hidden}
                    />
                  </span>
                  <span className={r.rowText}>
                    <span className={r.rowName}>{o.name}</span>
                    <span className={r.rowSub} data-stage-layout-name="">
                      {layout?.name ?? 'No layout'}
                      {!o.enabled ? ' · off' : o.blackout ? ' · black' : ''}
                    </span>
                  </span>
                  <button
                    type="button"
                    className={r.rowEdit}
                    title="Layout"
                    aria-label={`Layout for ${o.name}`}
                    data-stage-layout-picker={o.id}
                    onClick={(e) => openUnder(e, layoutMenu(o), 220)}
                  >
                    <UpDown />
                  </button>
                </div>
              )
            })}
          </div>
        )}
      </div>

      <StageMessageBox />
      {menu}
    </>
  )
}

/** The stage message: typed, shown, updated while it is up, hidden. */
const StageMessageBox: React.FC = () => {
  const up = useStore((st) => st.program.stageMessage ?? null)
  const { push } = useToast()
  const [text, setText] = useState(() => up?.text ?? draft)
  const field = useRef<HTMLTextAreaElement>(null)

  // Changed from elsewhere (a slide action, another desk): the box follows, unless it is being typed in.
  useEffect(() => {
    if (up && document.activeElement !== field.current) setText(up.text)
  }, [up])

  const edit = (value: string): void => {
    draft = value
    setText(value)
  }

  const send = (words: string | null): void => {
    void window.autosermon['program:stageMessage'](words).catch((err: unknown) =>
      push('error', `Could not change the stage message. ${errorText(err)}`)
    )
  }

  const show = (): void => {
    const words = text.trim()
    if (words) send(words)
  }

  return (
    <div className={r.stageMessage} data-stage-message-box="" data-stage-message-up={up ? 'true' : undefined}>
      <span className={r.stageMessageHead}>
        Stage message
        {up && <Dot color="var(--danger)" />}
      </span>
      <textarea
        ref={field}
        className={r.textarea}
        value={text}
        aria-label="Stage message"
        placeholder="Time up"
        maxLength={500}
        onChange={(e) => edit(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
            e.preventDefault()
            show()
          }
        }}
      />
      <span className={r.hint}>Shows on stage screens with a message box</span>
      <span className={r.inline} style={{ justifyContent: 'flex-end' }}>
        <Button size="sm" disabled={!up} onClick={() => send(null)}>
          Hide
        </Button>
        <Button size="sm" variant="primary" disabled={!text.trim()} onClick={show}>
          Show
        </Button>
      </span>
    </div>
  )
}

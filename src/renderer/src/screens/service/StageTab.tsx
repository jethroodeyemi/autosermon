/**
 * Stage, in the rail pane.
 *
 * Every stage screen with what its layout looks like now, and the layout it is
 * on, switched from a menu; below, the stage message — words for the people on
 * the platform that no one in the congregation sees. ProPresenter keeps both
 * in one tab, and so does this.
 */
import { tr } from '@shared/i18n'
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import type { Output, ProgramState, StageLayout, Theme } from '@shared/types'
import { CANVAS } from '@shared/defaults'
import { placePage, sizeOf } from '@shared/sizes'
import { isStageOutput, stageLayoutFor } from '@shared/stage'
import { useStore } from '@/store'
import { Button, useMenu, useToast, type MenuItemSpec } from '@/components/ui'
import { StageView } from '@/components/slide/StageView'
import { useAssetResolver } from './SlideCard'
import r from './rail.module.css'

const errorText = (err: unknown): string => (err instanceof Error ? err.message : String(err))

/** What was typed and not shown, kept while the tab is switched away and back; null until read from Settings. */
let draft: string | null = null
/** The words written to Settings a moment after the last key, so they are there after a restart. */
let keepTimer: ReturnType<typeof setTimeout> | null = null
const KEEP_MS = 600

const THUMB_WIDTH = 96
const THUMB = { width: THUMB_WIDTH, height: (THUMB_WIDTH * CANVAS.height) / CANVAS.width }

const UpDown = (): React.JSX.Element => (
  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d="M7 9l5-5 5 5M7 15l5 5 5-5" />
  </svg>
)

interface StageRowProps {
  output: Output
  layout: StageLayout | null
  program: ProgramState
  themes: Theme[]
  stageLayouts: StageLayout[]
  timer: { remaining: number; running: boolean; label?: string | null }
  resolveAsset: (id: string) => string | undefined
  itemName: (id: string) => string | undefined
  onPick: (e: React.MouseEvent, output: Output) => void
}

/**
 * One stage screen: what it shows now, its name and layout, and the picker.
 *
 * The picture is still — its videos drawn from their poster frame — as a
 * thumbnail this size should be: playing, each was another decoder for the
 * clip on the screens, beside the projector's own. Memoised, so the row
 * draws again for the program and the clock, not for a song saved elsewhere.
 */
const StageRowView: React.FC<StageRowProps> = ({
  output: o,
  layout,
  program,
  themes,
  stageLayouts,
  timer,
  resolveAsset,
  itemName,
  onPick
}) => (
  <div className={r.stageRow} data-stage-screen={o.id}>
    <span className={r.stageThumb} style={{ width: THUMB_WIDTH }}>
      <StageView
        layout={layout}
        state={program}
        output={o}
        themes={themes}
        width={placePage(sizeOf(o), THUMB).w}
        timerSeconds={timer.remaining}
        timerActive={timer.running}
        timerLabel={timer.label ?? undefined}
        resolveAsset={resolveAsset}
        itemName={itemName}
        preview
        still
        stageLayouts={stageLayouts}
      />
    </span>
    <span className={r.rowText}>
      <span className={r.rowName}>{o.name}</span>
      <span className={r.rowSub} data-stage-layout-name="">
        {layout?.name ?? tr('No layout')}
        {o.enabled ? '' : ` · ${tr('off')}`}
      </span>
    </span>
    <button
      type="button"
      className={r.rowEdit}
      title={tr('Layout')}
      aria-label={tr('Layout for {name}', { name: o.name })}
      data-stage-layout-picker={o.id}
      onClick={(e) => onPick(e, o)}
    >
      <UpDown />
    </button>
  </div>
)

const StageRow = React.memo(StageRowView)

export const StageTab: React.FC = () => {
  const program = useStore((st) => st.program)
  const stageLayouts = useStore((st) => st.stageLayouts)
  const themes = useStore((st) => st.themes)
  // What the pictures draw from the clock, not the whole timer and its settings.
  const timer = useStore(
    useShallow((st) => ({
      remaining: st.timer.remaining,
      running: st.timer.running,
      label: st.timer.label
    }))
  )
  /*
   * A stage picture names the item that is up and no other, so that name is
   * what is watched rather than every song: a song saved elsewhere draws
   * nothing here.
   */
  const liveItemName = useStore((st) => {
    const content = st.program.content
    return content?.type === 'slide' ? st.items.find((i) => i.id === content.itemId)?.name : undefined
  })
  const itemName = useCallback(
    (id: string) => useStore.getState().items.find((i) => i.id === id)?.name,
    // A new function when the name that is up changes, so the pictures draw it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [liveItemName]
  )
  const openStageEditor = useStore((st) => st.openStageEditor)
  const setSettingsPage = useStore((st) => st.setSettingsPage)
  const resolveAsset = useAssetResolver()
  const { push } = useToast()
  const { menu, openUnder } = useMenu()

  const screens = program.outputs.filter((o) => isStageOutput(o))

  const switchLayout = (o: Output, layoutId: string): void => {
    void window.autosermon['program:stageLayout'](o.id, layoutId).catch((err: unknown) =>
      push('error', tr('Could not change {name}. {reason}', { name: o.name, reason: errorText(err) }))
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
      { label: tr('Edit layout…'), onSelect: () => openStageEditor(current?.id ?? null, o.id) }
    ]
  }

  const firstLayout = screens[0] ? stageLayoutFor(stageLayouts, screens[0])?.id ?? null : null

  // The picker reads this render's layouts when it opens: one function for the tab's life, so the rows stay memoised.
  const pickRef = useRef<StageRowProps['onPick']>(() => undefined)
  pickRef.current = (e, o) => openUnder(e, layoutMenu(o), 220)
  const onPick = useMemo<StageRowProps['onPick']>(() => (e, o) => pickRef.current(e, o), [])

  return (
    <>
      <div className={r.toolbar}>
        <span className={r.toolbarLabel}>{tr('Screens')}</span>
        <button
          type="button"
          className={r.iconBtn}
          title={tr('Edit stage layouts')}
          data-stage-edit=""
          onClick={() => openStageEditor(firstLayout, screens[0]?.id ?? null)}
        >
          {tr('Edit')}
        </button>
      </div>

      <div className={r.body}>
        {screens.length === 0 ? (
          <div className={r.empty} data-stage-empty="">
            <p style={{ margin: '0 0 10px' }}>{tr('No stage screens')}</p>
            <Button size="sm" onClick={() => setSettingsPage('display', 'Screens')}>
              {tr('Open Outputs')}
            </Button>
          </div>
        ) : (
          <div className={r.list}>
            {screens.map((o) => (
              <StageRow
                key={o.id}
                output={o}
                layout={stageLayoutFor(stageLayouts, o)}
                program={program}
                themes={themes}
                stageLayouts={stageLayouts}
                timer={timer}
                resolveAsset={resolveAsset}
                itemName={itemName}
                onPick={onPick}
              />
            ))}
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
  /*
   * The words that are up, not the message: the program is sent afresh at
   * every slide, and following the object put the words that are up back
   * over an edit not yet shown each time the slide changed.
   */
  const upText = useStore((st) => st.program.stageMessage?.text ?? null)
  const kept = useStore((st) => st.settings?.display.stageMessage?.text ?? null)
  const patchSettings = useStore((st) => st.patchSettings)
  const up = upText !== null
  const { push } = useToast()
  const [text, setText] = useState(() => upText ?? draft ?? kept ?? '')
  const field = useRef<HTMLTextAreaElement>(null)

  // The words from the last session, once Settings has been read, if nothing has been typed since.
  useEffect(() => {
    if (draft !== null || kept === null) return
    draft = kept
    if (upText === null) setText(kept)
  }, [kept, upText])

  // Changed from elsewhere (a slide action, another desk): the box follows, unless it is being typed in.
  useEffect(() => {
    if (upText !== null && document.activeElement !== field.current) setText(upText)
  }, [upText])

  const edit = (value: string): void => {
    draft = value
    setText(value)
    if (keepTimer) clearTimeout(keepTimer)
    keepTimer = setTimeout(() => {
      keepTimer = null
      void patchSettings({ display: { stageMessage: { text: value } } })
    }, KEEP_MS)
  }

  const send = (words: string | null): void => {
    void window.autosermon['program:stageMessage'](words).catch((err: unknown) =>
      push('error', tr('Could not change the stage message. {reason}', { reason: errorText(err) }))
    )
  }

  const show = (): void => {
    const words = text.trim()
    if (words) send(words)
  }

  return (
    <div className={r.stageMessage} data-stage-message-box="" data-stage-message-up={up ? 'true' : undefined}>
      <span className={r.stageMessageHead}>{tr('Stage message')}</span>
      <textarea
        ref={field}
        className={r.textarea}
        value={text}
        aria-label={tr('Stage message')}
        placeholder={tr('Time up')}
        maxLength={500}
        onChange={(e) => edit(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
            e.preventDefault()
            show()
          }
        }}
      />
      <span className={r.hint}>{tr('Shows on stage screens with a message box')}</span>
      <span className={r.inline} style={{ justifyContent: 'flex-end' }}>
        <Button size="sm" disabled={!up} onClick={() => send(null)}>
          {tr('Hide')}
        </Button>
        <Button size="sm" variant="primary" disabled={!text.trim()} onClick={show}>
          {tr('Show')}
        </Button>
      </span>
    </div>
  )
}

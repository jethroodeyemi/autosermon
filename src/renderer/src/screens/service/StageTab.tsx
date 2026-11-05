/**
 * Stage, in the rail pane.
 *
 * Every stage screen with what its layout looks like now, and the layout it is
 * on, switched from a menu; below, the stage message — words for the people on
 * the platform that no one in the congregation sees. ProPresenter keeps both
 * in one tab, and so does this.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import type { DisplayLayout, Output, ProgramState, StageLayout, Theme } from '@shared/types'
import { isStageOutput, stageLayoutFor } from '@shared/stage'
import { useStore } from '@/store'
import { Button, Dot, useMenu, useToast, type MenuItemSpec } from '@/components/ui'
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
  layouts: DisplayLayout[]
  stageLayouts: StageLayout[]
  timer: { remaining: number; running: boolean; label: string | null; hidden: boolean }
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
  layouts,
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
        width={THUMB_WIDTH}
        layouts={layouts}
        timerSeconds={timer.remaining}
        timerActive={timer.running}
        timerLabel={timer.label ?? undefined}
        resolveAsset={resolveAsset}
        itemName={itemName}
        preview
        still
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
  const layouts = useStore((st) => st.layouts)
  // What the pictures draw from the clock, not the whole timer and its settings.
  const timer = useStore(
    useShallow((st) => ({
      remaining: st.timer.remaining,
      running: st.timer.running,
      label: st.timer.currentSessionName,
      hidden: st.timer.hidden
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

  // The picker reads this render's layouts when it opens: one function for the tab's life, so the rows stay memoised.
  const pickRef = useRef<StageRowProps['onPick']>(() => undefined)
  pickRef.current = (e, o) => openUnder(e, layoutMenu(o), 220)
  const onPick = useMemo<StageRowProps['onPick']>(() => (e, o) => pickRef.current(e, o), [])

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
            {screens.map((o) => (
              <StageRow
                key={o.id}
                output={o}
                layout={stageLayoutFor(stageLayouts, o)}
                program={program}
                themes={themes}
                layouts={layouts}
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
      <StageMessageAuto />
    </div>
  )
}

/**
 * The message the timer shows by itself: "Time up" a minute and a half before
 * the end, say, and down again when the timer is reset or the next session
 * starts, auto service included (user, Nov 2026).
 */
const StageMessageAuto: React.FC = () => {
  const auto = useStore((st) => st.settings?.display.stageMessage?.auto)
  const patchSettings = useStore((st) => st.patchSettings)
  const [words, setWords] = useState(auto?.text ?? '')
  const [minutes, setMinutes] = useState(auto ? String(auto.seconds / 60) : '')
  useEffect(() => setWords(auto?.text ?? ''), [auto?.text])
  useEffect(() => setMinutes(auto ? String(auto.seconds / 60) : ''), [auto?.seconds])
  if (!auto) return null
  const set = (patch: Partial<typeof auto>): void => void patchSettings({ display: { stageMessage: { auto: patch } } })
  const saveMinutes = (): void => {
    const n = Number(minutes)
    if (Number.isFinite(n) && n > 0) set({ seconds: Math.round(Math.min(60, Math.max(5 / 60, n)) * 60) })
    else setMinutes(String(auto.seconds / 60))
  }
  return (
    <div className={r.stageAuto} data-stage-message-auto="">
      <label className={r.inline}>
        <input type="checkbox" checked={auto.show} onChange={(e) => set({ show: e.target.checked })} />
        Show automatically
      </label>
      <span className={r.inline}>
        <input
          className={r.stageAutoText}
          aria-label="Words shown automatically"
          value={words}
          maxLength={500}
          disabled={!auto.show}
          onChange={(e) => setWords(e.target.value)}
          onBlur={() => words.trim() !== auto.text && set({ text: words.trim() || 'Time up' })}
        />
        <input
          className={r.seconds}
          aria-label="Minutes before the timer ends"
          type="number"
          min={0.1}
          max={60}
          step={0.5}
          value={minutes}
          disabled={!auto.show}
          onChange={(e) => setMinutes(e.target.value)}
          onBlur={saveMinutes}
        />
        <span className={r.hint}>min before the timer ends</span>
      </span>
      <label className={r.inline}>
        <input type="checkbox" checked={auto.hide} disabled={!auto.show} onChange={(e) => set({ hide: e.target.checked })} />
        Hide when the timer is reset
      </label>
    </div>
  )
}

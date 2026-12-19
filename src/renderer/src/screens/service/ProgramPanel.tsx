/**
 * Program preview — what the audience is seeing right now.
 *
 * Rendered through the real `ProgramView` in preview mode, so the operator's
 * 16:9 card and the projector are the same renderer. Shared by the Service and
 * Bible screens, which is why it takes no required props.
 */
import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { useShallow } from 'zustand/react/shallow'
import type { DisplayInfo, Output } from '@shared/types'
import { useStore } from '@/store'
import { useEntitlement } from '@/hooks/useEntitlement'
import { ProgramView } from '@/components/slide/ProgramView'
import { MultiviewView } from '@/components/slide/MultiviewView'
import { StageView } from '@/components/slide/StageView'
import { isStageOutput, stageLayoutFor } from '@shared/stage'
import { scriptureThemeOf } from '@shared/scripture-themes'
import { serverNeededBesidesDisplay } from '@shared/web-display'
import { Dot, cx, useMenu, useToast, type MenuItemSpec } from '@/components/ui'
import { useAssetResolver } from './SlideCard'
import s from './service.module.css'
import { keyLabel } from '@/lib/chord'

/**
 * Measures the space the preview has, so ProgramView can be told an exact
 * pixel width that fits it both ways: the operator sets the panel's height
 * by dragging the seam under it, and a 16:9 picture as wide as the column
 * would run off its foot.
 */
function useMeasuredBox(): [React.RefObject<HTMLDivElement>, { w: number; h: number }] {
  const ref = useRef<HTMLDivElement>(null)
  const [box, setBox] = useState({ w: 0, h: 0 })
  // Measured before the first paint: measured after it, the screen showed the preview the wrong size for a frame.
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const take = (w: number, h: number): void =>
      setBox((prev) => (Math.abs(prev.w - w) < 0.5 && Math.abs(prev.h - h) < 0.5 ? prev : { w, h }))
    // Applied before the frame is painted, so a resized column is never drawn with the old size.
    const ro = new ResizeObserver((entries) => {
      const r = entries[0]?.contentRect
      if (r) flushSync(() => take(r.width, r.height))
    })
    ro.observe(el)
    take(el.clientWidth, el.clientHeight)
    return () => ro.disconnect()
  }, [])
  return [ref, box]
}

/** Between the picture and the row under it (.previewStack's gap), and the picture's border, top and bottom. */
const PREVIEW_GAP = 8
const PREVIEW_BORDER = 2
/**
 * The scrollbar's width (theme/global.css), kept free beside the tiles of
 * every screen: they scroll when there are more than fit, and drawn the full
 * width they jumped narrower a frame after the scrollbar came.
 */
const SCROLLBAR = 8

const displayNumber = (displays: DisplayInfo[], id: number | null): number =>
  id === null ? -1 : displays.findIndex((d) => d.id === id)

export interface ProgramPanelProps {
  /** Section label; the Bible screen keeps the same wording. */
  label?: string
}

interface PreviewPictureProps {
  /** Every screen tiled, rather than the one watched. */
  multiview: boolean
  shown: Output | null
  width: number
}

/**
 * The picture itself, apart from the panel round it.
 *
 * It watches the clock and the looks it paints with, so a running countdown
 * or a song saved elsewhere draws the picture again, not the clear buttons,
 * menus and status line round it. The timer carries the session's name, as
 * the screens show it beside the time.
 */
const PreviewPicture = React.memo(function PreviewPicture({ multiview, shown, width }: PreviewPictureProps) {
  const program = useStore((st) => st.program)
  const themes = useStore((st) => st.themes)
  // Stage screens' previews paint their stage layouts, the Item object by name.
  const stageLayouts = useStore((st) => st.stageLayouts)
  const timer = useStore(
    useShallow((st) => ({
      remaining: st.timer.remaining,
      running: st.timer.running,
      label: st.timer.currentSessionName ?? undefined
    }))
  )
  /*
   * A stage picture names the item that is up and no other, so that name is
   * what is watched rather than every song (StageTab.tsx does the same).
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
  const resolveAsset = useAssetResolver()

  if (multiview) {
    /* The same grid a multiview output paints, so the panel and the
       gallery screen cannot disagree about what is on the walls. One tile
       moves; the others are drawn still, so the panel opens one decoder. */
    return (
      <MultiviewView
        state={program}
        self={null}
        width={width}
        themes={themes}
        timerSeconds={timer.remaining}
        timerActive={timer.running}
        timerLabel={timer.label}
        resolveAsset={resolveAsset}
        preview
        live={1}
        stageLayouts={stageLayouts}
        itemName={itemName}
      />
    )
  }
  if (isStageOutput(shown)) {
    return (
      <StageView
        layout={stageLayoutFor(stageLayouts, shown)}
        state={program}
        output={shown}
        themes={themes}
        width={width}
        timerSeconds={timer.remaining}
        timerActive={timer.running}
        timerLabel={timer.label}
        resolveAsset={resolveAsset}
        itemName={itemName}
        preview
        stageLayouts={stageLayouts}
      />
    )
  }
  return (
    <ProgramView
      state={program}
      output={shown}
      themes={themes}
      width={width}
      timerSeconds={timer.remaining}
      timerLabel={timer.label}
      timerActive={timer.running}
      resolveAsset={resolveAsset}
      preview
    />
  )
})

export const ProgramPanel: React.FC<ProgramPanelProps> = ({ label = 'Program' }) => {
  const program = useStore((st) => st.program)
  const webGate = useEntitlement('webOutput')
  const displays = useStore((st) => st.displays)
  // The one switch the menu shows; the rest of the settings are read when the switch is used.
  const webOn = useStore((st) => st.settings?.display.web.enabled ?? false)
  const server = useStore((st) => st.server)
  const hotkeys = useStore((st) => st.settings?.hotkeys)
  /** The key an entry actually answers to, so the menu cannot go stale. */
  const hotkey = useCallback(
    (
      name: 'clearOutput' | 'clearSlideLayer' | 'clearMediaLayer' | 'clearPropsLayer' | 'clearMessagesLayer' | 'clearVideoInputLayer' | 'clearAudioLayer'
    ): string | undefined => {
      const bound = hotkeys?.[name]
      if (!bound?.enabled || !bound.key) return undefined
      return keyLabel(bound.key)
    },
    [hotkeys]
  )

  const clearLive = useStore((st) => st.clearLive)
  const clearSlide = useStore((st) => st.clearSlide)
  const clearMedia = useStore((st) => st.clearMedia)
  const clearProps = useStore((st) => st.clearProps)
  const clearMessages = useStore((st) => st.clearMessages)
  const clearVideoInput = useStore((st) => st.clearVideoInput)
  const clearAudio = useStore((st) => st.clearAudio)
  const setDisplay = useStore((st) => st.setDisplay)
  const setAudience = useStore((st) => st.setAudience)
  const setSettingsPage = useStore((st) => st.setSettingsPage)
  const openThemeEditor = useStore((st) => st.openThemeEditor)
  const libraryThemes = useStore((st) => st.themes)
  const patchSettings = useStore((st) => st.patchSettings)
  const refreshServer = useStore((st) => st.refreshServer)

  const { menu, openAt, openUnder } = useMenu()
  const { push } = useToast()
  /*
   * The space the picture may take: the column below the clear buttons, less
   * the row under the picture. Measured on a box the column sizes, never on
   * one the picture sizes. Measured on the picture's own box, which shrinks to
   * it, a screen picked from All outputs grew two pixels a frame — its border
   * — for seconds before it filled the space.
   */
  const [stackRef, stack] = useMeasuredBox()
  const [rowRef, row] = useMeasuredBox()
  const area = { w: stack.w, h: stack.h > 0 ? Math.max(0, stack.h - row.h - PREVIEW_GAP) : 0 }

  /*
   * Which output the preview mirrors. "all" tiles every one, which is how an
   * operator sees that two screens disagree — the single most useful thing a
   * multi-screen setup can show them.
   */
  const watching = useStore((st) => st.programWatching)
  const setWatching = useStore((st) => st.setProgramWatching)
  const shown = program.outputs.find((o) => o.id === watching) ?? program.outputs[0] ?? null
  const multiview = watching === 'all' && program.outputs.length > 1
  /*
   * Back to "All outputs" when the one being watched is gone.
   *
   * Without this the preview quietly fell back to the first output while the
   * dropdown kept its own fallback text — "All outputs" — so the button and
   * the picture it sat over disagreed about what was being shown.
   */
  useEffect(() => {
    if (watching === 'all' || program.outputs.some((o) => o.id === watching)) return
    setWatching('all')
  }, [watching, program.outputs, setWatching])
  /*
   * One screen fills the space it has, as wide as fits both its width and its
   * height. The grid of every screen takes the full width and scrolls when
   * there are more screens than the height shows.
   */
  const previewWidth =
    area.w <= 0
      ? 0
      : multiview
        ? Math.floor(area.w) - SCROLLBAR
        : area.h <= 0
          ? Math.floor(area.w)
        : Math.floor(Math.min(area.w, ((area.h - PREVIEW_BORDER) * 16) / 9))

  const activeIndex = displayNumber(displays, program.displayId)
  /** What the dropdown reads: the output being watched, or all of them. */
  const watchingLabel =
    watching === 'all' ? 'All outputs' : (program.outputs.find((o) => o.id === watching)?.name ?? 'All outputs')

  /*
   * The look the screens are in, and the others one click away, as
   * ProPresenter's Looks button has them beside the output.
   */
  const looks = useStore((st) => st.settings?.display.looks)
  const liveLookId = useStore((st) => st.settings?.display.liveLookId)
  const liveLook = looks?.find((l) => l.id === liveLookId) ?? looks?.[0] ?? null
  const settingsRead = useStore((st) => st.settings !== null)
  // The first look is made from the screens as they are, the first time the desk opens.
  useEffect(() => {
    if (settingsRead && !looks?.length) void window.autosermon['program:looks']().catch(() => undefined)
  }, [settingsRead, looks?.length])
  const lookItems = (): MenuItemSpec[] => [
    ...(looks ?? []).map((l) => ({
      label: l.name,
      checked: l.id === liveLookId,
      onSelect: () => void window.autosermon['program:applyLook'](l.id).catch(() => undefined)
    })),
    { sep: true },
    { label: 'Edit looks…', onSelect: () => setSettingsPage('display') }
  ]

  /*
   * The same gate the Settings page applies.
   *
   * These two switches also live in Settings > Display, where they are locked
   * on a plan that does not include them. Here they were not, so Free could
   * start the web display from the program panel and hand the audience screen
   * to the whole network — the paid feature reachable by another door.
   *
   * Only starting is gated. Turning one off always works, whatever the plan:
   * a lapsed subscription must never leave an operator unable to stop a
   * stream that is already running.
   */
  const toggleWebDisplay = useCallback(async (): Promise<void> => {
    const on = webOn
    if (!on && !webGate.allowed) {
      push('info', webGate.message)
      return
    }
    await patchSettings({ display: { web: { enabled: !on } } })
    if (on) {
      // The remote, uploads, the API and sync run on the same server: only the display goes.
      const settings = useStore.getState().settings
      if (!settings || !serverNeededBesidesDisplay(settings.network)) await window.autosermon['server:stop']()
      await refreshServer()
      push('info', 'Web display off.')
      return
    }
    try {
      const status = await window.autosermon['server:start']()
      await refreshServer()
      /*
       * The main handler returns the real state rather than throwing, so a
       * refused port arrives here as `running: false`. Announcing success on
       * that told an operator the display was live when nothing was
       * listening.
       */
      if (!status.running) {
        push('error', 'The web display could not start. Check the port in Settings → Network.')
        // Left on, the switch would say the display is up with nothing behind it.
        await patchSettings({ display: { web: { enabled: false } } })
        return
      }
      push('success', status.displayUrl ? `Web display live at ${status.displayUrl}` : 'Web display on.')
    } catch (err) {
      push('error', `Could not start the web display. ${err instanceof Error ? err.message : ''}`.trim())
      await patchSettings({ display: { web: { enabled: false } } })
    }
  }, [patchSettings, push, refreshServer, webOn, webGate])


  /**
   * The outputs, by the names the operator gave them.
   *
   * An output is the thing: it carries a name, a theme that decides how
   * content is laid out on it, and the monitor it is shown on. So "Audience"
   * and "Stage" are what belongs in this list — the monitor is a detail of
   * where an output goes, shown beside it, not the entry itself.
   *
   * Picking one shows it in the panel. "All outputs" tiles every one, which is
   * the only way to see at a glance that two screens disagree.
   */
  const displayItems = useCallback((): MenuItemSpec[] => {
    const monitorFor = (o: Output): string => {
      if (o.windowed) return 'Placeholder'
      const index = displays.findIndex((d) => d.id === o.displayId)
      return index >= 0 ? `Display ${index + 1}` : 'Auto'
    }

    const entry = (o: Output): MenuItemSpec => ({
      label: o.name,
      right: monitorFor(o),
      dot: o.enabled && program.live ? 'var(--success)' : undefined,
      checked: watching === o.id,
      onSelect: () => setWatching(o.id)
    })

    const onMonitors = program.outputs.filter((o) => !o.windowed)
    const placeholders = program.outputs.filter((o) => o.windowed)

    return [
      { label: 'All outputs', checked: watching === 'all', onSelect: () => setWatching('all') },
      { sep: true },
      ...(onMonitors.length ? onMonitors.map(entry) : [{ label: 'No displays detected', disabled: true }]),
      ...(placeholders.length
        ? [{ label: 'Placeholder', header: true } as MenuItemSpec, ...placeholders.map(entry)]
        : []),
      { sep: true },
      {
        label: 'Web display',
        checked: webOn,
        right: server.running ? String(server.port) : undefined,
        onSelect: () => void toggleWebDisplay()
      },
      { sep: true },
      { label: 'Output settings…', onSelect: () => setSettingsPage('display') }
    ]
  }, [
    displays,
    program.live,
    program.outputs,
    server.port,
    server.running,
    setSettingsPage,
    webOn,
    toggleWebDisplay,
    watching
  ])

  /**
   * Every layer, top to bottom, the way they stack on the screens.
   *
   * Out in the open rather than behind a caret: taking the props or a message
   * down mid-service should be one click, and a lit button says which layers
   * have something on them without opening anything (ProPresenter's column).
   */
  const layers: Array<{
    key: 'audio' | 'messages' | 'props' | 'slide' | 'media' | 'videoInput'
    name: string
    key2: 'clearAudioLayer' | 'clearMessagesLayer' | 'clearPropsLayer' | 'clearSlideLayer' | 'clearMediaLayer' | 'clearVideoInputLayer'
    up: boolean
    clear: () => Promise<void> | void
    icon: React.ReactNode
  }> = [
    { key: 'audio', name: 'audio', key2: 'clearAudioLayer', up: Boolean(program.audio), clear: clearAudio, icon: <AudioIcon /> },
    { key: 'messages', name: 'messages', key2: 'clearMessagesLayer', up: Boolean(program.messages?.length), clear: clearMessages, icon: <MessageIcon /> },
    { key: 'props', name: 'props', key2: 'clearPropsLayer', up: Boolean(program.props?.length), clear: clearProps, icon: <PropsIcon /> },
    { key: 'slide', name: 'slide', key2: 'clearSlideLayer', up: Boolean(program.content), clear: clearSlide, icon: <SlideIcon /> },
    { key: 'media', name: 'media', key2: 'clearMediaLayer', up: Boolean(program.media), clear: clearMedia, icon: <MediaIcon /> },
    { key: 'videoInput', name: 'video input', key2: 'clearVideoInputLayer', up: Boolean(program.videoInput), clear: clearVideoInput, icon: <VideoInputIcon /> }
  ]
  const titled = (what: string, key: string | undefined): string => (key ? `${what} (${key})` : what)

  const verseTheme = scriptureThemeOf(libraryThemes, shown?.scriptureLayoutId, program.scriptureLayoutId)
  const verseThemeId = libraryThemes.some((t) => t.id === verseTheme.id) ? verseTheme.id : null
  const previewItems = useCallback((): MenuItemSpec[] => {
    const target = displays.find((d) => d.id === program.displayId) ?? displays.find((d) => !d.primary) ?? displays[0]
    const targetIndex = target ? displays.indexOf(target) + 1 : 0
    return [
      { label: 'Clear all', right: hotkey('clearOutput'), onSelect: () => void clearLive() },
      ...layers.map((l) => ({
        label: `Clear ${l.name}`,
        right: hotkey(l.key2),
        disabled: !l.up,
        onSelect: () => void l.clear()
      })),
      {
        label: 'Edit scripture theme',
        // The one the screen this preview shows sets its verses in.
        disabled: !verseThemeId,
        onSelect: () => {
          if (verseThemeId) openThemeEditor(verseThemeId)
        }
      },
      {
        label: target ? `Open on Display ${targetIndex}` : 'No display available',
        disabled: !target,
        onSelect: () => {
          if (!target) return
          void setDisplay(target.id).then(() => setAudience(true))
        }
      },
      { sep: true },
      { label: 'Output settings…', onSelect: () => setSettingsPage('display') }
    ]
  }, [clearLive, displays, hotkey, layers, program.displayId, setAudience, setDisplay, openThemeEditor, setSettingsPage, verseThemeId])

  /*
   * Only says something when there is something to say.
   *
   * Off air needs no sentence: the dot is grey, the header pill reads "Output
   * off" and every tile is tagged. A line of prose repeating that was three
   * ways of saying the same thing in one glance.
   */
  // A screen cut by its own blackout is not live, and says so.
  const liveNames = program.outputs.filter((o) => o.enabled && !o.blackout).map((o) => o.name)
  const cutNames = program.outputs.filter((o) => o.enabled && o.blackout).map((o) => o.name)
  const cut = cutNames.length ? `${cutNames.join(', ')} blacked out` : ''
  const status = program.blackout
    ? 'Blacked out'
    : program.live
      ? liveNames.length
        ? [`Live on ${liveNames.join(', ')}`, cut].filter(Boolean).join(' · ')
        : cut || 'Live on no screen'
      : ''

  return (
    <div className={s.programWrap} data-tour="program">
      <div className={s.programHead}>
        <span className="label">{label}</span>
      </div>

      {/* Clear all takes everything down, as F1, the LAN API and the phone remote all mean. */}
      <div className={s.clearStrip} role="toolbar" aria-label="Clear">
        <button
          type="button"
          className={s.clearAll}
          title={titled('Clear all', hotkey('clearOutput'))}
          onClick={() => void clearLive()}
        >
          <ClearIcon />
          Clear all
        </button>
        {layers.map((l) => (
          <button
            key={l.key}
            type="button"
            className={s.clearLayer}
            data-layer={l.key}
            data-up={l.up || undefined}
            aria-disabled={!l.up}
            aria-label={`Clear ${l.name}`}
            title={l.up ? titled(`Clear ${l.name}`, hotkey(l.key2)) : `Nothing on ${l.name}`}
            onClick={() => {
              if (l.up) void l.clear()
            }}
          >
            {l.icon}
          </button>
        ))}
      </div>

      <div ref={stackRef} className={s.previewStack}>
      <div className={cx(s.previewArea, multiview && s.previewAreaScroll)}>
      <div
        className={s.preview}
        data-program-preview=""
        onContextMenu={(e) => openAt(e, previewItems())}
        /*
         * Until the space is measured (before the first paint), nothing: a
         * full-width 16:9 stand-in overflowed the column, a scrollbar narrowed
         * it, and the picture was drawn a scrollbar narrower for a frame.
         */
        style={previewWidth ? { width: previewWidth } : { width: '100%', height: 0 }}
      >
        {previewWidth > 0 && <PreviewPicture multiview={multiview} shown={shown} width={previewWidth} />}
        {/*
          Nothing on screen means NOTHING — including the media layer and a
          camera on the video input layer. Keying this off the slide alone
          painted the empty-state sentence over a background that was up and
          playing.
        */}
        {/* A stage screen always shows its layout, so it is never "nothing". */}
        {!program.content && !program.media && !program.videoInput && !program.props?.length && !program.messages?.length && !program.blackout &&
          !(isStageOutput(shown) && !(watching === 'all' && program.outputs.length > 1)) && (
          <div className={s.previewEmpty}>
            <span className="pretty">Nothing on screen</span>
          </div>
        )}
      </div>
      </div>

      <div ref={rowRef} className={s.statusRow}>
        {status && (
          <>
            <Dot color={program.blackout ? 'var(--fg-ghost)' : 'var(--danger)'} pulse={program.live} />
            <span className={s.statusText}>{status}</span>
          </>
        )}
        <span className="spacer" />
        {liveLook && (
          <button
            type="button"
            className={s.smallBtn}
            title="Look"
            data-look-switch=""
            onClick={(e) => openUnder(e, lookItems(), 240)}
          >
            {liveLook.name} ▾
          </button>
        )}
        <button
          type="button"
          className={s.smallBtn}
          title="Output to preview"
          onClick={(e) => openUnder(e, displayItems(), 290)}
        >
          {watchingLabel} ▾
        </button>
      </div>
      </div>

      {menu}
    </div>
  )
}

/* ------------------------------------------------------------ layer icons */

const glyph = (children: React.ReactNode): React.JSX.Element => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    {children}
  </svg>
)
const ClearIcon = (): React.JSX.Element => glyph(<><circle cx="12" cy="12" r="9" /><path d="M9 9l6 6M15 9l-6 6" /></>)
const MessageIcon = (): React.JSX.Element => glyph(<path d="M21 15a2 2 0 0 1-2 2H8l-5 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />)
const PropsIcon = (): React.JSX.Element => glyph(<><path d="M12 3l9 5-9 5-9-5 9-5z" /><path d="M3 13l9 5 9-5" /></>)
const SlideIcon = (): React.JSX.Element => glyph(<><rect x="3" y="5" width="18" height="14" rx="2" /><path d="M7 10h10M7 14h6" /></>)
const MediaIcon = (): React.JSX.Element => glyph(<><rect x="3" y="4" width="18" height="16" rx="2" /><circle cx="9" cy="10" r="2" /><path d="M21 16l-5-5-9 9" /></>)
const AudioIcon = (): React.JSX.Element => glyph(<><path d="M9 18V5l12-2v13" /><circle cx="6" cy="18" r="3" /><circle cx="18" cy="16" r="3" /></>)
const VideoInputIcon = (): React.JSX.Element => glyph(<><rect x="2" y="6" width="14" height="12" rx="2" /><path d="M16 10l6-3v10l-6-3z" /></>)


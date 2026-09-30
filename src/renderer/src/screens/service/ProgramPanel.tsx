/**
 * Program preview — what the audience is seeing right now.
 *
 * Rendered through the real `ProgramView` in preview mode, so the operator's
 * 16:9 card and the projector are the same renderer. Shared by the Service and
 * Bible screens, which is why it takes no required props.
 */
import React, { useCallback, useEffect, useRef, useState } from 'react'
import type { DisplayInfo, Output } from '@shared/types'
import { useStore } from '@/store'
import { useEntitlement } from '@/hooks/useEntitlement'
import { ProgramView } from '@/components/slide/ProgramView'
import { MultiviewView } from '@/components/slide/MultiviewView'
import { Dot, useMenu, useToast, type MenuItemSpec } from '@/components/ui'
import { useAssetResolver } from './SlideCard'
import s from './service.module.css'
import { keyLabel } from '@/lib/chord'

/** Measures a box so ProgramView can be told an exact pixel width. */
function useMeasuredWidth(): [React.RefObject<HTMLDivElement>, number] {
  const ref = useRef<HTMLDivElement>(null)
  const [w, setW] = useState(0)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const ro = new ResizeObserver((entries) => {
      const next = entries[0]?.contentRect.width ?? 0
      setW((prev) => (Math.abs(prev - next) < 0.5 ? prev : next))
    })
    ro.observe(el)
    setW(el.clientWidth)
    return () => ro.disconnect()
  }, [])
  return [ref, w]
}

const displayNumber = (displays: DisplayInfo[], id: number | null): number =>
  id === null ? -1 : displays.findIndex((d) => d.id === id)

export interface ProgramPanelProps {
  /** Section label; the Bible screen keeps the same wording. */
  label?: string
}

export const ProgramPanel: React.FC<ProgramPanelProps> = ({ label = 'Program' }) => {
  const program = useStore((st) => st.program)
  const layouts = useStore((st) => st.layouts)
  const themes = useStore((st) => st.themes)
  const webGate = useEntitlement('webOutput')
  const displays = useStore((st) => st.displays)
  const timer = useStore((st) => st.timer)
  const settings = useStore((st) => st.settings)
  const server = useStore((st) => st.server)
  const hotkeys = useStore((st) => st.settings?.hotkeys)
  /** The key an entry actually answers to, so the menu cannot go stale. */
  const hotkey = useCallback(
    (
      name: 'clearOutput' | 'clearSlideLayer' | 'clearMediaLayer' | 'clearPropsLayer' | 'clearMessagesLayer'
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
  const setDisplay = useStore((st) => st.setDisplay)
  const setAudience = useStore((st) => st.setAudience)
  const setOverlay = useStore((st) => st.setOverlay)
  const setSettingsPage = useStore((st) => st.setSettingsPage)
  const patchSettings = useStore((st) => st.patchSettings)
  const refreshServer = useStore((st) => st.refreshServer)

  const { menu, openAt, openUnder } = useMenu()
  const { push } = useToast()
  const resolveAsset = useAssetResolver()
  const [previewRef, previewWidth] = useMeasuredWidth()

  /*
   * Which output the preview mirrors. "all" tiles every one, which is how an
   * operator sees that two screens disagree — the single most useful thing a
   * multi-screen setup can show them.
   */
  const [watching, setWatching] = useState<string>('all')
  const shown = program.outputs.find((o) => o.id === watching) ?? program.outputs[0] ?? null
  // Two per row, so four screens stay legible in a panel this size.
  const tileWidth = Math.max(0, Math.floor((previewWidth - 8) / 2))

  const activeIndex = displayNumber(displays, program.displayId)
  /** What the dropdown reads: the output being watched, or all of them. */
  const watchingLabel =
    watching === 'all' ? 'All outputs' : (program.outputs.find((o) => o.id === watching)?.name ?? 'All outputs')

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
    const on = settings?.display.web.enabled ?? false
    if (!on && !webGate.allowed) {
      push('info', webGate.message)
      return
    }
    await patchSettings({ display: { web: { enabled: !on } } })
    if (on) {
      await window.autosermon['server:stop']()
      await refreshServer()
      push('info', 'Web display turned off.')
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
        push('error', 'The local server could not start. Check the port in Settings → Network.')
        return
      }
      push('success', status.displayUrl ? `Web display live at ${status.displayUrl}` : 'Web display enabled.')
    } catch (err) {
      push('error', `Could not start the web display. ${err instanceof Error ? err.message : ''}`.trim())
    }
  }, [patchSettings, push, refreshServer, settings?.display.web.enabled, webGate])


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
        checked: settings?.display.web.enabled ?? false,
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
    settings?.display.web.enabled,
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
    key: 'messages' | 'props' | 'slide' | 'media'
    name: string
    key2: 'clearMessagesLayer' | 'clearPropsLayer' | 'clearSlideLayer' | 'clearMediaLayer'
    up: boolean
    clear: () => Promise<void> | void
    icon: React.ReactNode
  }> = [
    { key: 'messages', name: 'messages', key2: 'clearMessagesLayer', up: Boolean(program.messages?.length), clear: clearMessages, icon: <MessageIcon /> },
    { key: 'props', name: 'props', key2: 'clearPropsLayer', up: Boolean(program.props?.length), clear: clearProps, icon: <PropsIcon /> },
    { key: 'slide', name: 'slide', key2: 'clearSlideLayer', up: Boolean(program.content), clear: clearSlide, icon: <SlideIcon /> },
    { key: 'media', name: 'media', key2: 'clearMediaLayer', up: Boolean(program.media), clear: clearMedia, icon: <MediaIcon /> }
  ]
  const titled = (what: string, key: string | undefined): string => (key ? `${what} (${key})` : what)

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
      { label: 'Edit scripture theme', onSelect: () => setOverlay({ layoutOpen: true }) },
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
  }, [clearLive, displays, hotkey, layers, program.displayId, setAudience, setDisplay, setOverlay, setSettingsPage])

  /*
   * Only says something when there is something to say.
   *
   * Off air needs no sentence: the dot is grey, the header pill reads "Output
   * off" and every tile is tagged. A line of prose repeating that was three
   * ways of saying the same thing in one glance.
   */
  const liveNames = program.outputs.filter((o) => o.enabled).map((o) => o.name)
  const status = program.blackout
    ? 'Blacked out'
    : program.live
      ? `Live on ${liveNames.length ? liveNames.join(', ') : 'no screen'}`
      : ''

  return (
    <div className={s.programWrap} data-tour="program">
      <div className={s.programHead}>
        <span className="label">{label}</span>
      </div>

      {/* Clear all takes everything down, as Shift+X, the LAN API and the phone remote all mean. */}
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

      <div
        ref={previewRef}
        className={s.preview}
        onContextMenu={(e) => openAt(e, previewItems())}
        style={{ aspectRatio: previewWidth ? undefined : '16 / 9' }}
      >
        {previewWidth > 0 &&
          (watching === 'all' && program.outputs.length > 1 ? (
            /* The same grid a multiview output paints, so the panel and the
               gallery screen cannot disagree about what is on the walls. */
            <MultiviewView
              state={program}
              self={null}
              width={previewWidth}
              layouts={layouts}
              themes={themes}
              timerSeconds={timer.remaining}
              timerActive={timer.running}
              timerHidden={timer.hidden}
              resolveAsset={resolveAsset}
              preview
            />
          ) : (
            <ProgramView
              state={program}
              output={shown}
              themes={themes}
              width={previewWidth}
              layouts={layouts}
              timerSeconds={timer.remaining}
              timerActive={timer.running}
              timerHidden={timer.hidden}
              resolveAsset={resolveAsset}
              preview
            />
          ))}
        {/*
          Nothing on screen means NOTHING — including the media layer. Keying
          this off the slide alone painted the empty-state sentence over a
          background that was up and playing.
        */}
        {!program.content && !program.media && !program.props?.length && !program.messages?.length && !program.blackout && (
          <div className={s.previewEmpty}>
            <span className="pretty">Nothing on screen</span>
          </div>
        )}
      </div>

      <div className={s.statusRow}>
        {status && (
          <>
            <Dot color={program.blackout ? 'var(--fg-ghost)' : 'var(--danger)'} pulse={program.live} />
            <span className={s.statusText}>{status}</span>
          </>
        )}
        <span className="spacer" />
        <button
          type="button"
          className={s.smallBtn}
          title="Output to preview"
          onClick={(e) => openUnder(e, displayItems(), 290)}
        >
          {watchingLabel} ▾
        </button>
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


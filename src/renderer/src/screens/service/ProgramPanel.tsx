/**
 * Program preview — what the audience is seeing right now.
 *
 * Rendered through the real `ProgramView` in preview mode, so the operator's
 * 16:9 card and the projector are the same renderer. Shared by the Service and
 * Bible screens, which is why it takes no required props.
 */
import React, { useCallback, useEffect, useRef, useState } from 'react'
import type { DisplayInfo } from '@shared/types'
import { useStore } from '@/store'
import { ProgramView } from '@/components/slide/ProgramView'
import { Dot, useMenu, useToast, type MenuItemSpec } from '@/components/ui'
import { useAssetResolver } from './SlideCard'
import s from './service.module.css'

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
  const displays = useStore((st) => st.displays)
  const timer = useStore((st) => st.timer)
  const settings = useStore((st) => st.settings)
  const server = useStore((st) => st.server)
  const clearLive = useStore((st) => st.clearLive)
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

  const activeIndex = displayNumber(displays, program.displayId)
  const activeLabel = activeIndex >= 0 ? `Display ${activeIndex + 1}` : null

  const toggleWebDisplay = useCallback(async (): Promise<void> => {
    const on = settings?.display.web.enabled ?? false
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
      push('success', status.displayUrl ? `Web display live at ${status.displayUrl}` : 'Web display enabled.')
    } catch (err) {
      push('error', `Could not start the web display. ${err instanceof Error ? err.message : ''}`.trim())
    }
  }, [patchSettings, push, refreshServer, settings?.display.web.enabled])

  const toggleNdi = useCallback(async (): Promise<void> => {
    const on = settings?.display.ndi.enabled ?? false
    await patchSettings({ display: { ndi: { enabled: !on } } })
    push('info', on ? 'NDI stream stopped.' : 'NDI stream started.')
  }, [patchSettings, push, settings?.display.ndi.enabled])

  const displayItems = useCallback((): MenuItemSpec[] => {
    const rows: MenuItemSpec[] = displays.length
      ? displays.map((d, i) => ({
          label: `Display ${i + 1} · ${d.label} ${d.bounds.width}×${d.bounds.height}`,
          dot: d.id === program.displayId ? 'var(--success)' : undefined,
          checked: d.id === program.displayId,
          onSelect: () => void setDisplay(d.id)
        }))
      : [{ label: 'No displays detected', disabled: true }]
    return [
      ...rows,
      ...(program.displayId !== null
        ? [{ label: 'No output display', onSelect: () => void setDisplay(null) } satisfies MenuItemSpec]
        : []),
      { sep: true },
      {
        label: 'Web display',
        checked: settings?.display.web.enabled ?? false,
        right: server.running ? String(server.port) : undefined,
        onSelect: () => void toggleWebDisplay()
      },
      { label: 'NDI stream', checked: settings?.display.ndi.enabled ?? false, onSelect: () => void toggleNdi() },
      { sep: true },
      { label: 'Audience display settings…', onSelect: () => setSettingsPage('display') }
    ]
  }, [
    displays,
    program.displayId,
    server.port,
    server.running,
    setDisplay,
    setSettingsPage,
    settings?.display.ndi.enabled,
    settings?.display.web.enabled,
    toggleNdi,
    toggleWebDisplay
  ])

  const previewItems = useCallback((): MenuItemSpec[] => {
    const target = displays.find((d) => d.id === program.displayId) ?? displays.find((d) => !d.primary) ?? displays[0]
    const targetIndex = target ? displays.indexOf(target) + 1 : 0
    return [
      { label: 'Clear output', right: '⇧X', onSelect: () => void clearLive() },
      { label: 'Edit display layout', onSelect: () => setOverlay({ layoutOpen: true }) },
      {
        label: target ? `Open on Display ${targetIndex}` : 'No display available',
        disabled: !target,
        onSelect: () => {
          if (!target) return
          void setDisplay(target.id).then(() => setAudience(true))
        }
      },
      { sep: true },
      { label: 'Audience display settings…', onSelect: () => setSettingsPage('display') }
    ]
  }, [clearLive, displays, program.displayId, setAudience, setDisplay, setOverlay, setSettingsPage])

  const status = program.blackout
    ? 'Output blacked out'
    : program.live
      ? `Output live on ${activeLabel ?? 'the audience window'}`
      : 'Output hidden · click Audience to go on air'

  return (
    <div className={s.programWrap} data-tour="program">
      <div className={s.programHead}>
        <span className="label">{label}</span>
        <div className={s.programBtns}>
          <button
            type="button"
            className={s.smallBtn}
            title="Edit display layout"
            onClick={() => setOverlay({ layoutOpen: true })}
          >
            Layout
          </button>
          <button
            type="button"
            className={s.smallBtn}
            title="Clear program output (Shift+X)"
            onClick={() => void clearLive()}
          >
            Clear
          </button>
        </div>
      </div>

      <div
        ref={previewRef}
        className={s.preview}
        title="Program output preview · right-click for options"
        onContextMenu={(e) => openAt(e, previewItems())}
        style={{ aspectRatio: previewWidth ? undefined : '16 / 9' }}
      >
        {previewWidth > 0 && (
          <ProgramView
            state={program}
            width={previewWidth}
            layouts={layouts}
            timerSeconds={timer.remaining}
            timerActive={timer.running}
            resolveAsset={resolveAsset}
            preview
          />
        )}
        {!program.content && !program.blackout && (
          <div className={s.previewEmpty}>
            <span className="pretty">Nothing on screen. Double-click a slide or press Go live to fill the output.</span>
          </div>
        )}
      </div>

      <div className={s.statusRow}>
        <Dot color={program.live ? 'var(--danger)' : 'var(--fg-ghost)'} pulse={program.live} />
        <span className={s.statusText}>{status}</span>
        <span className="spacer" />
        <button
          type="button"
          className={s.smallBtn}
          title="Choose output display"
          onClick={(e) => openUnder(e, displayItems(), 290)}
        >
          {activeLabel ?? 'No display'} ▾
        </button>
      </div>

      {menu}
    </div>
  )
}

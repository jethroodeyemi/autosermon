/**
 * Audience output window.
 *
 * A deliberately minimal renderer: it subscribes to main-process state and
 * paints the program through the same ProgramView the operator previews, so
 * there is exactly one definition of what the congregation sees.
 */
import React, { useCallback, useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import type { DisplayLayout, LibraryCollection, ProgramState, StageLayout, Theme, TimerState } from '@shared/types'
import type { LibraryLooks } from '@shared/ipc'
import { ProgramView } from './components/slide/ProgramView'
import { StageView } from './components/slide/StageView'
import { useAssetResolver } from './lib/assets'
import { defaultLayouts, defaultStageLayouts } from '@shared/defaults'
import { isStageOutput, stageLayoutFor } from '@shared/stage'
import { preloadSlideFonts } from './lib/fonts'
import './theme/global.css'

/** The library collections an output paints with (LibraryLooks); a change to any other is not fetched for. */
const LOOKS = new Set<LibraryCollection>(['layouts', 'themes', 'stageLayouts', 'items'])

preloadSlideFonts()

/**
 * Which surface this window is.
 *
 * Carried in the query string by the window that opened us, so the page knows
 * before any IPC has happened and paints the right layout on its first frame
 * rather than flashing the wrong one.
 */
const OUTPUT_ID = new URLSearchParams(window.location.search).get('output')

const Projection: React.FC = () => {
  const [program, setProgram] = useState<ProgramState | null>(null)
  const [timer, setTimer] = useState<TimerState | null>(null)
  const [layouts, setLayouts] = useState<DisplayLayout[]>(defaultLayouts())
  // Needed only when this output carries a theme, but it arrives in the same
  // snapshot as the layouts, so there is nothing to defer.
  const [themes, setThemes] = useState<Theme[]>([])
  // For a stage screen: its layouts, and item names for its Item object.
  const [stageLayouts, setStageLayouts] = useState<StageLayout[]>(defaultStageLayouts())
  const [itemNames, setItemNames] = useState<Map<string, string>>(() => new Map())
  const [size, setSize] = useState({ w: window.innerWidth, h: window.innerHeight })

  /**
   * Switches THIS screen off, which closes this window.
   *
   * It used to take the whole program off air, so an operator pressing Escape
   * on the one output that had landed on their own monitor also blanked the
   * screen the congregation was reading. Every other screen keeps painting;
   * the switch is the same one as Settings › Screens › Enabled, so the
   * operator can find it again and put it back.
   */
  const exitOutput = useCallback(async (): Promise<void> => {
    try {
      if (OUTPUT_ID) await window.autosermon['program:updateOutput'](OUTPUT_ID, { enabled: false })
      else await window.autosermon['program:setLive'](false)
    } catch {
      // Nothing useful to say on a screen the congregation may be watching.
    }
  }, [])
  const resolveAsset = useAssetResolver()
  const [showExit, setShowExit] = useState(false)
  const hideAt = useRef<number>(0)

  useEffect(() => {
    const onResize = (): void => setSize({ w: window.innerWidth, h: window.innerHeight })
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])

  /*
   * Escape hatch.
   *
   * The output window is frameless, full screen and always on top, so if it
   * lands on the operator's own screen it covers everything with no way back.
   * Any pointer or key activity in this window reveals a close control, which
   * fades again once the input stops.
   *
   * It is deliberately driven by input rather than shown on a timer: a
   * projector has no mouse, so the congregation never sees this, while an
   * operator who is stuck finds it the moment they move the mouse.
   */
  useEffect(() => {
    let timer = 0
    const wake = (): void => {
      hideAt.current = Date.now() + 2600
      setShowExit(true)
      window.clearTimeout(timer)
      timer = window.setTimeout(() => {
        if (Date.now() >= hideAt.current) setShowExit(false)
      }, 2700)
    }
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') void exitOutput()
      else wake()
    }
    window.addEventListener('mousemove', wake)
    window.addEventListener('keydown', onKey)
    return () => {
      window.clearTimeout(timer)
      window.removeEventListener('mousemove', wake)
      window.removeEventListener('keydown', onKey)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    /*
     * What this window paints with — layouts, themes, stage layouts and item
     * names — and not the library: that is every song's slides, tens of
     * megabytes for a large one, fetched again by every screen at each change.
     */
    const adopt = (looks: LibraryLooks): void => {
      if (looks.layouts.length) setLayouts(looks.layouts)
      setThemes(looks.themes)
      if (looks.stageLayouts.length) setStageLayouts(looks.stageLayouts)
      setItemNames(new Map(Object.entries(looks.itemNames)))
    }
    /*
     * The first answers are a snapshot taken when they were asked for, and the
     * library's is the slowest. Whatever the main process pushes while they are
     * on the way is newer than they are, so the snapshot only fills in what
     * nothing has been pushed for. Without this a window opened mid-service
     * painted the slide that was up before it, until the next change.
     */
    let pushedProgram = false
    let pushedTimer = false
    // Only the newest request for the looks is adopted; an older answer arriving late is dropped.
    let looksAsked = 0
    const fetchLooks = (): Promise<void> => {
      const mine = ++looksAsked
      return window.autosermon['library:looks']().then((looks) => {
        if (mine === looksAsked) adopt(looks)
      })
    }
    void (async () => {
      const [p, t] = await Promise.all([
        window.autosermon['program:state'](),
        window.autosermon['timer:state'](),
        fetchLooks()
      ])
      if (!pushedProgram) setProgram(p)
      if (!pushedTimer) setTimer(t)
    })()

    return window.autosermon.on((e) => {
      if (e.type === 'program:state') {
        pushedProgram = true
        setProgram(e.state)
      } else if (e.type === 'timer:state') {
        pushedTimer = true
        setTimer(e.state)
      } else if (e.type === 'library:changed') {
        // A change that names only what this window does not paint with is not fetched for.
        if (e.collections && !e.collections.some((c) => LOOKS.has(c))) return
        void fetchLooks()
      }
    })
  }, [])

  const exitButton = (
    <button
      type="button"
      onClick={() => void exitOutput()}
      title="Switch this screen off (Esc)"
      aria-label="Switch this screen off"
      style={{
        position: 'fixed',
        top: 16,
        right: 16,
        zIndex: 10,
        width: 40,
        height: 40,
        display: 'grid',
        placeItems: 'center',
        borderRadius: 8,
        border: '1px solid rgba(255,255,255,.28)',
        background: 'rgba(0,0,0,.66)',
        backdropFilter: 'blur(6px)',
        color: '#fff',
        fontSize: 20,
        lineHeight: 1,
        cursor: 'pointer',
        // Fades rather than disappearing, so a slow mouse does not lose it.
        opacity: showExit ? 1 : 0,
        pointerEvents: showExit ? 'auto' : 'none',
        transition: 'opacity .18s ease'
      }}
    >
      ✕
    </button>
  )

  if (!program) {
    return (
      <div style={{ width: '100%', height: '100%', background: '#000' }}>{exitButton}</div>
    )
  }

  /*
   * This window's own output, if it still exists.
   *
   * An output removed while its window is closing leaves this null, and the
   * view falls back to the program's own settings rather than going blank —
   * the window is about to close anyway, and a black flash on a projector is
   * worse than one more frame of the right thing.
   */
  const output = program.outputs.find((o) => o.id === OUTPUT_ID) ?? null

  // Letterbox the 16:9 canvas inside whatever the projector actually is.
  const width = Math.min(size.w, size.h * (16 / 9))

  return (
    <div
      style={{
        width: '100vw',
        height: '100vh',
        // The letterbox in the screen's own colour too, so a keyed livestream has no black edges.
        background: !isStageOutput(output) && output?.background ? output.background : '#000',
        display: 'grid',
        placeItems: 'center'
      }}
    >
      {/* A stage screen faces the platform and paints its stage layout; every other screen, the program. */}
      {isStageOutput(output) ? (
        <StageView
          layout={stageLayoutFor(stageLayouts, output)}
          state={program}
          output={output}
          themes={themes}
          width={width}
          layouts={layouts}
          timerSeconds={timer?.remaining ?? 0}
          timerActive={timer?.running ?? false}
          timerLabel={timer?.currentSessionName ?? undefined}
          resolveAsset={resolveAsset}
          itemName={(id) => itemNames.get(id)}
          stageLayouts={stageLayouts}
          timerHidden={timer?.hidden ?? false}
        />
      ) : (
        <ProgramView
          state={program}
          output={output}
          themes={themes}
          width={width}
          layouts={layouts}
          timerSeconds={timer?.remaining ?? 0}
          timerActive={timer?.running ?? false}
          timerLabel={timer?.currentSessionName ?? undefined}
          timerHidden={timer?.hidden ?? false}
          resolveAsset={resolveAsset}
        />
      )}
      {exitButton}
    </div>
  )
}

createRoot(document.getElementById('root') as HTMLElement).render(<Projection />)

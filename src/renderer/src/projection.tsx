/**
 * Audience output window.
 *
 * A deliberately minimal renderer: it subscribes to main-process state and
 * paints the program through the same ProgramView the operator previews, so
 * there is exactly one definition of what the congregation sees.
 */
import './i18n'
import './unmarked'
import { tr } from '@shared/i18n'
import React, { useCallback, useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import type { ProgramState, StageLayout, Theme, TimerState } from '@shared/types'
import type { LibraryLooks } from '@shared/ipc'
import { ProgramView, type CoverReport } from './components/slide/ProgramView'
import { StageView } from './components/slide/StageView'
import { LiveOutput } from './live/LiveOutput'
import { keepNames, keepSame, looksChanged, markNames, type NamesDue } from './components/slide/outputLooks'
import { useAssetResolver } from './lib/assets'
import { defaultStageLayouts } from '@shared/defaults'
import { sizeOf } from '@shared/sizes'
import { isAudienceOutput, isLiveOutput, isStageOutput, stageLayoutFor } from '@shared/stage'
import { preloadSlideFonts } from './lib/fonts'
import { speak } from './lib/language'
import { reportErrors } from './lib/reportErrors'
import './theme/global.css'

// Every face, Latin Extended and italic too: a screen's first slide in one is not held back while it is read.
preloadSlideFonts({ every: true })
reportErrors('output')

/**
 * Which surface this window is.
 *
 * Carried in the query string by the window that opened us, so the page knows
 * before any IPC has happened and paints the right layout on its first frame
 * rather than flashing the wrong one.
 */
const OUTPUT_ID = new URLSearchParams(window.location.search).get('output')

/** This screen, plugged into the ATEM for its graphics, tells the stream whether a look fills it (shared/cover.ts). */
const reportCover: CoverReport = (covered, cameras, still) => {
  if (OUTPUT_ID) void window.autosermon['stream:graphicsCover'](OUTPUT_ID, covered, cameras, still).catch(() => undefined)
}

/** The switcher's program device, one object while it stays the same, so the picture is not drawn again for it. */
let holeKept: { device: string; index: number } | null = null
const holeOf = (device: string, index: number): { device: string; index: number } =>
  holeKept && holeKept.device === device && holeKept.index === index ? holeKept : (holeKept = { device, index })

/** How long a window that has just opened waits for its looks before painting with the defaults. */
const LOOKS_WAIT_MS = 1500

const Projection: React.FC = () => {
  const [program, setProgram] = useState<ProgramState | null>(null)
  const [timer, setTimer] = useState<TimerState | null>(null)
  // Only so a new language is drawn as it comes; nothing on a screen starts again for it.
  const [, setLanguage] = useState('')
  // The themes slides, verses and AI notes are set in on this screen.
  const [themes, setThemes] = useState<Theme[]>([])
  // For a stage screen: its stage layouts, and item names for its Item object.
  const [stageLayouts, setStageLayouts] = useState<StageLayout[]>(defaultStageLayouts())
  const [itemNames, setItemNames] = useState<Map<string, string>>(() => new Map())
  /*
   * Whether the first looks are in. A verse put up as the window opened was
   * drawn a few milliseconds before them, in the default look and with its
   * fade, and kept that entrance; the window paints nothing until they arrive,
   * or for at most LOOKS_WAIT_MS should they not.
   */
  const [looksIn, setLooksIn] = useState(false)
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

  /*
   * What this window paints with — themes, stage layouts and item
   * names — and not the library: that is every song's slides, tens of
   * megabytes for a large one, fetched again by every screen at each change.
   * Whatever is the same as before is kept as it was (outputLooks.ts).
   */
  /*
   * Item names are shown only by a stage screen's Item object. An audience
   * screen asks for none, and notes the names a change may have left out of
   * date (namesDue) for the moment it is made a stage screen; a stage screen
   * asks for just those and merges them into the names it holds.
   */
  const stage = useRef(false)
  // None read yet: the first request a stage screen makes reads them all.
  const namesDue = useRef<NamesDue>('all')
  /** `asked`: the names the request asked for, null for none. */
  const adopt = useCallback((looks: LibraryLooks, asked: NamesDue | null): void => {
    setThemes((was) => keepSame(was, looks.themes))
    if (looks.stageLayouts.length) setStageLayouts((was) => keepSame(was, looks.stageLayouts))
    if (asked === 'all') setItemNames((was) => keepNames(was, looks.itemNames))
    else if (asked?.size) {
      const ids = [...asked]
      setItemNames((was) => keepNames(was, looks.itemNames, ids))
    }
    // Read, unless a change marked more since it was asked.
    if (asked && namesDue.current === asked) namesDue.current = new Set()
  }, [])
  /*
   * Only the newest request for the looks is adopted; an older answer arriving
   * late is dropped. The names it asked for are still due, so the newer one
   * asked for them too.
   */
  const looksAsked = useRef(0)
  const fetchLooks = useCallback((): Promise<void> => {
    const mine = ++looksAsked.current
    const asked = stage.current ? namesDue.current : null
    const names = asked === 'all' ? true : asked?.size ? [...asked] : false
    return window.autosermon['library:looks']({ names }).then((looks) => {
      if (mine === looksAsked.current) adopt(looks, asked)
    })
  }, [adopt])
  const isStage = isStageOutput(program?.outputs.find((o) => o.id === OUTPUT_ID))
  useEffect(() => {
    stage.current = isStage
    const due = namesDue.current
    if (isStage && (due === 'all' || due.size > 0)) void fetchLooks()
  }, [isStage, fetchLooks])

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
     * The first answers are a snapshot taken when they were asked for, and the
     * library's is the slowest. Whatever the main process pushes while they are
     * on the way is newer than they are, so the snapshot only fills in what
     * nothing has been pushed for. Without this a window opened mid-service
     * painted the slide that was up before it, until the next change.
     */
    let pushedProgram = false
    let pushedTimer = false
    const waited = window.setTimeout(() => setLooksIn(true), LOOKS_WAIT_MS)
    void fetchLooks()
      .catch(() => undefined)
      .finally(() => {
        window.clearTimeout(waited)
        setLooksIn(true)
      })
    void (async () => {
      const [p, t] = await Promise.all([window.autosermon['program:state'](), window.autosermon['timer:state']()])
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
      } else if (e.type === 'language:changed') {
        speak(e)
        setLanguage(e.code)
      } else if (e.type === 'library:changed') {
        namesDue.current = markNames(namesDue.current, e.collections, e.itemIds)
        // A change that names only what this window does not paint with is not fetched for.
        if (looksChanged(e.collections, stage.current)) void fetchLooks()
      }
    })
  }, [fetchLooks])

  const exitButton = (
    <button
      type="button"
      onClick={() => void exitOutput()}
      title={tr('Switch this screen off (Esc)')}
      aria-label={tr('Switch this screen off')}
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

  if (!program || !looksIn) {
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
  // Plugged into the ATEM for its graphics (Settings → Live).
  const feed = OUTPUT_ID && program.switcherFeed?.outputId === OUTPUT_ID ? program.switcherFeed : null

  // The screen's own shape inside the window: all of it, but for a placeholder's window dragged to another shape.
  const { width: screenW, height: screenH } = sizeOf(output)
  const width = Math.min(size.w, (size.h * screenW) / screenH)
  const timed = { seconds: timer?.remaining ?? 0, active: timer?.running ?? false, label: timer?.label ?? undefined }

  return (
    <div
      style={{
        width: '100vw',
        height: '100vh',
        // The letterbox in the screen's own colour too, so a keyed livestream has no black edges.
        background: isAudienceOutput(output) && output?.background ? output.background : '#000',
        display: 'grid',
        placeItems: 'center'
      }}
    >
      {/* A stage screen faces the platform and paints its stage layout; a Live screen, the switcher's picture; every other screen, the program. */}
      <ScreenGuard resetKey={program.contentAt ?? 0}>
      {isStageOutput(output) ? (
        <StageView
          layout={stageLayoutFor(stageLayouts, output)}
          state={program}
          output={output}
          themes={themes}
          width={width}
          timerSeconds={timer?.remaining ?? 0}
          timerActive={timer?.running ?? false}
          timerLabel={timer?.label ?? undefined}
          resolveAsset={resolveAsset}
          itemName={(id) => itemNames.get(id)}
          stageLayouts={stageLayouts}
        />
      ) : output && isLiveOutput(output) ? (
        <LiveOutput
          output={output}
          program={program}
          themes={themes}
          timer={timed}
          resolveAsset={resolveAsset}
          width={width}
          height={(width * screenH) / screenW}
        />
      ) : (
        <ProgramView
          state={program}
          output={output}
          themes={themes}
          width={width}
          timerSeconds={timer?.remaining ?? 0}
          timerActive={timer?.running ?? false}
          timerLabel={timer?.label ?? undefined}
          resolveAsset={resolveAsset}
          // A clip is heard from the one screen the program names; from every screen it was heard two and three times, a beat apart.
          soundAs={OUTPUT_ID}
          onCover={feed ? reportCover : undefined}
          keyHole={feed?.programDevice ? holeOf(feed.programDevice, feed.programDeviceIndex) : null}
        />
      )}
      </ScreenGuard>
      {exitButton}
    </div>
  )
}

/**
 * Keeps a screen alive past a picture it could not draw.
 *
 * Without it, one slide that failed to draw (a layer missing a field it was
 * expected to have) took the whole window down: React unmounts everything on
 * an error nothing catches, and the screen stayed black for the rest of the
 * service, whatever went up next. Now that picture alone is left out, and
 * the next thing put up (a new `resetKey`) is drawn again.
 */
class ScreenGuard extends React.Component<React.PropsWithChildren<{ resetKey: number }>, { failedAt: number | null }> {
  state = { failedAt: null as number | null }

  static getDerivedStateFromError(): { failedAt: number } {
    return { failedAt: -1 }
  }

  componentDidCatch(err: unknown): void {
    this.setState({ failedAt: this.props.resetKey })
    console.error('This screen could not draw what is up:', err)
    // Caught here, so the window's own listeners never hear it: passed on for the error report.
    if (err instanceof Error) void window.autosermon['app:reportError']({ where: 'output', message: `screen could not draw: ${err.name}: ${err.message}`, stack: err.stack }).catch(() => undefined)
  }

  componentDidUpdate(prev: { resetKey: number }): void {
    if (this.state.failedAt !== null && prev.resetKey !== this.props.resetKey && this.state.failedAt !== this.props.resetKey) {
      this.setState({ failedAt: null })
    }
  }

  render(): React.ReactNode {
    return this.state.failedAt === null ? this.props.children : null
  }
}

createRoot(document.getElementById('root') as HTMLElement).render(<Projection />)

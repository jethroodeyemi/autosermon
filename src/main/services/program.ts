/**
 * Program output — the single source of truth for what the audience sees.
 *
 * Every mutation funnels through `publish()`, which pushes the new
 * `ProgramState` to every renderer (operator preview + projection window) and
 * to the network server so browser-based displays stay in lockstep.
 */
import { screen, type BrowserWindow } from 'electron'
import type { ServiceContext, ServiceModule } from '../context'
import type { DisplayInfo, ProgramContent, ProgramState, Transition } from '../../shared/types'
import {
  closeProjectionWindow,
  createProjectionWindow,
  getProjectionWindow,
  listDisplays
} from '../windows'

const DEFAULT_TRANSITION: Transition = { kind: 'fade', duration: 220 }

/** Preview snapshots are only used for thumbnails; keep them small. */
const SNAPSHOT_WIDTH = 640

let ctx: ServiceContext | null = null
let attached: BrowserWindow | null = null

const state: ProgramState = {
  content: null,
  live: false,
  displayId: null,
  blackout: false,
  showTimer: false,
  transition: { ...DEFAULT_TRANSITION }
}

const errorText = (err: unknown): string => (err instanceof Error ? err.message : String(err))

const cloneState = (): ProgramState => ({
  ...state,
  transition: { ...state.transition },
  content: state.content
})

/** Broadcast the current state everywhere. Safe to call as often as we like. */
const publish = (): void => {
  if (!ctx) return
  // showTimer is owned by settings, not by an IPC key; keep it in sync on the fly.
  state.showTimer = ctx.settings().display.timer.show
  const next = cloneState()
  ctx.emit({ type: 'program:state', state: next })
  ctx.services.server?.broadcast('program', next)
}

const displays = (): DisplayInfo[] => {
  try {
    return listDisplays()
  } catch {
    return []
  }
}

/**
 * Pick the display the audience window belongs on. Honours an explicit
 * `displayId`, then the `secondDisplay` preference, then the primary display.
 * Toasts once when a previously chosen display has gone missing.
 */
const resolveDisplay = (): DisplayInfo | null => {
  if (!ctx) return null
  const all = displays()
  if (all.length === 0) return null
  const cfg = ctx.settings().display
  const wanted = state.displayId ?? cfg.displayId
  if (wanted !== null && wanted !== undefined) {
    const found = all.find((d) => d.id === wanted)
    if (found) return found
    ctx.toast('warn', 'The chosen output display is no longer connected — using the primary display.')
  }
  if (cfg.secondDisplay) {
    const secondary = all.find((d) => !d.primary)
    if (secondary) return secondary
  }
  return all.find((d) => d.primary) ?? all[0] ?? null
}

const currentWindow = (): BrowserWindow | null => {
  const win = getProjectionWindow() ?? ctx?.projectionWindow() ?? null
  return win && !win.isDestroyed() ? win : null
}

/** Wire the projection window so a reload or a manual close re-syncs state. */
const attach = (win: BrowserWindow | null): void => {
  if (!win || win.isDestroyed() || win === attached) return
  attached = win
  win.webContents.on('did-finish-load', () => publish())
  win.on('closed', () => {
    if (attached === win) attached = null
    if (state.live) {
      state.live = false
      publish()
    }
  })
}

const openOutput = async (display: DisplayInfo): Promise<void> => {
  const win = await createProjectionWindow(display.id)
  state.displayId = display.id
  attach(win ?? currentWindow())
  publish()
}

const closeOutput = async (): Promise<void> => {
  try {
    await closeProjectionWindow()
  } catch (err) {
    ctx?.toast('warn', `Could not close the output window: ${errorText(err)}`)
  }
  attached = null
}

const setLive = async (live: boolean): Promise<void> => {
  if (!ctx) return
  if (!live) {
    await closeOutput()
    state.live = false
    publish()
    return
  }
  const display = resolveDisplay()
  if (!display) {
    state.live = false
    ctx.toast('error', 'No display is available for audience output.')
    publish()
    return
  }
  try {
    await openOutput(display)
    state.live = true
  } catch (err) {
    state.live = false
    ctx.toast('error', `Could not open the audience output: ${errorText(err)}`)
  }
  publish()
}

/** Move an already-live output onto whatever display currently resolves. */
const relocate = async (): Promise<void> => {
  if (!state.live) {
    publish()
    return
  }
  await closeOutput()
  const display = resolveDisplay()
  if (!display) {
    state.live = false
    ctx?.toast('error', 'No display is available for audience output.')
    publish()
    return
  }
  try {
    await openOutput(display)
  } catch (err) {
    state.live = false
    ctx?.toast('error', `Could not move the audience output: ${errorText(err)}`)
  }
  publish()
}

const onDisplaysChanged = (): void => {
  if (!ctx) return
  const all = displays()
  ctx.emit({ type: 'displays:changed', displays: all })
  if (!state.live) return
  const gone = state.displayId !== null && !all.some((d) => d.id === state.displayId)
  if (!gone) return
  ctx.toast('warn', 'Output display disconnected — moving the audience output to the primary display.')
  state.displayId = null
  // Forget the pinned display so the next start does not chase a dead id.
  void ctx.patchSettings({ display: { displayId: null } }).catch(() => undefined)
  void relocate()
}

const show = (content: ProgramContent): void => {
  /*
   * Refuse before touching what is on screen.
   *
   * This is reachable from the LAN API and from a sync peer as well as the
   * renderer. The assignment used to come first and the type read second, so a
   * malformed payload nulled the live content and then threw — leaving main
   * believing nothing was live while the audience still saw the old slide,
   * until the next unrelated publish blanked it mid-service.
   */
  if (!content || typeof content !== 'object' || typeof content.type !== 'string') {
    throw new Error('That is not something the audience display can show.')
  }

  state.content = content
  if (content.type === 'slide' && content.slide?.transition) {
    state.transition = { ...content.slide.transition }
  }
  publish()
}

const clear = (): void => {
  state.content = null
  state.transition = { ...DEFAULT_TRANSITION }
  publish()
}

const snapshot = async (): Promise<string> => {
  const win = currentWindow()
  if (!win) return ''
  try {
    const image = await win.webContents.capturePage()
    if (image.isEmpty()) return ''
    const size = image.getSize()
    const scaled =
      size.width > SNAPSHOT_WIDTH ? image.resize({ width: SNAPSHOT_WIDTH, quality: 'good' }) : image
    return scaled.toDataURL()
  } catch {
    // A minimised / offscreen window can refuse capture; the caller falls back
    // to rendering the state itself.
    return ''
  }
}

const mod: ServiceModule = {
  name: 'program',

  register(context: ServiceContext): void {
    ctx = context

    const cfg = context.settings().display
    state.displayId = cfg.displayId
    state.showTimer = cfg.timer.show

    context.handle('program:show', async (content) => {
      show(content)
    })

    context.handle('program:clear', async () => {
      clear()
    })

    context.handle('program:setLive', async (live) => {
      await setLive(live)
    })

    context.handle('program:blackout', async (on) => {
      state.blackout = on
      publish()
    })

    context.handle('program:setDisplay', async (displayId) => {
      state.displayId = displayId
      try {
        // Picking a display implies wanting output on it; clearing the pick
        // leaves the `secondDisplay` preference alone so auto-pick still works.
        const patch =
          displayId === null ? { display: { displayId } } : { display: { displayId, secondDisplay: true } }
        await context.patchSettings(patch)
      } catch (err) {
        context.toast('warn', `Could not save the output display: ${errorText(err)}`)
      }
      await relocate()
    })

    context.handle('program:displays', async () => displays())

    context.handle('program:state', async () => cloneState())

    context.handle('program:snapshot', async () => snapshot())

    context.services.program = {
      show,
      clear,
      state: cloneState,
      blackout: (on: boolean) => {
        state.blackout = on
        publish()
      }
    }

    try {
      screen.on('display-added', onDisplaysChanged)
      screen.on('display-removed', onDisplaysChanged)
      screen.on('display-metrics-changed', onDisplaysChanged)
    } catch {
      // `screen` is unavailable until the app is ready; displays simply will not
      // hot-plug in that (test) environment.
    }
  },

  ready(): void {
    if (!ctx) return
    ctx.emit({ type: 'displays:changed', displays: displays() })
    publish()
  },

  async dispose(): Promise<void> {
    try {
      screen.removeListener('display-added', onDisplaysChanged)
      screen.removeListener('display-removed', onDisplaysChanged)
      screen.removeListener('display-metrics-changed', onDisplaysChanged)
    } catch {
      /* nothing to detach */
    }
    attached = null
    try {
      await closeProjectionWindow()
    } catch {
      /* already gone */
    }
    ctx = null
  }
}

export default mod

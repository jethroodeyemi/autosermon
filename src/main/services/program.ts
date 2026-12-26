/**
 * Program output — the single source of truth for what the audience sees.
 *
 * Every mutation funnels through `publish()`, which pushes the new
 * `ProgramState` to every renderer (operator preview + projection window) and
 * to the network server so browser-based displays stay in lockstep.
 */
import { tr } from '../../shared/i18n'
import { screen, type BrowserWindow } from 'electron'
import { claimOf, outranked, type ShowRank } from './screen-rank'
import type { ServiceContext, ServiceModule } from '../context'
import type {
  Background,
  MediaAsset,
  DisplayInfo,
  Message,
  MessageTheme,
  Output,
  OutputRole,
  ProgramContent,
  ProgramMessage,
  ProgramProp,
  ProgramState,
  Prop,
  ScreenTarget,
  Settings,
  Slide,
  SlideCanvas,
  Transition,
  Verse,
  Id,
  Look,
  Macro,
  SlideActionDraft
} from '../../shared/types'
import {
  MAX_LOOKS,
  applyLook,
  coerceLook,
  coerceLooks,
  coerceNoteBoxes,
  coerceVerseBoxes,
  freeLookName,
  lookFromOutputs,
  withScreen,
  withoutScreen
} from '../../shared/looks'
import { verseFormatIn } from '../../shared/scripture-themes'
import { keepReading, oneVerseAtATime, passageOf } from '../../shared/passage'
import { isAudienceOutput, isStageOutput, nextScriptureOf, nextSlideOf, slideBeside } from '../../shared/stage'
import { NOT_CONNECTED, missingFor, monitorsFor, sharing } from '../../shared/monitors'
import { freePart, keptSize, partsOverlap, readSize, readTarget, sameSize, sameTarget, sizeOf, sizeText, targetRect } from '../../shared/sizes'
import {
  coerceProgramMessage,
  expiredMessages,
  isMessageUp,
  missingFields,
  programMessageOf,
  withMessageHidden,
  withMessageShown
} from '../../shared/messages'
import { DEFAULT_OVERLAY_TRANSITION, LAYOUT_SUCCESSORS, THEME_SUCCESSORS, makeId } from '../../shared/defaults'
import { coerceCrop, isMediaFit } from '../../shared/media-fit'
import {
  ALL_LAYERS,
  coerceOutputLayers,
  coerceProgramProp,
  isPropUp,
  soundOutputsOf,
  withPropHidden,
  withPropShown
} from '../../shared/props'
import { syncProPresenter } from './propresenter'
import { runMacro, runSlideActions, type ActionTargets } from './slide-actions'
import { goToNextClock } from './go-to-next'
import { onMainEvent } from '../ipc'
import { newAction } from '../../shared/slide-actions'
import { switcherPress, type SwitcherCall } from '../../shared/switcher-actions'
import { log } from '../log'
import { displayColor } from '@shared/display-colors'
import {
  closeProjectionWindow,
  createProjectionWindow,
  getMainWindow,
  getProjectionWindow,
  identifyDisplays,
  listDisplays,
  projectionOutputIds,
  projectionWindowList
} from '../windows'

const DEFAULT_TRANSITION: Transition = { kind: 'fade', duration: 220 }

/** Preview snapshots are only used for thumbnails; keep them small. */
const SNAPSHOT_WIDTH = 640

let ctx: ServiceContext | null = null
/*
 * Every projection window currently wired for state pushes.
 *
 * A set rather than one window: with three outputs open, closing one must not
 * be read as the operator going off air — that would blank the other two
 * mid-service. Only the last one leaving does that.
 */
const attached = new Set<BrowserWindow>()

/**
 * True while windows are being deliberately closed and reopened.
 *
 * The `closed` handler treats the last window disappearing as the operator
 * going off air. During a rebuild that is exactly wrong, and it left the
 * program marked off air with the projector still painting.
 */
let rebuilding = false

/** Detaches the settings listener on dispose. */
let unsubscribeSettings: (() => void) | null = null
/** And the one that hears the library change, for the Go to next timer. */
let unsubscribeLibrary: (() => void) | null = null

/**
 * The settings publish() reads, as last seen. A change to any other setting
 * (a hotkey, a model, a page's layout) leaves the screens as they are, and
 * every window and phone used to be sent the whole program again for it.
 */
const publishedSettings = (s: Settings): string =>
  JSON.stringify([
    s.display.scriptureLayoutId,
    s.display.notesLayoutId,
    // How verses read on every screen (Settings › Bible & AI).
    s.bible?.general?.verseNumbers,
    s.bible?.general?.showTranslation,
    s.props?.transition,
    s.messages?.transition,
    s.inputs?.video,
    s.integrations?.proPresenter,
    s.integrations?.proPresenterFolder,
    // The screen plugged into the ATEM for its graphics, and the device carrying the ATEM's program.
    s.stream?.switcher,
    s.stream?.atem.graphicsOutputId,
    s.stream?.atem.programDevice,
    s.stream?.atem.programDeviceIndex,
    // The screens as written: one this service changes without publishing (a monitor plugged in) is published as it lands.
    s.display.outputs
  ])
let lastPublished: string | null = null

const state: ProgramState = {
  content: null,
  media: null,
  props: [],
  messages: [],
  videoInput: null,
  audio: null,
  live: false,
  stageLive: false,
  outputs: [],
  displayId: null,
  scriptureLayoutId: null,
  notesLayoutId: null,
  blackout: false,
  transition: { ...DEFAULT_TRANSITION },
  stageMessage: null,
  next: null,
  afterNext: null
}

/** Who a screen is for, read from anywhere. Absent is audience. */
const readRole = (v: unknown): OutputRole => (v === 'stage' || v === 'live' ? v : 'audience')

/** What a Live screen shows, kept only when it is not the program. */
const readLiveSource = (v: unknown): Pick<Output, 'liveSource'> => (typeof v === 'string' && v && v !== 'program' && v.length <= 200 ? { liveSource: v } : {})

/** A surface with nothing configured yet; the operator names it. */
const newOutput = (name: string, displayId: number | null, windowed = false, enabled = true): Output => ({
  id: makeId(),
  name,
  displayId,
  windowed,
  enabled,
  scriptureLayoutId: null,
  notesLayoutId: null,
  themeId: null,
  layers: { ...ALL_LAYERS },
  // Every screen starts facing the congregation; the operator makes one a stage screen.
  role: 'audience',
  stageLayoutId: null,
  background: null
})

/** A screen's own colour, as a colour picker writes one; anything else is none (black). */
export const screenColour = (v: unknown): string | null =>
  typeof v === 'string' && /^#(?:[0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(v.trim()) ? v.trim().toLowerCase() : null

/**
 * One stored output, with every field forced back into shape.
 *
 * Settings are a file on disk an operator can edit, so a half-written or
 * hand-mangled entry must not reach the projection windows. Anything
 * unreadable falls back to the safe value rather than dropping the output,
 * which would silently cost a church a screen.
 */
const readOutput = (raw: unknown, index: number): Output => {
  const o = (raw ?? {}) as Partial<Output>
  const id = typeof o.id === 'string' && o.id ? o.id : makeId()
  const str = (v: unknown, fallback: string): string => (typeof v === 'string' && v ? v : fallback)
  const idOrNull = (v: unknown): string | null => (typeof v === 'string' && v ? v : null)
  const size = keptSize(readSize(o.size))
  const target = o.windowed === true ? null : readTarget(o.target)
  return {
    id,
    name: str(o.name, tr('Screen {number}', { number: index + 1 })),
    displayId: typeof o.displayId === 'number' ? o.displayId : null,
    windowed: o.windowed === true,
    enabled: o.enabled !== false,
    scriptureLayoutId: idOrNull(o.scriptureLayoutId),
    notesLayoutId: idOrNull(o.notesLayoutId),
    // Which of those themes' boxes take the verse and its reference, the note and its label; none set is the boxes named for them.
    ...boxesOf(o),
    themeId: idOrNull(o.themeId),
    // A screen saved before layers existed paints all three, as it always did.
    layers: coerceOutputLayers(o.layers),
    // A screen saved before stage screens existed faces the congregation, as it always did.
    role: readRole(o.role),
    ...readLiveSource(o.liveSource),
    stageLayoutId: idOrNull(o.stageLayoutId),
    background: screenColour(o.background),
    monitor: readMonitor(o.monitor),
    // Its picture's size, and the part of its monitor it uses, each only when it is not the usual (shared/sizes.ts).
    ...(size ? { size } : {}),
    ...(target ? { target } : {})
  }
}

/** A screen's verse and AI note mappings, each only when it maps something (shared/looks.ts). */
const boxesOf = (o: Partial<Output>): Pick<Output, 'scriptureBoxes' | 'notesBoxes'> => {
  const scripture = coerceVerseBoxes(o.scriptureBoxes)
  const notes = coerceNoteBoxes(o.notesBoxes)
  return { ...(scripture ? { scriptureBoxes: scripture } : {}), ...(notes ? { notesBoxes: notes } : {}) }
}

/** A remembered monitor, when it can be read. */
const readMonitor = (raw: unknown): Output['monitor'] => {
  const m = raw as { label?: unknown; width?: unknown; height?: unknown; x?: unknown; y?: unknown } | null | undefined
  if (!m || typeof m.label !== 'string' || typeof m.width !== 'number' || typeof m.height !== 'number') return null
  const out: NonNullable<Output['monitor']> = { label: m.label.slice(0, 200), width: Math.round(m.width), height: Math.round(m.height) }
  if (typeof m.x === 'number' && Number.isFinite(m.x) && typeof m.y === 'number' && Number.isFinite(m.y)) {
    out.x = Math.round(m.x)
    out.y = Math.round(m.y)
  }
  return out
}

/**
 * The slide themes that were a platform screen's look before stage screens
 * were their own kind of screen. They are gone (1 Oct 2026); a screen still
 * wearing one — the Stage and Back screen the sample setup made — was always
 * meant to face the platform, and becomes a stage screen on its next launch.
 */
const STAGE_SCREEN_THEMES = new Set(['theme-stage', 'theme-back-screen'])

/**
 * A screen wearing a theme or a scripture or notes theme that has been
 * retired moves to the one that replaced it (shared/defaults.ts). Scripture
 * and AI notes themes are themes, the layouts they were having become themes
 * with the same ids (shared/scripture-themes.ts). The
 * Livestream theme's green was the screen's all along: it becomes the screen's
 * own colour, unless the screen already has one.
 */
const onCurrentLooks = (o: Output): Output => {
  if (!isAudienceOutput(o)) return o
  const library = ctx?.services.library
  /*
   * Only one the library has let go of. A retired theme the church restyled
   * is kept as its own (retired-builtins.ts), and a screen wearing it keeps
   * wearing it. Own keys only: an id like "constructor" is not in the map.
   */
  const successor = (map: Record<string, string>, id: string | null, stillThere: (id: string) => unknown): string | undefined =>
    id && Object.prototype.hasOwnProperty.call(map, id) && !stillThere(id) ? map[id] : undefined
  const theme = successor(THEME_SUCCESSORS, o.themeId, (id) => library?.getTheme(id))
  const scripture = successor(LAYOUT_SUCCESSORS, o.scriptureLayoutId, (id) => library?.getTheme(id))
  const notes = successor(LAYOUT_SUCCESSORS, o.notesLayoutId, (id) => library?.getTheme(id))
  if (!theme && !scripture && !notes) return o
  return {
    ...o,
    themeId: theme ?? o.themeId,
    scriptureLayoutId: scripture ?? o.scriptureLayoutId,
    notesLayoutId: notes ?? o.notesLayoutId,
    // The Livestream theme's green moves onto the screen only when that theme is what was replaced.
    background: o.background ?? (theme && o.themeId === 'theme-livestream' ? '#00b140' : null)
  }
}

const asStageScreenIfThemed = (o: Output): Output =>
  o.role !== 'stage' && o.themeId && STAGE_SCREEN_THEMES.has(o.themeId)
    ? {
        ...o,
        role: 'stage',
        stageLayoutId: o.stageLayoutId ?? 'stage-current-next',
        themeId: null,
        scriptureLayoutId: null,
        notesLayoutId: null
      }
    : o

/**
 * Writes the outputs back to settings.
 *
 * Per-screen names, themes and layouts are configuration, not session state:
 * an operator who spends a Saturday setting up three screens must find them
 * there on Sunday. Fire-and-forget — a failed write is worth a warning, not a
 * refused edit that would lose what the operator just typed.
 */
let outputWritesInFlight = 0

/* ------------------------------------------------------------------ looks */

/**
 * The saved looks and the live one, made from the screens as they are the
 * first time they are asked for: a church that never opens the looks has
 * one, "Default", which is whatever it set its screens to.
 */
const looksNow = (): { looks: Look[]; liveLookId: Id } => {
  const display = ctx?.settings().display
  const looks = coerceLooks(display?.looks)
  if (looks.length > 0) {
    const live = looks.some((l) => l.id === display?.liveLookId) ? (display?.liveLookId as Id) : looks[0].id
    return { looks, liveLookId: live }
  }
  const first = lookFromOutputs(tr('Default'), ensureOutputs())
  persistLooks([first], first.id)
  return { looks: [first], liveLookId: first.id }
}

const persistLooks = (looks: Look[], liveLookId: Id): void => {
  if (!ctx) return
  void ctx.patchSettings({ display: { looks, liveLookId } }).catch((err) => {
    ctx?.toast('warn', tr('Could not save the looks: {reason}', { reason: errorText(err) }))
  })
}

/** Every audience screen into a saved look; false when there is no such look. */
const applyLookById = (id: Id): boolean => {
  const { looks } = looksNow()
  const look = looks.find((l) => l.id === id)
  if (!look) return false
  const outputs = ensureOutputs()
  const next = applyLook(look, outputs)
  persistLooks(looks, look.id)
  if (next !== outputs) {
    state.outputs = next
    persistOutputs()
    publish()
  }
  return true
}

/**
 * A look kept: a new one added, or one that is there replaced. The live look
 * saved goes onto the screens at once, as editing it in the table should.
 */
const saveLook = (raw: unknown): Look => {
  const coerced = coerceLook(raw)
  if (!coerced) throw new Error(tr('That is not a look the screens can use.'))
  const { looks, liveLookId } = looksNow()
  // Two looks of one name could not be told apart in Output › Looks.
  const look = { ...coerced, name: freeLookName(looks.filter((l) => l.id !== coerced.id), coerced.name) }
  const at = looks.findIndex((l) => l.id === look.id)
  if (at < 0 && looks.length >= MAX_LOOKS) throw new Error(tr('You can save up to {max} looks. Remove one first.', { max: MAX_LOOKS }))
  const next = at < 0 ? [...looks, look] : looks.map((l, i) => (i === at ? look : l))
  persistLooks(next, liveLookId)
  if (look.id === liveLookId) {
    const outputs = ensureOutputs()
    const applied = applyLook(look, outputs)
    if (applied !== outputs) {
      state.outputs = applied
      persistOutputs()
      publish()
    }
  }
  return look
}

/** A look thrown away. The last one stays; the live one gives way to the first left, which goes on the screens. */
const removeLook = (id: Id): Look[] => {
  const { looks, liveLookId } = looksNow()
  if (!looks.some((l) => l.id === id)) throw new Error(tr('That look is no longer saved.'))
  if (looks.length === 1) throw new Error(tr('At least one look is required.'))
  const next = looks.filter((l) => l.id !== id)
  if (id !== liveLookId) {
    persistLooks(next, liveLookId)
    return next
  }
  persistLooks(next, next[0].id)
  const outputs = ensureOutputs()
  const applied = applyLook(next[0], outputs)
  if (applied !== outputs) {
    state.outputs = applied
    persistOutputs()
    publish()
  }
  return next
}

/** A screen's layers or themes changed by hand: the live look changes with it, so the two never disagree. */
const keepLiveLook = (output: Output): void => {
  const { looks, liveLookId } = looksNow()
  const live = looks.find((l) => l.id === liveLookId)
  if (!live) return
  const changed = withScreen(live, output)
  if (changed !== live) persistLooks(looks.map((l) => (l.id === live.id ? changed : l)), liveLookId)
}

/**
 * New screens into every saved look, as they are now, as ProPresenter does.
 * A look made before a screen left it out, and a look switched to left such
 * a screen as the last look had set it: one with Slides off in a look tried
 * out stayed blank after switching back. A look that names the screen
 * already (one put back under its old id) keeps what it says for it.
 */
const joinLooks = (added: readonly Output[]): void => {
  if (!added.length) return
  const { looks, liveLookId } = looksNow()
  const next = looks.map((l) => added.reduce((look, o) => (look.screens[o.id] ? look : withScreen(look, o)), l))
  if (next.some((l, i) => l !== looks[i])) persistLooks(next, liveLookId)
}

const persistOutputs = (): void => {
  if (!ctx) return
  const outputs = state.outputs.map((o) => ({ ...o }))
  outputWritesInFlight += 1
  void ctx
    .patchSettings({ display: { outputs } })
    .catch((err) => {
      ctx?.toast('warn', tr('Could not save the output setup: {reason}', { reason: errorText(err) }))
    })
    .finally(() => {
      outputWritesInFlight -= 1
    })
}

/**
 * The outputs to drive, creating the first one if there are none.
 *
 * An install that has never been configured still has to be able to go live in
 * one click, so the first time output is asked for, whatever the display
 * settings point at becomes output one.
 */
/**
 * Whether the operator's own screen has been settled for this launch.
 *
 * One shot per run: after this the operator is free to switch that screen on
 * for the rest of the session.
 */
let operatorScreenSettled = false

/**
 * Switches off the output sitting on the screen AutoSermon itself is running
 * on.
 *
 * Every monitor becomes an output, which means the operator's own screen does
 * too — and the moment the program went live, a frameless always-on-top window
 * covered the app they were driving it from. Going off is the right default
 * and the right state after every restart: an operator who wants to mirror
 * their own screen switches it on deliberately, and next launch it is out of
 * the way again.
 *
 * Not on a one-monitor machine. There the operator's screen is the only screen
 * there is — usually someone rehearsing on a laptop — and switching it off
 * would leave nothing to send to at all.
 */
const settleOperatorScreen = (): boolean => {
  if (operatorScreenSettled) return false
  const all = displays()
  if (all.length < 2) return false

  const main = getMainWindow()
  if (!main || main.isDestroyed()) return false

  let here: number
  try {
    here = screen.getDisplayMatching(main.getBounds()).id
  } catch {
    return false
  }
  operatorScreenSettled = true

  let changed = false
  for (const o of state.outputs) {
    if (o.windowed || o.displayId !== here || !o.enabled) continue
    o.enabled = false
    closeProjectionWindow(o.id)
    changed = true
  }
  return changed
}

/**
 * The display ids seen at the last reconcile, or null before the first one.
 *
 * Tells a monitor that has just been plugged in from one that was there all
 * along. Only a monitor that has just arrived may take over the output of one
 * that went away: a screen that was merely freed — an output on it turned
 * into a placeholder — must not suddenly carry the foyer's output, and with it
 * a full-screen window over whatever is on that screen.
 */
let knownDisplays: Set<number> | null = null

/** The display the operator's own window is on, or null when that cannot be told. */
const operatorDisplayId = (): number | null => {
  const main = getMainWindow()
  if (!main || main.isDestroyed()) return null
  try {
    return screen.getDisplayMatching(main.getBounds()).id
  } catch {
    return null
  }
}

/**
 * Whether an output can have a window right now.
 *
 * A placeholder always can. An output on a monitor can only while that monitor
 * is connected. An output with no monitor — one whose monitor was unplugged,
 * or one waiting for a free monitor to pick — gets no window at all. It used to
 * open full screen on the primary display, which is nearly always the screen
 * the operator is working on.
 */
const openable = (o: Output, connected: ReadonlySet<number> = new Set(displays().map((d) => d.id))): boolean =>
  o.windowed || (o.displayId !== null && connected.has(o.displayId))

/** Where, and whether, an output shows: when this changes its window is rebuilt. */
const placement = (o: Output): string =>
  `${o.enabled}|${o.windowed}|${o.displayId}|${JSON.stringify(o.windowed ? sizeOf(o) : (o.target ?? null))}`

/** What a screen remembers of the monitor it is on, to know it again under another id. */
const memoryOf = (d: DisplayInfo): NonNullable<Output['monitor']> => ({
  label: d.label,
  width: d.bounds.width,
  height: d.bounds.height,
  x: d.bounds.x,
  y: d.bounds.y
})

/**
 * A screen put on a monitor by hand (Settings, setup, the assistant)
 * remembers that monitor at once. Still remembering the one it left, the next
 * match read the new monitor as a stranger's: the screen was marked not
 * connected and the monitor it left got a screen of its own.
 */
const putOn = (o: Output, displayId: number | null): Output => {
  const d = displayId === null ? undefined : displays().find((x) => x.id === displayId)
  return { ...o, displayId, monitor: d ? memoryOf(d) : o.monitor }
}

/** A screen whose monitor another was put on: it has none, and the part it used there goes with it. */
const offMonitor = (o: Output): Output => ({ ...o, displayId: null, target: null })

const ensureOutputs = (): Output[] => {
  const all = displays()
  let changed = false

  /*
   * Every monitor is an output, whether or not it is being used.
   *
   * A screen the operator can point at is a screen they can theme, preview and
   * send to, so it needs somewhere to keep a name, a look and an on/off — and
   * a display with no output behind it was a dead entry in every list that
   * offered it.
   *
   * A new one arrives switched ON. A screen that is plugged in is a screen the
   * church means to use, and going live is already a deliberate act — nothing
   * appears on it until the operator says so. Two exceptions, both so that a
   * window never lands somewhere nobody asked for one: a monitor plugged in
   * while the program is on air arrives OFF, waiting to be switched on, and so
   * does the output on the operator's own screen when there is another.
   */
  const connected = new Set(all.map((d) => d.id))
  const firstLook = knownDisplays === null
  const arrived = new Set(all.filter((d) => firstLook || !knownDisplays!.has(d.id)).map((d) => d.id))
  // A machine that briefly reports no monitors (a laptop lid, a driver reset)
  // has not lost them: they come back with the same ids, and are not new.
  if (all.length > 0) knownDisplays = connected

  const claimed = new Set<number>()
  /*
   * Outputs pinned to a monitor that is not connected. Either a screen that
   * has genuinely been unplugged, or — far more often across a restart — the
   * same physical screen after Windows handed it a new display id across a
   * reboot, a driver update or a cable swap.
   */
  const missing: Output[] = []
  /*
   * Outputs that want a monitor but have none: "Pick automatically", or an
   * output that lost its monitor to another one being moved onto it.
   */
  const unplaced: Output[] = []
  /*
   * Which monitor each pinned output is on, all matched at once by the
   * monitor it remembers as well as by id (shared/monitors.ts). Among the
   * monitors that are someone's by id or have just arrived: one an output was
   * taken off by choice ("Movable window") is not anyone else's to take.
   */
  const pinned = state.outputs.filter((o) => !o.windowed && o.displayId !== null)
  const pinnedIds = new Set(pinned.map((o) => o.displayId))
  const on = monitorsFor(
    pinned,
    all.filter((d) => arrived.has(d.id) || pinnedIds.has(d.id))
  )
  for (const o of state.outputs) {
    if (o.windowed) continue
    if (o.displayId === null) {
      unplaced.push(o)
      continue
    }
    const at = on.get(o.id) ?? null
    if (at === null) {
      // Its monitor is not here; its id may now name a stranger's, which it does not keep.
      if (connected.has(o.displayId)) {
        o.displayId = NOT_CONNECTED
        changed = true
      }
      missing.push(o)
      continue
    }
    if (at !== o.displayId) {
      o.displayId = at
      changed = true
    }
    claimed.add(at)
  }

  const operator = operatorDisplayId()
  const free = (): DisplayInfo[] => all.filter((d) => !claimed.has(d.id))
  const place = (o: Output, display: DisplayInfo): void => {
    o.displayId = display.id
    claimed.add(display.id)
    // Landing on the operator's own screen, with another to use, is never a
    // reason for a window to cover it: the operator switches it on if they mean it.
    if (all.length > 1 && display.id === operator) o.enabled = false
    changed = true
  }

  /*
   * A monitor that has just arrived takes over an output whose monitor is
   * missing, before a new output is made for it.
   *
   * Without this, a display id that changed between launches left the old
   * output stranded AND created a fresh one for the same screen, so the
   * operator saw "Display 1" twice — once themed and once not — in the output
   * menu and in Settings. Adoption keeps the name and theme they configured
   * on the screen those settings were meant for. Mid-service it is the same
   * screen coming back on a new id after its cable was pulled.
   */
  for (const display of free()) {
    if (!arrived.has(display.id)) continue
    const adopt = missingFor(missing, display)
    if (!adopt) continue
    // The screens that shared its monitor with it come back with it.
    const together = sharing(adopt)
    for (const o of missing.filter((m) => sharing(m) === together)) {
      missing.splice(missing.indexOf(o), 1)
      place(o, display)
    }
  }

  /*
   * Outputs with no monitor take whichever is free, and not the operator's
   * own screen or the primary display while there is another. That is the
   * answer an operator would give to "pick one for me": not the one they are
   * working on.
   */
  const preference = (d: DisplayInfo): number => (d.id === operator ? 2 : 0) + (d.primary ? 1 : 0)
  for (const o of unplaced) {
    const options = free().sort((a, b) => preference(a) - preference(b))
    if (options[0]) {
      place(o, options[0])
    } else if (o.displayId !== null) {
      // Pushed off a monitor another output was moved onto, with nowhere free.
      o.displayId = null
      changed = true
    }
  }

  // Anything still free is a monitor with no output at all.
  for (const display of free()) {
    const first = state.outputs.length === 0
    const onOperatorScreen = all.length > 1 && display.id === operator
    /*
     * A connected monitor can go from claimed to free only one way: the
     * output driving it just became a placeholder ("Movable window", or
     * onboarding's "Not now"). That is a deliberate choice to take the
     * screen off auto-duty, not a fresh connection, so its replacement here
     * waits switched off — otherwise the operator's own "Not now" left a
     * full-screen, always-on-top window over the very screen they just
     * said not to use, and a freed monitor mid-service got a duplicate that
     * went full-screen at the next go-live.
     */
    const freedByChoice = !firstLook && !arrived.has(display.id)
    const enabled = !(anyOn() && !firstLook) && !onOperatorScreen && !freedByChoice
    const output = newOutput(first ? tr('Main screen') : display.label, display.id, false, enabled)
    state.outputs = [...state.outputs, output]
    claimed.add(display.id)
    changed = true
    if (!enabled && anyOn() && !firstLook && !freedByChoice) {
      ctx?.toast('info', tr('{name} connected. Switch it on in Settings → Outputs.', { name: output.name }))
    }
  }

  /*
   * Outputs whose monitor is still missing keep everything they had — name,
   * themes, layers, their place in every look — and wait, shown as
   * disconnected, until that monitor is back. A projector unplugged at home on
   * Saturday is the church's screen again on Sunday morning; only the operator
   * removes one (Settings → Outputs, on its right-click menu).
   */

  // Each screen on a monitor remembers it by name and size, to know it again under another id, and has its picture's size.
  for (const o of state.outputs) {
    if (o.windowed || o.displayId === null) continue
    const display = all.find((d) => d.id === o.displayId)
    if (!display) continue
    const seen = memoryOf(display)
    const m = o.monitor
    if (m?.label !== seen.label || m?.width !== seen.width || m?.height !== seen.height || m?.x !== seen.x || m?.y !== seen.y) {
      o.monitor = seen
      changed = true
    }
    const part = targetRect(o.target, display.size)
    const size = { width: part.w, height: part.h }
    if (!sameSize(sizeOf(o), size)) {
      const kept = keptSize(size)
      if (kept) o.size = kept
      else delete o.size
      changed = true
    }
  }

  // A machine that reports no monitors at all still needs somewhere to go.
  if (state.outputs.length === 0) {
    state.outputs = [newOutput(tr('Main screen'), null)]
    changed = true
  }

  if (settleOperatorScreen()) changed = true

  if (changed) persistOutputs()
  return state.outputs
}

const errorText = (err: unknown): string => (err instanceof Error ? err.message : String(err))

/**
 * Backgrounds the media layer will accept.
 *
 * This crosses the IPC boundary and reaches the LAN API, so it is input. A
 * malformed payload here would be painted full-screen in front of a
 * congregation, which is the worst place in the app to trust a caller.
 */
const readMedia = (raw: unknown): Background | null => {
  if (!raw || typeof raw !== 'object') return null
  const m = raw as Partial<Background>
  const kinds: Array<Background['type']> = ['none', 'solid', 'gradient', 'image', 'video']
  const type = kinds.includes(m.type as Background['type']) ? (m.type as Background['type']) : null
  if (!type) return null
  const media: Background = { type, value: typeof m.value === 'string' ? m.value : '' }
  if (typeof m.assetId === 'string' && m.assetId) media.assetId = m.assetId
  if (isMediaFit(m.fit)) media.fit = m.fit
  // Custom Fit's size and place, coerced: a NaN scale would paint nothing, and a huge one a few giant pixels.
  const crop = coerceCrop(m.crop)
  if (crop) media.crop = crop
  if (typeof m.loop === 'boolean') media.loop = m.loop
  if (typeof m.autoplay === 'boolean') media.autoplay = m.autoplay
  if (typeof m.muted === 'boolean') media.muted = m.muted
  if (typeof m.dim === 'number' && Number.isFinite(m.dim)) media.dim = Math.max(0, Math.min(1, m.dim))
  if (typeof m.volume === 'number' && Number.isFinite(m.volume)) media.volume = Math.max(0, Math.min(1, m.volume))
  return media
}

const cloneState = (): ProgramState => ({
  ...state,
  media: state.media ? { ...state.media } : null,
  props: state.props.map((p) => ({ ...p })),
  messages: state.messages.map((m) => ({ ...m, values: { ...m.values } })),
  outputs: state.outputs.map((o) => ({ ...o, layers: { ...o.layers } })),
  // Mirrors the primary output rather than being a second source of truth.
  displayId: state.outputs[0]?.displayId ?? null,
  transition: { ...state.transition },
  content: state.content
})

/**
 * When each translation was last read in for a next verse, so one that cannot
 * be kept in memory is not read again on every publish.
 */
const warmedAt = new Map<string, number>()
const REWARM_MS = 10_000

/**
 * What comes after what is up, for the stage screens.
 *
 * A slide: the next one of the same item in its playback order; null at the
 * end of the item, and for a slide of no item in this library. A passage: the
 * verse after it in the same translation. A note or a message: nothing.
 *
 * Never waits on a disk read. A translation not yet in memory is read in the
 * background, and the screens are given the next verse when it is.
 */
const nextSlide = (content: ProgramContent | null): ProgramState['next'] => {
  try {
    if (content?.type === 'slide') return nextSlideOf(ctx?.services.library?.getItem(content.itemId), content)
    if (content?.type !== 'scripture') return null
    const bible = ctx?.services.bible
    const verseAfter = bible?.verseAfter
    if (!bible || !verseAfter) return null
    // Undefined from the lookup is "not read in yet", not "none": it is passed through as it is.
    const next = nextScriptureOf(content, verseAfter)
    if (next !== undefined) return next
    const translation = content.translation
    const last = warmedAt.get(translation) ?? 0
    if (bible.warm && Date.now() - last > REWARM_MS) {
      warmedAt.set(translation, Date.now())
      void bible.warm(translation).then((ok) => {
        // Only while that passage is still up: anything since has published already.
        if (ok && state.content === content) publish()
      })
    }
    return null
  } catch {
    return null
  }
}

/**
 * The slide two on from the one up, in the item's playback order (ProgramState.afterNext).
 *
 * A preacher's deck skips a slide now and then: the screens
 * read that slide's pictures in while the one before it is up, so it does not
 * go up with an empty picture while the file is read (17 Dec, 21 replayed
 * services: 4 of 246 deck slides shown).
 */
const slideAfterNext = (content: ProgramContent | null): ProgramState['afterNext'] => {
  try {
    return content?.type === 'slide' ? slideBeside(ctx?.services.library?.getItem(content.itemId), content, 2) : null
  } catch {
    return null
  }
}

/*
 * Publishes held back while one change is made of several; see `batched`.
 *
 * A slide whose actions clear the props and put a background up is one change
 * on the screens. Published step by step, every window and every sync peer saw
 * the screens empty first, then the slide, then the background.
 */
let batching = 0
let publishHeld = false

/** Broadcast the current state everywhere. Safe to call as often as we like. */
/** What makes two backgrounds the same one, playing on: the picture or video, not its fit or dim. */
const mediaKey = (media: Background | null): string => (media ? `${media.type}|${media.assetId ?? ''}|${media.value}` : '')
let lastMediaKey = ''

/** Whether an audience screen's window is open: one is, and its clips are heard from it. */
const audienceOpen = (): boolean => state.outputs.some((o) => isAudienceOutput(o) && getProjectionWindow(o.id) !== null)

const publish = (): void => {
  if (!ctx) return
  if (batching > 0) {
    publishHeld = true
    return
  }
  // These are owned by settings, not by an IPC key; keep them in sync on the fly.
  const display = ctx.settings().display
  state.scriptureLayoutId = display.scriptureLayoutId
  state.notesLayoutId = display.notesLayoutId
  state.verseFormat = verseFormatIn(ctx.settings())
  state.propsTransition = ctx.settings().props?.transition ?? DEFAULT_OVERLAY_TRANSITION
  state.messagesTransition = ctx.settings().messages?.transition ?? DEFAULT_OVERLAY_TRANSITION
  // The video inputs, for every screen to open the one it shows; one removed from Settings comes down.
  state.videoInputs = ctx.settings().inputs?.video ?? []
  // The screen plugged into the ATEM for its graphics, and the device carrying the ATEM's program (Settings › Live).
  const stream = ctx.settings().stream
  const feed = stream?.switcher === 'atem' && stream.atem.graphicsOutputId ? stream.atem : null
  state.switcherFeed = feed
    ? { outputId: feed.graphicsOutputId!, programDevice: feed.programDevice, programDeviceIndex: feed.programDeviceIndex ?? 0 }
    : null
  if (state.videoInput && !state.videoInputs.some((i) => i.id === state.videoInput!.inputId)) state.videoInput = null
  // When this media went up: the same background sent again keeps its time (see ProgramState.mediaAt).
  const media = mediaKey(state.media)
  if (media !== lastMediaKey) {
    lastMediaKey = media
    state.mediaAt = media ? Date.now() : undefined
    // Something else went up: it plays from the start.
    delete state.mediaPausedAt
  }
  // Worked out on every publish rather than only when a slide goes up, so an
  // item edited while it is live gives the stage screens its new next slide
  // with the next change of any kind.
  state.next = nextSlide(state.content)
  state.afterNext = slideAfterNext(state.content)
  // The slide that was going on by itself is no longer up: neither is its wait.
  goToNext.seen(state.content)
  const nextAt = goToNext.nextAt()
  if (nextAt === undefined) delete state.nextAt
  else state.nextAt = nextAt
  // The one screen a clip with its sound on is heard from, layer by layer; worked out again as screens open, close and change.
  state.soundOutputs = soundOutputsOf(state.outputs, (id) => getProjectionWindow(id) !== null)
  // With none open, this computer plays it, so a clip can be tried with the screens off (ProgramState.deskSound).
  state.deskSound = !audienceOpen()
  const next = cloneState()
  ctx.emit({ type: 'program:state', state: next })
  ctx.services.server?.broadcast('program', next)
  // ProPresenter reads what the congregation sees from files on disk.
  syncProPresenter(next, ctx.settings(), ctx.services.account?.gate('proPresenter').allowed ?? true)
}

/** Runs several changes and publishes them once, as one change. */
const batched = <T>(run: () => T): T => {
  batching += 1
  try {
    return run()
  } finally {
    batching -= 1
    if (batching === 0 && publishHeld) {
      publishHeld = false
      publish()
    }
  }
}

const displays = (): DisplayInfo[] => {
  try {
    return listDisplays()
  } catch {
    return []
  }
}

const currentWindow = (): BrowserWindow | null => {
  // What the room is looking at: an audience screen, never a stage or a Live one, whichever opened first.
  for (const output of state.outputs) {
    if (!isAudienceOutput(output)) continue
    const own = getProjectionWindow(output.id)
    if (own) return own
  }
  // No audience screen is open: there is no picture of the room to take.
  return null
}

/** Wire a projection window so a reload or a manual close re-syncs state. */
const attach = (win: BrowserWindow | null, outputId: string): void => {
  if (!win || win.isDestroyed() || attached.has(win)) return
  attached.add(win)
  win.webContents.on('did-finish-load', () => publish())
  win.on('closed', () => {
    attached.delete(win)
    // A clip's sound moves to a screen still open, or to this computer once none is.
    if ((state.soundOutputs && Object.values(state.soundOutputs).includes(outputId)) || state.deskSound !== !audienceOpen()) publish()
    // Off air only once nothing of its kind is left showing, and never mid-rebuild.
    // Closing one of several outputs is an edit to the setup, not the end of
    // the service; closing all of them to move them is not the end either.
    const closed = state.outputs.find((o) => o.id === outputId)
    const stage = isStageOutput(closed)
    if (!(stage ? state.stageLive : state.live) || rebuilding) return
    const sameKindOpen = projectionOutputIds().some((id) => {
      const o = state.outputs.find((x) => x.id === id)
      return o ? isStageOutput(o) === stage : !stage
    })
    if (sameKindOpen) return
    /*
     * Nor is a monitor being unplugged. Its window closes because the screen
     * has gone (windows.ts closes it before this service hears of the change),
     * and a cable pulled and pushed back mid-service must bring the screen
     * back as it was — which it cannot do from off air — while the browser
     * display and the livestream carry on meanwhile.
     */
    if (closed && !closed.windowed && !openable(closed)) return
    // The browser display still shows the audience what is up.
    if (!stage && browserDisplayOn()) return
    if (stage) state.stageLive = false
    else state.live = false
    publish()
  })
}

/** Closes these outputs' windows without the last one closing reading as going off air. */
const closeWindows = (ids: Iterable<string>): void => {
  rebuilding = true
  try {
    for (const id of ids) closeProjectionWindow(id)
  } finally {
    rebuilding = false
  }
}

/**
 * Opens a window for every enabled output that can have one, and closes any
 * that should not be open. Called whenever the set of outputs changes, so
 * adding a screen mid-service does not require going off air.
 */
/** Whether a screen's own kind is switched on: the header's Stage for stage screens, Audience for the rest. */
const kindOn = (o: Output): boolean => (isStageOutput(o) ? state.stageLive : state.live)

/** Either kind on: some screen may be open. */
const anyOn = (): boolean => state.live || state.stageLive

/**
 * The browser display paints the program for the audience (server/index.ts
 * mirrors an audience screen), so with it on, Audience has somewhere to show
 * with no audience screen on this computer: a stage screen here and a
 * television or a stream on the network.
 */
const browserDisplayOn = (): boolean =>
  ctx?.settings().display.web.enabled === true && (ctx.services.account?.gate('webOutput').allowed ?? true)

/** Whether Audience has anywhere to show: an audience screen that can open, or the browser display. */
const audienceHasScreen = (): boolean =>
  state.outputs.some((o) => !isStageOutput(o) && o.enabled && openable(o)) || browserDisplayOn()

const syncOutputs = (): void => {
  const connected = new Set(displays().map((d) => d.id))
  const wanted = ensureOutputs().filter((o) => o.enabled && kindOn(o) && openable(o, connected))
  const wantedIds = new Set(wanted.map((o) => o.id))

  closeWindows(projectionOutputIds().filter((id) => !wantedIds.has(id)))

  for (const output of wanted) {
    if (getProjectionWindow(output.id)) continue
    try {
      const win = createProjectionWindow(output.id, output.displayId, output.windowed, output.name, { target: output.target, size: output.size })
      attach(win, output.id)
    } catch (err) {
      ctx?.toast('error', tr('Could not open "{name}": {reason}', { name: output.name, reason: errorText(err) }))
    }
  }
}

const closeOutput = async (): Promise<void> => {
  try {
    closeProjectionWindow()
  } catch (err) {
    ctx?.toast('warn', tr('Could not close the output window: {reason}', { reason: errorText(err) }))
  }
  attached.clear()
}

/**
 * The screens of one kind on or off: the header's Audience and Stage buttons,
 * as ProPresenter's. Each kind has its own switch, so the platform's stage
 * screen can stay up while the audience screens go off, and the other way
 * round. The program (what is up) is the same for both.
 */
const setLive = async (live: boolean): Promise<void> => setKindLive('audience', live)

const setStageLive = async (on: boolean): Promise<void> => setKindLive('stage', on)

const setKindLive = async (kind: 'audience' | 'stage', on: boolean): Promise<void> => {
  if (!ctx) return
  const stage = kind === 'stage'
  const set = (value: boolean): void => {
    if (stage) state.stageLive = value
    else state.live = value
  }
  const ofKind = (o: Output): boolean => isStageOutput(o) === stage
  if (!on) {
    closeWindows(ensureOutputs().filter(ofKind).map((o) => o.id))
    // A screen of this kind may still be open with no output behind it (a list replaced meanwhile).
    if (!stage && !state.stageLive) await closeOutput()
    set(false)
    publish()
    return
  }
  if (displays().length === 0) {
    set(false)
    ctx.toast('error', tr('No display is available for audience output.'))
    publish()
    return
  }
  const outputs = ensureOutputs().filter(ofKind)
  if (stage) {
    if (outputs.length === 0) {
      set(false)
      ctx.toast('warn', tr('No stage screen. Add one in Settings → Outputs.'))
      publish()
      return
    }
    if (!outputs.some((o) => o.enabled)) {
      set(false)
      ctx.toast('warn', tr('All stage screens are off. Turn one on in Settings → Outputs.'))
      publish()
      return
    }
    if (!outputs.some((o) => o.enabled && openable(o))) {
      set(false)
      ctx.toast('warn', tr('No stage display is connected. Check Settings → Outputs.'))
      publish()
      return
    }
    try {
      set(true)
      syncOutputs()
    } catch (err) {
      set(false)
      ctx.toast('error', tr('Could not open the stage screen: {reason}', { reason: errorText(err) }))
    }
    publish()
    return
  }
  /*
   * An output that is switched off is not an output.
   *
   * syncOutputs() filters to enabled outputs, so with every one disabled it
   * opened nothing while `live` still went true: the On air pill lit, the
   * operator's preview painted the slide from state, and the congregation saw
   * a blank wall with nothing on any screen to say why. The same holds for an
   * output that is on but whose monitor is unplugged. The browser display is
   * a screen too: with it on there is somewhere to show.
   */
  if (!browserDisplayOn()) {
    if (outputs.length === 0) {
      set(false)
      ctx.toast('warn', tr('No audience screen. Add one in Settings → Outputs.'))
      publish()
      return
    }
    if (!outputs.some((o) => o.enabled)) {
      set(false)
      ctx.toast('warn', tr('All audience screens are off. Turn one on in Settings → Outputs.'))
      publish()
      return
    }
    if (!outputs.some((o) => o.enabled && openable(o))) {
      set(false)
      ctx.toast('warn', tr('No audience display is connected. Check Settings → Outputs.'))
      publish()
      return
    }
  }
  try {
    set(true)
    syncOutputs()
  } catch (err) {
    set(false)
    ctx.toast('error', tr('Could not open the audience output: {reason}', { reason: errorText(err) }))
  }
  publish()
}

/**
 * Output on as the app opens (Settings → Outputs), quietly: only when a
 * switched-on screen is a placeholder or on a monitor other than the
 * operator's, and never when going live would also open one over the
 * operator's own monitor. With two or more monitors that one has already
 * been switched off (settleOperatorScreen); on a laptop alone it has not, and
 * a placeholder being on must not cover the only screen there is. A spec
 * turns it on itself (AUTOSERMON_E2E_OUTPUT_ON_LAUNCH) or not at all.
 */
const outputOnLaunch = async (): Promise<void> => {
  if (!ctx || anyOn() || ctx.settings().display.outputOnLaunch === false) return
  if (process.env.AUTOSERMON_E2E === '1' && process.env.AUTOSERMON_E2E_OUTPUT_ON_LAUNCH !== '1') return
  const operator = operatorDisplayId()
  const opening = ensureOutputs().filter((o) => o.enabled && openable(o))
  if (opening.some((o) => !o.windowed && o.displayId === operator)) return
  const away = opening.filter((o) => o.windowed || o.displayId !== operator)
  // Both kinds, as the single Output button opened every screen before they were split.
  if (away.some((o) => !isStageOutput(o))) await setLive(true)
  if (away.some((o) => isStageOutput(o))) await setStageLive(true)
}

/**
 * Re-open the outputs whose window no longer matches their display.
 *
 * It used to close every projection window and rebuild the lot. Two things
 * went wrong with that. Unplugging the foyer television blanked the main
 * projector and the stage screen too, for as long as a window takes to create
 * and a page takes to load — restarting any background video and losing the
 * running transition. And destroying the last window fired the `closed`
 * handler while `live` was still true, which set `live = false`; the windows
 * came back but the flag never did, so every LAN browser display stayed dark
 * while the Electron ones painted.
 *
 * Now only the outputs that have actually lost their window are rebuilt, and
 * the rebuild is marked so the `closed` handler knows it is not the operator
 * going off air.
 */
const relocate = async (): Promise<void> => {
  if (!anyOn()) {
    publish()
    return
  }
  if (displays().length === 0) {
    state.live = false
    state.stageLive = false
    ctx?.toast('error', tr('No display is available for audience output.'))
    publish()
    return
  }
  try {
    syncOutputs()
  } catch (err) {
    state.live = false
    state.stageLive = false
    ctx?.toast('error', tr('Could not move the audience output: {reason}', { reason: errorText(err) }))
  }
  publish()
}

/**
 * A monitor came, went or changed.
 *
 * Unplugging one closes its output's window and nothing else: the output keeps
 * its name, theme and switch, and the other screens do not blink. It used to be
 * moved onto the primary display — the operator's own screen — or, with no
 * theme, deleted outright, leaving its window wherever the system put it with
 * nothing left for Esc to switch off.
 *
 * Plugging one in during a service reopens an output that was waiting for it,
 * the same screen on the same id or a new one; a monitor nobody has used yet
 * arrives switched off (ensureOutputs), so no window appears on it until the
 * operator asks for one.
 */
const onDisplaysChanged = (): void => {
  if (!ctx) return
  const all = displays()
  // The desk is told once, by windows.ts, when it has settled its own windows.

  const connected = new Set(all.map((d) => d.id))
  // The monitors as they were before this change; ensureOutputs() moves it on.
  const previous = knownDisplays ?? connected
  const showing = (o: Output, set: ReadonlySet<number>): boolean => o.enabled && openable(o, set)
  const before = new Map(state.outputs.map((o) => [o.id, { displayId: o.displayId, showing: showing(o, previous) }]))

  // Outputs whose monitor has just gone. windows.ts has usually closed their
  // windows already; this makes sure.
  const lost = state.outputs.filter(
    (o) => !o.windowed && o.enabled && o.displayId !== null && previous.has(o.displayId) && !connected.has(o.displayId)
  )
  closeWindows(lost.map((o) => o.id))

  ensureOutputs()

  if (!anyOn()) {
    publish()
    return
  }

  // An output adopted onto a different monitor needs its window rebuilt there.
  closeWindows(
    state.outputs
      .filter((o) => !o.windowed && before.has(o.id) && before.get(o.id)!.displayId !== o.displayId)
      .map((o) => o.id)
  )
  try {
    syncOutputs()
  } catch (err) {
    ctx.toast('error', tr('Could not open the audience output: {reason}', { reason: errorText(err) }))
  }

  if (lost.length > 0) {
    const names = lost.map((o) => o.name).join(', ')
    ctx.toast(
      'warn',
      lost.length === 1
        ? tr('{names} lost its display. Check the display connection.', { names })
        : tr('{names} lost their displays. Check the display connections.', { names })
    )
  }
  const back = state.outputs.filter((o) => before.get(o.id)?.showing === false && showing(o, connected))
  if (back.length > 0) ctx.toast('info', tr('{names} reconnected.', { names: back.map((o) => o.name).join(', ') }))
  publish()
}

/**
 * Takes down content the app put up by itself, after a while.
 *
 * A verse the preacher read stayed on every screen until something else
 * happened to replace it, which through a quiet stretch of a service meant
 * until the end of it. What an operator puts up by hand stays up — that is
 * them deciding — so only the automatic paths ask for a hold, and the next
 * thing shown, by anyone, replaces the pending clear rather than adding to it.
 */
let holdTimer: ReturnType<typeof setTimeout> | null = null

/**
 * What the screen is currently holding on behalf of the app, if anything.
 *
 * Nothing means an operator's choice, or an empty screen, and either way the
 * next thing shown simply replaces it.
 */
let holding: ShowRank | null = null

/**
 * The last show that went up: counted, and whether the operator asked for it
 * (no rank: a click, a key, the phone remote) or the app did. The reading
 * follower leaves a reading alone once the operator has moved its verse
 * themselves (transcription/reading.ts).
 */
const lastShown = { seq: 0, byOperator: false }

const holdFor = (ms: number | undefined, rank: ShowRank | undefined): void => {
  if (holdTimer) clearTimeout(holdTimer)
  holdTimer = null
  /*
   * The claim is made by having a rank, not by having a timer.
   *
   * These used to be the same decision, and that quietly switched the whole
   * order of precedence off for any church that set "Clear after" to nought —
   * an offered setting, described in Display as "Never cleared. Whatever the
   * app last put up stays on the screens until something replaces it". With
   * no hold there was no claim, so nothing was ever refused: an AI note would
   * overwrite a verse mid-reading and a song slide would too, which is the
   * one thing the ranking below exists to stop.
   *
   * Never clearing means nothing comes down on its own. It does not mean
   * anything may cover a congregation's reading.
   */
  holding = claimOf(rank)
  if (!ms || !Number.isFinite(ms) || ms <= 0) return
  holdTimer = setTimeout(() => {
    holdTimer = null
    holding = null
    clearSlide()
  }, ms)
}

/** Drops the app's claim without touching what is on the screen. */
const releaseHold = (): void => {
  if (holdTimer) clearTimeout(holdTimer)
  holdTimer = null
  holding = null
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null

/**
 * Whether a screen could actually paint this.
 *
 * The envelope used to be the whole test: an object with a string `type` was
 * assigned and pushed to every window. The type says which renderer runs, and
 * each of them then reads the payload with no doubt at all — so a card of the
 * right shape and the wrong contents does not degrade, it takes the output
 * out. `{ type: 'slide' }` with no slide reaches `slide.background` in
 * SlideView and throws inside render; there is no error boundary in the
 * projection window, so React unmounts the tree and that window paints
 * nothing for the rest of the service, including the next slide and the next
 * verse. `{ type: 'note' }` with no note is the same throw one component
 * along. A type nobody knows falls through to the message branch and shows
 * black. The browser display, which reads the same state over the LAN, only
 * goes empty — so the two surfaces do not even fail the same way.
 *
 * This is reachable from the LAN API and from a sync peer as well as the
 * renderer: a machine on the church wi-fi can post it. Refusing keeps what is
 * already on the screens, which is always the better of the two.
 */
export const showable = (content: unknown): content is ProgramContent => {
  if (!isRecord(content) || typeof content.type !== 'string') return false
  if (content.type === 'slide') {
    const slide = content.slide
    // What SlideView dereferences on its first pass, before any layer.
    return isRecord(slide) && isRecord(slide.background) && Array.isArray(slide.layers)
  }
  if (content.type === 'scripture') {
    // A card with no verses is a reference on an empty screen.
    return Array.isArray(content.verses) && content.verses.length > 0
  }
  if (content.type === 'note') {
    const note = content.note
    return isRecord(note) && typeof note.text === 'string' && note.text.trim().length > 0
  }
  if (content.type === 'message') {
    // Spaces are not a message. They light a projector on nothing.
    return typeof content.text === 'string' && content.text.trim().length > 0
  }
  return false
}

/**
 * Puts something on the screens, and says whether it got there.
 *
 * The answer used to be void, so a caller could not tell a refusal from a
 * success. The director believed every one: a scripture card holding at
 * `verse` refused each song slide underneath it, and the director recorded
 * them anyway — its position moved, its own `singingNow` went true on the
 * strength of a slide that never reached a screen, and the renderer then held
 * back both the next verses and the notes for a set that was not on the
 * screens. Forty-five seconds later its idle-clear took down the verse the
 * congregation actually was reading.
 */
/**
 * The scripture on screen, in another version, in place.
 *
 * When the preacher names the version they are reading from (version-named.ts)
 * the verse already up follows it — as a change of words, not a new show: its
 * hold, its claim and its clock stay as they were, so a verse the app put up
 * still comes down when it would have, and one an operator put up still stays.
 */
const retranslate = (translation: string): boolean => {
  const content = state.content
  if (!content || content.type !== 'scripture' || !content.verses.length) return false
  if (content.translation.toLowerCase() === translation.toLowerCase()) return false
  const bible = ctx?.services.bible
  if (!bible) return false
  // An installed version by its own id: a lookup falls back to the default for anything else.
  const target = bible.installed().find((t) => t.id.toLowerCase() === translation.trim().toLowerCase())
  if (!target) return false
  translation = target.id
  let verses: Verse[] = []
  try {
    verses = bible.verses(translation, passageOf(content.verses))
  } catch {
    return false
  }
  // A passage the version numbers differently stays as it is, not half-changed.
  if (verses.length !== content.verses.length) return false
  const next: ProgramContent = { ...content, verses, translation }
  if (bible.isLicensed?.(translation) === true) next.licensed = true
  else delete next.licensed
  state.content = next
  publish()
  return true
}

/** How a show is asked for: see `program:show` for the first four, and `show` for `actions`. */
export interface ShowOptions {
  holdMs?: number
  rank?: ShowRank
  heardAt?: number
  settled?: boolean
  /** The slide is being sent live, so its actions run with it. */
  actions?: boolean
  /**
   * Put up by the app by itself, with no claim on the screens: it cuts, as
   * everything the app puts up by itself does, and an operator's next show
   * still replaces it.
   */
  cut?: boolean
}

const showContent = (content: ProgramContent, opts?: ShowOptions): boolean => {
  /*
   * Refuse before touching what is on screen.
   *
   * The assignment used to come first and the type read second, so a malformed
   * payload nulled the live content and then threw — leaving main believing
   * nothing was live while the audience still saw the old slide, until the
   * next unrelated publish blanked it mid-service.
   */
  if (!showable(content)) {
    throw new Error(tr('That is not something the audience display can show.'))
  }

  /*
   * A licensed translation is shown with its abbreviation on every output —
   * the publisher's licence asks for the attribution, and a layout with the
   * translation name switched off must not drop it. Decided here from the
   * translation store, so no caller can switch it off; a caller may only
   * switch it on, which is how a sync peer's licensed verse keeps its
   * attribution on a computer that does not have the translation itself.
   */
  if (content.type === 'scripture') {
    /*
     * A passage goes up a verse at a time (Settings → Bible → Reading): a
     * range used to go up whole, and twelve verses in one box were too small
     * to read from the back of the room (8 Dec 2026). The passage is kept with
     * it as the reading, and a verse stepped to inside it keeps that too, so
     * the reading is followed on from there (transcription/reading.ts). Here,
     * so every way a passage goes up does the same: Auto live, a card, an
     * arrow, a request from the room, the assistant, the LAN API.
     */
    content = keepReading(oneVerseAtATime(content, ctx?.settings().bible.general.followReading !== false), state.content)
    const licensed = content.licensed === true || ctx?.services.bible?.isLicensed?.(content.translation) === true
    content = { ...content, licensed }
    if (!licensed) delete content.licensed
  }

  /*
   * A lower-ranked automatic show waits rather than interrupts.
   *
   * Refused outright, not queued: by the time the verse comes down, a point
   * written about what was being said thirty seconds ago is no longer what is
   * being said, and putting it up then would be worse than never.
   */
  const rank = opts?.rank
  if (outranked(holding, rank)) return false

  /*
   * When it went up, for scrolling text on the slide. The same slide shown
   * again — a hold renewed, a peer re-applying it — keeps its clock, so a
   * ticker on it does not start over.
   */
  const fresh = !state.content || contentKey(state.content) !== contentKey(content)
  if (fresh) {
    state.contentAt = Date.now()
    // The sound the controls gave the last slide's video is that slide's.
    state.slideSound = null
  }
  state.content = content
  lastShown.seq += 1
  lastShown.byOperator = rank === undefined
  /*
   * Its trip from the room, when the app put it up from something it heard.
   * Anything else — an operator's click, a sync peer — has no such trip, and a
   * figure left over from the verse before would be read as this one's.
   */
  state.shownLagMs = typeof opts?.heardAt === 'number' ? Date.now() - opts.heardAt : null
  state.shownSettled = typeof opts?.settled === 'boolean' ? opts.settled : null
  if (rank !== undefined || opts?.cut === true) {
    /*
     * What the app decides by itself cuts rather than fades.
     *
     * A song slide or a verse the app puts up from what it heard is judged by
     * how soon the congregation can read it after the words were said, and the
     * target is under a second. A 220 ms fade spends a fifth of that before the
     * text is even fully there, on every slide of every song. An operator's own
     * show still gets the transition its slide, or the program, is set to.
     */
    state.transition = { kind: 'none', duration: 0 }
  } else if (content.type === 'slide' && content.slide?.transition) {
    state.transition = { ...content.slide.transition }
  } else {
    // Not whatever the app's last cut left behind.
    state.transition = { ...DEFAULT_TRANSITION }
  }
  holdFor(opts?.holdMs, rank)
  // Sent live, it goes on by itself after its time. The app renewing its hold on the slide that is up is not sending it again.
  if (opts?.actions === true && (fresh || rank === undefined)) goToNext.sent(content)
  publish()
  return true
}

/** Video lengths read from the file, for a slide whose video has no preview yet; null while one is being read. */
const readLengths = new Map<Id, number | null>()

/** A video's length in seconds: the library's or, once it has been read, its file's. */
const videoLength = (id: Id): number | undefined => {
  const known = ctx?.services.media?.get(id)?.duration ?? readLengths.get(id) ?? undefined
  if (known === undefined && !readLengths.has(id)) {
    readLengths.set(id, null)
    void ctx?.services.media
      ?.lengthOf?.(id)
      .then((seconds) => {
        if (!seconds) return
        readLengths.set(id, seconds)
        goToNext.lengthRead()
      })
      .catch(() => undefined)
  }
  return known
}

/** The Go to next timer: the slide sent live here goes on to the next by itself (go-to-next.ts). */
const goToNext = goToNextClock({
  content: () => state.content,
  item: (id) => ctx?.services.library?.getItem(id),
  length: videoLength,
  show: (next) => {
    try {
      show(next, { actions: true })
    } catch (err) {
      log.warn(`program: the next slide could not go up by itself: ${err instanceof Error ? err.message : String(err)}`)
    }
  },
  changed: () => publish()
})

/** True while a slide's actions run, so a slide one of them puts up cannot run its own. */
let runningActions = false

/**
 * Puts something on the screens and, for a slide being sent live, does what
 * the slide says to do as it goes (its actions, see slide-actions.ts).
 *
 * A Clear all or Clear slide runs first, so the slide itself stays; every
 * other action runs after it, in the order the slide lists them. The screens
 * get all of it as one change.
 *
 * Only when asked, with `actions`: by whatever sends a slide live — the
 * operator's window (a click, a hotkey, MIDI, Next), the LAN API and the
 * phone remote, a voice command, the director moving to a slide, a session's
 * trigger. Never for the same content shown again by something that is not
 * sending it: a sync peer mirroring its own desk, where the actions already
 * ran and whose layers arrive with its state; a retranslated verse; the
 * director renewing its hold on the slide that is up. An operator clicking the
 * live slide again does run them again, as ProPresenter does.
 *
 * A show the screens refuse runs nothing.
 */
const show = (content: ProgramContent, opts?: ShowOptions): boolean => {
  const actions = opts?.actions === true && content?.type === 'slide' ? content.slide?.actions : undefined
  if (!actions?.length || runningActions || !showable(content)) return showContent(content, opts)
  if (outranked(holding, opts?.rank)) return false
  // The app showing the slide that is already up is a hold renewed, not the slide going live again.
  if (opts?.rank !== undefined && state.content && contentKey(state.content) === contentKey(content)) {
    return showContent(content, opts)
  }
  const targets = actionTargets()
  return batched(() => {
    runningActions = true
    try {
      runSlideActions('before', actions, targets)
      const shown = showContent(content, opts)
      if (shown) runSlideActions('after', actions, targets)
      return shown
    } finally {
      runningActions = false
    }
  })
}

/** What a slide's actions reach: the layers here, and the library, media, timer and screens they name. */
const actionTargets = (): ActionTargets => ({
  clearAll,
  clearSlide,
  clearMedia,
  clearProps,
  clearMessages,
  clearVideoInput,
  clearAudio,
  showMedia,
  showProp,
  hideProp,
  showMessage,
  hideMessage,
  setStageMessage,
  setStageLayout,
  asset: (id) => ctx?.services.media?.get(id),
  prop: (id) => ctx?.services.library?.getProp(id),
  message: (id) => ctx?.services.library?.getMessage(id),
  messageTheme: (message) => ctx?.services.library?.messageThemeFor(message),
  output: (id) => state.outputs.some((o) => o.id === id),
  stageLayout: (() => {
    const library = ctx?.services.library
    return library?.getStageLayout ? (id: string) => Boolean(library.getStageLayout(id)) : undefined
  })(),
  timer: ctx?.services.timer,
  timers: ctx?.services.timers,
  applyLook: applyLookById,
  macro: (id) => ctx?.services.library?.getMacro(id),
  videoInput: (id) => (ctx?.settings().inputs?.video ?? []).some((input) => input.id === id),
  showVideoInput,
  playAudio: (asset) => playAudio(asset.id),
  capture: runCapture,
  switcher: runSwitcher,
  log: (message) => log.info(`program: ${message}`)
})

/** An action's call to another part of the app that went wrong: logged, and said once, since the operator asked for it. */
const actionFailed = (what: string) => (err: unknown): void => {
  const why = err instanceof Error ? err.message : String(err)
  log.warn(`program: ${what} from an action failed: ${why}`)
  ctx?.toast('warn', `${what}. ${why}`)
}

/** A Capture action: the stream or the recording, started and ended as the Live page's own buttons do. */
const runCapture = (target: 'stream' | 'recording', op: 'start' | 'stop'): void => {
  if (!ctx) return
  // The recorder says itself what it could not start.
  if (target === 'recording') void ctx.invoke(op === 'start' ? 'recorder:start' : 'recorder:stop').catch((err: unknown) => ctx?.toast('warn', err instanceof Error ? err.message : String(err)))
  else void ctx.invoke(op === 'start' ? 'stream:start' : 'stream:stop').catch(actionFailed(op === 'start' ? tr('Could not start the stream') : tr('Could not end the stream')))
}

/** The presses still being made: an ATEM answers each, and a macro's reach it in their order. */
let pressing: Promise<void> = Promise.resolve()

/**
 * A Switcher action, on the Live page's switcher as its own keys work it.
 * False when it cannot be done now: a source or a key the switcher does not
 * have, no ATEM connected, or no such macro on it.
 */
const runSwitcher = (call: SwitcherCall): boolean => {
  const switcher = ctx?.services.stream?.state().switcher
  const press = switcher ? switcherPress(call, switcher) : null
  if (!ctx || press === null) return false
  const { invoke } = ctx
  if (press !== 'done') pressing = pressing.then(() => invoke('stream:command', press)).then(() => undefined, actionFailed(tr('Could not work the switcher')))
  return true
}

/**
 * Runs a macro's actions as one change to the screens. A slide one of them
 * puts up cannot run its own: there is no Show slide action, and the guard is
 * the one a slide's actions use.
 */
const triggerMacro = (id: unknown): number => {
  const macro = typeof id === 'string' && id ? ctx?.services.library?.getMacro(id) : undefined
  if (!macro) throw new Error(tr('That macro is no longer in the library.'))
  return runAsMacro(macro)
}

/** Does one action, as a macro holding only that one would: a timer's (AppTimer.cues). `by` names it in the log. */
const runAction = (action: SlideActionDraft, by: string): number => runAsMacro({ id: `action:${by}`, name: by, actions: [newAction(action)] })

const runAsMacro = (macro: Pick<Macro, 'id' | 'name' | 'actions'>): number => {
  const targets = actionTargets()
  return batched(() => {
    const was = runningActions
    runningActions = true
    try {
      return runMacro(macro, targets)
    } finally {
      runningActions = was
    }
  })
}

/** Whether this launch's Trigger on Startup macros have run: once per launch, however often a window reloads. */
let startupRan = false

/** The macros marked Trigger on Startup, in the library's order, once per launch. Says how many ran. */
const runStartupMacros = (): number => {
  if (startupRan || !ctx) return 0
  startupRan = true
  let ran = 0
  for (const macro of ctx.services.library?.macros() ?? []) {
    if (!macro.startup) continue
    try {
      triggerMacro(macro.id)
      ran += 1
    } catch (err) {
      log.warn(`program: startup macro “${macro.name}” failed`, err)
    }
  }
  if (ran > 0) log.info(`program: ran ${ran} startup macro(s)`)
  return ran
}

/** What a slide-layer show is, for telling a new one from the same one again. */
const contentKey = (c: ProgramContent): string => {
  switch (c.type) {
    case 'slide':
      return `slide:${c.itemId}:${c.slideIndex}:${c.slide?.id ?? ''}`
    case 'scripture':
      return `scripture:${c.ref}:${c.translation}`
    case 'note':
      return `note:${c.note?.id ?? ''}`
    default:
      return `message:${c.text}`
  }
}

/**
 * The slide and the media beneath it, leaving the props.
 *
 * This is the cross-service clear, and what calls it is the app acting by
 * itself — a voice command, a request from the room. Nothing automatic takes a
 * prop down: an announcements ticker the operator put up stays up until the
 * operator takes it down.
 */
const clear = (): void => {
  releaseHold()
  state.transition = clearing()
  state.content = null
  state.media = null
  publish()
}

/**
 * Everything: the slide, the media and the props.
 *
 * What the Clear button, F1 (Clear All), the LAN API, the phone remote and a sync
 * peer all mean. Each layer is still reachable on its own below.
 */
const clearAll = (): void => {
  releaseHold()
  state.transition = clearing()
  state.content = null
  state.media = null
  state.props = []
  state.messages = []
  state.videoInput = null
  state.audio = null
  settleDismissals()
  publish()
}

/* ------------------------------------------------------------- props */

/** Puts a prop up above the others; one already up keeps its place and its clock. */
const showProp = (prop: Prop): void => {
  state.props = withPropShown(state.props, prop, Date.now())
  publish()
}

const hideProp = (id: string): void => {
  if (!isPropUp(state.props, id)) return
  state.props = withPropHidden(state.props, id)
  publish()
}

/** Takes every prop down, leaving the slide and the media. */
const clearProps = (): void => {
  if (state.props.length === 0) return
  state.props = []
  publish()
}

/** A saved edit reaches the screens when the prop is up; otherwise nothing changes. */
const refreshProp = (prop: Prop): void => {
  if (!isPropUp(state.props, prop.id)) return
  state.props = withPropShown(state.props, prop, Date.now())
  publish()
}

/**
 * The whole layer from another desk.
 *
 * Each entry is checked the way `showable` checks a slide: a sync peer is on
 * the church wi-fi, and an entry no screen can paint is dropped rather than
 * handed to every projector.
 */
const setProps = (raw: unknown): void => {
  const list = Array.isArray(raw) ? raw.map(coerceProgramProp).filter((p): p is ProgramProp => p !== null) : []
  // One entry per prop; a list naming one twice keeps its later place.
  state.props = list.filter((p, i) => !list.slice(i + 1).some((later) => later.id === p.id))
  publish()
}

/* ------------------------------------------------------ stage screens */

/** The longest stage message kept; a page of text is not a message. */
const STAGE_MESSAGE_MAX = 500

/**
 * The stage message: shown with words, taken down with null or nothing.
 *
 * Reachable from the renderer, a slide action, the LAN and a sync peer, so the
 * words are read rather than trusted.
 */
const setStageMessage = (text: unknown): void => {
  const words = typeof text === 'string' ? text.trim().slice(0, STAGE_MESSAGE_MAX) : ''
  if (!words && !state.stageMessage) return
  state.stageMessage = words ? { text: words, at: Date.now() } : null
  publish()
}

/**
 * Switches a stage screen to a layout, or every stage screen with null.
 *
 * Configuration like any output edit, so it is saved: the layout a screen was
 * left on is the one it comes back with.
 */
const setStageLayout = (outputId: unknown, layoutId: unknown): void => {
  if (typeof layoutId !== 'string' || !layoutId) return
  const target = typeof outputId === 'string' && outputId ? outputId : null
  let changed = false
  state.outputs = state.outputs.map((o) => {
    const hit = target ? o.id === target : o.role === 'stage'
    if (!hit || o.stageLayoutId === layoutId) return o
    changed = true
    return { ...o, stageLayoutId: layoutId }
  })
  if (!changed) return
  persistOutputs()
  publish()
}

/* ----------------------------------------------------------- messages */

/*
 * One timer, for whichever message comes down next.
 *
 * "After N seconds" is the operator's decision made when the message was set
 * up, so it is the one thing that takes a message down without being asked
 * at the time. Kept in main rather than in a window, so it fires with every
 * window closed and on every screen at once.
 */
let dismissTimer: ReturnType<typeof setTimeout> | null = null

const settleDismissals = (): void => {
  if (dismissTimer) clearTimeout(dismissTimer)
  dismissTimer = null
  const next = state.messages.reduce<number | null>(
    (soonest, m) => (m.until !== null && (soonest === null || m.until < soonest) ? m.until : soonest),
    null
  )
  if (next === null) return
  dismissTimer = setTimeout(() => {
    dismissTimer = null
    const due = new Set(expiredMessages(state.messages, Date.now()))
    if (due.size > 0) {
      state.messages = state.messages.filter((m) => !due.has(m.id))
      publish()
    }
    settleDismissals()
    // setTimeout overflows past about 24 days; a stamp from a peer can say anything.
  }, Math.min(0x7fffffff, Math.max(0, next - Date.now())))
  dismissTimer.unref?.()
}

const showMessage = (message: Message, theme: MessageTheme, values: Record<string, string>): void => {
  state.messages = withMessageShown(state.messages, programMessageOf(message, theme, values, Date.now()))
  settleDismissals()
  publish()
}

const hideMessage = (id: string): void => {
  if (!isMessageUp(state.messages, id)) return
  state.messages = withMessageHidden(state.messages, id)
  settleDismissals()
  publish()
}

/** Takes every message down, leaving everything beneath. */
const clearMessages = (): void => {
  if (state.messages.length === 0) return
  state.messages = []
  settleDismissals()
  publish()
}

/**
 * A saved message, or a saved theme, reaching a message that is up: new words
 * and look, the same place, the same clock, the same time left.
 */
const refreshMessage = (message: Message, theme: MessageTheme): void => {
  const current = state.messages.find((m) => m.id === message.id)
  if (!current) return
  const fresh = programMessageOf(message, theme, current.values, current.at)
  state.messages = state.messages.map((m) => (m.id === message.id ? { ...fresh, until: current.until } : m))
  publish()
}

/** The whole layer from another desk, checked the way `setProps` checks props. */
const setMessages = (raw: unknown): void => {
  const list = Array.isArray(raw)
    ? raw.map(coerceProgramMessage).filter((m): m is ProgramMessage => m !== null)
    : []
  state.messages = list.filter((m, i) => !list.slice(i + 1).some((later) => later.id === m.id))
  settleDismissals()
  publish()
}

/*
 * How the slide layer goes.
 *
 * Whether a verse or an AI note fades on a given screen is that screen's
 * output theme's to decide ("Fade when content changes"), in ProgramView. The
 * program only says how a change arrives: faded for what an operator puts up,
 * cut for what the app puts up by itself (see show). A program-wide "Fade
 * scripture transition" switch used to decide this for every screen at once,
 * beside the theme's switch, which decided nothing on any of them.
 */
const clearing = (): Transition => ({ ...DEFAULT_TRANSITION })

/** Puts a background on the media layer, under whatever slide is up. */
const showMedia = (raw: unknown): void => {
  const media = readMedia(raw)
  if (raw !== null && !media) {
    throw new Error(tr('That is not something the media layer can show.'))
  }
  // A clip sent without a sound of its own (the dock, a slide's media action) has the one the controls were last set to.
  if (media?.type === 'video' && media.muted === undefined) {
    const kept = ctx?.settings().display.mediaSound
    media.muted = kept?.muted ?? true
    if (media.volume === undefined && typeof kept?.volume === 'number') media.volume = kept.volume
  }
  state.media = media
  publish()
}

/** What the media controls set the sound to, kept for the next clip. */
const keepMediaSound = (sound: { muted: boolean; volume: number }): void => {
  const kept = ctx?.settings().display.mediaSound
  if (!ctx || (kept?.muted === sound.muted && kept?.volume === sound.volume)) return
  void ctx.patchSettings({ display: { mediaSound: sound } }).catch((err) => log.warn('program: the media sound was not kept', err))
}

/** The media commands still being carried out, one after another. */
let transports: Promise<void> = Promise.resolve()

/**
 * The media controls beside the program: the video on the media layer
 * played, paused, sought, looped or given its sound, on every screen at
 * once. Where it is comes from when it went up (`mediaAt`) and where it was
 * paused (`mediaPausedAt`); a seek moves `mediaAt`, which every screen
 * follows.
 */
const mediaTransport = async (raw: unknown): Promise<void> => {
  if (!raw || typeof raw !== 'object') return
  const cmd = raw as { action?: unknown; seconds?: unknown; on?: unknown; level?: unknown }
  /*
   * Play starts a clip that has run to its end again, which takes its length.
   * The library has it once the clip's preview is made; until then it is read
   * from the file, so a hotkey, the LAN API or the assistant starts it again
   * as the desk's own button does.
   */
  const asked = state.media
  const resumes = cmd.action === 'play' || (cmd.action === 'toggle' && typeof state.mediaPausedAt === 'number')
  const fileLength =
    asked?.type === 'video' && asked.loop === false && asked.assetId && resumes && !ctx?.services.media?.get(asked.assetId)?.duration
      ? ((await ctx?.services.media?.lengthOf?.(asked.assetId)) ?? undefined)
      : undefined
  // As it is now: something else may have gone up while the file was read.
  const media = state.media
  if (!media || media.type !== 'video') {
    slideTransport(cmd)
    return
  }
  const now = Date.now()
  const length = media.assetId
    ? (ctx?.services.media?.get(media.assetId)?.duration ?? (media.assetId === asked?.assetId ? fileLength : undefined))
    : undefined
  const loop = media.loop !== false
  /** Where the video is now, in seconds. */
  const at = (): number => {
    if (typeof state.mediaPausedAt === 'number') return state.mediaPausedAt
    const elapsed = Math.max(0, (now - (state.mediaAt ?? now)) / 1000)
    if (!length) return elapsed
    return loop ? elapsed % length : Math.min(elapsed, length)
  }
  const clamp = (s: number): number => Math.max(0, length ? Math.min(s, Math.max(0, length - 0.05)) : s)
  const goTo = (s: number): void => {
    const to = clamp(s)
    if (typeof state.mediaPausedAt === 'number') state.mediaPausedAt = to
    else state.mediaAt = now - to * 1000
  }
  const play = (): void => {
    if (typeof state.mediaPausedAt === 'number') {
      state.mediaAt = now - state.mediaPausedAt * 1000
      delete state.mediaPausedAt
      // Played to its end and not looping: Play starts it again.
      if (!loop && length && at() >= length - 0.1) state.mediaAt = now
    } else if (!loop && length && at() >= length - 0.1) state.mediaAt = now
  }
  const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)
  switch (cmd.action) {
    case 'play':
      play()
      break
    case 'pause':
      if (typeof state.mediaPausedAt !== 'number') state.mediaPausedAt = at()
      break
    case 'toggle':
      if (typeof state.mediaPausedAt === 'number') play()
      else state.mediaPausedAt = at()
      break
    case 'restart':
      if (typeof state.mediaPausedAt === 'number') delete state.mediaPausedAt
      state.mediaAt = now
      break
    case 'seek': {
      const s = num(cmd.seconds)
      if (s === null) return
      goTo(s)
      break
    }
    case 'skip': {
      const s = num(cmd.seconds)
      if (s === null) return
      goTo(at() + s)
      break
    }
    case 'loop':
      if (typeof cmd.on !== 'boolean') return
      state.media = { ...media, loop: cmd.on }
      break
    case 'sound':
      if (typeof cmd.on !== 'boolean') return
      state.media = { ...media, muted: !cmd.on }
      keepMediaSound({ muted: !cmd.on, volume: media.volume ?? 1 })
      break
    case 'volume': {
      const v = num(cmd.level)
      if (v === null) return
      state.media = { ...media, volume: Math.max(0, Math.min(1, v)) }
      keepMediaSound({ muted: media.muted !== false, volume: state.media.volume ?? 1 })
      break
    }
    default:
      return
  }
  publish()
}

/** The first video on a slide: a video layer above all, else a video background. */
export const slideVideoOf = (slide: Slide | undefined): { muted: boolean; volume?: number } | null => {
  if (!slide) return null
  const layer = slide.layers.find((l) => l.kind === 'video' && l.visible !== false)
  if (layer && layer.kind === 'video') return { muted: layer.muted !== false }
  if (slide.background?.type === 'video') return { muted: slide.background.muted !== false, volume: slide.background.volume }
  return null
}

/**
 * With no clip on the media layer, the controls' Sound and Volume are the
 * slide's video's, on every screen, until the slide changes. The rest
 * (play, seek) belong to the media layer's clock, which a slide's video has
 * not got.
 */
const slideTransport = (cmd: { action?: unknown; on?: unknown; level?: unknown }): void => {
  const content = state.content
  const own = slideVideoOf(content?.type === 'slide' ? content.slide : undefined)
  if (!own) return
  const now = state.slideSound ?? { muted: own.muted, volume: own.volume ?? 1 }
  if (cmd.action === 'sound' && typeof cmd.on === 'boolean') {
    state.slideSound = { ...now, muted: !cmd.on }
  } else if (cmd.action === 'volume' && typeof cmd.level === 'number' && Number.isFinite(cmd.level)) {
    state.slideSound = { ...now, volume: Math.max(0, Math.min(1, cmd.level)) }
  } else {
    return
  }
  publish()
}

/** Takes the media layer down and leaves the slide where it is. */
const clearMedia = (): void => {
  state.media = null
  publish()
}

/* ------------------------------------------------------- video input */

/** A video input on the layer beneath the media; the same one again keeps its time. */
const showVideoInput = (inputId: unknown): void => {
  const input = typeof inputId === 'string' ? (ctx?.settings().inputs?.video ?? []).find((i) => i.id === inputId) : undefined
  if (!input) throw new Error(tr('That video input is not in Settings → Inputs.'))
  if (state.videoInput?.inputId !== input.id) state.videoInput = { inputId: input.id, at: Date.now() }
  publish()
}

const clearVideoInput = (): void => {
  if (!state.videoInput) return
  state.videoInput = null
  publish()
}

/* ------------------------------------------------------------ audio */

const audioAsset = (id: unknown): MediaAsset | undefined => {
  const asset = typeof id === 'string' ? ctx?.services.media?.get(id) : undefined
  return asset?.kind === 'audio' ? asset : undefined
}

/** Plays a track on the audio layer, from the start; `queue` is the order Next and Previous follow. */
const playAudio = (assetId: unknown, queue?: unknown): void => {
  const asset = audioAsset(assetId)
  if (!asset) throw new Error(tr('That is not an audio file in the media library.'))
  const order = (Array.isArray(queue) ? queue : []).filter((id): id is string => typeof id === 'string' && !!audioAsset(id))
  state.audio = {
    assetId: asset.id,
    queue: order.includes(asset.id) ? order : [asset.id],
    startedAt: Date.now(),
    volume: state.audio?.volume ?? 1,
    repeat: state.audio?.repeat ?? false
  }
  publish()
}

/**
 * The Audio tab's controls on the track that is up: play, pause, seek,
 * volume, repeat, and Next and Previous through its queue. `ended` is the
 * player saying the track ran out: the next one plays, or it stops at the end
 * of the queue unless Repeat is on.
 */
const audioTransport = (raw: unknown): void => {
  const audio = state.audio
  if (!audio || !raw || typeof raw !== 'object') return
  const cmd = raw as { action?: unknown; seconds?: unknown; level?: unknown; on?: unknown }
  const now = Date.now()
  const at = audio.pausedAt ?? Math.max(0, (now - audio.startedAt) / 1000)
  const step = (by: 1 | -1, wrap: boolean): void => {
    // A track deleted since the queue was made is passed over.
    const queue = audio.queue.filter((id) => id === audio.assetId || audioAsset(id))
    const i = queue.indexOf(audio.assetId)
    let next = i + by
    if (next < 0 || next >= queue.length) {
      if (!wrap) {
        // Off the end: it stops. Off the start: this track again.
        state.audio = by > 0 ? null : { ...audio, queue, startedAt: now, pausedAt: undefined }
        return
      }
      next = (next + queue.length) % queue.length
    }
    state.audio = { ...audio, queue, assetId: queue[next]!, startedAt: now, pausedAt: undefined }
  }
  switch (cmd.action) {
    case 'play':
      if (audio.pausedAt !== undefined) state.audio = { ...audio, startedAt: now - audio.pausedAt * 1000, pausedAt: undefined }
      break
    case 'pause':
      if (audio.pausedAt === undefined) state.audio = { ...audio, pausedAt: at }
      break
    case 'seek': {
      const seconds = Math.max(0, Number(cmd.seconds) || 0)
      state.audio = audio.pausedAt !== undefined ? { ...audio, pausedAt: seconds } : { ...audio, startedAt: now - seconds * 1000 }
      break
    }
    case 'volume':
      state.audio = { ...audio, volume: Math.max(0, Math.min(1, Number(cmd.level) || 0)) }
      break
    case 'repeat':
      state.audio = { ...audio, repeat: cmd.on === true }
      break
    case 'next':
      step(1, true)
      break
    case 'previous':
      // Into the track, Previous starts it again; at its start, it is the one before.
      if (at > 3) state.audio = { ...audio, startedAt: now, pausedAt: undefined }
      else step(-1, true)
      break
    case 'ended':
      step(1, audio.repeat)
      break
    default:
      return
  }
  publish()
}

const clearAudio = (): void => {
  if (!state.audio) return
  state.audio = null
  publish()
}

/**
 * Takes the slide down and leaves the media layer up.
 *
 * The transition resets with it, the same way clear() does: the next slide
 * should arrive the way a first slide arrives, not inheriting the animation
 * of the one that was just removed.
 */
const clearSlide = (): void => {
  if (holdTimer) releaseHold()
  state.transition = clearing()
  state.content = null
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
    state.scriptureLayoutId = cfg.scriptureLayoutId
    state.notesLayoutId = cfg.notesLayoutId
    state.verseFormat = verseFormatIn(context.settings())

    /*
     * Settings that the audience sees have to reach it when they are changed,
     * not when something else next happens to publish.
     *
     * The default layouts are owned by settings and mirrored onto
     * ProgramState. Without this the operator picks another and the projector
     * goes on as before until the next slide change — which reads as the menu
     * being broken, because for that congregation it is.
     */
    lastPublished = publishedSettings(context.settings())
    // The time of the slide that is up, its presentation's, or what comes next may have changed while it waits.
    unsubscribeLibrary?.()
    unsubscribeLibrary = onMainEvent((event) => {
      if (event.type === 'library:changed') goToNext.refresh()
    })
    unsubscribeSettings = context.onSettingsChanged((next) => {
      /*
       * Adopt outputs that arrived from outside.
       *
       * Settings were read once at register(), so importing a settings file or
       * pressing Restore defaults changed display.outputs on disk while the
       * running state kept the old list — and then persisted it back over the
       * top, silently discarding what was imported. A change that did not come
       * from this service is adopted and the windows re-synced.
       */
      let adopted = false
      const incoming = Array.isArray(next.display.outputs) ? next.display.outputs : []
      const mine = JSON.stringify(state.outputs)
      /*
       * An empty list is "not written yet", not "delete my screens".
       *
       * persistOutputs() is asynchronous, so between creating the outputs and
       * the patch landing there is a window in which settings still say there
       * are none. Any unrelated settings change in that window used to be
       * adopted — wiping every screen the app had just worked out it had. A
       * genuine import of no outputs is handled anyway: ensureOutputs() puts
       * the monitors straight back.
       */
      if (
        /*
         * ...and only while this service has nothing of its own still being
         * written. patchSettings is asynchronous, so an unrelated change that
         * lands mid-flight carries the outputs as they were BEFORE ours —
         * older than what is in memory, not newer. Adopting that undid the
         * edit in progress, which is how a stale screen that reconciliation
         * had just removed reappeared a moment later.
         */
        outputWritesInFlight === 0 &&
        incoming.length > 0 &&
        JSON.stringify(incoming) !== mine &&
        JSON.stringify(incoming.map(readOutput)) !== mine
      ) {
        state.outputs = incoming.map(readOutput)
        // An imported list is reconciled the way a launch is: it can name
        // monitors this machine does not have, or claim one twice, and its
        // screens should land on the monitors that are here.
        knownDisplays = null
        ensureOutputs()
        if (anyOn()) syncOutputs()
        adopted = true
      }

      /*
       * The browser display turned off while it was the only audience screen:
       * Audience is off with it. A screen whose monitor is unplugged still
       * counts (it comes back as it was), so this asks only for a switched-on one.
       */
      const stranded = state.live && !browserDisplayOn() && !state.outputs.some((o) => !isStageOutput(o) && o.enabled)
      if (stranded) state.live = false
      const seen = publishedSettings(next)
      if (!adopted && !stranded && seen === lastPublished) return
      lastPublished = seen
      publish()
    })
    // Screens configured on a previous run come back before anything is shown.
    const stored = Array.isArray(cfg.outputs) ? cfg.outputs.map(readOutput) : []
    state.outputs = stored.map((o) => onCurrentLooks(asStageScreenIfThemed({ ...o })))
    // Written back at once: the settings watcher adopts what is on disk, and
    // would otherwise restore what was there on the first change it sees.
    if (stored.some((o, i) => JSON.stringify(o) !== JSON.stringify(state.outputs[i]))) {
      persistOutputs()
    }

    /*
     * Know the screens before anything asks — and after the stored ones are
     * loaded, or this would be overwritten by them.
     *
     * Outputs used to be created lazily, on the first call that happened to
     * need one, so a renderer reading program:state early was told there were
     * none and drew an empty list of screens on a machine with two.
     */
    ensureOutputs()

    /*
     * The operator's window sending something live: a click, a hotkey, MIDI,
     * Next, the editor's Go live. A slide's actions run with it unless the
     * caller says `actions: false`.
     */
    context.handle('program:show', async (content, opts) => {
      show(content, { ...opts, actions: opts?.actions !== false })
    })

    context.handle('program:retranslate', async (translation: string) => retranslate(String(translation ?? '')))

    // The Clear button and F1: every layer, props included.
    context.handle('program:clear', async () => {
      clearAll()
    })

    /** The saved prop, or a readable refusal: the renderer names one by id. */
    const propById = (id: unknown): Prop => {
      const prop = typeof id === 'string' && id ? context.services.library?.getProp(id) : undefined
      if (!prop) throw new Error(tr('That prop is no longer in the library.'))
      return prop
    }

    context.handle('program:showProp', async (id) => {
      showProp(propById(id))
    })

    context.handle('program:hideProp', async (id) => {
      if (typeof id === 'string') hideProp(id)
    })

    context.handle('program:toggleProp', async (id) => {
      if (typeof id === 'string' && isPropUp(state.props, id)) {
        hideProp(id)
        return false
      }
      showProp(propById(id))
      return true
    })

    context.handle('program:clearProps', async () => {
      clearProps()
    })

    context.handle('program:triggerMacro', async (id) => triggerMacro(id))

    context.handle('program:runStartupMacros', async () => runStartupMacros())

    /** A message and the theme it shows in, or a readable refusal. */
    const messageById = (id: unknown): { message: Message; theme: MessageTheme } => {
      const library = context.services.library
      const message = typeof id === 'string' && id ? library?.getMessage(id) : undefined
      if (!message) throw new Error(tr('That message is no longer in the library.'))
      const theme = library?.messageThemeFor(message)
      if (!theme) throw new Error(tr('No message themes. Add one in Settings → Themes.'))
      return { message, theme }
    }

    /**
     * The values typed for the fill-ins, else the ones typed last time.
     *
     * Refused, as the LAN API and the phone page refuse it, when a fill-in has
     * nothing typed or the message has no words: otherwise a click puts
     * "Parent of , please come to the nursery" on every screen. Remembered for
     * next time only once it is going up.
     */
    const valuesFor = (message: Message, raw: unknown): Record<string, string> => {
      const typed = !!raw && typeof raw === 'object' && !Array.isArray(raw)
      const values: Record<string, string> = {}
      if (typed) {
        for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
          if (typeof value === 'string') values[key] = value.slice(0, 200)
        }
      }
      const given = typed ? values : { ...message.values }
      if (!message.text.trim()) throw new Error(tr('That message has no words.'))
      const missing = missingFields(message.text, given)
      if (missing.length > 0) throw new Error(tr('Fill in {fields}.', { fields: missing.join(', ') }))
      if (typed) context.services.library?.rememberMessageValues(message.id, values)
      return given
    }

    context.handle('program:showMessage', async (id, values) => {
      const { message, theme } = messageById(id)
      showMessage(message, theme, valuesFor(message, values))
    })

    context.handle('program:hideMessage', async (id) => {
      if (typeof id === 'string') hideMessage(id)
    })

    context.handle('program:toggleMessage', async (id, values) => {
      if (typeof id === 'string' && isMessageUp(state.messages, id)) {
        hideMessage(id)
        return false
      }
      const { message, theme } = messageById(id)
      showMessage(message, theme, valuesFor(message, values))
      return true
    })

    context.handle('program:clearMessages', async () => {
      clearMessages()
    })

    context.handle('program:showMedia', async (media: unknown) => {
      showMedia(media)
    })

    context.handle('program:clearMedia', async () => {
      clearMedia()
    })

    context.handle('program:showVideoInput', async (inputId: unknown) => {
      showVideoInput(inputId)
    })

    context.handle('program:clearVideoInput', async () => {
      clearVideoInput()
    })

    context.handle('program:playAudio', async (assetId: unknown, queue?: unknown) => {
      playAudio(assetId, queue)
    })

    context.handle('program:audioTransport', async (command: unknown) => {
      audioTransport(command)
    })

    context.handle('program:clearAudio', async () => {
      clearAudio()
    })

    context.handle('program:mediaTransport', async (command: unknown) => {
      // In the order sent: a Play reading its clip's length must not land after the Pause sent behind it.
      const run = transports.then(() => mediaTransport(command))
      transports = run.catch(() => undefined)
      await run
    })

    context.handle('program:clearSlide', async () => {
      clearSlide()
    })

    context.handle('program:setLive', async (live) => {
      await setLive(live)
    })

    context.handle('program:setStageLive', async (on) => {
      await setStageLive(on)
    })

    context.handle('program:blackout', async (on) => {
      state.blackout = on
      publish()
    })

    context.handle('program:stageMessage', async (text) => {
      setStageMessage(text)
    })

    context.handle('program:stageLayout', async (outputId, layoutId) => {
      setStageLayout(outputId, layoutId)
    })

    context.handle('program:outputs', async () => {
      const had = state.outputs.length > 0
      const outputs = ensureOutputs().map((o) => ({ ...o }))
      // Creating output one is a state change like any other; without this the
      // caller that asked for the list is the only thing that ever sees it.
      if (!had) publish()
      return outputs
    })

    context.handle(
      'program:addOutput',
      async (name: string, displayId: number | null, options?: { windowed?: boolean; id?: string; size?: SlideCanvas; target?: ScreenTarget | null }) => {
      const outputs = ensureOutputs()
      const windowed = options?.windowed === true
      const output = newOutput(name?.trim() || tr('Screen {number}', { number: outputs.length + 1 }), windowed ? null : (displayId ?? null), windowed)
      const size = keptSize(readSize(options?.size))
      /*
       * On a monitor other screens use parts of, it takes the part asked for,
       * or the first one free. One already in use is not taken from the
       * screen that has it: nothing on a wall changes for a screen being added.
       */
      const display = windowed ? undefined : displays().find((d) => d.id === output.displayId)
      if (display) {
        const used = outputs.filter((o) => !o.windowed && o.displayId === display.id).map((o) => o.target)
        const target = readTarget(options?.target) ?? freePart(used, display.size)
        if (used.some((t) => partsOverlap(t, target, display.size))) throw new Error(tr('Another output already uses that part of the display.'))
        if (target) output.target = target
        output.monitor = memoryOf(display)
      } else {
        // A placeholder's size is chosen; a screen put back while its monitor is away keeps what it had.
        if (size) output.size = size
        const target = windowed ? null : readTarget(options?.target)
        if (target) output.target = target
      }
      /*
       * A screen put back keeps the id it had: the looks and the slide actions
       * that name it find it again. A new id is for a screen that is new.
       */
      if (typeof options?.id === 'string' && options.id && !outputs.some((o) => o.id === options.id)) output.id = options.id
      state.outputs = [...outputs, output]
      // Its picture's size is its part of the monitor's.
      if (display) ensureOutputs()
      // Adding a screen mid-service must not require going off air.
      if (anyOn()) syncOutputs()
      persistOutputs()
      joinLooks([output])
      publish()
      return { ...output }
      }
    )

    /**
     * The four screens most churches run, set up in one go.
     *
     * Stage, back screen, livestream and audience is the standard rig, and
     * wiring it by hand is four outputs, four themes and eight layouts chosen
     * from menus — an hour of clicking to arrive at the arrangement everybody
     * arrives at. Each is created as a placeholder window rather than pinned to
     * a monitor, because the machine that sets this up is usually not the
     * machine with four screens plugged into it; the operator drags each one
     * onto its display when the rig is there.
     *
     * Existing screens are matched by name and updated rather than duplicated,
     * so running this twice is not eight screens.
     */
    context.handle('program:setupScreens', async () => {
      /*
       * The platform's two screens are stage screens: the slide now and next,
       * the clock, the timer, the stage message — a stage layout, not a theme.
       * The room's two are audience screens, each with its own look.
       */
      const wanted: Array<
        | { name: string; was: string[]; role: 'stage'; stageLayout: string }
        | { name: string; was: string[]; role: 'audience'; look: string; background: string | null }
      > = [
        { name: tr('Stage'), was: ['Stage'], role: 'stage', stageLayout: 'stage-current-next' },
        // The rear-of-room monitor facing the platform, for everyone on it: a confidence monitor.
        { name: tr('Confidence monitor'), was: ['Confidence monitor', 'Back screen'], role: 'stage', stageLayout: 'stage-current-next' },
        // The green is the screen's, for the keyer; the lower third is the theme's, and works on any screen.
        { name: tr('Livestream'), was: ['Livestream'], role: 'audience', look: 'livestream', background: '#00b140' },
        { name: tr('Audience'), was: ['Audience'], role: 'audience', look: 'audience', background: null }
      ]

      const outputs = ensureOutputs()
      const made: Output[] = []
      for (const spec of wanted) {
        const named = (n: string): Output | undefined => outputs.find((o) => o.name.toLowerCase() === n.toLowerCase())
        // A screen this made under an older name, or in English, is the same screen: renamed, not doubled.
        const existing = named(spec.name) ?? spec.was.map(named).find(Boolean)
        const output: Output = existing ?? newOutput(spec.name, null, true)
        output.name = spec.name
        output.windowed = true
        output.enabled = true
        output.role = spec.role
        if (spec.role === 'stage') {
          output.stageLayoutId = spec.stageLayout
          output.themeId = null
          output.scriptureLayoutId = null
          output.notesLayoutId = null
          output.background = null
        } else {
          // The themes the retired screen-named ones handed over to (shared/defaults.ts).
          output.themeId = THEME_SUCCESSORS[`theme-${spec.look}`] ?? null
          output.scriptureLayoutId = LAYOUT_SUCCESSORS[`layout-${spec.look}-scripture`] ?? null
          output.notesLayoutId = LAYOUT_SUCCESSORS[`layout-${spec.look}-notes`] ?? null
          output.background = spec.background
        }
        if (!existing) made.push(output)
      }

      state.outputs = [...outputs.filter((o) => !made.includes(o)), ...made]
      if (anyOn()) syncOutputs()
      persistOutputs()
      // The sample screens as set up are the live look's from here.
      {
        const { looks, liveLookId } = looksNow()
        const live = looks.find((l) => l.id === liveLookId)
        if (live) {
          const updated = state.outputs.reduce((look, o) => withScreen(look, o), live)
          if (updated !== live) persistLooks(looks.map((l) => (l.id === live.id ? updated : l)), liveLookId)
        }
      }
      // And the screens it made into the other looks, as they were set up.
      joinLooks(made)
      publish()
      return state.outputs.map((o) => ({ ...o }))
    })

    /* Looks: what every audience screen shows, saved and switched to in one go (shared/looks.ts). */
    context.handle('program:looks', async () => looksNow())
    context.handle('program:applyLook', async (id: string) => {
      if (!applyLookById(id)) throw new Error(tr('That look is no longer saved.'))
      return looksNow()
    })
    context.handle('program:saveLook', async (look: unknown) => saveLook(look))
    context.handle('program:newLook', async (name?: string) => {
      const { looks } = looksNow()
      return saveLook(lookFromOutputs(freeLookName(looks, typeof name === 'string' ? name : tr('Look')), ensureOutputs()))
    })
    context.handle('program:removeLook', async (id: string) => removeLook(id))

    context.handle('program:removeOutput', async (id: string) => {
      const outputs = ensureOutputs()
      // Existence first: an id that is not here at all deserves the accurate
      // answer, not a complaint about the one output that does exist.
      const target = outputs.find((o) => o.id === id)
      if (!target) throw new Error(tr('That output no longer exists.'))
      /*
       * A connected monitor cannot be removed, only switched off.
       *
       * Its output exists because the screen does; deleting it would just have
       * it reappear. Placeholders are the ones an operator made, and a
       * disconnected screen is one whose monitor may be gone for good: those
       * the operator can throw away.
       */
      const connectedNow = target.displayId !== null && displays().some((d) => d.id === target.displayId)
      // One of several on a monitor can go: the monitor still has the others.
      const shared = outputs.some((o) => o.id !== id && !o.windowed && o.displayId === target.displayId)
      if (!target.windowed && connectedNow && !shared) {
        throw new Error(tr('A connected display cannot be removed. Switch it off instead.'))
      }
      state.outputs = outputs.filter((o) => o.id !== id)
      closeProjectionWindow(id)
      persistOutputs()
      // A screen thrown away is no screen in any look either.
      const { looks, liveLookId } = looksNow()
      persistLooks(withoutScreen(looks, id), liveLookId)
      publish()
    })

    context.handle('program:updateOutput', async (id: string, patch: Partial<Output>) => {
      const outputs = ensureOutputs()
      const current = outputs.find((o) => o.id === id)
      if (!current) throw new Error(tr('That output no longer exists.'))

      // The id is the output's identity; a patch may not reassign it.
      const { id: _ignored, ...rest } = patch
      const next: Output = { ...current, ...rest }
      // Which boxes of its themes take a verse or a note, read as a stored screen's are; null clears one.
      if ('scriptureBoxes' in rest || 'notesBoxes' in rest) {
        delete next.scriptureBoxes
        delete next.notesBoxes
        Object.assign(next, boxesOf({ ...current, ...rest }))
      }
      // Layers may arrive one at a time ({ props: false }); the others keep what they were.
      if (rest.layers !== undefined) {
        next.layers = coerceOutputLayers({ ...current.layers, ...(typeof rest.layers === 'object' ? rest.layers : {}) })
      }
      // Who it faces, and its stage layout, read the way a stored screen's are.
      next.role = readRole(next.role)
      delete next.liveSource
      Object.assign(next, readLiveSource('liveSource' in rest ? rest.liveSource : current.liveSource))
      next.stageLayoutId = typeof next.stageLayoutId === 'string' && next.stageLayoutId ? next.stageLayoutId : null
      next.background = screenColour(next.background)
      // A placeholder is "no display backs it" (Output.windowed, shared/types.ts);
      // keeping the monitor id it just left would read as still pinned to it.
      if (next.windowed) next.displayId = null
      // A placeholder's size is the one chosen; a screen's on a monitor is its monitor's, or the part of it asked for.
      const size = next.windowed && 'size' in rest ? keptSize(readSize(rest.size)) : current.size
      if (size) next.size = size
      else delete next.size
      const display = next.windowed ? undefined : displays().find((d) => d.id === next.displayId)
      const others = display ? outputs.filter((o) => o.id !== id && !o.windowed && o.displayId === display.id) : []
      let part = next.windowed ? null : readTarget(next.target)
      // Moved to a monitor others use parts of, it takes the first one free.
      if (display && next.displayId !== current.displayId && !('target' in rest)) {
        part = freePart(others.map((o) => o.target), display.size)
      }
      if (part) next.target = part
      else delete next.target
      const before = new Map(outputs.map((o) => [o.id, placement(o)]))
      /*
       * Only one output may show at any place on a monitor. Picking one that
       * already belongs to another output steals it — the same give-up
       * ensureOutputs() already does for a monitor an output abandons; this
       * makes the give-up explicit and immediate, instead of leaving two
       * outputs pointed at the same screen until the next reconcile happens
       * to pick a winner by array order. The dispossessed output is never
       * deleted: ensureOutputs, called below, gives it another free monitor
       * or leaves it unplaced. Outputs on other parts of it stay.
       */
      const stolenFrom = new Set(others.filter((o) => partsOverlap(o.target, next.target, display!.size)).map((o) => o.id))
      const placed = next.displayId !== current.displayId && !next.windowed ? putOn(next, next.displayId) : next
      state.outputs = outputs.map((o) => (o.id === id ? placed : stolenFrom.has(o.id) ? offMonitor(o) : o))

      /*
       * A new placement is settled at once: "Pick automatically" takes a free
       * monitor now rather than at the next go-live, and a monitor given up by
       * an output that became a placeholder gets an output of its own.
       */
      if (next.displayId !== current.displayId || next.windowed !== current.windowed || !sameTarget(next.target, current.target)) ensureOutputs()

      // Moving to another display, becoming a window, or switching off needs the window rebuilt.
      const moved = state.outputs.filter((o) => before.has(o.id) && before.get(o.id) !== placement(o))
      if (moved.length > 0) {
        closeWindows(moved.map((o) => o.id))
        /*
         * The last screen going off is the program going off air. Without
         * this the On air pill and the status line stayed lit with no window
         * open anywhere — the same lie setLive() already refuses to tell.
         */
        if (state.live && !audienceHasScreen()) state.live = false
        if (state.stageLive && !state.outputs.some((o) => isStageOutput(o) && o.enabled && openable(o))) state.stageLive = false
        if (anyOn()) syncOutputs()
      }
      /*
       * A screen changing kind stays up: Audience and Stage switch each kind,
       * so a screen made a stage screen while only Audience was on would
       * otherwise vanish. Its new kind goes on when its old kind was on.
       */
      if (isStageOutput(current) !== isStageOutput(next)) {
        if (isStageOutput(current) ? state.stageLive : state.live) {
          if (isStageOutput(next)) state.stageLive = true
          else state.live = true
        }
        if (state.live && !audienceHasScreen()) state.live = false
        if (state.stageLive && !state.outputs.some((o) => isStageOutput(o) && o.enabled && openable(o))) state.stageLive = false
        if (anyOn()) syncOutputs()
      }
      persistOutputs()
      // Its layers or themes changed by hand: the live look takes the change, as editing it would.
      if (
        rest.layers !== undefined ||
        'themeId' in rest ||
        'scriptureLayoutId' in rest ||
        'notesLayoutId' in rest ||
        'scriptureBoxes' in rest ||
        'notesBoxes' in rest ||
        'role' in rest
      ) {
        const changed = state.outputs.find((o) => o.id === id)
        if (changed) keepLiveLook(changed)
      }
      /*
       * The web display paints the slides, so a screen it was mirroring that
       * is no longer an audience screen is let go, back to "first active
       * screen" — rather than Settings → Outputs going on showing the old
       * choice selected while the browser silently mirrors something else.
       */
      if ('role' in rest && !isAudienceOutput(next) && context.settings().display.web.outputId === id) {
        try {
          await context.patchSettings({ display: { web: { outputId: null } } })
        } catch (err) {
          context.toast('warn', tr("Could not update the web display's screen: {reason}", { reason: errorText(err) }))
        }
      }
      publish()
      return { ...(state.outputs.find((o) => o.id === id) ?? next) }
    })

    context.handle('program:setDisplay', async (displayId) => {
      state.displayId = displayId
      try {
        await context.patchSettings({ display: { displayId } })
      } catch (err) {
        context.toast('warn', tr('Could not save the output display: {reason}', { reason: errorText(err) }))
      }

      /*
       * Move the primary output, not just the mirror.
       *
       * `cloneState()` derives the published `displayId` from `outputs[0]` and
       * windows open on `output.displayId`, so setting the field alone changed
       * a number and nothing else: every control that picks a monitor — the
       * Program panel's display menu, the Settings monitor grid, "Second
       * display", "No output display" — stopped working the moment output
       * became a list. The window flashed as it rebuilt and came back where it
       * was.
       *
       * null is "Pick automatically": the output takes a free monitor, not the
       * operator's own or the primary while there is another (ensureOutputs).
       * It never means a floating window; that is `windowed`, which the
       * operator's own placeholders keep.
       *
       * Only the outputs that actually end up somewhere else are rebuilt, so
       * picking the monitor an output is already on does not flash it. A
       * monitor that is not connected is not a place to put anything.
       */
      if (displayId !== null && !displays().some((d) => d.id === displayId)) {
        await relocate()
        return
      }
      const outputs = ensureOutputs()
      const first = outputs[0]
      if (first) {
        const before = new Map(outputs.map((o) => [o.id, placement(o)]))
        if (first.displayId !== displayId) {
          // The screen on that monitor gives it up and takes a free one, as program:updateOutput does.
          state.outputs = outputs.map((o) =>
            o.id === first.id ? { ...putOn(o, displayId), target: null } : !o.windowed && o.displayId === displayId ? offMonitor(o) : o
          )
        }
        ensureOutputs()
        const moved = state.outputs.filter((o) => before.has(o.id) && before.get(o.id) !== placement(o))
        if (moved.length > 0) {
          closeWindows(moved.map((o) => o.id))
          persistOutputs()
        }
      }

      await relocate()
    })

    context.handle('program:displays', async () => displays())

    /*
     * Identify: each monitor's number in the list, its colour on the map in
     * Settings → Outputs, and the screen it is.
     */
    context.handle('program:identifyScreens', async () => {
      const outputs = ensureOutputs()
      return identifyDisplays(
        displays().map((d, i) => {
          const names = outputs.filter((o) => !o.windowed && o.displayId === d.id).map((o) => o.name)
          return {
            displayId: d.id,
            number: i + 1,
            color: displayColor(i),
            title: names.join(', ') || tr('Not used'),
            sub: `${d.label === tr('Display {number}', { number: i + 1 }) ? d.label : `${tr('Display {number}', { number: i + 1 })} · ${d.label}`} · ${sizeText(d.size)}`
          }
        })
      )
    })

    context.handle('program:state', async () => cloneState())

    context.handle('program:snapshot', async () => snapshot())

    context.services.program = {
      show,
      clear,
      clearAll,
      showMedia,
      clearMedia,
      clearSlide,
      showProp,
      hideProp,
      clearProps,
      refreshProp,
      setProps,
      showMessage,
      hideMessage,
      clearMessages,
      refreshMessage,
      setMessages,
      releaseHold,
      lastShow: () => ({ ...lastShown }),
      state: cloneState,
      blackout: (on: boolean) => {
        state.blackout = on
        publish()
      },
      setStageMessage: (text: string | null) => setStageMessage(text),
      setStageLayout: (outputId: string | null, layoutId: string) => setStageLayout(outputId, layoutId),
      triggerMacro: (id: string) => triggerMacro(id),
      runAction: (action: SlideActionDraft, by: string) => runAction(action, by)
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
    void outputOnLaunch()
  },

  async dispose(): Promise<void> {
    if (dismissTimer) clearTimeout(dismissTimer)
    dismissTimer = null
    try {
      screen.removeListener('display-added', onDisplaysChanged)
      screen.removeListener('display-removed', onDisplaysChanged)
      screen.removeListener('display-metrics-changed', onDisplaysChanged)
    } catch {
      /* nothing to detach */
    }
    unsubscribeSettings?.()
    unsubscribeSettings = null
    unsubscribeLibrary?.()
    unsubscribeLibrary = null
    goToNext.stop()
    attached.clear()
    try {
      await closeProjectionWindow()
    } catch {
      /* already gone */
    }
    ctx = null
  }
}

export type { ShowRank }

export default mod

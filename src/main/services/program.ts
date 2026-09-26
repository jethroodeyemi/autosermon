/**
 * Program output — the single source of truth for what the audience sees.
 *
 * Every mutation funnels through `publish()`, which pushes the new
 * `ProgramState` to every renderer (operator preview + projection window) and
 * to the network server so browser-based displays stay in lockstep.
 */
import { screen, type BrowserWindow } from 'electron'
import { claimOf, outranked, type ShowRank } from './screen-rank'
import type { ServiceContext, ServiceModule } from '../context'
import type { Background, DisplayInfo, Output, ProgramContent, ProgramState, Transition } from '../../shared/types'
import { makeId } from '../../shared/defaults'
import { syncProPresenter } from './propresenter'
import {
  closeProjectionWindow,
  createProjectionWindow,
  getMainWindow,
  getProjectionWindow,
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

/**
 * The last program-wide timer setting seen, so a change can be told from a
 * republish. The setting is the default for every output; flipping it writes
 * through to all of them, which is what makes the Settings switch and the
 * per-screen switch both mean something.
 */
let lastTimerShow: boolean | null = null

const state: ProgramState = {
  content: null,
  media: null,
  live: false,
  outputs: [],
  displayId: null,
  scriptureLayoutId: null,
  notesLayoutId: null,
  blackout: false,
  showTimer: false,
  transition: { ...DEFAULT_TRANSITION }
}

/** A surface with nothing configured yet; the operator names it. */
const newOutput = (name: string, displayId: number | null, windowed = false): Output => ({
  id: makeId(),
  name,
  displayId,
  windowed,
  enabled: true,
  scriptureLayoutId: null,
  notesLayoutId: null,
  themeId: null,
  blackout: false,
  // Inherit whatever Settings › Display asks for; the switch on this output
  // can then override it for this screen alone.
  showTimer: ctx?.settings().display.timer.show ?? false
})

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
  return {
    id,
    name: str(o.name, `Screen ${index + 1}`),
    displayId: typeof o.displayId === 'number' ? o.displayId : null,
    windowed: o.windowed === true,
    enabled: o.enabled !== false,
    scriptureLayoutId: idOrNull(o.scriptureLayoutId),
    notesLayoutId: idOrNull(o.notesLayoutId),
    themeId: idOrNull(o.themeId),
    blackout: o.blackout === true,
    showTimer: o.showTimer === true
  }
}

/**
 * Writes the outputs back to settings.
 *
 * Per-screen names, themes and layouts are configuration, not session state:
 * an operator who spends a Saturday setting up three screens must find them
 * there on Sunday. Fire-and-forget — a failed write is worth a warning, not a
 * refused edit that would lose what the operator just typed.
 */
let outputWritesInFlight = 0

const persistOutputs = (): void => {
  if (!ctx) return
  const outputs = state.outputs.map((o) => ({ ...o }))
  outputWritesInFlight += 1
  void ctx
    .patchSettings({ display: { outputs } })
    .catch((err) => {
      ctx?.toast('warn', `Could not save the output setup: ${errorText(err)}`)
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
   * They arrive switched ON. A screen that is plugged in is a screen the
   * church means to use, and going live is already a deliberate act — nothing
   * appears on any of them until the operator says so.
   */
  const connected = new Set(all.map((d) => d.id))
  const claimed = new Set<number>()

  /*
   * Outputs already sitting on a monitor that is still plugged in keep it.
   * Anything else is an orphan: either a screen that has genuinely been
   * unplugged, or — far more often — the same physical screen after Windows
   * handed it a new display id across a reboot, a driver update or a cable
   * swap.
   */
  const orphans: Output[] = []
  for (const o of state.outputs) {
    if (o.windowed) continue
    if (o.displayId !== null && connected.has(o.displayId) && !claimed.has(o.displayId)) {
      claimed.add(o.displayId)
      continue
    }
    orphans.push(o)
  }

  /*
   * A monitor with no output adopts an orphan before a new output is made.
   *
   * Without this, a display id that changed between launches left the old
   * output stranded AND created a fresh one for the same screen, so the
   * operator saw "Display 1" twice — once themed and once not — in the output
   * menu and in Settings. Adoption keeps the name and theme they configured
   * on the screen those settings were meant for.
   */
  for (const display of all) {
    if (claimed.has(display.id)) continue
    const adopt = orphans.shift()
    if (adopt) {
      adopt.displayId = display.id
      claimed.add(display.id)
      changed = true
      continue
    }
    const first = state.outputs.length === 0
    state.outputs = [...state.outputs, newOutput(first ? 'Main screen' : display.label, display.id)]
    claimed.add(display.id)
    changed = true
  }

  /*
   * Orphans nobody adopted are screens that really are unplugged.
   *
   * One the operator had themed stays: a church that takes the foyer screen
   * off for a week must find its look waiting when the cable goes back in,
   * and the next monitor to appear adopts it. One with nothing on it is
   * dropped, because an un-themed entry pointing at no monitor is not a
   * setting anybody made — it is the residue of a display id that changed —
   * and leaving it behind is what put a second dead "Display 1" in the menu.
   *
   * Only when the machine can actually see a monitor. A laptop with the lid
   * shut reports none, and clearing the operator's setup because a screen
   * blanked would be far worse than carrying a stale entry for one launch.
   */
  if (all.length > 0) {
    const themed = (o: Output): boolean =>
      Boolean(o.themeId || o.scriptureLayoutId || o.notesLayoutId)
    const keep = orphans.filter(themed)
    if (keep.length !== orphans.length) {
      const dropped = new Set(orphans.filter((o) => !themed(o)).map((o) => o.id))
      state.outputs = state.outputs.filter((o) => !dropped.has(o.id))
      changed = true
    }
    for (const orphan of keep) {
      if (orphan.displayId === null) continue
      orphan.displayId = null
      changed = true
    }
  }

  // A machine that reports no monitors at all still needs somewhere to go.
  if (state.outputs.length === 0) {
    state.outputs = [newOutput('Main screen', null)]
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
  if (m.fit === 'cover' || m.fit === 'contain' || m.fit === 'fill') media.fit = m.fit
  if (typeof m.loop === 'boolean') media.loop = m.loop
  if (typeof m.autoplay === 'boolean') media.autoplay = m.autoplay
  if (typeof m.muted === 'boolean') media.muted = m.muted
  if (typeof m.dim === 'number' && Number.isFinite(m.dim)) media.dim = Math.max(0, Math.min(1, m.dim))
  return media
}

const cloneState = (): ProgramState => ({
  ...state,
  media: state.media ? { ...state.media } : null,
  outputs: state.outputs.map((o) => ({ ...o })),
  // Mirrors the primary output rather than being a second source of truth.
  displayId: state.outputs[0]?.displayId ?? null,
  transition: { ...state.transition },
  content: state.content
})

/** Broadcast the current state everywhere. Safe to call as often as we like. */
const publish = (): void => {
  if (!ctx) return
  // These are owned by settings, not by an IPC key; keep them in sync on the fly.
  const display = ctx.settings().display
  state.showTimer = display.timer.show
  state.scriptureLayoutId = display.scriptureLayoutId
  state.notesLayoutId = display.notesLayoutId
  const next = cloneState()
  ctx.emit({ type: 'program:state', state: next })
  ctx.services.server?.broadcast('program', next)
  // ProPresenter reads what the congregation sees from files on disk.
  syncProPresenter(next, ctx.settings())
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
 * `displayId`, then a screen that is not the operator's own, then the primary.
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
  /*
   * No pinned display: prefer a screen that is not the operator's own.
   *
   * This used to be behind a "Second display" switch, which existed when there
   * was one audience output. Outputs are a list now and each names its own
   * monitor, so the only question left here is which screen to auto-pick, and
   * the answer is the same one an operator would give: not the one they are
   * working on, if there is another.
   */
  const secondary = all.find((d) => !d.primary)
  if (secondary) return secondary
  return all.find((d) => d.primary) ?? all[0] ?? null
}

const currentWindow = (): BrowserWindow | null => {
  const win = getProjectionWindow() ?? ctx?.projectionWindow() ?? null
  return win && !win.isDestroyed() ? win : null
}

/** Wire a projection window so a reload or a manual close re-syncs state. */
const attach = (win: BrowserWindow | null): void => {
  if (!win || win.isDestroyed() || attached.has(win)) return
  attached.add(win)
  win.webContents.on('did-finish-load', () => publish())
  win.on('closed', () => {
    attached.delete(win)
    // Off air only once nothing is left showing, and never mid-rebuild.
    // Closing one of several outputs is an edit to the setup, not the end of
    // the service; closing all of them to move them is not the end either.
    if (state.live && !rebuilding && projectionWindowList().length === 0) {
      state.live = false
      publish()
    }
  })
}

/**
 * Opens a window for every enabled output, and closes any that should not be
 * open. Called whenever the set of outputs changes, so adding a screen
 * mid-service does not require going off air.
 */
const syncOutputs = (): void => {
  const wanted = ensureOutputs().filter((o) => o.enabled)
  const wantedIds = new Set(wanted.map((o) => o.id))

  for (const id of projectionOutputIds()) {
    if (!wantedIds.has(id)) closeProjectionWindow(id)
  }

  for (const output of wanted) {
    if (getProjectionWindow(output.id)) continue
    try {
      const win = createProjectionWindow(output.id, output.displayId, output.windowed)
      attach(win)
    } catch (err) {
      ctx?.toast('error', `Could not open "${output.name}": ${errorText(err)}`)
    }
  }
}

const closeOutput = async (): Promise<void> => {
  try {
    closeProjectionWindow()
  } catch (err) {
    ctx?.toast('warn', `Could not close the output window: ${errorText(err)}`)
  }
  attached.clear()
}

const setLive = async (live: boolean): Promise<void> => {
  if (!ctx) return
  if (!live) {
    await closeOutput()
    state.live = false
    publish()
    return
  }
  if (displays().length === 0) {
    state.live = false
    ctx.toast('error', 'No display is available for audience output.')
    publish()
    return
  }
  /*
   * An output that is switched off is not an output.
   *
   * syncOutputs() filters to enabled outputs, so with every one disabled it
   * opened nothing while `live` still went true: the On air pill lit, the
   * operator's preview painted the slide from state, and the congregation saw
   * a blank wall with nothing on any screen to say why.
   */
  if (!ensureOutputs().some((o) => o.enabled)) {
    state.live = false
    ctx.toast('warn', 'Every output is switched off — turn one on in Settings › Display.')
    publish()
    return
  }
  try {
    syncOutputs()
    state.live = true
  } catch (err) {
    state.live = false
    ctx.toast('error', `Could not open the audience output: ${errorText(err)}`)
  }
  publish()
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
  if (!state.live) {
    publish()
    return
  }
  if (displays().length === 0) {
    state.live = false
    ctx?.toast('error', 'No display is available for audience output.')
    publish()
    return
  }
  try {
    syncOutputs()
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
  // A monitor that has just arrived is a screen the operator can use, so it
  // gets an output straight away — switched off, waiting to be turned on.
  ensureOutputs()
  if (!state.live) return

  /*
   * Any output pinned to a display that has just gone is stranded: its window
   * is on hardware that no longer exists. Unpin those alone and rebuild, so
   * unplugging the foyer television does not disturb the main projector.
   */
  const stranded = state.outputs.filter((o) => o.displayId !== null && !all.some((d) => d.id === o.displayId))
  if (stranded.length === 0) return

  const names = stranded.map((o) => o.name).join(', ')
  ctx.toast('warn', `Display disconnected — ${names} moved to the primary display.`)
  const strandedIds = new Set(stranded.map((o) => o.id))
  state.outputs = state.outputs.map((o) => (strandedIds.has(o.id) ? { ...o, displayId: null } : o))
  rebuilding = true
  try {
    for (const id of strandedIds) closeProjectionWindow(id)
  } finally {
    rebuilding = false
  }
  persistOutputs()

  // Forget the pinned display so the next start does not chase a dead id.
  if (state.displayId !== null && !all.some((d) => d.id === state.displayId)) {
    state.displayId = null
    void ctx.patchSettings({ display: { displayId: null } }).catch(() => undefined)
  }
  void relocate()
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
const show = (
  content: ProgramContent,
  opts?: { holdMs?: number; rank?: ShowRank; heardAt?: number; settled?: boolean }
): boolean => {
  /*
   * Refuse before touching what is on screen.
   *
   * The assignment used to come first and the type read second, so a malformed
   * payload nulled the live content and then threw — leaving main believing
   * nothing was live while the audience still saw the old slide, until the
   * next unrelated publish blanked it mid-service.
   */
  if (!showable(content)) {
    throw new Error('That is not something the audience display can show.')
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

  state.content = content
  /*
   * Its trip from the room, when the app put it up from something it heard.
   * Anything else — an operator's click, a sync peer — has no such trip, and a
   * figure left over from the verse before would be read as this one's.
   */
  state.shownLagMs = typeof opts?.heardAt === 'number' ? Date.now() - opts.heardAt : null
  state.shownSettled = typeof opts?.settled === 'boolean' ? opts.settled : null
  if (rank !== undefined) {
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
  } else if (content.type === 'scripture' && !fadesScripture()) {
    state.transition = { kind: 'none', duration: 0 }
  } else {
    // Not whatever the app's last cut left behind.
    state.transition = { ...DEFAULT_TRANSITION }
  }
  holdFor(opts?.holdMs, rank)
  publish()
  return true
}

/**
 * Clears everything: the slide and the media beneath it.
 *
 * Kept as "both" because every existing caller means both — the Clear button,
 * Shift+X, the LAN API, the phone remote and a sync peer. The two halves are
 * reachable separately below.
 */
const clear = (): void => {
  releaseHold()
  state.transition = clearing()
  state.content = null
  state.media = null
  publish()
}

/*
 * "Fade scripture transition" in Settings → Display.
 *
 * The switch was on the page and sent to every screen, and nothing on any of
 * them read it: scripture faded whichever way it was set. It decides here,
 * where every transition is chosen, for what an operator puts up and for
 * clearing it again; what the app puts up by itself already cuts (see show).
 */
const fadesScripture = (): boolean => ctx?.settings().display.fadeScripture !== false

/** How the slide layer goes: a verse without fades is cut away, everything else fades. */
const clearing = (): Transition =>
  state.content?.type === 'scripture' && !fadesScripture() ? { kind: 'none', duration: 0 } : { ...DEFAULT_TRANSITION }

/** Puts a background on the media layer, under whatever slide is up. */
const showMedia = (raw: unknown): void => {
  const media = readMedia(raw)
  if (raw !== null && !media) {
    throw new Error('That is not something the media layer can show.')
  }
  state.media = media
  publish()
}

/** Takes the media layer down and leaves the slide where it is. */
const clearMedia = (): void => {
  state.media = null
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
    state.showTimer = cfg.timer.show
    state.scriptureLayoutId = cfg.scriptureLayoutId
    state.notesLayoutId = cfg.notesLayoutId

    /*
     * Settings that the audience sees have to reach it when they are changed,
     * not when something else next happens to publish.
     *
     * The timer switch, and now the default layouts, are owned by settings and
     * mirrored onto ProgramState. Without this the operator flips "show timer"
     * and the projector goes on as before until the next slide change — which
     * reads as the switch being broken, because for that congregation it is.
     */
    lastTimerShow = cfg.timer.show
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
        // An imported list is reconciled like any other: it can name monitors
        // this machine does not have, or claim one twice.
        ensureOutputs()
        if (state.live) syncOutputs()
      }

      const wanted = next.display.timer.show
      if (lastTimerShow !== null && wanted !== lastTimerShow && state.outputs.length > 0) {
        state.outputs = state.outputs.map((o) => ({ ...o, showTimer: wanted }))
        persistOutputs()
      }
      lastTimerShow = wanted
      publish()
    })
    // Screens configured on a previous run come back before anything is shown.
    state.outputs = Array.isArray(cfg.outputs) ? cfg.outputs.map(readOutput) : []

    /*
     * Know the screens before anything asks — and after the stored ones are
     * loaded, or this would be overwritten by them.
     *
     * Outputs used to be created lazily, on the first call that happened to
     * need one, so a renderer reading program:state early was told there were
     * none and drew an empty list of screens on a machine with two.
     */
    ensureOutputs()

    context.handle('program:show', async (content, opts) => {
      show(content, opts)
    })

    context.handle('program:clear', async () => {
      clear()
    })

    context.handle('program:showMedia', async (media: unknown) => {
      showMedia(media)
    })

    context.handle('program:clearMedia', async () => {
      clearMedia()
    })

    context.handle('program:clearSlide', async () => {
      clearSlide()
    })

    context.handle('program:setLive', async (live) => {
      await setLive(live)
    })

    context.handle('program:blackout', async (on) => {
      state.blackout = on
      publish()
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
      async (name: string, displayId: number | null, options?: { windowed?: boolean }) => {
      const outputs = ensureOutputs()
      const output = newOutput(
        name?.trim() || `Screen ${outputs.length + 1}`,
        displayId ?? null,
        options?.windowed === true
      )
      state.outputs = [...outputs, output]
      // Adding a screen mid-service must not require going off air.
      if (state.live) syncOutputs()
      persistOutputs()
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
      const wanted: Array<{ name: string; theme: string; layout: string; timer: boolean }> = [
        // The timer belongs where somebody is being timed and where the room
        // behind them can see it. It has no business on the livestream or in
        // front of the congregation.
        { name: 'Stage', theme: 'theme-stage', layout: 'stage', timer: true },
        { name: 'Back screen', theme: 'theme-back-screen', layout: 'back', timer: true },
        { name: 'Livestream', theme: 'theme-livestream', layout: 'livestream', timer: false },
        { name: 'Audience', theme: 'theme-audience', layout: 'audience', timer: false }
      ]

      const outputs = ensureOutputs()
      const made: Output[] = []
      for (const spec of wanted) {
        const existing = outputs.find((o) => o.name.toLowerCase() === spec.name.toLowerCase())
        const output: Output = existing ?? newOutput(spec.name, null, true)
        output.windowed = true
        output.enabled = true
        output.themeId = spec.theme
        output.scriptureLayoutId = `layout-${spec.layout}-scripture`
        output.notesLayoutId = `layout-${spec.layout}-notes`
        output.showTimer = spec.timer
        if (!existing) made.push(output)
      }

      state.outputs = [...outputs.filter((o) => !made.includes(o)), ...made]
      if (state.live) syncOutputs()
      persistOutputs()
      publish()
      return state.outputs.map((o) => ({ ...o }))
    })

    context.handle('program:removeOutput', async (id: string) => {
      const outputs = ensureOutputs()
      // Existence first: an id that is not here at all deserves the accurate
      // answer, not a complaint about the one output that does exist.
      const target = outputs.find((o) => o.id === id)
      if (!target) throw new Error('That output no longer exists.')
      /*
       * A monitor cannot be removed, only unplugged.
       *
       * Display-backed outputs exist because the screen does; deleting one
       * would just have it reappear. Placeholders are the ones an operator
       * made, so they are the ones an operator can throw away.
       */
      if (!target.windowed) {
        throw new Error('That is a monitor — switch it off instead, or unplug it.')
      }
      state.outputs = outputs.filter((o) => o.id !== id)
      closeProjectionWindow(id)
      persistOutputs()
      publish()
    })

    context.handle('program:updateOutput', async (id: string, patch: Partial<Output>) => {
      const outputs = ensureOutputs()
      const current = outputs.find((o) => o.id === id)
      if (!current) throw new Error('That output no longer exists.')

      // The id is the output's identity; a patch may not reassign it.
      const { id: _ignored, ...rest } = patch
      const next: Output = { ...current, ...rest }
      state.outputs = outputs.map((o) => (o.id === id ? next : o))

      // Moving to another display, or switching off, needs the window rebuilt.
      const moved = next.displayId !== current.displayId || next.enabled !== current.enabled
      if (moved) {
        closeProjectionWindow(id)
        /*
         * The last screen going off is the program going off air. Without
         * this the On air pill and the status line stayed lit with no window
         * open anywhere — the same lie setLive() already refuses to tell.
         */
        if (state.live && !state.outputs.some((o) => o.enabled)) state.live = false
        if (state.live) syncOutputs()
      }
      persistOutputs()
      publish()
      return { ...next }
    })

    context.handle('program:setDisplay', async (displayId) => {
      state.displayId = displayId
      try {
        await context.patchSettings({ display: { displayId } })
      } catch (err) {
        context.toast('warn', `Could not save the output display: ${errorText(err)}`)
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
       * null means two different things and both have to be honoured. Here it
       * means "stop pinning a monitor", which auto-picks one; on an Output it
       * means "a window I place myself". So the pick is resolved to a real
       * display before it is written, and the operator's own windowed outputs
       * are left alone.
       */
      const outputs = ensureOutputs()
      const first = outputs[0]
      if (first && first.displayId !== displayId) {
        state.outputs = outputs.map((o) => (o.id === first.id ? { ...o, displayId } : o))
        closeProjectionWindow(first.id)
        persistOutputs()
      }

      await relocate()
    })

    context.handle('program:displays', async () => displays())

    context.handle('program:state', async () => cloneState())

    context.handle('program:snapshot', async () => snapshot())

    context.services.program = {
      show,
      clear,
      showMedia,
      clearMedia,
      clearSlide,
      releaseHold,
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
    unsubscribeSettings?.()
    unsubscribeSettings = null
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

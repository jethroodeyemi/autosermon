/**
 * The Live page's engine: a switcher, an encoder, and automatic switching.
 *
 * Two ways to make the picture. With this computer as the switcher (soft.ts),
 * the stream window (stream-engine.tsx) draws the program from its cameras,
 * the slides and the rest, and records itself; the H.264 it makes is handed
 * to ffmpeg, which sends it to YouTube, and to the recorder (recorder.ts).
 * With an ATEM (atem.ts), the switcher makes the picture and this drives its
 * panel over the network; the ATEM can stream and record by itself, or this
 * computer can do either with the program it feeds back over USB.
 *
 * Either way there is one view of the switcher and one kind of press on it
 * (shared/switcher.ts), so the Live page, the assistant, a slide's actions
 * and automatic switching need not know which switcher it is. Automatic
 * switching (shared/autoswitch.ts) takes what the stream window sees on each
 * source and what the app does, and either puts its choice on Preview for
 * the operator (Assist) or takes it (Auto).
 */
import { tr } from '../../../shared/i18n'
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { join } from 'node:path'
import type { ServiceContext, ServiceModule } from '../../context'
import type { MainEvent, Rect, Settings, StreamAppEvent, StreamEngineStatus, StreamSettings, StreamSourceKey, StreamState } from '../../../shared/types'
import type { SwitcherCommand, SwitcherLevels, SwitcherPanel, SwitcherView } from '../../../shared/switcher'
import { IPC_EVENT } from '../../../shared/ipc'
import { decide, emptyMemory, heldBack, noteCut, noteEvent, observe, resolveRules, wanted, type SourceSignal, type SwitchChoice } from '../../../shared/autoswitch'
import { RESOLUTIONS, YOUTUBE_RTMP, ingestUrl, keyedOnAir, sourceName, switcherCameras } from '../../../shared/stream'
import { KEY_SHARE_MAX, keyShare } from '../../../shared/cover'
import { sizeOf } from '../../../shared/sizes'
import { isAudienceOutput, isLiveOutput } from '../../../shared/stage'
import { closeStreamWindow, getProjectionWindow, getStreamWindow, hearStreamWindow, openStreamWindow } from '../../windows'
import { addLeaveCheck } from '../../closeGuard'
import { onMainEvent } from '../../ipc'
import { log } from '../../log'
import { AtemController, type AtemLike } from './atem'
import { atemInput, atemKey, offView, poolSlot } from './atem-view'
import { coerceReported, inputControls, inputReset, inputWith } from './cameras'
import { encoderError, findEncoder, installEncoder, progressReader, sendArgs } from './encoder'
import { SoftSwitcher, type SoftContext } from './soft'
import { stillFor } from './still'
import { parseVision, VISION_SCHEMA, VISION_SYSTEM, visionModel, visionPrompt, visionRuntime } from './vision'

declare module '../../context' {
  interface Services {
    stream?: {
      state: () => StreamState
      /** One press on the switcher in use. */
      command: (command: SwitcherCommand) => Promise<void>
      capture: StreamCapture
    }
  }
}

/** A recording made in the stream window (recorder.ts), by its take's number. */
export interface StreamCapture {
  /** Opens the window and readies its recorders: the kind of file each part will be. */
  prepare: (take: number, options: { videoKbps: number; audioOnly: boolean }) => Promise<{ video: string; audio: string | null }>
  start: (take: number) => Promise<void>
  pause: (take: number, on: boolean) => Promise<void>
  /** Done when the last piece has been handed over. */
  stop: (take: number) => Promise<void>
  /** The window is no longer needed for a recording. */
  release: () => void
}

/** How often automatic switching looks again. */
const TICK_MS = 500
/** How long a reconnect waits, doubling each time, up to the last. */
const RETRY_MS = [2000, 4000, 8000, 15000]
/** Recording the encoder has not taken yet, past which the connection is too slow to keep up. */
const BACKLOG_BYTES = 32 * 1024 * 1024
const LOG_MAX = 12
/** How long after the last press this computer's switcher is saved. */
const SAVE_PANEL_MS = 500
/** How long the stream window has to load before what waits on it gives up. */
const ENGINE_WAIT_MS = 15_000
/** How often the stream window is asked whether it is still there. */
const ASK_MS = 5000
/** How many times in a row it may leave that unanswered before it is opened again. */
const UNANSWERED_MAX = 2

let ctx: ServiceContext | null = null
let atem: AtemController | null = null
let soft: SoftSwitcher | null = null
let encoder: ChildProcessWithoutNullStreams | null = null
let encoderStderr = ''
/** Whether the running encoder passes the picture through (the window records H.264) or makes it. */
let encoderCopies = true
let tickTimer: ReturnType<typeof setInterval> | null = null
let retryTimer: ReturnType<typeof setTimeout> | null = null
let askTimer: ReturnType<typeof setInterval> | null = null
/** Times in a row the stream window has been asked and has not answered. */
let unanswered = 0
/** What waits for an answer from the stream window: each is told when the window has gone. */
const waiting = new Set<(err: Error) => void>()
/** This computer's switcher as last set, waiting to be saved. */
let panelToSave: SwitcherPanel | null = null
let panelTimer: ReturnType<typeof setTimeout> | null = null
let publishQueued = false
let pageOpen = false
/** The operator asked for the stream to be on: a dropped connection is retried, not given up. */
let wantLive = false
let leaveCheckAdded = false
let retries = 0
let generation = 0
let memory = emptyMemory()
/** What automatic switching last offered, with the rule behind it, for Take. */
let offered: SwitchChoice | null = null
/** The ATEM program this app last asked for: any other change came from the switcher's own panel. */
let expectAtemProgram: StreamSourceKey | null = null
let lastAtemProgram: StreamSourceKey | null = null
let atemStatus: SwitcherView['status'] = 'off'
/** A recording has the stream window: open, and kept at the size it started at. */
let held: { width: number; height: number } | null = null
/** The graphics screen's last word: a look fills it now. */
let graphicsCovered = false
/** Where its cameras are, as shares of it: what they see is not looked at for the key colour. */
let graphicsCameras: Rect[] = []
/** What was on air before this app cut to the graphics input; null while the graphics are not on air by its cut. */
let graphicsBack: StreamSourceKey | null = null
/** Counted up at each word from the graphics screen: a slow look at its picture acts only on the latest. */
let coverSeq = 0
let graphicsTimer: ReturnType<typeof setTimeout> | null = null
/** Whether everything cutting to the graphics needs was there at the last look. */
let graphicsReady = false
let lastContent = ''
let lastItemId: string | null = null
let lastMedia = ''
let visionBusy = false

const noEngine = (): StreamEngineStatus => ({ ready: false, devices: {}, error: null, h264: true, recording: null, cameras: {} })

const initialState = (): StreamState => ({
  status: 'idle',
  error: null,
  startedAt: null,
  health: null,
  run: null,
  ffmpeg: { state: 'missing', percent: 0, error: null },
  switcher: offView(),
  engine: noEngine(),
  auto: { mode: 'assist', suggestion: null, held: null, signals: {}, vision: { state: 'off', error: null }, log: [] }
})

let state: StreamState = initialState()

const settings = (): StreamSettings => {
  if (!ctx) throw new Error(tr('stream: not started'))
  return ctx.settings().stream
}

/** Whether an ATEM is the switcher, and who streams: only an ATEM in use can. */
const isAtem = (): boolean => settings().switcher === 'atem'
const atemSends = (): boolean => isAtem() && settings().sender === 'atem'

/** Sent to every window once per turn of the event loop, however many changes it held. */
const publish = (): void => {
  if (publishQueued) return
  publishQueued = true
  setImmediate(() => {
    publishQueued = false
    ctx?.emit({ type: 'stream:state', state })
  })
}

/** For the operator's window alone: the meters move many times a second, and nothing else shows them. */
const toOperator = (event: MainEvent): void => {
  const win = ctx?.mainWindow()
  if (win && !win.isDestroyed()) win.webContents.send(IPC_EVENT, event)
}

/* ------------------------------------------------------------- sources */

const nameOf = (key: StreamSourceKey): string => sourceName(key, state.switcher.sources)

const requireSource = (key: unknown): StreamSourceKey => {
  if (typeof key !== 'string' || !state.switcher.sources.some((s) => s.key === key)) {
    throw new Error(typeof key === 'string' ? tr('There is no source “{key}” on the switcher.', { key }) : tr('Name a source on the switcher.'))
  }
  return key
}

/** The rules as they stand with the sources there are; only what is plugged in counts as a camera. */
const rulesNow = (): ReturnType<typeof resolveRules> => {
  const { sources } = state.switcher
  return resolveRules(
    settings().auto,
    sources.map((x) => x.key),
    sources.filter((x) => x.kind === 'input').map((x) => x.key)
  )
}

/** What this computer's switcher shows of the rest of the app. */
const softContext = (): SoftContext => ({
  screens: (ctx?.services.program?.state().outputs ?? []).filter(isAudienceOutput).map((o) => ({ id: o.id, name: o.name })),
  cameras: Object.fromEntries(switcherCameras(ctx?.settings().inputs.video ?? []).map((v) => [`cam:${v.id}`, inputControls(v, state.engine.cameras[`cam:${v.id}`])])),
  macros: (ctx?.services.library?.macros() ?? []).map(({ id, name }) => ({ id, name })),
  // The Live screens (Settings → Outputs): what an ATEM's outputs are to it.
  outs: (ctx?.services.program?.state().outputs ?? []).filter(isLiveOutput).map((o) => ({ id: o.id, name: o.name, source: o.liveSource ?? 'program' }))
})

/** The switcher as it is now, from whichever it is. */
const syncSwitcher = (): void => {
  state.switcher = isAtem() ? atem!.view() : soft!.view(softContext())
}

/** This computer's switcher changed: a press, or a transition that ran its course. */
const softChanged = (): void => {
  if (!ctx || isAtem()) return
  syncSwitcher()
  hearStreamWindow(state.switcher.audio?.headphones?.on === true)
  publish()
}

const savePanel = (panel: SwitcherPanel): void => {
  panelToSave = panel
  if (panelTimer) clearTimeout(panelTimer)
  panelTimer = setTimeout(flushPanel, SAVE_PANEL_MS)
}

const flushPanel = (): void => {
  if (panelTimer) clearTimeout(panelTimer)
  panelTimer = null
  const panel = panelToSave
  panelToSave = null
  if (panel) void ctx?.patchSettings({ stream: { panel } }).catch((err) => log.warn(`stream: could not save the switcher: ${String(err)}`))
}

/* ------------------------------------------------------------ switching */

type By = { ruleId: string | null; manual: boolean }

const remember = (source: StreamSourceKey | null, by: By): void => {
  memory = noteCut(memory, source, Date.now(), by)
}

const toPreview = async (key: StreamSourceKey): Promise<void> => {
  if (isAtem()) {
    await atem!.command({ kind: 'preview', source: key })
    // Shown at once: the switcher's own word follows.
    state.switcher = { ...state.switcher, preview: key }
  } else soft!.setPreview(key)
  publish()
}

/** Preview to air, on whichever switcher it is. */
const take = async (how: 'cut' | 'transition', by: By): Promise<void> => {
  const { preview, transition } = state.switcher
  // Run on Preview, or taking keys alone, it changes nothing of what is on air.
  const brings = transition.next.background && !transition.preview
  if (isAtem()) {
    if (brings) expectAtemProgram = preview
    await atem!.command({ kind: how === 'cut' ? 'cut' : 'auto' })
  } else soft!.take(how)
  if (brings) remember(preview, by)
}

/** Whether the transition as it is set brings the preview to air and nothing else: what automatic switching may use. */
const plainTransition = (): boolean => {
  const t = state.switcher.transition
  return t.next.background && !t.next.keys.some(Boolean) && !t.preview && !t.active
}

/** A source straight to air: a cut, or a transition through Preview. */
const toProgram = async (key: StreamSourceKey, how: 'cut' | 'transition', by: By): Promise<void> => {
  if (key === state.switcher.program) {
    if (by.manual) remember(key, by)
    return
  }
  if (how === 'transition' && plainTransition()) {
    await toPreview(key)
    return take('transition', by)
  }
  if (isAtem()) {
    expectAtemProgram = key
    await atem!.command({ kind: 'program', source: key })
  } else soft!.setProgram(key)
  remember(key, by)
}

const MANUAL: By = { ruleId: null, manual: true }

/** A camera's control on this computer: kept with the video input, so every window shows the same picture. */
const setCamera = async (c: Extract<SwitcherCommand, { kind: 'camera' | 'cameraReset' }>): Promise<void> => {
  const { video } = ctx!.settings().inputs
  const i = video.findIndex((v) => `cam:${v.id}` === c.source)
  if (i < 0) throw new Error(tr('That is not a camera on the switcher.'))
  const reported = state.engine.cameras[c.source] ?? []
  const next = c.kind === 'cameraReset' ? inputReset(video[i], reported) : inputWith(video[i], reported, c)
  if (!next) throw new Error(tr('This camera has no such control.'))
  await ctx!.patchSettings({ inputs: { video: video.map((v, n) => (n === i ? next : v)) } })
}

/** A picture from the media library, put in the ATEM's media pool and in one of its players. */
const uploadStill = async (player: number, assetId: string): Promise<void> => {
  const asset = ctx?.services.media?.get(assetId)
  if (!asset) throw new Error(tr('That file is not in the media library.'))
  const { width, height } = atem!.picture
  const still = asset.kind === 'image' ? stillFor(join(ctx!.paths.media, asset.file), width, height) : null
  if (!still) throw new Error(tr('The switcher’s media pool takes PNG and JPEG pictures.'))
  await atem!.upload(asset.name, still, player)
}

/**
 * One press on the switcher. What changes the program goes through the same
 * calls as the buses, so automatic switching knows a hand did it; streaming
 * and recording go to whichever does them.
 */
const command = async (c: SwitcherCommand): Promise<void> => {
  if (!c || typeof c !== 'object' || typeof c.kind !== 'string') throw new Error(tr('The switcher has no such control.'))
  switch (c.kind) {
    case 'program':
      return toProgram(requireSource(c.source), 'cut', MANUAL)
    case 'preview':
      return toPreview(requireSource(c.source))
    case 'cut':
      return take('cut', MANUAL)
    case 'auto':
      return take('transition', MANUAL)
    case 'streaming':
      await (c.on ? start() : stop())
      return
    case 'recording':
      if (isAtem() && ctx!.settings().recorder.where === 'atem') return atem!.command(c)
      await (c.on ? ctx!.services.recorder?.start() : ctx!.services.recorder?.stop())
      return
  }
  if (isAtem()) {
    if (c.kind === 'player' && typeof c.media === 'string' && !poolSlot(c.media)) return uploadStill(c.player, c.media)
    return atem!.command(c)
  }
  switch (c.kind) {
    case 'camera':
    case 'cameraReset':
      return setCamera(c)
    case 'macro':
      await ctx!.invoke('program:triggerMacro', c.id)
      return
    case 'out': {
      const { outs, outSources } = state.switcher
      if (!outs.some((o) => o.id === c.out)) throw new Error(tr('The switcher has no such output.'))
      if (!outSources.some((s) => s.key === c.source)) throw new Error(tr('That is not a source on the switcher.'))
      await ctx!.invoke('program:updateOutput', c.out, { liveSource: c.source })
      return
    }
  }
  const was = soft!.onProgram
  soft!.command(c)
  // The fader bar pulled all the way over took it.
  if (c.kind === 'position' && soft!.onProgram !== was) remember(soft!.onProgram, MANUAL)
}

/* ------------------------------------------------ graphics on the ATEM */

/*
 * A look filling the screen plugged into the ATEM (a verse full screen, a
 * title, the verse beside a camera box) goes to air as that input itself:
 * the picture straight, not through the key. As the look goes, the program
 * goes back to what was on air before. The screen says when a look fills it
 * once its entrances have played, and that one no longer does the moment its
 * content changes, before anything has moved (shared/cover.ts); the key,
 * on air all the while, covers both cuts.
 */

/** How often a filled screen's picture is looked at again while it waits to go to air, and while it is on air. */
const GRAPHICS_LOOK_MS = 500
/** How long a filled screen's picture is waited on to show none of its key colour (a picture still loading). */
const GRAPHICS_WAIT_MS = 5000
const GRAPHICS_ON_AIR_MS = 1000

/** The graphics screen and its key colour, from the settings; null when there is none. */
const graphicsScreen = (): { input: StreamSourceKey; outputId: string; key: string } | null => {
  const g = settings().atem
  if (g.graphicsInput === null || !g.graphicsOutputId) return null
  const output = ctx?.services.program?.state().outputs.find((o) => o.id === g.graphicsOutputId)
  if (!output?.enabled || !output.background) return null
  return { input: atemKey(g.graphicsInput), outputId: g.graphicsOutputId, key: output.background }
}

/** What cutting to the graphics needs: an ATEM that keys the graphics input on air, and a screen with a key colour. */
const graphicsSetup = (): { input: StreamSourceKey; outputId: string; key: string } | null => {
  if (!isAtem() || !settings().atem.cutToGraphics || !atem?.connected) return null
  const screen = graphicsScreen()
  if (!screen || !state.switcher.sources.some((i) => i.key === screen.input)) return null
  return keyedOnAir(state.switcher, screen.input) ? screen : null
}

/**
 * Whether the screen shows none of its key colour: what it says fills it,
 * checked on the picture itself, as a picture not yet loaded, or one that
 * is see-through, would show the key colour on air.
 */
const keyFree = async (outputId: string, key: string): Promise<boolean> => {
  const win = getProjectionWindow(outputId)
  if (!win) return false
  try {
    // The picture only: a screen not 16:9 has bars of its background colour beside it, which no switcher is sent.
    const [w, h] = win.getContentSize()
    const width = Math.floor(Math.min(w, (h * 16) / 9))
    const height = Math.floor((width * 9) / 16)
    if (width < 16 || height < 9) return false
    const image = await win.webContents.capturePage({ x: Math.ceil((w - width) / 2), y: Math.ceil((h - height) / 2), width, height })
    if (image.isEmpty()) return false
    const small = image.resize({ width: 192 })
    // The cameras' boxes are shares of the screen, which is this picture as long as the screen is 16:9 too.
    const { width: across, height: down } = sizeOf(ctx?.services.program?.state().outputs.find((o) => o.id === outputId))
    const cameras = Math.abs((across * 9) / (down * 16) - 1) < 0.01 ? graphicsCameras : []
    return keyShare(small.toBitmap(), key, cameras, small.getSize().width) <= KEY_SHARE_MAX
  } catch {
    return false
  }
}

const stopGraphicsTimer = (): void => {
  if (graphicsTimer) clearTimeout(graphicsTimer)
  graphicsTimer = null
}

/** The filled screen to air, once its picture shows none of its key colour. */
const cutToGraphics = async (seq: number, since: number): Promise<void> => {
  graphicsTimer = null
  if (seq !== coverSeq || !graphicsCovered || graphicsBack !== null) return
  const g = graphicsSetup()
  if (!g) return
  const onAir = state.switcher.program
  // Already there: the operator's own cut, theirs to take away.
  if (onAir === null || onAir === g.input) return
  if (!(await keyFree(g.outputId, g.key))) {
    if (seq === coverSeq && Date.now() - since < GRAPHICS_WAIT_MS) graphicsTimer = setTimeout(() => void cutToGraphics(seq, since), GRAPHICS_LOOK_MS)
    return
  }
  const from = state.switcher.program
  if (seq !== coverSeq || !graphicsCovered || graphicsBack !== null || from === null || from === g.input || !atem?.connected) return
  graphicsBack = from
  expectAtemProgram = g.input
  try {
    await atem.command({ kind: 'program', source: g.input })
  } catch (err) {
    graphicsBack = null
    log.warn(`stream: cut to the graphics failed: ${String(err)}`)
    return
  }
  remember(g.input, { ruleId: null, manual: false })
  logChoice(g.input, tr('A look filled the graphics screen'), true)
  watchGraphics(seq)
  publish()
}

/** While the graphics are on air: a picture that shows its key colour after all goes back to the key. */
const watchGraphics = (seq: number): void => {
  stopGraphicsTimer()
  graphicsTimer = setTimeout(() => {
    graphicsTimer = null
    const screen = graphicsScreen()
    if (seq !== coverSeq || graphicsBack === null) return
    void (screen ? keyFree(screen.outputId, screen.key) : Promise.resolve(false)).then((clean) => {
      if (seq !== coverSeq || graphicsBack === null) return
      if (clean) watchGraphics(seq)
      else void backFromGraphics()
    })
  }, GRAPHICS_ON_AIR_MS)
}

/** The look is going: back to what was on air before it, unless the operator has taken something else since. */
const backFromGraphics = async (): Promise<void> => {
  stopGraphicsTimer()
  const back = graphicsBack
  graphicsBack = null
  if (back === null) return
  const { graphicsInput } = settings().atem
  if (!atem?.connected || graphicsInput === null || state.switcher.program !== atemKey(graphicsInput) || !state.switcher.sources.some((i) => i.key === back)) return publish()
  expectAtemProgram = back
  try {
    await atem.command({ kind: 'program', source: back })
  } catch (err) {
    log.warn(`stream: back from the graphics failed: ${String(err)}`)
    return publish()
  }
  remember(back, { ruleId: null, manual: false })
  logChoice(back, tr('The look left the graphics screen'), true)
  publish()
}

/** The graphics screen's word: whether a look fills it now, and where its cameras are. */
const graphicsCover = async (outputId: unknown, covered: unknown, cameras?: unknown, still?: unknown): Promise<void> => {
  if (typeof outputId !== 'string') return
  const mine = outputId === settings().atem.graphicsOutputId
  if (mine && covered === true) graphicsCameras = Array.isArray(cameras) ? cameras.filter((c: Rect | null) => c && [c.x, c.y, c.w, c.h].every(Number.isFinite)) : []
  // Filled as before, with a camera come, gone or moved: whatever is being done about it goes on.
  if (still === true) return
  stopGraphicsTimer()
  // Going back to the key is always safe: a screen no longer the graphics one still hands its look back.
  if (covered !== true) {
    if (mine) graphicsCovered = false
    coverSeq++
    return backFromGraphics()
  }
  if (!mine) return
  graphicsCovered = true
  const seq = ++coverSeq
  return cutToGraphics(seq, Date.now())
}

/** After the switcher or the settings change: a cut away from the graphics by hand, or a look waiting on a key put on air. */
const syncGraphics = (): void => {
  const ready = graphicsSetup() !== null
  const was = graphicsReady
  graphicsReady = ready
  if (graphicsBack !== null) {
    // The operator has taken something else to air: the graphics are no longer this app's to give back.
    const { program } = state.switcher
    if (program !== null && atemInput(program) !== settings().atem.graphicsInput) {
      graphicsBack = null
      stopGraphicsTimer()
    }
    return
  }
  if (ready && !was && graphicsCovered && !graphicsTimer) void cutToGraphics(coverSeq, Date.now())
}

/* ------------------------------------------------- automatic switching */

const logChoice = (source: StreamSourceKey, reason: string, taken: boolean): void => {
  state.auto.log = [{ at: Date.now(), source, reason, taken }, ...state.auto.log].slice(0, LOG_MAX)
}

/**
 * What the app did since the last look, as an event a rule can cut on.
 * `note` false only takes in what is up now: what changed while switching was
 * not looking is not something that has just happened.
 */
const appEvents = (note = true): void => {
  const program = ctx?.services.program?.state()
  if (!program) return
  const now = Date.now()
  const c = program.content
  const key = !c ? '' : c.type === 'slide' ? `slide:${c.itemId}:${c.slideIndex}` : c.type === 'scripture' ? `verse:${c.ref}` : `${c.type}`
  const media = program.media ? `${program.media.type}:${program.media.value}` : ''
  let event: StreamAppEvent | null = null
  if (key !== lastContent) {
    if (!c) event = media ? null : 'clear'
    else if (c.type === 'scripture') event = 'scripture'
    else if (c.type === 'slide') {
      const item = ctx?.services.library?.getItem(c.itemId)
      event = item?.kind === 'song' ? (c.itemId !== lastItemId ? 'song' : null) : 'slides'
      lastItemId = c.itemId
    }
    lastContent = key
  }
  if (media !== lastMedia) {
    if (media) event = 'media'
    else if (!c) event = 'clear'
    lastMedia = media
  }
  if (event && note) memory = noteEvent(memory, event, now)
}

/** What a look can change that the page shows: told to the windows only when it does. */
const autoShown = (): string => {
  const a = state.auto
  return JSON.stringify([a.mode, a.suggestion, a.held, a.log[0]?.at ?? null, a.log.length, state.switcher.program, state.switcher.preview])
}

/**
 * Automatic switching looks again. Most looks change nothing, and the
 * state goes to every window, the stream window painting the stream among
 * them: it is sent only when something the page shows has changed. A cut
 * it makes is sent where it is made.
 */
const tick = (): void => {
  if (!ctx) return
  const shown = autoShown()
  look()
  if (autoShown() !== shown) publish()
}

const look = (): void => {
  const { auto } = settings()
  const { program, preview } = state.switcher
  state.auto.mode = auto.mode
  appEvents()
  // What was on air before switching began. Every change after is noted where it is made.
  if (memory.onAir.source === null && program) remember(program, { ruleId: null, manual: false })
  const rules = rulesNow()
  const now = Date.now()
  if (auto.mode === 'off') {
    offered = null
    state.auto.suggestion = null
    state.auto.held = null
    return
  }
  // A look filling the graphics screen is on air as that input: nothing cuts away from it until it goes.
  if (graphicsBack !== null) {
    offered = null
    state.auto.suggestion = null
    state.auto.held = 'graphics'
    return
  }
  const want = wanted(rules, memory, now, nameOf)
  state.auto.held = want && want.source !== program ? heldBack(rules, memory, now) : null
  const choice = decide(rules, memory, now, nameOf)
  if (!choice) {
    if (!want || want.source === program) {
      offered = null
      state.auto.suggestion = null
    }
    return
  }
  if (auto.mode === 'assist') {
    if (offered?.source !== choice.source) {
      offered = choice
      state.auto.suggestion = { source: choice.source, reason: choice.reason }
      logChoice(choice.source, choice.reason, false)
      if (preview !== choice.source) void toPreview(choice.source).catch((err) => log.warn(`stream: preview failed: ${String(err)}`))
    }
    return
  }
  offered = null
  state.auto.suggestion = null
  logChoice(choice.source, choice.reason, true)
  void toProgram(choice.source, auto.transition === 'cut' ? 'cut' : 'transition', { ruleId: choice.ruleId, manual: false }).catch((err) =>
    log.warn(`stream: automatic switch failed: ${String(err)}`)
  )
}

/**
 * Automatic switching runs while it is on and there is something to switch
 * between: not on a computer with no cameras added, nor with an ATEM that is
 * not connected.
 */
const syncTicking = (): void => {
  const on = !!ctx && ctx.settings().features.live && settings().auto.mode !== 'off' && state.switcher.sources.some((x) => x.kind === 'input')
  if (on && !tickTimer) {
    // A song begun before the first camera was added, or while the ATEM was away, does not cut to a camera now.
    appEvents(false)
    tickTimer = setInterval(tick, TICK_MS)
  }
  if (!on && tickTimer) {
    clearInterval(tickTimer)
    tickTimer = null
    offered = null
    state.auto.suggestion = null
    state.auto.held = null
  }
}

/* --------------------------------------------------------------- vision */

/** The signals as the page shows them: people, and movement in whole percent. */
const signalsShown = (signals: Record<string, SourceSignal>): string =>
  JSON.stringify(Object.entries(signals).map(([key, sig]) => [key, sig.people, Math.round(sig.motion * 100)]))

/**
 * What the stream window sees, twice a second while it looks. Switching takes
 * every reading; the windows are told only when what they show has changed.
 */
const takeSignals = (signals: Record<string, SourceSignal>): void => {
  const shown = signalsShown(state.auto.signals)
  state.auto.signals = signals
  memory = observe(rulesNow(), memory, signals, Date.now())
  if (signalsShown(signals) !== shown) publish()
}

const lookOnline = async (frame: { image: string; tiles: Array<{ source: string; label: string }> }): Promise<void> => {
  if (visionBusy || !ctx) return
  const ai = ctx.services.ai
  if (!ai?.configured()) {
    state.auto.vision = { state: 'failed', error: tr('Add an AI provider in Settings → AI providers, or set Vision to Offline.') }
    publish()
    return
  }
  visionBusy = true
  try {
    const jpeg = frame.image.replace(/^data:image\/jpeg;base64,/, '')
    const text = await ai.see({ system: VISION_SYSTEM, prompt: visionPrompt(frame.tiles), jpegBase64: jpeg, json: VISION_SCHEMA, maxTokens: 500 })
    const signals = parseVision(text, frame.tiles)
    state.auto.vision = { state: 'running', error: null }
    takeSignals(signals)
    // Seconds apart, and the vision's state may have changed with it.
    publish()
  } catch (err) {
    state.auto.vision = { state: 'failed', error: err instanceof Error ? err.message : String(err) }
    publish()
  } finally {
    visionBusy = false
  }
}

/* --------------------------------------------------------- stream window */

const needEngine = (): boolean => {
  if (!ctx || !ctx.settings().features.live) return false
  if (state.run || held || pageOpen) return true
  const s = settings()
  return isAtem() && s.auto.mode !== 'off' && atemStatus === 'connected' && !!s.atem.multiviewDevice
}

/**
 * Calls the stream window as a user's gesture: a page may capture itself only on one.
 *
 * Electron never answers a call whose window has gone, so whoever waits for
 * one is told of that here. A Stop would otherwise wait for good, and every
 * Start behind it.
 */
const callEngine = async (call: string): Promise<unknown> => {
  const win = getStreamWindow()
  if (!win) throw new Error(tr('The stream window is not open.'))
  let end: (err: Error) => void = () => undefined
  const gone = new Promise<never>((_resolve, reject) => (end = reject))
  waiting.add(end)
  try {
    return await Promise.race([win.webContents.executeJavaScript(`!window.__live ? Promise.reject(new Error('The stream window is not ready.')) : window.__live.${call}`, true), gone])
  } finally {
    waiting.delete(end)
  }
}

/** Starts the stream window recording the current run. */
const kickRecording = (): void => {
  const run = state.run
  if (!run || !state.engine.ready || state.engine.recording === run.generation) return
  callEngine(`stream(${JSON.stringify(run)})`).catch((err) => log.warn(`stream: could not start recording: ${String(err)}`))
}

/** Waits for the stream window to load. */
const engineReady = async (): Promise<void> => {
  const until = Date.now() + ENGINE_WAIT_MS
  while (!state.engine.ready) {
    if (Date.now() > until || !ctx) throw new Error(tr('The stream window did not open.'))
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
}

const capture: StreamCapture = {
  async prepare(id, options) {
    const s = settings()
    if (isAtem() && !s.atem.programDevice) throw new Error(tr('Choose a Program device in Settings → Live.'))
    held = state.run ? { width: state.run.width, height: state.run.height } : RESOLUTIONS[s.resolution]
    syncEngine()
    await engineReady()
    const kinds = (await callEngine(`prepare(${JSON.stringify({ take: id, ...held, fps: state.run?.fps ?? s.fps, ...options })})`)) as { video?: unknown; audio?: unknown } | undefined
    if (!kinds || typeof kinds.video !== 'string') throw new Error(tr('The stream window could not record.'))
    return { video: kinds.video, audio: typeof kinds.audio === 'string' ? kinds.audio : null }
  },
  async start(id) {
    await callEngine(`start(${Number(id)})`)
  },
  async pause(id, on) {
    await callEngine(`pause(${Number(id)}, ${on === true})`)
  },
  async stop(id) {
    await callEngine(`stop(${Number(id)})`)
  },
  release() {
    held = null
    syncEngine()
    publish()
  }
}

/**
 * The stream window crashed (windows.ts loads it again) or hangs (askEngine). Its
 * recording went with it, and a new one cannot carry on the old file mid-stream,
 * so a run on air reconnects from a clean start once the new page is ready.
 */
const engineGone = (): void => {
  state.engine = noEngine()
  unanswered = 0
  encoder?.kill()
  ctx?.services.recorder?.windowLost()
  for (const end of waiting) end(new Error(tr('The stream window stopped responding.')))
  publish()
}
const watched = new WeakSet<object>()

/**
 * Asks the stream window whether it is still there. A page that hangs says
 * nothing of it, and a crash is not always told of in time (Linux may first
 * write the whole of it to disk): the app would go on saying it records. One
 * that does not answer is closed and opened again.
 */
const askEngine = (): void => {
  const win = getStreamWindow()
  if (!win) {
    if (askTimer) clearInterval(askTimer)
    askTimer = null
    return
  }
  // Still loading: it is waited for elsewhere.
  if (!state.engine.ready) return
  if (unanswered >= UNANSWERED_MAX) {
    log.error('stream: the stream window does not answer; it is opened again')
    closeStreamWindow()
    engineGone()
    syncEngine()
    return
  }
  unanswered += 1
  win.webContents.executeJavaScript('0').then(
    () => {
      if (getStreamWindow() === win) unanswered = 0
    },
    () => undefined
  )
}

const syncEngine = (): void => {
  const s = settings()
  // On air or recording, the window stays the size it started at: what is made of it would change size midway.
  const { width, height } = state.run ?? held ?? RESOLUTIONS[s.resolution]
  if (needEngine()) {
    if (!getStreamWindow()) {
      state.engine = noEngine()
      unanswered = 0
    }
    const win = openStreamWindow(width, height)
    askTimer ??= setInterval(askEngine, ASK_MS)
    if (!watched.has(win)) {
      watched.add(win)
      win.webContents.on('render-process-gone', (_e, details) => {
        if (details.reason !== 'clean-exit') engineGone()
      })
    }
    hearStreamWindow(state.switcher.audio?.headphones?.on === true)
  } else if (getStreamWindow()) {
    closeStreamWindow()
    state.engine = noEngine()
    state.auto.signals = {}
  }
  const online = s.auto.vision === 'online' && s.auto.mode !== 'off' && needEngine()
  if (!online) state.auto.vision = { state: 'off', error: null }
  else if (state.auto.vision.state === 'off') state.auto.vision = { state: 'starting', error: null }
}

/* ------------------------------------------------------------- encoder */

const stopEncoder = (): void => {
  const child = encoder
  encoder = null
  if (!child) return
  try {
    child.stdin.end()
  } catch {
    // Already closed.
  }
  // It has a moment to send what it holds; then it goes.
  setTimeout(() => {
    if (child.exitCode === null) child.kill()
  }, 3000).unref?.()
}

const startEncoder = (binary: string, url: string, key: string): void => {
  generation += 1
  const s = settings()
  const { width, height } = held ?? RESOLUTIONS[s.resolution]
  state.run = { generation, width, height, fps: s.fps, videoKbps: s.videoKbps }
  encoderStderr = ''
  encoderCopies = state.engine.h264
  const child = spawn(binary, sendArgs(url, { copy: encoderCopies, kbps: s.videoKbps, fps: s.fps }), { windowsHide: true })
  encoder = child
  const read = progressReader((p) => {
    if (encoder !== child) return
    // Copying the picture, ffmpeg counts no frames of its own: what it has sent is the measure.
    const fps = p.fps || (p.seconds > 0 && p.speed > 0 ? settings().fps : 0)
    state.health = { kbps: p.kbps, fps, speed: p.speed, reconnects: state.health?.reconnects ?? 0 }
    if (p.seconds > 0 && p.kbps > 0 && state.status !== 'live') {
      state.status = 'live'
      state.startedAt ??= Date.now()
      state.error = null
      retries = 0
    }
    publish()
  })
  child.stdout.on('data', (d: Buffer) => read(d.toString()))
  child.stderr.on('data', (d: Buffer) => {
    encoderStderr = (encoderStderr + d.toString()).slice(-4000)
  })
  child.stdin.on('error', () => undefined)
  child.on('error', (err) => {
    encoderStderr += `\n${err.message}`
  })
  child.on('exit', (code) => {
    if (encoder !== child && encoder !== null) return
    encoder = null
    const why = encoderError(encoderStderr, key)
    if (wantLive) {
      // Dropped, not stopped: try again, a little later each time.
      state.status = 'reconnecting'
      state.error = why
      state.run = null
      state.health = { kbps: 0, fps: 0, speed: 0, reconnects: (state.health?.reconnects ?? 0) + 1 }
      log.warn(`stream: encoder exited (${code}): ${why}`)
      const wait = RETRY_MS[Math.min(retries, RETRY_MS.length - 1)]
      retries += 1
      retryTimer = setTimeout(() => {
        retryTimer = null
        if (wantLive) void begin().catch((err) => fail(err))
      }, wait)
    } else {
      state.status = 'idle'
      state.run = null
      state.health = null
      state.startedAt = null
    }
    syncEngine()
    publish()
  })
  syncEngine()
  kickRecording()
  publish()
}

const fail = (err: unknown): void => {
  wantLive = false
  stopEncoder()
  state.status = 'idle'
  state.run = null
  state.health = null
  state.startedAt = null
  state.error = err instanceof Error ? err.message : String(err)
  syncEngine()
  publish()
}

const ensureEncoder = async (): Promise<string> => {
  const found = findEncoder(ctx!.paths.models)
  if (found) {
    state.ffmpeg = { state: 'ready', percent: 100, error: null }
    return found
  }
  state.ffmpeg = { state: 'installing', percent: 0, error: null }
  publish()
  try {
    const bin = await installEncoder(ctx!.paths.models, (percent) => {
      state.ffmpeg = { state: 'installing', percent, error: null }
      publish()
    })
    state.ffmpeg = { state: 'ready', percent: 100, error: null }
    publish()
    return bin
  } catch (err) {
    state.ffmpeg = { state: 'failed', percent: 0, error: err instanceof Error ? err.message : String(err) }
    publish()
    throw err
  }
}

/** Starts (or restarts) sending from this computer. */
const begin = async (): Promise<void> => {
  const s = settings()
  const key = ctx?.services.secrets?.getNamed('stream-key') ?? null
  const url = key ? ingestUrl(s, key) : null
  if (!key || !url) throw new Error(s.service === 'custom' && !s.serverUrl ? tr('Enter the server address in Settings → Live.') : tr('Add the stream key in Settings → Live.'))
  if (isAtem() && !s.atem.programDevice) throw new Error(tr('Choose a Program device in Settings → Live.'))
  const binary = await ensureEncoder()
  if (!wantLive) return
  startEncoder(binary, url, key)
}

const start = async (): Promise<StreamState> => {
  if (!ctx) throw new Error(tr('stream: not started'))
  const s = settings()
  if (atemSends()) {
    if (!atem?.connected) throw new Error(tr('Connect to the switcher first.'))
    const key = ctx.services.secrets?.getNamed('stream-key') ?? null
    if (!key) throw new Error(tr('Add the stream key in Settings → Live.'))
    const server = s.service === 'youtube' ? YOUTUBE_RTMP : s.serverUrl
    if (!server) throw new Error(tr('Enter the server address in Settings → Live.'))
    await atem.setStreamingService(server, key, s.service === 'youtube' ? 'YouTube' : 'Custom')
    await atem.command({ kind: 'streaming', on: true })
    return state
  }
  if (state.status !== 'idle') return state
  wantLive = true
  retries = 0
  state.status = 'starting'
  state.error = null
  state.startedAt = null
  state.health = { kbps: 0, fps: 0, speed: 0, reconnects: 0 }
  publish()
  try {
    await begin()
  } catch (err) {
    fail(err)
    throw err
  }
  return state
}

const stop = async (): Promise<StreamState> => {
  const own = atemSends() ? state.switcher.streaming : null
  if (atem?.connected && own && own.state !== 'idle') await atem.command({ kind: 'streaming', on: false })
  wantLive = false
  if (retryTimer) clearTimeout(retryTimer)
  retryTimer = null
  if (encoder) {
    state.status = 'stopping'
    state.run = null
    stopEncoder()
  } else if (!atemSends()) {
    state.status = 'idle'
    state.run = null
    state.health = null
    state.startedAt = null
  }
  syncEngine()
  publish()
  return state
}

/** The ATEM's own stream, as the stream's status, when the ATEM sends it. */
const mirrorAtemStreaming = (): void => {
  if (!atemSends()) return
  const own = state.switcher.streaming
  const st = own?.state ?? 'idle'
  state.status = st === 'streaming' ? 'live' : st === 'connecting' ? 'starting' : st === 'stopping' ? 'stopping' : 'idle'
  state.startedAt = st === 'streaming' ? (state.startedAt ?? Date.now() - (own?.seconds ?? 0) * 1000) : null
  state.health = st === 'streaming' ? { kbps: own?.kbps ?? 0, fps: atem?.frameRate ?? 30, speed: 1, reconnects: 0 } : null
}

const onAtemView = (view: SwitcherView): void => {
  const was = atemStatus
  atemStatus = view.status
  if (!ctx) return
  if (!isAtem()) {
    if (was !== view.status) syncEngine()
    return
  }
  const recorded = state.switcher.recording
  state.switcher = view
  const { program } = view
  if (program !== null && program !== lastAtemProgram) {
    // A change this app did not ask for came from the switcher's own panel: the operator's.
    if (expectAtemProgram !== program && lastAtemProgram !== null) remember(program, MANUAL)
    expectAtemProgram = null
    lastAtemProgram = program
  }
  mirrorAtemStreaming()
  if (recorded?.state !== view.recording?.state || recorded?.seconds !== view.recording?.seconds) ctx.services.recorder?.refresh()
  syncGraphics()
  // Its inputs are the sources: automatic switching has something to switch once they arrive.
  syncTicking()
  if (was !== view.status) syncEngine()
  publish()
}

/* --------------------------------------------------------------- module */

/** The settings the stream was last set up from: any other change to the settings leaves it as it is. */
let settingsSeen = ''
let switcherSeen: StreamSettings['switcher'] | null = null

const connectSaved = (): void => {
  const { address } = settings().atem
  if (address) void atem?.connect(address).catch((err) => log.warn(`stream: could not connect to the switcher: ${String(err)}`))
}

const onSettings = (next: Settings): void => {
  const s = next.stream
  const seen = JSON.stringify([next.features.live, s, next.inputs, next.recorder.where])
  if (seen === settingsSeen) return
  settingsSeen = seen
  // Its own saves come back as they went; anything else was changed elsewhere (an import, another desk).
  if (!panelToSave && JSON.stringify(s.panel) !== JSON.stringify(soft!.settings)) soft!.load(s.panel)
  soft!.setInputs(next.inputs.video, next.inputs.audio, s.auto.lead)
  if (switcherSeen !== null && switcherSeen !== s.switcher) {
    // The other switcher: what was on air on the last one says nothing about this one.
    memory = emptyMemory()
    offered = null
    state.auto.suggestion = null
    state.auto.held = null
    lastAtemProgram = expectAtemProgram = null
    if (!state.run) Object.assign(state, { status: 'idle', startedAt: null, health: null })
    if (s.switcher === 'atem' && next.features.live) connectSaved()
    else void atem?.disconnect().catch(() => undefined)
  }
  switcherSeen = s.switcher
  state.auto.mode = s.auto.mode
  syncSwitcher()
  mirrorAtemStreaming()
  syncGraphics()
  syncTicking()
  syncEngine()
  if (isAtem()) ctx?.services.recorder?.refresh()
  publish()
}

/** What the app has that the switcher shows, its screens and the macros, as last seen. */
let contextSeen = ''
const onAppEvent = (event: MainEvent): void => {
  if (!ctx || (event.type !== 'program:state' && event.type !== 'library:changed') || isAtem()) return
  const { screens, macros, outs } = softContext()
  const seen = JSON.stringify([screens, macros, outs])
  if (seen === contextSeen) return
  contextSeen = seen
  softChanged()
}
let unsubscribe: (() => void) | null = null

const mod: ServiceModule = {
  name: 'stream',

  register(context) {
    ctx = context
    state = initialState()
    graphicsCovered = false
    graphicsCameras = []
    graphicsBack = null
    graphicsReady = false
    if (!leaveCheckAdded) {
      leaveCheckAdded = true
      addLeaveCheck(() => (wantLive ? 'the stream' : null))
    }
    memory = emptyMemory()
    const createAtem = async (): Promise<AtemLike> => {
      if (process.env.AUTOSERMON_FAKE_ATEM === '1') {
        const { FakeAtem } = await import('./atem-fake')
        return new FakeAtem()
      }
      // Loaded on first use: a church that never connects a switcher never loads it.
      const { Atem } = await import('atem-connection')
      return new Atem({ disableMultithreaded: true }) as unknown as AtemLike
    }
    atem = new AtemController(createAtem, {
      view: onAtemView,
      levels: (levels) => pageOpen && toOperator({ type: 'stream:levels', levels }),
      log: (m) => log.info(m)
    })
    soft = new SoftSwitcher({
      now: Date.now,
      later: (ms, fn) => {
        const t = setTimeout(fn, ms)
        return () => clearTimeout(t)
      },
      changed: softChanged,
      save: savePanel,
      media: (id) => {
        const asset = context.services.media?.get(id)
        return asset && asset.kind !== 'audio'
          ? { id: asset.id, name: asset.name, clip: asset.kind === 'video', durationMs: asset.duration ? Math.round(asset.duration * 1000) : null }
          : null
      }
    })
    state.ffmpeg = findEncoder(context.paths.models) ? { state: 'ready', percent: 100, error: null } : { state: 'missing', percent: 0, error: null }
    settingsSeen = contextSeen = ''
    switcherSeen = null
    held = null
    onSettings(context.settings())
    context.onSettingsChanged(onSettings)

    unsubscribe ??= onMainEvent(onAppEvent)

    context.services.stream = { state: () => state, command, capture }

    context.handle('stream:state', async () => state)
    context.handle('stream:graphicsCover', graphicsCover)
    context.handle('stream:setKey', async (key: string) => {
      if (typeof key !== 'string' || !key.trim()) throw new Error(tr('Paste the stream key.'))
      if (key.trim().length > 400 || /\s/.test(key.trim())) throw new Error(tr('That is not a valid stream key.'))
      await context.services.secrets?.setNamed('stream-key', key)
    })
    context.handle('stream:clearKey', async () => context.services.secrets?.clearNamed('stream-key'))
    context.handle('stream:start', async () => start())
    context.handle('stream:stop', async () => stop())
    context.handle('stream:installEncoder', async () => {
      await ensureEncoder()
      return state
    })
    context.handle('stream:preview', async (source: StreamSourceKey) => command({ kind: 'preview', source }))
    context.handle('stream:program', async (source: StreamSourceKey) => command({ kind: 'program', source }))
    context.handle('stream:cut', async () => command({ kind: 'cut' }))
    context.handle('stream:transition', async () => command({ kind: 'auto' }))
    context.handle('stream:command', command)
    context.handle('stream:take', async () => {
      const choice = offered
      if (!choice) throw new Error(tr('There is no suggestion to take.'))
      offered = null
      state.auto.suggestion = null
      state.auto.log = state.auto.log.map((l, i) => (i === 0 && l.source === choice.source ? { ...l, taken: true } : l))
      const how = settings().auto.transition === 'cut' ? 'cut' : 'transition'
      await toProgram(choice.source, how, { ruleId: choice.ruleId, manual: false })
      publish()
    })
    context.handle('stream:setAutoMode', async (mode) => {
      if (mode !== 'off' && mode !== 'assist' && mode !== 'auto') throw new Error(tr('Automatic switching is Off, Assist or Auto.'))
      await context.patchSettings({ stream: { auto: { mode } } })
    })
    context.handle('stream:visionFiles', async () => {
      const [runtime, model] = await Promise.all([visionRuntime(), visionModel(context.paths.models)])
      const buf = (b: Buffer): ArrayBuffer => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer
      return { loader: runtime.loader, wasm: buf(runtime.wasm), model: buf(model) }
    })
    context.handle('stream:watch', async (open: boolean) => {
      pageOpen = open === true
      atem?.meter(pageOpen)
      syncEngine()
      publish()
    })
    context.handle('stream:engineChunk', async (gen: number, chunk: ArrayBuffer) => {
      const child = encoder
      if (!child || gen !== state.run?.generation || !(chunk instanceof ArrayBuffer || ArrayBuffer.isView(chunk))) return
      if (child.stdin.writableLength > BACKLOG_BYTES) {
        // The connection cannot keep up: start again rather than fall minutes behind.
        log.warn('stream: the encoder fell behind; reconnecting')
        child.kill()
        return
      }
      const data = ArrayBuffer.isView(chunk) ? Buffer.from(chunk.buffer, chunk.byteOffset, chunk.byteLength) : Buffer.from(chunk)
      child.stdin.write(data)
    })
    context.handle('stream:engineStatus', async (status) => {
      state.engine = {
        ready: status?.ready === true,
        devices: status && typeof status.devices === 'object' ? status.devices : {},
        error: typeof status?.error === 'string' ? status.error.slice(0, 300) : null,
        h264: status?.h264 !== false,
        recording: typeof status?.recording === 'number' ? status.recording : null,
        cameras: coerceReported(status?.cameras)
      }
      if (!isAtem()) syncSwitcher()
      // Started before the window said it cannot record H.264: start again, making it here.
      if (encoder && state.engine.ready && encoderCopies !== state.engine.h264) encoder.kill()
      // A window that has just loaded, or reloaded, picks up the run on air.
      kickRecording()
      publish()
    })
    context.handle('stream:engineSignals', async (signals) => {
      if (settings().auto.vision !== 'offline' || !signals || typeof signals !== 'object') return
      const clean: Record<string, SourceSignal> = {}
      for (const [key, sig] of Object.entries(signals)) {
        if (!state.switcher.sources.some((x) => x.key === key) || !sig) continue
        const people = typeof sig.people === 'number' && Number.isFinite(sig.people) ? Math.max(0, Math.round(sig.people)) : null
        const motion = typeof sig.motion === 'number' && Number.isFinite(sig.motion) ? Math.min(1, Math.max(0, sig.motion)) : 0
        clean[key] = { people, motion }
      }
      takeSignals(clean)
    })
    context.handle('stream:engineFrame', async (frame) => {
      const s = settings()
      if (s.auto.vision !== 'online' || s.auto.mode === 'off' || !frame || typeof frame.image !== 'string' || !Array.isArray(frame.tiles)) return
      if (frame.image.length > 3_000_000) return
      void lookOnline(frame)
    })
    // Answers whether anyone is looking: the window reads its meters only while they are.
    context.handle('stream:engineLevels', async (levels: SwitcherLevels) => {
      if (!pageOpen || isAtem() || !levels || !Array.isArray(levels.master) || typeof levels.channels !== 'object') return false
      toOperator({ type: 'stream:levels', levels: { channels: levels.channels, master: levels.master } })
      return true
    })
    context.handle('atem:connect', async (address?: string) => {
      const target = typeof address === 'string' && address.trim() ? address.trim() : settings().atem.address
      if (target && target !== settings().atem.address) await context.patchSettings({ stream: { atem: { address: target } } })
      return atem!.connect(target)
    })
    context.handle('atem:disconnect', async () => atem!.disconnect())
  },

  ready() {
    // A church that switches with an ATEM finds it connected when the app opens.
    if (!ctx || !ctx.settings().features.live) return
    if (isAtem()) connectSaved()
    // The screens and the macros are there by now.
    else softChanged()
  },

  async dispose() {
    wantLive = false
    if (tickTimer) clearInterval(tickTimer)
    if (retryTimer) clearTimeout(retryTimer)
    if (askTimer) clearInterval(askTimer)
    tickTimer = retryTimer = askTimer = null
    flushPanel()
    unsubscribe?.()
    unsubscribe = null
    soft?.dispose()
    stopGraphicsTimer()
    const child = encoder
    encoder = null
    if (child) {
      try {
        child.stdin.end()
      } catch {
        // Already closed.
      }
      child.kill()
    }
    closeStreamWindow()
    await atem?.dispose().catch(() => undefined)
    atem = null
    soft = null
    ctx = null
  }
}

export default mod

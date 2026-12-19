/**
 * The stream: a switcher, an encoder, and automatic switching.
 *
 * Two ways to make the picture. With this computer as the switcher, the
 * stream window (stream-engine.tsx) lays the overlay screen's layers over the
 * camera on air and records itself; the H.264 it makes is handed to ffmpeg,
 * which sends it to YouTube. With an ATEM, the switcher makes the picture and
 * this drives its panel over the network; the ATEM can send the stream
 * itself, or this computer can send the program it feeds back over USB.
 *
 * Either way the same calls switch it — preview, program, cut, transition —
 * so the Stream page, the assistant and automatic switching need not know
 * which switcher it is. Automatic switching (shared/autoswitch.ts) takes what
 * the stream window sees on each source and what the app does, and either
 * puts its choice on Preview for the operator (Assist) or takes it (Auto).
 */
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import type { ServiceContext, ServiceModule } from '../../context'
import type {
  AtemCommand,
  AtemView,
  Settings,
  StreamAppEvent,
  StreamSettings,
  StreamSource,
  StreamSourceKey,
  StreamState
} from '../../../shared/types'
import { decide, emptyMemory, heldBack, noteCut, noteEvent, observe, resolveRules, wanted, type SourceSignal, type SwitchChoice } from '../../../shared/autoswitch'
import { RESOLUTIONS, YOUTUBE_RTMP, ingestUrl, keyedOnAir, sourceName } from '../../../shared/stream'
import { KEY_SHARE_MAX, keyShare } from '../../../shared/cover'
import { closeStreamWindow, getProjectionWindow, getStreamWindow, openStreamWindow } from '../../windows'
import { addLeaveCheck } from '../../closeGuard'
import { log } from '../../log'
import { AtemController, type AtemLike } from './atem'
import { offView } from './atem-view'
import { encoderError, findEncoder, installEncoder, progressReader, sendArgs } from './encoder'
import { parseVision, VISION_SCHEMA, VISION_SYSTEM, visionModel, visionPrompt, visionRuntime } from './vision'

declare module '../../context' {
  interface Services {
    stream?: {
      state: () => StreamState
    }
  }
}

/** How often automatic switching looks again. */
const TICK_MS = 500
/** How long a reconnect waits, doubling each time, up to the last. */
const RETRY_MS = [2000, 4000, 8000, 15000]
/** Recording the encoder has not taken yet, past which the connection is too slow to keep up. */
const BACKLOG_BYTES = 32 * 1024 * 1024
const LOG_MAX = 12

let ctx: ServiceContext | null = null
let atem: AtemController | null = null
let encoder: ChildProcessWithoutNullStreams | null = null
let encoderStderr = ''
/** Whether the running encoder passes the picture through (the window records H.264) or makes it. */
let encoderCopies = true
let tickTimer: ReturnType<typeof setInterval> | null = null
let retryTimer: ReturnType<typeof setTimeout> | null = null
let mixTimer: ReturnType<typeof setTimeout> | null = null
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
let expectAtemProgram: number | null = null
let lastAtemProgram: number | null = null
/** The graphics screen's last word: a look fills it now. */
let graphicsCovered = false
/** What was on air before this app cut to the graphics input; null while the graphics are not on air by its cut. */
let graphicsBack: number | null = null
/** Counted up at each word from the graphics screen: a slow look at its picture acts only on the latest. */
let coverSeq = 0
let graphicsTimer: ReturnType<typeof setTimeout> | null = null
/** Whether everything cutting to the graphics needs was there at the last look. */
let graphicsReady = false
let lastContent = ''
let lastItemId: string | null = null
let lastMedia = ''
let visionBusy = false

const initialState = (): StreamState => ({
  status: 'idle',
  error: null,
  startedAt: null,
  health: null,
  run: null,
  ffmpeg: { state: 'missing', percent: 0, error: null },
  sources: [],
  program: null,
  preview: null,
  mix: null,
  overlay: true,
  engine: { ready: false, devices: {}, error: null, h264: true, recording: null },
  auto: { mode: 'assist', suggestion: null, held: null, signals: {}, vision: { state: 'off', error: null }, log: [] },
  atem: offView()
})

let state: StreamState = initialState()

const settings = (): StreamSettings => {
  if (!ctx) throw new Error('stream: not started')
  return ctx.settings().stream
}

/** Sent to every window once per turn of the event loop, however many changes it held. */
const publish = (): void => {
  if (publishQueued) return
  publishQueued = true
  setImmediate(() => {
    publishQueued = false
    ctx?.emit({ type: 'stream:state', state })
  })
}

/* ------------------------------------------------------------- sources */

const atemInputs = (): Array<{ id: number; name: string }> => state.atem.inputs.map((i) => ({ id: i.id, name: i.long || i.short }))

const sourcesNow = (s: StreamSettings): StreamSource[] =>
  s.switcher === 'app'
    ? [...s.cameras.map((c) => ({ key: `cam:${c.id}`, name: c.name })), { key: 'slides', name: 'Slides' }]
    : atemInputs().map((i) => ({ key: `atem:${i.id}`, name: i.name }))

const nameOf = (key: StreamSourceKey): string => sourceName(key, { cameras: settings().cameras, atemInputs: atemInputs() })

const atemInput = (key: StreamSourceKey): number => {
  const m = /^atem:(\d+)$/.exec(key)
  if (!m) throw new Error(`${nameOf(key)} is not on the switcher.`)
  return Number(m[1])
}

const requireSource = (key: unknown): StreamSourceKey => {
  if (typeof key !== 'string' || !state.sources.some((s) => s.key === key)) {
    throw new Error(typeof key === 'string' ? `There is no source “${key}” on the switcher.` : 'Name a source on the switcher.')
  }
  return key
}

/** What the switcher has on air and next, from whichever switcher it is. */
const syncBuses = (s: StreamSettings): void => {
  state.sources = sourcesNow(s)
  if (s.switcher === 'atem') {
    const me = state.atem.me
    state.program = me ? `atem:${me.program}` : null
    state.preview = me ? `atem:${me.preview}` : null
    state.mix = null
    return
  }
  const keys = state.sources.map((x) => x.key)
  if (!state.program || !keys.includes(state.program)) {
    state.program = s.auto.lead && keys.includes(s.auto.lead) ? s.auto.lead : (keys[0] ?? null)
  }
  if (!state.preview || !keys.includes(state.preview) || state.preview === state.program) {
    state.preview = keys.find((k) => k !== state.program) ?? null
  }
}

/* ------------------------------------------------------------ switching */

type By = { ruleId: string | null; manual: boolean }

const remember = (source: StreamSourceKey | null, by: By): void => {
  memory = noteCut(memory, source, Date.now(), by)
}

const toPreview = async (key: StreamSourceKey): Promise<void> => {
  const s = settings()
  if (s.switcher === 'atem') return atem!.command({ kind: 'preview', input: atemInput(key) })
  state.preview = key
  publish()
}

const finishMix = (): void => {
  if (mixTimer) clearTimeout(mixTimer)
  mixTimer = null
  state.mix = null
  publish()
}

/** Preview to air on this computer's switcher: at once, or mixed. */
const takeLocal = (how: 'cut' | 'transition'): void => {
  const s = settings()
  const from = state.program
  const to = state.preview
  if (!to) throw new Error('Nothing is on Preview.')
  state.program = to
  state.preview = from
  if (how === 'transition' && s.transition.style === 'mix' && from) {
    if (mixTimer) clearTimeout(mixTimer)
    state.mix = { from, startedAt: Date.now(), durationMs: s.transition.durationMs }
    mixTimer = setTimeout(finishMix, s.transition.durationMs)
  } else state.mix = null
  publish()
}

/** Preview to air, on whichever switcher it is. */
const take = async (how: 'cut' | 'transition', by: By): Promise<void> => {
  const s = settings()
  const target = state.preview
  if (s.switcher === 'atem') {
    if (target) expectAtemProgram = atemInput(target)
    await atem!.command({ kind: how === 'cut' ? 'cut' : 'auto' })
  } else takeLocal(how)
  remember(target, by)
}

/** A source straight to air: a cut, or a transition through Preview. */
const toProgram = async (key: StreamSourceKey, how: 'cut' | 'transition', by: By): Promise<void> => {
  const s = settings()
  if (key === state.program) {
    if (by.manual) remember(key, by)
    return
  }
  if (how === 'transition') {
    await toPreview(key)
    if (s.switcher === 'atem') state.preview = key
    return take('transition', by)
  }
  if (s.switcher === 'atem') {
    expectAtemProgram = atemInput(key)
    await atem!.command({ kind: 'program', input: expectAtemProgram })
  } else {
    if (state.preview === key) state.preview = state.program
    state.program = key
    state.mix = null
    publish()
  }
  remember(key, by)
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
const graphicsScreen = (): { input: number; outputId: string; key: string } | null => {
  const g = settings().atem
  if (g.graphicsInput === null || !g.graphicsOutputId) return null
  const output = ctx?.services.program?.state().outputs.find((o) => o.id === g.graphicsOutputId)
  if (!output?.enabled || !output.background) return null
  return { input: g.graphicsInput, outputId: g.graphicsOutputId, key: output.background }
}

/** What cutting to the graphics needs: an ATEM that keys the graphics input on air, and a screen with a key colour. */
const graphicsSetup = (): { input: number; outputId: string; key: string } | null => {
  const s = settings()
  if (s.switcher !== 'atem' || !s.atem.cutToGraphics || !atem?.connected) return null
  const screen = graphicsScreen()
  if (!screen || !state.atem.inputs.some((i) => i.id === screen.input)) return null
  return keyedOnAir(state.atem, screen.input) ? screen : null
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
    return keyShare(small.toBitmap(), key) <= KEY_SHARE_MAX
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
  const onAir = state.atem.me?.program ?? null
  // Already there: the operator's own cut, theirs to take away.
  if (onAir === null || onAir === g.input) return
  if (!(await keyFree(g.outputId, g.key))) {
    if (seq === coverSeq && Date.now() - since < GRAPHICS_WAIT_MS) graphicsTimer = setTimeout(() => void cutToGraphics(seq, since), GRAPHICS_LOOK_MS)
    return
  }
  const from = state.atem.me?.program ?? null
  if (seq !== coverSeq || !graphicsCovered || graphicsBack !== null || from === null || from === g.input || !atem?.connected) return
  graphicsBack = from
  expectAtemProgram = g.input
  try {
    await atem.command({ kind: 'program', input: g.input })
  } catch (err) {
    graphicsBack = null
    log.warn(`stream: cut to the graphics failed: ${String(err)}`)
    return
  }
  remember(`atem:${g.input}`, { ruleId: null, manual: false })
  logChoice(`atem:${g.input}`, 'A look filled the graphics screen', true)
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
  const input = settings().atem.graphicsInput
  if (!atem?.connected || state.atem.me?.program !== input || !state.atem.inputs.some((i) => i.id === back)) return publish()
  expectAtemProgram = back
  try {
    await atem.command({ kind: 'program', input: back })
  } catch (err) {
    log.warn(`stream: back from the graphics failed: ${String(err)}`)
    return publish()
  }
  remember(`atem:${back}`, { ruleId: null, manual: false })
  logChoice(`atem:${back}`, 'The look left the graphics screen', true)
  publish()
}

/** The graphics screen's word: whether a look fills it now. */
const graphicsCover = async (outputId: unknown, covered: unknown): Promise<void> => {
  if (typeof outputId !== 'string') return
  const mine = outputId === settings().atem.graphicsOutputId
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
    const program = state.atem.me?.program
    if (program !== undefined && program !== settings().atem.graphicsInput) {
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
  return JSON.stringify([a.mode, a.suggestion, a.held, a.log[0]?.at ?? null, a.log.length, state.program, state.preview])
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
  const s = settings()
  const auto = s.auto
  state.auto.mode = auto.mode
  appEvents()
  // What was on air before switching began. Every change after is noted where it is made.
  if (memory.onAir.source === null && state.program) remember(state.program, { ruleId: null, manual: false })
  const rules = resolveRules(auto, state.sources.map((x) => x.key))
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
  state.auto.held = want && want.source !== state.program ? heldBack(rules, memory, now) : null
  const choice = decide(rules, memory, now, nameOf)
  if (!choice) {
    if (!want || want.source === state.program) {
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
      if (state.preview !== choice.source) void toPreview(choice.source).catch((err) => log.warn(`stream: preview failed: ${String(err)}`))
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
  const on = !!ctx && ctx.settings().features.stream && settings().auto.mode !== 'off' && state.sources.some((x) => x.key !== 'slides')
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
  const s = settings()
  const shown = signalsShown(state.auto.signals)
  state.auto.signals = signals
  memory = observe(resolveRules(s.auto, state.sources.map((x) => x.key)), memory, signals, Date.now())
  if (signalsShown(signals) !== shown) publish()
}

const lookOnline = async (frame: { image: string; tiles: Array<{ source: string; label: string }> }): Promise<void> => {
  if (visionBusy || !ctx) return
  const ai = ctx.services.ai
  if (!ai?.configured()) {
    state.auto.vision = { state: 'failed', error: 'Add an AI provider in Settings → AI providers, or set Vision to Offline.' }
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
  if (!ctx || !ctx.settings().features.stream) return false
  const s = settings()
  if (state.run) return true
  if (pageOpen) return true
  return s.switcher === 'atem' && s.auto.mode !== 'off' && state.atem.status === 'connected' && !!s.atem.multiviewDevice
}

/**
 * Starts the stream window recording the current run. A page may capture
 * itself only on a user's gesture, so it is started from here as one.
 */
const kickRecording = (): void => {
  const win = getStreamWindow()
  const run = state.run
  if (!win || !run || !state.engine.ready || state.engine.recording === run.generation) return
  const { audioDevice: audio, audioDeviceIndex: audioIndex = 0 } = settings()
  win.webContents
    .executeJavaScript(`window.__streamRecord && window.__streamRecord(${JSON.stringify({ ...run, audio, audioIndex })})`, true)
    .catch((err) => log.warn(`stream: could not start recording: ${String(err)}`))
}

/**
 * The stream page crashed (windows.ts loads it again). Its recording went with
 * it, and a new one cannot carry on the old file mid-stream, so a run on air
 * reconnects from a clean start once the reloaded page is ready.
 */
const engineGone = (): void => {
  state.engine = { ready: false, devices: {}, error: null, h264: true, recording: null }
  encoder?.kill()
  publish()
}
const watched = new WeakSet<object>()

const syncEngine = (): void => {
  const s = settings()
  // On air, the window stays the size the stream started at: the recording of it would change size mid-stream.
  const { width, height } = state.run ?? RESOLUTIONS[s.resolution]
  if (needEngine()) {
    if (!getStreamWindow()) state.engine = { ready: false, devices: {}, error: null, h264: true, recording: null }
    const win = openStreamWindow(width, height)
    if (!watched.has(win)) {
      watched.add(win)
      win.webContents.on('render-process-gone', (_e, details) => {
        if (details.reason !== 'clean-exit') engineGone()
      })
    }
  } else if (getStreamWindow()) {
    closeStreamWindow()
    state.engine = { ready: false, devices: {}, error: null, h264: true, recording: null }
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
  const { width, height } = RESOLUTIONS[s.resolution]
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
  if (!key || !url) throw new Error(s.service === 'custom' && !s.serverUrl ? 'Enter the server address in Settings → Stream.' : 'Add the stream key in Settings → Stream.')
  if (s.switcher === 'atem' && !s.atem.programDevice) {
    throw new Error('Choose a Program device in Settings → Stream → Switcher.')
  }
  const binary = await ensureEncoder()
  if (!wantLive) return
  startEncoder(binary, url, key)
}

const start = async (): Promise<StreamState> => {
  if (!ctx) throw new Error('stream: not started')
  const s = settings()
  if (s.sender === 'atem') {
    if (!atem?.connected) throw new Error('Connect to the switcher first.')
    const key = ctx.services.secrets?.getNamed('stream-key') ?? null
    if (!key) throw new Error('Add the stream key in Settings → Stream.')
    const server = s.service === 'youtube' ? YOUTUBE_RTMP : s.serverUrl
    if (!server) throw new Error('Enter the server address in Settings → Stream.')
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
  const s = settings()
  if (s.sender === 'atem' && atem?.connected && state.atem.streaming && state.atem.streaming.state !== 'idle') {
    await atem.command({ kind: 'streaming', on: false })
  }
  wantLive = false
  if (retryTimer) clearTimeout(retryTimer)
  retryTimer = null
  if (encoder) {
    state.status = 'stopping'
    state.run = null
    stopEncoder()
  } else if (s.sender === 'app') {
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
const mirrorAtemStreaming = (view: AtemView): void => {
  const s = settings()
  if (s.sender !== 'atem') return
  const st = view.streaming?.state ?? 'idle'
  state.status = st === 'streaming' ? 'live' : st === 'connecting' ? 'starting' : st === 'stopping' ? 'stopping' : 'idle'
  state.startedAt = st === 'streaming' ? (state.startedAt ?? Date.now() - (view.streaming?.seconds ?? 0) * 1000) : null
  state.health = st === 'streaming' ? { kbps: view.streaming?.kbps ?? 0, fps: view.frameRate, speed: 1, reconnects: 0 } : null
}

const onAtemView = (view: AtemView): void => {
  const was = state.atem.status
  state.atem = view
  const s = settings()
  if (s.switcher === 'atem') {
    syncBuses(s)
    const program = view.me?.program ?? null
    if (program !== null && program !== lastAtemProgram) {
      // A change this app did not ask for came from the switcher's own panel: the operator's.
      if (expectAtemProgram !== program && lastAtemProgram !== null) remember(`atem:${program}`, { ruleId: null, manual: true })
      expectAtemProgram = null
      lastAtemProgram = program
    }
  }
  mirrorAtemStreaming(view)
  syncGraphics()
  // Its inputs are the sources: automatic switching has something to switch once they arrive.
  syncTicking()
  if (was !== view.status) syncEngine()
  publish()
}

/* --------------------------------------------------------------- module */

/** The settings the stream was last set up from: any other change to the settings leaves it as it is. */
let settingsSeen = ''

const onSettings = (next: Settings): void => {
  const s = next.stream
  const seen = JSON.stringify([next.features.stream, s])
  if (seen === settingsSeen) return
  settingsSeen = seen
  state.auto.mode = s.auto.mode
  syncBuses(s)
  syncGraphics()
  syncTicking()
  syncEngine()
  publish()
}

const mod: ServiceModule = {
  name: 'stream',

  register(context) {
    ctx = context
    state = initialState()
    graphicsCovered = false
    graphicsBack = null
    graphicsReady = false
    if (!leaveCheckAdded) {
      leaveCheckAdded = true
      // The stream has its own window: closing the operator's (on a Mac) leaves it on air.
      addLeaveCheck(() => (wantLive ? 'the stream' : null), { stopsWithWindow: false })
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
    atem = new AtemController(createAtem, onAtemView, (m) => log.info(m))
    state.ffmpeg = findEncoder(context.paths.models) ? { state: 'ready', percent: 100, error: null } : { state: 'missing', percent: 0, error: null }
    settingsSeen = ''
    onSettings(context.settings())
    context.onSettingsChanged(onSettings)

    context.services.stream = { state: () => state }

    context.handle('stream:state', async () => state)
    context.handle('stream:graphicsCover', graphicsCover)
    context.handle('stream:setKey', async (key: string) => {
      if (typeof key !== 'string' || !key.trim()) throw new Error('Paste the stream key.')
      if (key.trim().length > 400 || /\s/.test(key.trim())) throw new Error('That is not a valid stream key.')
      await context.services.secrets?.setNamed('stream-key', key)
    })
    context.handle('stream:clearKey', async () => context.services.secrets?.clearNamed('stream-key'))
    context.handle('stream:start', async () => start())
    context.handle('stream:stop', async () => stop())
    context.handle('stream:installEncoder', async () => {
      await ensureEncoder()
      return state
    })
    context.handle('stream:preview', async (source: StreamSourceKey) => {
      const key = requireSource(source)
      await toPreview(key)
      if (settings().switcher === 'atem') state.preview = key
      publish()
    })
    context.handle('stream:program', async (source: StreamSourceKey) => {
      await toProgram(requireSource(source), 'cut', { ruleId: null, manual: true })
      publish()
    })
    context.handle('stream:cut', async () => take('cut', { ruleId: null, manual: true }))
    context.handle('stream:transition', async () => take('transition', { ruleId: null, manual: true }))
    context.handle('stream:take', async () => {
      const choice = offered
      if (!choice) throw new Error('There is no suggestion to take.')
      offered = null
      state.auto.suggestion = null
      state.auto.log = state.auto.log.map((l, i) => (i === 0 && l.source === choice.source ? { ...l, taken: true } : l))
      const how = settings().auto.transition === 'cut' ? 'cut' : 'transition'
      await toProgram(choice.source, how, { ruleId: choice.ruleId, manual: false })
      publish()
    })
    context.handle('stream:setOverlay', async (on: boolean) => {
      state.overlay = on === true
      publish()
    })
    context.handle('stream:setAutoMode', async (mode) => {
      if (mode !== 'off' && mode !== 'assist' && mode !== 'auto') throw new Error('Automatic switching is Off, Assist or Auto.')
      await context.patchSettings({ stream: { auto: { mode } } })
    })
    context.handle('stream:visionFiles', async () => {
      const [runtime, model] = await Promise.all([visionRuntime(), visionModel(context.paths.models)])
      const buf = (b: Buffer): ArrayBuffer => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer
      return { loader: runtime.loader, wasm: buf(runtime.wasm), model: buf(model) }
    })
    context.handle('stream:watch', async (open: boolean) => {
      pageOpen = open === true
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
        recording: typeof status?.recording === 'number' ? status.recording : null
      }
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
        if (!state.sources.some((x) => x.key === key) || !sig) continue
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
    context.handle('atem:connect', async (address?: string) => {
      const target = typeof address === 'string' && address.trim() ? address.trim() : settings().atem.address
      if (target && target !== settings().atem.address) await context.patchSettings({ stream: { atem: { address: target } } })
      return atem!.connect(target)
    })
    context.handle('atem:disconnect', async () => atem!.disconnect())
    context.handle('atem:command', async (command: AtemCommand) => {
      if (!command || typeof command !== 'object' || typeof command.kind !== 'string') throw new Error('The switcher has no such control.')
      if (command.kind === 'program') expectAtemProgram = command.input
      await atem!.command(command)
    })
  },

  ready() {
    // A church that switches with an ATEM finds it connected when the app opens.
    const c = ctx
    if (!c || !c.settings().features.stream) return
    const s = c.settings().stream
    if (s.switcher === 'atem' && s.atem.address) {
      void atem?.connect(s.atem.address).catch((err) => log.warn(`stream: could not connect to the switcher: ${String(err)}`))
    }
  },

  async dispose() {
    wantLive = false
    if (tickTimer) clearInterval(tickTimer)
    if (retryTimer) clearTimeout(retryTimer)
    if (mixTimer) clearTimeout(mixTimer)
    tickTimer = retryTimer = mixTimer = null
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
    ctx = null
  }
}

export default mod

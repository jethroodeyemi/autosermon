/**
 * Instance-to-instance sync.
 *
 * A church with a second machine in the crèche or an overflow room runs one
 * AutoSermon as `master` and the others as `slave`; `peer` is the two-way case
 * where either desk may drive. Masters need no code here — the ws hub already
 * pushes program/timer to anything that subscribes. Slaves open an outbound
 * client to each configured peer and mirror what arrives.
 *
 * Loops are avoided with an origin stamp plus last-write-wins: every hub frame
 * carries the device id it originated on, we never apply our own, and while we
 * are applying a remote change our outgoing frames are stamped with that remote
 * origin so it does not bounce back.
 */
import { WebSocket } from 'ws'
import type { ProgramState, TimerState } from '../../../shared/types'
import type { Controls } from './http'

export type SyncMode = 'off' | 'master' | 'slave' | 'peer'

export interface SyncDeps {
  mode: () => SyncMode
  peers: () => string[]
  port: () => number
  deviceId: () => string
  controls: Controls
  log: (message: string) => void
}

export interface PeerStatus {
  url: string
  /**
   * The address as the operator typed it in settings.
   *
   * Reported alongside the resolved URL so the settings page can put the
   * state next to the row the operator is looking at, without having to
   * re-implement the host parsing this file already does.
   */
  entry: string
  connected: boolean
}

/** Echo window: frames we emit this soon after applying keep the remote stamp. */
const ECHO_MS = 900
const MAX_BACKOFF_MS = 20_000

interface Peer {
  url: string
  entry: string
  socket: WebSocket | null
  timer: NodeJS.Timeout | null
  backoff: number
  connected: boolean
  closed: boolean
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null

const isProgramState = (value: unknown): value is ProgramState =>
  isRecord(value) && 'live' in value && 'blackout' in value && 'content' in value

const isTimerState = (value: unknown): value is TimerState =>
  isRecord(value) && 'running' in value && 'remaining' in value && 'duration' in value

/** "10.0.0.4" / "http://10.0.0.4:9876" / "ws://host/ws" all end up as a /ws URL. */
export const peerWsUrl = (peer: string, defaultPort: number): string | null => {
  const raw = peer.trim()
  if (!raw) return null
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `ws://${raw}`
  try {
    const url = new URL(withScheme.replace(/^http:/i, 'ws:').replace(/^https:/i, 'wss:'))
    if (url.protocol !== 'ws:' && url.protocol !== 'wss:') return null
    if (!url.port) url.port = String(defaultPort)
    url.pathname = '/ws'
    url.search = ''
    url.hash = ''
    return url.toString()
  } catch {
    return null
  }
}

export class SyncManager {
  private readonly peers = new Map<string, Peer>()
  private running = false
  /** Origin/at of the change we are currently mirroring, if any. */
  private echo: { origin: string; at: number; until: number } | null = null
  private applied = { program: 0, timer: 0 }

  /**
   * The master's timer duration as last adopted.
   *
   * Comparing against the LOCAL duration cannot work: adopting a timer resets
   * it to the remaining figure, so the local duration is then the remaining
   * one and differs from the master's for ever. The slave reset on every
   * frame, and its countdown restarted several times a second — a stage
   * display showing a clock that never moved.
   */
  private syncedDuration: number | null = null

  constructor(private readonly deps: SyncDeps) {}

  start(): void {
    this.running = true
    this.refresh()
  }

  stop(): void {
    this.running = false
    for (const peer of this.peers.values()) this.closePeer(peer)
    this.peers.clear()
    this.echo = null
  }

  /** Re-read settings and open/close outbound connections to match. */
  refresh(): void {
    const mode = this.deps.mode()
    const wanted = new Map<string, string>()
    if (this.running && (mode === 'slave' || mode === 'peer')) {
      for (const entry of this.deps.peers()) {
        const url = peerWsUrl(entry, this.deps.port())
        if (url) wanted.set(url, entry)
      }
    }
    for (const [url, peer] of this.peers) {
      if (!wanted.has(url)) {
        this.closePeer(peer)
        this.peers.delete(url)
      }
    }
    for (const [url, entry] of wanted) {
      if (this.peers.has(url)) continue
      const peer: Peer = { url, entry, socket: null, timer: null, backoff: 700, connected: false, closed: false }
      this.peers.set(url, peer)
      this.connect(peer)
    }
  }

  status(): { mode: SyncMode; peers: PeerStatus[] } {
    return {
      mode: this.deps.mode(),
      peers: [...this.peers.values()].map((p) => ({ url: p.url, entry: p.entry, connected: p.connected }))
    }
  }

  /**
   * Stamp for an outgoing hub frame. Inside the echo window we reuse the remote
   * origin so a peer that already knows about the change ignores it.
   *
   * Used once and then disarmed. The stamp exists to keep the one rebroadcast
   * caused by applying a remote change from travelling back as though this
   * desk had made it; it is not a mute on the desk. Leaving it armed for the
   * rest of the window meant an operator who touched their own desk within a
   * second of receiving a change had that change stamped with the other
   * machine's name — and the other machine, seeing what looked like its own
   * frame coming back, threw it away. Two operators working a peer pair hit
   * that constantly, and the change simply vanished.
   */
  stamp(): { origin: string; at: number } {
    const echo = this.echo
    if (echo && Date.now() < echo.until) {
      this.echo = null
      return { origin: echo.origin, at: echo.at }
    }
    return { origin: this.deps.deviceId(), at: Date.now() }
  }

  /* --------------------------------------------------------- connection */

  private connect(peer: Peer): void {
    if (!this.running || peer.closed) return
    let socket: WebSocket
    try {
      socket = new WebSocket(peer.url, { handshakeTimeout: 6000 })
    } catch (err) {
      this.deps.log(`sync: cannot open ${peer.url}: ${String(err)}`)
      this.scheduleRetry(peer)
      return
    }
    peer.socket = socket

    socket.on('open', () => {
      peer.connected = true
      peer.backoff = 700
      this.deps.log(`sync: connected to ${peer.url}`)
      try {
        /*
         * `sync: true` marks this connection as another AutoSermon following
         * this desk, as opposed to a display or a phone remote. Without it
         * every mode looked the same from the serving side: a machine set to
         * Off still fed anyone who asked, and a Slave could drive the desk it
         * was supposed to be following.
         */
        socket.send(JSON.stringify({ sub: ['program', 'timer'], sync: true }))
      } catch {
        /* closed between open and send */
      }
    })
    socket.on('message', (raw) => this.onFrame(raw.toString()))
    socket.on('error', () => {
      /* the close handler does the retry */
    })
    socket.on('close', () => {
      peer.connected = false
      peer.socket = null
      this.scheduleRetry(peer)
    })
  }

  private scheduleRetry(peer: Peer): void {
    if (!this.running || peer.closed) return
    if (peer.timer) clearTimeout(peer.timer)
    const wait = Math.min(MAX_BACKOFF_MS, peer.backoff) + Math.random() * 250
    peer.backoff = Math.min(MAX_BACKOFF_MS, Math.round(peer.backoff * 1.8))
    peer.timer = setTimeout(() => this.connect(peer), wait)
    peer.timer.unref?.()
  }

  private closePeer(peer: Peer): void {
    peer.closed = true
    peer.connected = false
    if (peer.timer) clearTimeout(peer.timer)
    peer.timer = null
    const socket = peer.socket
    peer.socket = null
    if (!socket) return
    try {
      socket.removeAllListeners()
      socket.close()
    } catch {
      /* already gone */
    }
  }

  /* ------------------------------------------------------------ mirror */

  private onFrame(text: string): void {
    let parsed: unknown
    try {
      parsed = JSON.parse(text)
    } catch {
      return
    }
    if (!isRecord(parsed)) return
    const channel = parsed.ch
    const origin = typeof parsed.origin === 'string' ? parsed.origin : ''
    const at = typeof parsed.at === 'number' ? parsed.at : Date.now()
    if (!origin || origin === this.deps.deviceId()) return
    const data = isRecord(parsed.data) ? parsed.data : {}

    if (channel === 'program') {
      if (at <= this.applied.program) return
      const state = isProgramState(data.state) ? data.state : isProgramState(parsed.data) ? parsed.data : null
      if (!state) return
      this.applied.program = at
      this.withEcho(origin, at, () => void this.applyProgram(state))
      return
    }
    if (channel === 'timer') {
      if (at <= this.applied.timer) return
      const state = isTimerState(data.state) ? data.state : isTimerState(parsed.data) ? parsed.data : null
      if (!state) return
      this.applied.timer = at
      this.withEcho(origin, at, () => void this.applyTimer(state))
    }
  }

  private withEcho(origin: string, at: number, run: () => void): void {
    this.echo = { origin, at, until: Date.now() + ECHO_MS }
    try {
      run()
    } catch (err) {
      this.deps.log(`sync: apply failed: ${String(err)}`)
    }
  }

  private async applyProgram(state: ProgramState): Promise<void> {
    const local = this.deps.controls.programState()
    const controls = this.deps.controls
    /*
     * Two layers, reconciled separately.
     *
     * A campus that only compared `content` would take its own background
     * down whenever the other site cleared a slide, and would never receive
     * one at all — so each layer is compared and applied on its own, and
     * clear() is reserved for the case where both are empty.
     */
    if (!state.content) {
      if (local?.content) await controls.clearSlide()
    } else if (JSON.stringify(local?.content ?? null) !== JSON.stringify(state.content)) {
      await controls.show(state.content)
    }

    const incomingMedia = state.media ?? null
    if (JSON.stringify(local?.media ?? null) !== JSON.stringify(incomingMedia)) {
      if (incomingMedia) await controls.showMedia(incomingMedia)
      else await controls.clearMedia()
    }

    /*
     * The props layer, taken whole: which props, in what order, and when each
     * went up, so a ticker here runs in step with the other desk's. A peer on
     * a build from before props sends none, which says nothing about them —
     * it is not a request to take ours down.
     */
    if (Array.isArray(state.props)) {
      const shape = (list: ProgramState['props'] | undefined): string =>
        JSON.stringify((list ?? []).map((p) => [p.id, p.at, p.slide]))
      if (shape(local?.props) !== shape(state.props)) await controls.setProps(state.props)
    }
    // Messages the same way, with the values typed and the time each comes down.
    if (Array.isArray(state.messages)) {
      const shape = (list: ProgramState['messages'] | undefined): string =>
        JSON.stringify((list ?? []).map((m) => [m.id, m.at, m.until, m.text, m.values, m.slide]))
      if (shape(local?.messages) !== shape(state.messages)) await controls.setMessages(state.messages)
    }
    /*
     * The stage message, by its words. A peer on a build from before stage
     * screens sends nothing at all, which is not a request to take ours down;
     * null is.
     */
    if (state.stageMessage !== undefined) {
      const words = (m: ProgramState['stageMessage']): string | null =>
        m && typeof m.text === 'string' && m.text.trim() ? m.text : null
      const incoming = words(state.stageMessage)
      if (words(local?.stageMessage) !== incoming) await controls.setStageMessage(incoming)
    }

    if (local && local.blackout !== state.blackout) await controls.blackout(state.blackout)
  }

  private async applyTimer(state: TimerState): Promise<void> {
    const controls = this.deps.controls
    const local = controls.timerState()
    const drift = local ? Math.abs(local.remaining - state.remaining) : Infinity
    const durationChanged = this.syncedDuration !== state.duration
    if (!local || drift > 2 || durationChanged) {
      await controls.timerReset(Math.max(0, Math.round(state.remaining)))
      this.syncedDuration = state.duration
      if (state.running) await controls.timerStart()
      return
    }
    if (state.running && !local.running) await controls.timerStart()
    else if (!state.running && local.running) await controls.timerPause()
  }
}

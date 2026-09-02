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
  connected: boolean
}

/** Echo window: frames we emit this soon after applying keep the remote stamp. */
const ECHO_MS = 900
const MAX_BACKOFF_MS = 20_000

interface Peer {
  url: string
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
    const wanted = new Set<string>()
    if (this.running && (mode === 'slave' || mode === 'peer')) {
      for (const entry of this.deps.peers()) {
        const url = peerWsUrl(entry, this.deps.port())
        if (url) wanted.add(url)
      }
    }
    for (const [url, peer] of this.peers) {
      if (!wanted.has(url)) {
        this.closePeer(peer)
        this.peers.delete(url)
      }
    }
    for (const url of wanted) {
      if (this.peers.has(url)) continue
      const peer: Peer = { url, socket: null, timer: null, backoff: 700, connected: false, closed: false }
      this.peers.set(url, peer)
      this.connect(peer)
    }
  }

  status(): { mode: SyncMode; peers: PeerStatus[] } {
    return {
      mode: this.deps.mode(),
      peers: [...this.peers.values()].map((p) => ({ url: p.url, connected: p.connected }))
    }
  }

  /**
   * Stamp for an outgoing hub frame. Inside the echo window we reuse the remote
   * origin so a peer that already knows about the change ignores it.
   */
  stamp(): { origin: string; at: number } {
    const echo = this.echo
    if (echo && Date.now() < echo.until) return { origin: echo.origin, at: echo.at }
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
        socket.send(JSON.stringify({ sub: ['program', 'timer'] }))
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
    if (!state.content) {
      if (local?.content) await controls.clear()
    } else if (JSON.stringify(local?.content ?? null) !== JSON.stringify(state.content)) {
      await controls.show(state.content)
    }
    if (local && local.blackout !== state.blackout) await controls.blackout(state.blackout)
  }

  private async applyTimer(state: TimerState): Promise<void> {
    const controls = this.deps.controls
    const local = controls.timerState()
    const drift = local ? Math.abs(local.remaining - state.remaining) : Infinity
    if (!local || drift > 2 || local.duration !== state.duration) {
      await controls.timerReset(Math.max(0, Math.round(state.remaining)))
      if (state.running) await controls.timerStart()
      return
    }
    if (state.running && !local.running) await controls.timerStart()
    else if (!state.running && local.running) await controls.timerPause()
  }
}

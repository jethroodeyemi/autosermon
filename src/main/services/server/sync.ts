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
 * are applying a remote change our outgoing frames on that channel are stamped
 * with that remote origin so it does not bounce back.
 */
import { WebSocket } from 'ws'
import type { Background, ProgramState, TimerState } from '../../../shared/types'
import { peerWsUrl } from '../../../shared/sync-peers'
import type { Controls } from './http'

export type SyncMode = 'off' | 'master' | 'slave' | 'peer'

export interface SyncDeps {
  mode: () => SyncMode
  peers: () => string[]
  port: () => number
  deviceId: () => string
  controls: Controls
  log: (message: string) => void
  /** How often a link is checked and how long it may stay silent twice over; a test shortens it. */
  heartbeatMs?: number
  /** This computer's clock; a test gives one desk a clock that is out with the other's. */
  now?: () => number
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
  /** The link is up and the other desk is feeding it. A link it turned away is not connected. */
  connected: boolean
  /** The other desk answered but will not feed followers (its sync is Off, or it is a Slave itself). */
  refused: boolean
}

const MAX_BACKOFF_MS = 20_000
/** A link that has said nothing for two of these is dead, whatever its socket says. */
const HEARTBEAT_MS = 10_000
/** An apply that has not finished by now is abandoned, so later changes are not held behind it. */
const APPLY_TIMEOUT_MS = 8000
/** How far a playing video may be from the other desk's before it is moved, in seconds. */
const VIDEO_TOLERANCE_S = 0.5

type Channel = 'program' | 'timer' | 'timers'
const CHANNELS: readonly Channel[] = ['program', 'timer', 'timers']
const isChannel = (value: unknown): value is Channel => (CHANNELS as readonly unknown[]).includes(value)

interface Peer {
  url: string
  entry: string
  socket: WebSocket | null
  timer: NodeJS.Timeout | null
  heart: NodeJS.Timeout | null
  /** Heard from since the last heartbeat. */
  alive: boolean
  backoff: number
  connected: boolean
  refused: boolean
  closed: boolean
  /**
   * How far this desk's clock is ahead of the other desk's, in ms, each time
   * that desk said what its clock read (its hello, and its answer to every
   * heartbeat), the last few kept. Each one is late by however long it took to
   * arrive and be read, so the smallest is the truest.
   */
  offsets: number[]
}

/** Clock readings kept per link: a minute's worth of heartbeats. */
const OFFSET_READINGS = 6

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null

const isProgramState = (value: unknown): value is ProgramState =>
  isRecord(value) && 'live' in value && 'blackout' in value && 'content' in value

const isTimerState = (value: unknown): value is TimerState =>
  isRecord(value) && 'running' in value && 'remaining' in value && 'duration' in value

/** The same picture or video, whatever its fit, sound or loop: how program.ts tells a new one from a change to it. */
const sameClip = (a: Background, b: Background): boolean =>
  a.type === b.type && (a.assetId ?? '') === (b.assetId ?? '') && a.value === b.value

export class SyncManager {
  private readonly peers = new Map<string, Peer>()
  private running = false
  /**
   * The change we are mirroring right now, per channel.
   *
   * Held for the whole of an apply and dropped when it ends. An apply can put
   * up several layers, and each one is a frame of its own; every one of them
   * has to carry the other desk's stamp or the ones after the first travel
   * back as though this desk had made them, and the other desk shows each of
   * the half-finished states in between. Dropped at the end, because an apply
   * that changed nothing must leave nothing armed: a stamp left waiting
   * took the operator's next change on this desk for the other desk's own
   * frame coming back, and the other desk threw it away.
   */
  private applying: Record<Channel, { origin: string; at: number } | null> = { program: null, timer: null, timers: null }
  /** Applies run one after another per channel, in the order the frames came. */
  private chain: Record<Channel, Promise<void>> = { program: Promise.resolve(), timer: Promise.resolve(), timers: Promise.resolve() }
  private applied: Record<Channel, number> = { program: 0, timer: 0, timers: 0 }

  constructor(private readonly deps: SyncDeps) {}

  private now(): number {
    return this.deps.now ? this.deps.now() : Date.now()
  }

  start(): void {
    this.running = true
    this.refresh()
  }

  stop(): void {
    this.running = false
    for (const peer of this.peers.values()) this.closePeer(peer)
    this.peers.clear()
    this.applying = { program: null, timer: null, timers: null }
  }

  /** Re-read settings and open/close outbound connections to match. */
  refresh(): void {
    const mode = this.deps.mode()
    const wanted = new Map<string, string>()
    if (this.running && (mode === 'slave' || mode === 'peer')) {
      const entries = this.deps.peers()
      for (const entry of Array.isArray(entries) ? entries : []) {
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
      const peer: Peer = {
        url,
        entry,
        socket: null,
        timer: null,
        heart: null,
        alive: false,
        backoff: 700,
        connected: false,
        refused: false,
        closed: false,
        offsets: []
      }
      this.peers.set(url, peer)
      this.connect(peer)
    }
  }

  status(): { mode: SyncMode; peers: PeerStatus[] } {
    return {
      mode: this.deps.mode(),
      peers: [...this.peers.values()].map((p) => ({
        url: p.url,
        entry: p.entry,
        connected: p.connected && !p.refused,
        refused: p.connected && p.refused
      }))
    }
  }

  /**
   * Stamp for an outgoing hub frame on `channel`. While a change from another
   * desk is being applied the frame keeps that desk's origin, so a peer that
   * already knows about the change ignores it; otherwise it is this desk's.
   */
  stamp(channel?: string): { origin: string; at: number } {
    const mirroring = isChannel(channel) ? this.applying[channel] : null
    if (mirroring) return { origin: mirroring.origin, at: mirroring.at }
    let at = this.now()
    /*
     * Last write wins means the later of the two writes, and a write made on
     * this desk is one of them. Two desks that follow each other and compare
     * only with what they last took from the other would let a frame older
     * than the change an operator just made here (the other desk's stored
     * state, handed over as soon as the link came back) wipe that change.
     * A desk that only follows is not a writer and always takes the leader's.
     *
     * A write made here is also later than every write this desk has seen,
     * whatever the two clocks say, so it is stamped past the newest of them.
     * Stamped with this clock alone, a desk whose clock ran behind the other's
     * had every change it made in that gap thrown away by the other desk: a
     * church computer with no internet has no time server, and is often
     * seconds or minutes out. The stamps are only ever compared with each
     * other, so running ahead of the wall clock does no harm.
     */
    if (isChannel(channel) && this.deps.mode() === 'peer') {
      at = Math.max(at, this.applied[channel] + 1)
      this.applied[channel] = at
    }
    return { origin: this.deps.deviceId(), at }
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
      peer.refused = false
      peer.alive = true
      peer.backoff = 700
      this.deps.log(`sync: connected to ${peer.url}`)
      this.subscribe(socket)
      this.beat(peer, socket)
    })
    socket.on('message', (raw) => {
      peer.alive = true
      this.onFrame(peer, raw.toString())
    })
    socket.on('pong', () => {
      peer.alive = true
    })
    socket.on('error', () => {
      /* the close handler does the retry */
    })
    socket.on('close', () => {
      this.stopBeat(peer)
      peer.connected = false
      peer.refused = false
      peer.socket = null
      // Whatever answers next at this address says its clock afresh.
      peer.offsets = []
      this.scheduleRetry(peer)
    })
  }

  private subscribe(socket: WebSocket): void {
    try {
      /*
       * `sync: true` marks this connection as another AutoSermon following
       * this desk, as opposed to a display or a phone remote. Without it
       * every mode looked the same from the serving side: a machine set to
       * Off still fed anyone who asked, and a Slave could drive the desk it
       * was supposed to be following.
       */
      socket.send(JSON.stringify({ sub: CHANNELS, sync: true }))
    } catch {
      /* closed between open and send */
    }
  }

  /**
   * A link that stops answering is cut and redialled.
   *
   * A desk that loses power or a cable pulled out of a switch sends no close
   * frame, so a link that never hears anything again stayed "connected" for
   * ever, with the screen on the last slide it was given. Pinged on a timer;
   * two beats in a row with nothing back and the socket is dropped, which the
   * close handler turns into a new attempt with the usual back-off.
   *
   * Every beat also asks the other desk whether it is feeding this one. That
   * is how a link learns it was turned away after it came up (the other desk
   * was switched to Off), and how one that was turned away learns it is
   * wanted again and is given what is on screen, instead of waiting for the
   * next change.
   */
  private beat(peer: Peer, socket: WebSocket): void {
    this.stopBeat(peer)
    const every = this.deps.heartbeatMs ?? HEARTBEAT_MS
    peer.heart = setInterval(() => {
      if (!peer.alive) {
        try {
          socket.terminate()
        } catch {
          /* already gone */
        }
        return
      }
      peer.alive = false
      try {
        socket.ping()
        // Asks whether it is still being fed; the answer is what turns a link "refused" or back again.
        socket.send(JSON.stringify({ ping: true, sync: true }))
      } catch {
        /* the close handler does the retry */
      }
    }, every)
    peer.heart.unref?.()
  }

  private stopBeat(peer: Peer): void {
    if (peer.heart) clearInterval(peer.heart)
    peer.heart = null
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
    peer.refused = false
    this.stopBeat(peer)
    if (peer.timer) clearTimeout(peer.timer)
    peer.timer = null
    const socket = peer.socket
    peer.socket = null
    if (!socket) return
    try {
      socket.removeAllListeners()
      // Nobody listens any more, and a socket that errors with no listener throws.
      socket.on('error', () => undefined)
      socket.close()
    } catch {
      /* already gone */
    }
  }

  /* ------------------------------------------------------------ mirror */

  private onFrame(peer: Peer, text: string): void {
    let parsed: unknown
    try {
      parsed = JSON.parse(text)
    } catch {
      return
    }
    if (!isRecord(parsed)) return
    const channel = parsed.ch
    const origin = typeof parsed.origin === 'string' ? parsed.origin : ''
    const at = typeof parsed.at === 'number' ? parsed.at : this.now()
    const data = isRecord(parsed.data) ? parsed.data : {}

    if (channel === 'hello') {
      // A hello is stamped with the other desk's clock as it was sent, never a stored one.
      if (typeof parsed.at === 'number' && Number.isFinite(parsed.at)) {
        peer.offsets = [...(peer.offsets ?? []).slice(1 - OFFSET_READINGS), this.now() - parsed.at]
      }
      if (data.syncRefused === true) {
        // The other desk said it will not feed followers: the link is up, but nothing is coming down it.
        peer.refused = true
      } else if (data.syncRefused === false && peer.refused) {
        // It will now. Channels stay subscribed through a refusal, so ask afresh to be given what is on screen.
        peer.refused = false
        const socket = peer.socket
        if (socket) {
          try {
            socket.send(JSON.stringify({ unsub: CHANNELS }))
            this.subscribe(socket)
          } catch {
            /* the close handler does the retry */
          }
        }
      }
      return
    }
    if (!origin || origin === this.deps.deviceId()) return

    if (channel === 'program') {
      peer.refused = false
      if (at <= this.applied.program) return
      const state = isProgramState(data.state) ? data.state : isProgramState(parsed.data) ? parsed.data : null
      if (!state) return
      this.applied.program = at
      /*
       * The other desk's clock, for where its video has got to. Its frames
       * say what that clock read as they left, but an older build hands its
       * last frame to a link that comes up with the reading from when it was
       * first sent; the one given with its hello is never stale.
       */
      const display = isRecord(data.display) ? data.display : null
      const readings = peer.offsets ?? []
      const offset =
        readings.length > 0
          ? Math.min(...readings)
          : display && typeof display.serverNow === 'number'
            ? this.now() - display.serverNow
            : null
      this.apply('program', origin, at, () => this.applyProgram(state, offset))
      return
    }
    if (channel === 'timer') {
      peer.refused = false
      if (at <= this.applied.timer) return
      const state = isTimerState(data.state) ? data.state : isTimerState(parsed.data) ? parsed.data : null
      if (!state) return
      this.applied.timer = at
      this.apply('timer', origin, at, () => this.applyTimer(state))
      return
    }
    if (channel === 'timers') {
      peer.refused = false
      if (!Array.isArray(data.state)) return
      const states = data.state
      /*
       * Not weighed by the frame's own stamp: a running timer sends a frame a
       * second, and one that crossed a Pause made here would be the later of
       * the two. Each clock says when someone last moved it, and the timers
       * service takes the later of those.
       */
      this.apply('timers', origin, at, () => this.deps.controls.timersAdopt(states, origin, this.deps.mode() === 'slave'))
    }
  }

  /**
   * Run one change from another desk, with its stamp on everything this desk
   * sends on the channel until it is done. A failure is logged and the next
   * change still runs.
   */
  private apply(channel: Channel, origin: string, at: number, run: () => Promise<void>): void {
    this.chain[channel] = this.chain[channel].then(async () => {
      if (!this.running) return
      this.applying[channel] = { origin, at }
      let timeout: NodeJS.Timeout | undefined
      try {
        await Promise.race([
          run(),
          new Promise<void>((resolve) => {
            timeout = setTimeout(() => {
              this.deps.log(`sync: ${channel} apply took too long, moving on`)
              resolve()
            }, APPLY_TIMEOUT_MS)
            timeout.unref?.()
          })
        ])
      } catch (err) {
        this.deps.log(`sync: apply failed: ${String(err)}`)
      } finally {
        if (timeout) clearTimeout(timeout)
        this.applying[channel] = null
      }
    })
  }

  private async applyProgram(state: ProgramState, offset: number | null): Promise<void> {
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
    if (incomingMedia?.type === 'video') await this.applyVideoPlace(state, offset)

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

  /**
   * Where the other desk's video has got to, and whether it is paused.
   *
   * Pausing, seeking and restarting move only `mediaPausedAt` and `mediaAt`,
   * never the media itself, so a desk that compared the media alone played on
   * through every pause on the desk it follows. `mediaAt` is a moment on the
   * other desk's clock and means nothing on this one, so the other desk's
   * place is worked out on that clock, which also lines up a desk that joins
   * after the video went up. The video here is moved only when one is paused
   * and the other plays, or when it is somewhere else: a paused one on any
   * other frame, a playing one more than half a second away. A frame that
   * agrees does nothing, which is what stops two desks that follow each other
   * from seeking each other, the same way the timer is matched.
   */
  private async applyVideoPlace(state: ProgramState, offset: number | null): Promise<void> {
    const controls = this.deps.controls
    const here = controls.programState()
    const media = here?.media
    // Only the clip the other desk is playing: one this desk would not put up is left alone.
    if (!here || !media || !state.media || media.type !== 'video' || !sameClip(media, state.media)) return

    const length = media.assetId ? controls.mediaLength(media.assetId) : undefined
    const loop = media.loop !== false
    /** A place as the screens show it: round again for a loop, held on the last frame for one that ends. */
    const shown = (seconds: number): number => {
      const at = Math.max(0, seconds)
      if (!length) return at
      return loop ? at % length : Math.min(at, Math.max(0, length - 0.05))
    }
    const apart = (a: number, b: number): number => {
      const gap = Math.abs(shown(a) - shown(b))
      return length && loop ? Math.min(gap, length - gap) : gap
    }
    const placeHere = (): number => {
      const now = controls.programState() ?? here
      if (typeof now.mediaPausedAt === 'number') return now.mediaPausedAt
      return (this.now() - (now.mediaAt ?? this.now())) / 1000
    }

    if (typeof state.mediaPausedAt === 'number') {
      const there = state.mediaPausedAt
      if (typeof here.mediaPausedAt !== 'number') await controls.mediaTransport({ action: 'pause' })
      // Both hold a single frame, so it is the same frame or it is not.
      if (apart(placeHere(), there) > 0.05) await controls.mediaTransport({ action: 'seek', seconds: shown(there) })
      return
    }
    if (typeof here.mediaPausedAt === 'number') await controls.mediaTransport({ action: 'play' })
    // With no reading of the other desk's clock, that it plays is all that can be matched.
    if (typeof state.mediaAt !== 'number' || offset === null) return
    const there = (this.now() - (state.mediaAt + offset)) / 1000
    if (apart(placeHere(), there) > VIDEO_TOLERANCE_S) {
      await controls.mediaTransport({ action: 'seek', seconds: shown(there) })
    }
  }

  /**
   * Become the clock of a desk from before there were several timers.
   *
   * That desk has the one, and it is the Session timer here. A later desk
   * says which of its timers this is and sends every one of them on
   * `timers`, which is what is followed. A frame that matches what is
   * already running does nothing, which is what stops two desks that follow
   * each other from resetting each other every second.
   */
  private async applyTimer(state: TimerState): Promise<void> {
    if (state.timerId === undefined) await this.deps.controls.timerAdopt(state)
  }
}

/**
 * The /ws hub.
 *
 * One WebSocketServer in `noServer` mode is attached to the HTTP listener so a
 * single port serves both the pages and the live feed. Clients pick channels
 * with `{"sub":["program","timer"]}`; every message they get back is a
 * `HubMessage`. Sockets that miss two heartbeats are dropped — projectors on a
 * flaky church wifi disappear without a close frame all the time.
 */
import type { IncomingHttpHeaders, IncomingMessage, Server as HttpServer } from 'node:http'
import type { Duplex } from 'node:stream'
import { WebSocket, WebSocketServer, type RawData } from 'ws'

/** `timer` is the schedule and the timer its session is on (TimerState); `timers` is every timer. */
export const CHANNELS = ['program', 'timer', 'timers', 'transcript'] as const
export type Channel = (typeof CHANNELS)[number]

export const isChannel = (value: unknown): value is Channel =>
  typeof value === 'string' && (CHANNELS as readonly string[]).includes(value)

/** Who is on the other end of a connection, as far as the hub can tell. */
export interface Caller {
  ip: string
  headers: IncomingHttpHeaders
  /** The `token` in the address it connected to, for a client that cannot send a header. */
  token: string | null
}

export interface HubMessage {
  ch: Channel | 'hello'
  /**
   * When the change was made, for peer sync's last-write-wins: this computer's
   * clock, or just past the newest change it has seen from another desk if
   * that is later (see SyncManager.stamp). A hello's is always the clock now.
   */
  at: number
  /** Device id of the instance the change originated on. */
  origin: string
  data: unknown
}

export interface HubOptions {
  /** Our device id; stamped on every message we originate. */
  origin: () => string
  /** Current payload for a channel, sent the moment a client subscribes. */
  snapshot: (channel: Channel) => unknown
  /** Payload for the hello frame. */
  hello: () => unknown
  /**
   * Reject upgrades from origins we do not serve. `host` is the Host header the
   * page was reached by, so a page opened by a name (booth.local) is its own origin.
   */
  allowOrigin: (origin: string | undefined, host: string | undefined) => boolean
  /** Whether this caller may read the live transcript: it is what is being preached. */
  allowTranscript: (caller: Caller) => boolean
  /**
   * Whether another AutoSermon may follow this desk.
   *
   * False when sync is Off, and when this desk is itself a Slave — a follower
   * that also broadcasts is a peer, whatever the setting says.
   */
  allowSyncClients: () => boolean
  log: (message: string) => void
  /** This computer's clock; a test gives one desk a clock that is out with the other's. */
  now?: () => number
}

const MAX_CLIENTS = 64
const HEARTBEAT_MS = 30_000

/**
 * A stored frame as it is handed to a client that subscribes after it went out.
 *
 * The program frame carries this computer's clock as it left
 * (`display.serverNow`), and the pages set their own clock by it. Handed over
 * as it was, a TV coming back from a wi-fi drop twenty minutes after the last
 * change was twenty minutes out: its tickers ran out of step with the room's
 * and a message showed the time it had left back then. Only the clock is
 * renewed; the stamp sync goes by stays the one the change was made with.
 */
const withClockNow = (data: unknown, now: number): unknown => {
  if (typeof data !== 'object' || data === null) return data
  const display = (data as { display?: unknown }).display
  if (typeof display !== 'object' || display === null || !('serverNow' in display)) return data
  return { ...data, display: { ...display, serverNow: now } }
}

interface Client {
  socket: WebSocket
  subs: Set<Channel>
  alive: boolean
  ip: string
  caller: Caller
  /**
   * Another AutoSermon following this desk, rather than a display or a phone
   * remote. The sync mode decides whether these are served at all, and they
   * are the only clients it may decide that about — a display is this
   * machine's own surface and always gets what it asks for.
   */
  sync: boolean
}

export class SocketHub {
  private readonly wss: WebSocketServer
  private readonly clients = new Map<WebSocket, Client>()
  private readonly last = new Map<Channel, HubMessage>()
  private heartbeat: NodeJS.Timeout | null = null
  private upgrade: ((req: IncomingMessage, socket: Duplex, head: Buffer) => void) | null = null
  private host: HttpServer | null = null

  constructor(private readonly opts: HubOptions) {
    this.wss = new WebSocketServer({ noServer: true, maxPayload: 256 * 1024, clientTracking: false })
  }

  private now(): number {
    return this.opts.now ? this.opts.now() : Date.now()
  }

  /** Take over `upgrade` for the /ws path on this HTTP server. */
  attach(server: HttpServer): void {
    this.detach()
    this.host = server
    this.upgrade = (req, socket, head): void => {
      let path = '/'
      try {
        path = new URL(req.url ?? '/', 'http://local').pathname
      } catch {
        path = '/'
      }
      if (path !== '/ws') {
        // Nothing else upgrades here; left alone the socket would sit open for ever.
        socket.write('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n')
        socket.destroy()
        return
      }
      if (!this.opts.allowOrigin(req.headers.origin, req.headers.host)) {
        socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n')
        socket.destroy()
        return
      }
      if (this.clients.size >= MAX_CLIENTS) {
        socket.write('HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\n\r\n')
        socket.destroy()
        return
      }
      this.wss.handleUpgrade(req, socket, head, (ws) => this.accept(ws, req))
    }
    server.on('upgrade', this.upgrade)

    this.heartbeat = setInterval(() => {
      for (const client of [...this.clients.values()]) {
        if (!client.alive) {
          this.drop(client.socket, true)
          continue
        }
        client.alive = false
        try {
          client.socket.ping()
        } catch {
          this.drop(client.socket, true)
        }
      }
    }, HEARTBEAT_MS)
    this.heartbeat.unref?.()
  }

  private detach(): void {
    if (this.host && this.upgrade) this.host.off('upgrade', this.upgrade)
    this.host = null
    this.upgrade = null
    if (this.heartbeat) clearInterval(this.heartbeat)
    this.heartbeat = null
  }

  private accept(socket: WebSocket, req: IncomingMessage): void {
    let token: string | null = null
    try {
      token = new URL(req.url ?? '/', 'http://local').searchParams.get('token')
    } catch {
      token = null
    }
    const ip = req.socket.remoteAddress ?? '?'
    const client: Client = {
      socket,
      subs: new Set<Channel>(),
      sync: false,
      alive: true,
      ip,
      caller: { ip, headers: req.headers, token }
    }
    this.clients.set(socket, client)
    socket.on('pong', () => {
      client.alive = true
    })
    socket.on('message', (raw: RawData) => this.onMessage(client, raw))
    socket.on('error', () => this.drop(socket, true))
    socket.on('close', () => this.clients.delete(socket))
    this.sendTo(socket, { ch: 'hello', at: this.now(), origin: this.opts.origin(), data: this.opts.hello() })
  }

  private onMessage(client: Client, raw: RawData): void {
    let parsed: unknown
    try {
      parsed = JSON.parse(raw.toString())
    } catch {
      return
    }
    if (typeof parsed !== 'object' || parsed === null) return
    const msg = parsed as Record<string, unknown>

    if (msg.sync === true) client.sync = true

    /*
     * A machine with sync switched off does not feed other AutoSermons.
     *
     * Off used to be indistinguishable from Master: the hub served whoever
     * subscribed, so another desk pointed at this address followed it anyway.
     *
     * The refusal withholds the data, not the subscription. A peer that was
     * turned away keeps its socket and its channels, so the moment this desk
     * is switched back to Master the next change reaches it — a refusal that
     * had to be undone by reconnecting would have stayed dead, because the
     * peer only redials a connection that dropped.
     */
    const refused = client.sync && !this.opts.allowSyncClients()
    if (refused) {
      this.sendTo(client.socket, {
        ch: 'hello',
        at: this.now(),
        origin: this.opts.origin(),
        data: { syncRefused: true }
      })
    }

    const subs = msg.sub
    const denied: Channel[] = []
    if (Array.isArray(subs)) {
      for (const entry of subs) {
        if (!isChannel(entry) || client.subs.has(entry)) continue
        // The sermon as it is spoken is not for whoever is on the wi-fi: it needs the token or a signed-in phone.
        if (entry === 'transcript' && !this.opts.allowTranscript(client.caller)) {
          if (!denied.includes(entry)) denied.push(entry)
          continue
        }
        client.subs.add(entry)
        if (refused) continue
        const cached = this.last.get(entry)
        const data = cached ? withClockNow(cached.data, this.now()) : this.opts.snapshot(entry)
        this.sendTo(client.socket, {
          ch: entry,
          at: cached?.at ?? this.now(),
          origin: cached?.origin ?? this.opts.origin(),
          data
        })
      }
    }
    if (denied.length > 0) {
      this.sendTo(client.socket, { ch: 'hello', at: this.now(), origin: this.opts.origin(), data: { denied } })
    }
    const unsubs = msg.unsub
    if (Array.isArray(unsubs)) {
      for (const entry of unsubs) if (isChannel(entry)) client.subs.delete(entry)
    }
    /*
     * A follower asks on a timer, and the answer says whether this desk is
     * feeding it right now: a desk switched to Off after a link came up has
     * no other way to tell the other end, which would go on reading
     * "connected" while nothing came down it.
     */
    if (msg.ping) {
      const data = client.sync ? { pong: true, syncRefused: refused } : { pong: true }
      this.sendTo(client.socket, { ch: 'hello', at: this.now(), origin: this.opts.origin(), data })
    }
  }

  private sendTo(socket: WebSocket, message: HubMessage): void {
    if (socket.readyState !== WebSocket.OPEN) return
    try {
      socket.send(JSON.stringify(message))
    } catch (err) {
      this.opts.log(`socket send failed: ${String(err)}`)
      this.drop(socket, true)
    }
  }

  private drop(socket: WebSocket, hard: boolean): void {
    this.clients.delete(socket)
    try {
      if (hard) socket.terminate()
      else socket.close(1001, 'server shutting down')
    } catch {
      /* already gone */
    }
  }

  /** Push a payload to every subscriber of `channel`. */
  broadcast(channel: Channel, data: unknown, origin = this.opts.origin(), at = this.now()): void {
    const message: HubMessage = { ch: channel, at, origin, data }
    this.last.set(channel, message)
    const frame = JSON.stringify(message)
    const feedPeers = this.opts.allowSyncClients()
    for (const client of [...this.clients.values()]) {
      if (!client.subs.has(channel)) continue
      // A follower must not be fed by a desk that is itself following.
      if (client.sync && !feedPeers) continue
      if (client.socket.readyState !== WebSocket.OPEN) {
        this.drop(client.socket, true)
        continue
      }
      try {
        client.socket.send(frame)
      } catch {
        this.drop(client.socket, true)
      }
    }
  }

  /** Latest payload pushed on a channel, if any. */
  latest(channel: Channel): HubMessage | undefined {
    return this.last.get(channel)
  }

  clientCount(): number {
    return this.clients.size
  }

  close(): void {
    this.detach()
    for (const client of [...this.clients.values()]) this.drop(client.socket, false)
    this.clients.clear()
    this.last.clear()
    try {
      this.wss.close()
    } catch {
      /* nothing listening */
    }
  }
}

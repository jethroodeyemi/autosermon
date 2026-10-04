/**
 * Two desks following each other, over real sockets.
 *
 * Each "desk" here is the real ws hub and the real SyncManager on a real port,
 * with the app's own services replaced by a small fake that does what they do
 * to a change: it keeps the state and broadcasts it, stamped by the sync
 * manager, as server/index.ts does. What is under test is the traffic: who
 * hears what, under whose name, and what a link does when the other end goes
 * quiet.
 */
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, describe, expect, it } from 'vitest'
import type { WebSocket } from 'ws'
import type { Controls } from '../../src/main/services/server/http'
import { SocketHub, type Channel } from '../../src/main/services/server/sockets'
import { SyncManager, type SyncMode } from '../../src/main/services/server/sync'
import { peerWsUrl } from '../../src/shared/sync-peers'
import type { ProgramContent, ProgramState, TimerState } from '../../src/shared/types'

const idle = (): ProgramState =>
  ({ live: true, blackout: false, content: null, media: null, props: [], messages: [] }) as unknown as ProgramState

const clock = (over: Partial<TimerState> = {}): TimerState => ({
  mode: 'countdown',
  running: false,
  remaining: 600,
  duration: 600,
  targetTime: '10:00',
  hidden: false,
  currentSessionId: null,
  currentSessionName: null,
  autoPlay: false,
  allowOverrun: true,
  useDurations: true,
  triggerOnce: false,
  overrunPolicy: 'none',
  ...over
})

const message = (text: string): ProgramContent => ({ type: 'message', text }) as ProgramContent

const until = async (check: () => boolean, ms = 6000, what = 'the condition'): Promise<void> => {
  const end = Date.now() + ms
  while (Date.now() < end) {
    if (check()) return
    await new Promise((resolve) => setTimeout(resolve, 25))
  }
  throw new Error(`timed out waiting for ${what}`)
}

const settle = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

/** One desk: a hub, a sync manager and the state the app's services would keep. */
class Desk {
  program = idle()
  timer = clock()
  mode: SyncMode
  peers: string[] = []
  /** Every frame this desk put on its hub: channel and the origin it carried. */
  readonly sent: Array<{ ch: string; origin: string }> = []
  /** The calls the sync manager made on the fake services. */
  readonly calls: string[] = []
  failShow = false
  port = 0
  hub: SocketHub
  readonly sync: SyncManager
  private server: Server | null = null

  constructor(
    readonly id: string,
    mode: SyncMode,
    heartbeatMs = 10_000
  ) {
    this.mode = mode
    this.hub = this.newHub()
    this.sync = new SyncManager({
      mode: () => this.mode,
      peers: () => this.peers,
      port: () => this.port,
      deviceId: () => this.id,
      controls: this.controls,
      log: () => undefined,
      heartbeatMs
    })
  }

  private newHub(): SocketHub {
    return new SocketHub({
      origin: () => this.id,
      snapshot: (channel: Channel) =>
        channel === 'program' ? { state: this.program } : channel === 'timer' ? { state: this.timer } : {},
      hello: () => ({ app: 'AutoSermon' }),
      allowOrigin: () => true,
      allowTranscript: () => true,
      allowSyncClients: () => this.mode === 'master' || this.mode === 'peer',
      log: () => undefined
    })
  }

  /** What server/index.ts does for every state change: stamp it and put it on the hub. */
  broadcast(channel: 'program' | 'timer'): void {
    const stamp = this.sync.stamp(channel)
    this.sent.push({ ch: channel, origin: stamp.origin })
    this.hub.broadcast(channel, { state: channel === 'program' ? this.program : this.timer }, stamp.origin, stamp.at)
  }

  private change(label: string, edit: () => void): void {
    this.calls.push(label)
    edit()
    this.program = { ...this.program }
    this.broadcast('program')
  }

  readonly controls = {
    programState: () => this.program,
    timerState: () => this.timer,
    show: async (content: ProgramContent) => {
      if (this.failShow) throw new Error('the screens are not ready')
      this.change('show', () => (this.program.content = content))
    },
    clearSlide: async () => this.change('clearSlide', () => (this.program.content = null)),
    showMedia: async (media: unknown) =>
      this.change('showMedia', () => (this.program.media = media as ProgramState['media'])),
    clearMedia: async () => this.change('clearMedia', () => (this.program.media = null)),
    setProps: async (props: unknown) => this.change('setProps', () => (this.program.props = props as never)),
    setMessages: async (messages: unknown) =>
      this.change('setMessages', () => (this.program.messages = messages as never)),
    setStageMessage: async (text: string | null) =>
      this.change('setStageMessage', () => (this.program.stageMessage = text ? ({ text } as never) : null)),
    blackout: async (on: boolean) => this.change('blackout', () => (this.program.blackout = on)),
    // How the app's clock answers: the old way a follower was moved, and the way it is moved now.
    timerReset: async (seconds?: number) => {
      this.calls.push('timerReset')
      this.timer = { ...this.timer, mode: 'countdown', duration: seconds ?? this.timer.duration, remaining: seconds ?? 0, running: false }
      this.broadcast('timer')
    },
    timerStart: async () => {
      this.calls.push('timerStart')
      this.timer = { ...this.timer, running: true }
      this.broadcast('timer')
    },
    timerPause: async () => {
      this.calls.push('timerPause')
      this.timer = { ...this.timer, running: false }
      this.broadcast('timer')
    },
    timerAdopt: async (from: TimerState) => {
      this.calls.push('timerAdopt')
      this.timer = { ...this.timer, mode: from.mode, duration: from.duration, targetTime: from.targetTime, remaining: from.remaining, running: from.running }
      this.broadcast('timer')
    }
  } as unknown as Controls

  /** The operator touches this desk. */
  say(text: string): void {
    this.program.content = message(text)
    this.program = { ...this.program }
    this.broadcast('program')
  }

  /** The text of the message on screen, or null. */
  text(): string | null {
    const content = this.program.content
    return content && content.type === 'message' ? content.text : null
  }

  /** The clock moves a second, as the app's does every second it runs. */
  tick(): void {
    if (!this.timer.running) return
    this.timer = { ...this.timer, remaining: this.timer.remaining - 1 }
    this.broadcast('timer')
  }

  async listen(port = 0): Promise<void> {
    // A hub that has been closed cannot take another upgrade: a restarted server gets a new one.
    if (this.server === null && this.port !== 0) this.hub = this.newHub()
    const server = createServer((_req, res) => res.end('ok'))
    this.hub.attach(server)
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject)
      server.listen(port, '127.0.0.1', resolve)
    })
    this.server = server
    this.port = (server.address() as AddressInfo).port
  }

  /** The server goes away with its sockets, as a machine switched off does. */
  async stopListening(): Promise<void> {
    this.hub.close()
    const server = this.server
    this.server = null
    if (server) await new Promise<void>((resolve) => server.close(() => resolve()))
  }

  async close(): Promise<void> {
    this.sync.stop()
    await this.stopListening()
  }

  follow(other: Desk): void {
    this.peers = [`127.0.0.1:${other.port}`]
    this.sync.start()
  }
}

const desks: Desk[] = []
const make = async (id: string, mode: SyncMode, heartbeatMs?: number): Promise<Desk> => {
  const desk = new Desk(id, mode, heartbeatMs)
  await desk.listen()
  desks.push(desk)
  return desk
}

/**
 * Two desks that follow each other, with the state each hands the other when a
 * link comes up already exchanged. That first exchange is a snapshot stamped
 * with the moment it is sent, so a change made while it is in flight is
 * overtaken by it; the tests begin after it, with a quiet pair.
 */
const pair = async (): Promise<[Desk, Desk]> => {
  const a = await make('desk-a', 'peer')
  const b = await make('desk-b', 'peer')
  a.follow(b)
  b.follow(a)
  await until(() => linked(a, b) && linked(b, a), 6000, 'both links')
  await settle(1000)
  a.calls.length = 0
  b.calls.length = 0
  a.sent.length = 0
  b.sent.length = 0
  return [a, b]
}

afterEach(async () => {
  for (const desk of desks.splice(0)) await desk.close()
})

const linked = (from: Desk, to: Desk): boolean => from.sync.status().peers.some((p) => p.url.includes(`:${to.port}/`) && p.connected)

describe('a change that comes from the other desk', () => {
  it('is not held against the operator: a change that changed nothing leaves nothing armed', async () => {
    const [a, b] = await pair()

    b.say('ONE')
    await until(() => a.text() === 'ONE', 6000, 'A to show ONE')

    // B says the same again (a refresh, a re-send): A has nothing to change.
    b.broadcast('program')
    await settle(150)

    // And now the operator at A changes the slide, well inside the old second.
    a.say('TWO')
    await until(() => b.text() === 'TWO', 4000, 'B to show the operator at A')
    expect(b.text()).toBe('TWO')
    const lastSentByA = a.sent.filter((f) => f.ch === 'program').at(-1)
    expect(lastSentByA?.origin, 'the operator’s own change must carry this desk’s name').toBe('desk-a')
  })

  it('carries the other desk’s name on every layer it puts up, so none of them travels back', async () => {
    const [a, b] = await pair()

    // One change from B that touches every layer of A at once.
    b.program = {
      ...b.program,
      content: message('LAYERS'),
      media: { type: 'color', value: '#123456' } as never,
      props: [{ id: 'prop-1', at: 1, slide: null }] as never,
      messages: [{ id: 'm-1', at: 2, until: null, text: 'Welcome', values: {}, slide: null }] as never,
      stageMessage: { text: 'WRAP UP' } as never,
      blackout: true
    }
    b.broadcast('program')
    await until(() => a.calls.includes('blackout'), 6000, 'A to finish applying')

    expect(a.calls).toEqual(expect.arrayContaining(['show', 'showMedia', 'setProps', 'setMessages', 'setStageMessage', 'blackout']))
    const fromA = a.sent.filter((f) => f.ch === 'program')
    expect(fromA.length).toBeGreaterThanOrEqual(6)
    expect(
      fromA.map((f) => f.origin),
      'every step of mirroring B must still read as B’s, or B shows each half-finished state'
    ).toEqual(fromA.map(() => 'desk-b'))
    // The two desks end up the same, and B never flapped through those steps.
    await settle(300)
    expect(b.program.blackout).toBe(true)
    expect(b.text()).toBe('LAYERS')
    expect(b.sent.filter((f) => f.ch === 'program')).toHaveLength(1)
  })

  it('does not take an older state over the change made here (last write wins counts this desk’s own writes)', async () => {
    const [a, b] = await pair()
    const wrote = Date.now()
    a.say('ONE')
    await until(() => b.text() === 'ONE', 6000, 'B to show ONE')
    await settle(300)

    // B hands over a state it had stored from before A's change: its screens were empty.
    b.hub.broadcast('program', { state: idle() }, 'desk-b', wrote - 200)
    await settle(400)
    expect(a.text(), 'an older state wiped what the operator put up here').toBe('ONE')
    expect(b.text()).toBe('ONE')

    // A newer one still wins.
    b.hub.broadcast('program', { state: { ...idle(), content: message('NEWER') } }, 'desk-b', Date.now())
    await until(() => a.text() === 'NEWER', 6000, 'a newer change to be taken')
  })

  it('does not stop the next one when applying fails', async () => {
    const unhandled: unknown[] = []
    const watch = (reason: unknown): void => void unhandled.push(reason)
    process.on('unhandledRejection', watch)
    try {
      const leader = await make('desk-a', 'master')
      const follower = await make('desk-b', 'slave')
      follower.follow(leader)
      await until(() => linked(follower, leader), 6000, 'the link')

      follower.failShow = true
      leader.say('LOST')
      await settle(300)
      follower.failShow = false
      leader.say('FOUND')
      await until(() => follower.text() === 'FOUND', 6000, 'the follower to recover')
      await settle(100)
      expect(unhandled, 'a failed apply must be caught, not left to surface as an unhandled rejection').toEqual([])
    } finally {
      process.off('unhandledRejection', watch)
    }
  })
})

describe('the timer', () => {
  it('is mirrored as it is: a count-to-time stays one and the lengths agree', async () => {
    const leader = await make('desk-a', 'master')
    const follower = await make('desk-b', 'slave')
    follower.follow(leader)
    await until(() => linked(follower, leader), 6000, 'the link')

    leader.timer = clock({ mode: 'countto', targetTime: '11:30', duration: 1800, remaining: 1750, running: true })
    leader.broadcast('timer')
    await until(() => follower.timer.running, 6000, 'the follower’s clock to run')

    expect(follower.timer.mode, 'a count-to-time on the leader must not become a countdown here').toBe('countto')
    expect(follower.timer.duration, 'the length is the leader’s, not what was left of it').toBe(1800)
    expect(follower.timer.targetTime).toBe('11:30')
  })

  it('does not set two desks resetting each other once a second', async () => {
    const [a, b] = await pair()

    a.timer = clock({ running: true, remaining: 590 })
    a.broadcast('timer')
    await until(() => b.timer.running, 6000, 'B to run')
    expect(b.timer.duration).toBe(600)

    const moved = (): number => a.calls.length + b.calls.length
    const before = moved()
    expect(a.calls, 'the desk that owns the clock is never told to take it from the one that copied it').toEqual([])
    for (let i = 0; i < 4; i++) {
      a.tick()
      b.tick()
      await settle(60)
    }
    await settle(300)
    expect(moved(), 'the clocks agree, so neither desk may be moved again').toBe(before)
    expect(a.timer.duration).toBe(600)
    expect(b.timer.duration).toBe(600)
  })

  it('is moved when it really differs: another run state, or more than two seconds out', async () => {
    const leader = await make('desk-a', 'master')
    const follower = await make('desk-b', 'slave')
    follower.follow(leader)
    await until(() => linked(follower, leader), 6000, 'the link')

    leader.timer = clock({ running: true, remaining: 590 })
    leader.broadcast('timer')
    await until(() => follower.timer.running, 6000, 'the follower to run')

    leader.timer = clock({ running: true, remaining: 589 })
    leader.broadcast('timer')
    await settle(200)
    expect(follower.calls.filter((c) => c === 'timerAdopt'), 'one second on is the same clock').toHaveLength(1)

    leader.timer = clock({ running: false, remaining: 540 })
    leader.broadcast('timer')
    await until(() => !follower.timer.running && follower.timer.remaining === 540, 6000, 'the pause to arrive')
  })
})

describe('a link', () => {
  it('says so when the other desk turned it away, and goes on once that desk will feed it', async () => {
    const leader = await make('desk-a', 'off')
    const follower = await make('desk-b', 'slave', 150)
    leader.say('WHILE OFF')
    follower.follow(leader)

    await until(() => follower.sync.status().peers[0]?.refused === true, 6000, 'the refusal to show')
    const turnedAway = follower.sync.status().peers[0]
    expect(turnedAway.connected, 'a link that is being fed nothing must not read as connected').toBe(false)
    expect(follower.text()).toBeNull()

    leader.mode = 'master'
    await until(() => follower.text() === 'WHILE OFF', 6000, 'the state it had been refused')
    expect(follower.sync.status().peers[0].connected).toBe(true)
    expect(follower.sync.status().peers[0].refused).toBe(false)
  })

  it('learns it was turned away after it came up, when the other desk is switched to Off', async () => {
    const leader = await make('desk-a', 'master')
    const follower = await make('desk-b', 'slave', 150)
    follower.follow(leader)
    await until(() => linked(follower, leader), 6000, 'the link')
    leader.say('FED')
    await until(() => follower.text() === 'FED', 6000, 'the first change')

    leader.mode = 'off'
    await until(() => follower.sync.status().peers[0]?.refused === true, 6000, 'the refusal to show')
    expect(follower.sync.status().peers[0].connected, 'a link nothing comes down is not "connected"').toBe(false)
    leader.say('NOT SENT')
    await settle(300)
    expect(follower.text()).toBe('FED')

    leader.mode = 'master'
    await until(() => follower.text() === 'NOT SENT', 6000, 'what was on screen to arrive once it is wanted again')
    expect(follower.sync.status().peers[0]).toMatchObject({ connected: true, refused: false })
  })

  it('is dropped when the other desk goes quiet without a word, and dialled again', async () => {
    const leader = await make('desk-a', 'master')
    const follower = await make('desk-b', 'slave', 120)
    follower.follow(leader)
    await until(() => linked(follower, leader), 6000, 'the link')

    // The machine freezes: it keeps the connection open and answers nothing, not even a ping.
    const clients = (leader.hub as unknown as { clients: Map<WebSocket, unknown> }).clients
    expect(clients.size).toBe(1)
    for (const socket of clients.keys()) (socket as unknown as { _socket: { pause: () => void } })._socket.pause()

    await until(() => !linked(follower, leader), 4000, 'the dead link to be noticed')
    expect(follower.sync.status().peers[0].connected).toBe(false)
    // It does not stay dead: the follower dials again and is fed again.
    await until(() => linked(follower, leader), 8000, 'the follower to dial again')
    leader.say('AFTER THE FREEZE')
    await until(() => follower.text() === 'AFTER THE FREEZE', 6000, 'the new link to carry a change')
  })

  it('comes back by itself when the other desk is restarted, and the late joiner gets what is up', async () => {
    const leader = await make('desk-a', 'master')
    const follower = await make('desk-b', 'slave')
    follower.follow(leader)
    await until(() => linked(follower, leader), 6000, 'the link')

    leader.say('BEFORE')
    await until(() => follower.text() === 'BEFORE', 6000, 'BEFORE to arrive')

    const port = leader.port
    await leader.stopListening()
    await until(() => !linked(follower, leader), 6000, 'the loss to be noticed')

    leader.say('WHILE AWAY')
    await leader.listen(port)
    await until(() => follower.text() === 'WHILE AWAY', 12_000, 'the follower to catch up')
    expect(linked(follower, leader)).toBe(true)
  })
})

describe('the addresses in the settings', () => {
  it('turns what people type into a /ws address, and nothing from what is not one', () => {
    expect(peerWsUrl('10.0.0.4', 9876)).toBe('ws://10.0.0.4:9876/ws')
    expect(peerWsUrl('http://10.0.0.4:9000/remote?x=1#y', 9876)).toBe('ws://10.0.0.4:9000/ws')
    expect(peerWsUrl('https://booth.local', 9876)).toBe('wss://booth.local:9876/ws')
    expect(peerWsUrl('ws://host/ws', 9876)).toBe('ws://host:9876/ws')
    expect(peerWsUrl('  ', 9876)).toBeNull()
    expect(peerWsUrl('ftp://host', 9876)).toBeNull()
    expect(peerWsUrl('ws://', 9876)).toBeNull()
    expect(peerWsUrl(42 as unknown as string, 9876), 'a number in the file is not an address').toBeNull()
    expect(peerWsUrl(null as unknown as string, 9876)).toBeNull()
  })

  it('skips an entry that is not text instead of failing every other one', async () => {
    const leader = await make('desk-a', 'master')
    const follower = await make('desk-b', 'slave')
    follower.peers = [42 as unknown as string, '', `127.0.0.1:${leader.port}`, 'not a host name!']
    expect(() => follower.sync.start()).not.toThrow()
    await until(() => linked(follower, leader), 6000, 'the one good address to connect')
    expect(follower.sync.status().peers.filter((p) => p.connected)).toHaveLength(1)
  })
})

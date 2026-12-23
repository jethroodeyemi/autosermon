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
import { WebSocket } from 'ws'
import type { Controls } from '../../src/main/services/server/http'
import { SocketHub, type Channel } from '../../src/main/services/server/sockets'
import { SyncManager, type SyncMode } from '../../src/main/services/server/sync'
import { peerWsUrl } from '../../src/shared/sync-peers'
import type { AppTimerState, MediaTransport, ProgramContent, ProgramState, TimerState } from '../../src/shared/types'

const clipKey = (media: ProgramState['media']): string => (media ? `${media.type}|${media.assetId ?? ''}|${media.value}` : '')

const idle = (): ProgramState =>
  ({ live: true, blackout: false, content: null, media: null, props: [], messages: [] }) as unknown as ProgramState

const clock = (over: Partial<TimerState> = {}): TimerState => ({
  mode: 'countdown',
  running: false,
  remaining: 600,
  duration: 600,
  targetTime: '10:00',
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
  /** The desk's timers, as a desk that has several sends them. */
  timers: AppTimerState[] = []
  /** What each `timers` frame from another desk was handed on as. */
  readonly adopted: Array<{ from: unknown; origin: string; follow: boolean | undefined }> = []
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
    heartbeatMs = 10_000,
    /** How far this desk's clock is out with the real one, in ms. */
    readonly skewMs = 0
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
      heartbeatMs,
      now: this.now
    })
  }

  /** This desk's clock. */
  readonly now = (): number => Date.now() + this.skewMs

  private newHub(): SocketHub {
    return new SocketHub({
      origin: () => this.id,
      snapshot: (channel: Channel) =>
        channel === 'program' ? this.programFrame() : channel === 'timer' ? { state: this.timer } : channel === 'timers' ? { state: this.timers } : {},
      hello: () => ({ app: 'AutoSermon' }),
      allowOrigin: () => true,
      allowTranscript: () => true,
      allowSyncClients: () => this.mode === 'master' || this.mode === 'peer',
      log: () => undefined,
      now: this.now
    })
  }

  /** The program frame as server/index.ts builds it: the state, and the display with this desk's clock. */
  private programFrame(): unknown {
    return { state: this.program, display: { serverNow: this.now() } }
  }

  /** What server/index.ts does for every state change: stamp it and put it on the hub. */
  broadcast(channel: 'program' | 'timer' | 'timers'): void {
    const stamp = this.sync.stamp(channel)
    this.sent.push({ ch: channel, origin: stamp.origin })
    const frame = channel === 'program' ? this.programFrame() : { state: channel === 'timer' ? this.timer : this.timers }
    this.hub.broadcast(channel, frame, stamp.origin, stamp.at)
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
    // As program.ts does: a different picture or video goes up from its start, on this desk's clock.
    showMedia: async (media: unknown) =>
      this.change('showMedia', () => {
        const next = media as ProgramState['media']
        if (clipKey(next) !== clipKey(this.program.media)) {
          this.program.mediaAt = next ? this.now() : undefined
          delete this.program.mediaPausedAt
        }
        this.program.media = next
      }),
    clearMedia: async () => this.change('clearMedia', () => (this.program.media = null)),
    mediaTransport: async (command: MediaTransport) =>
      this.change(`media:${command.action}`, () => this.transport(command)),
    mediaLength: () => this.videoLength,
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
    timersAdopt: async (from: unknown, origin: string, follow?: boolean) => {
      this.adopted.push({ from, origin, follow })
    },
    // As timers.ts does (tests/unit/schedule-timers.test.ts): a clock that reads the same is left alone.
    timerAdopt: async (from: TimerState) => {
      if (this.timer.running === from.running && Math.abs(this.timer.remaining - from.remaining) <= 2) return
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

  /** How long the video runs, as this desk's media library knows it. */
  videoLength: number | undefined = 120

  /** The media controls, the way program.ts moves the video: by when it went up, or where it stands paused. */
  private transport(command: MediaTransport): void {
    const p = this.program
    const now = this.now()
    const length = this.videoLength
    const elapsed = Math.max(0, (now - (p.mediaAt ?? now)) / 1000)
    const at = typeof p.mediaPausedAt === 'number' ? p.mediaPausedAt : length ? elapsed % length : elapsed
    const clamp = (s: number): number => Math.max(0, length ? Math.min(s, length - 0.05) : s)
    if (command.action === 'pause' && typeof p.mediaPausedAt !== 'number') p.mediaPausedAt = at
    if (command.action === 'play' && typeof p.mediaPausedAt === 'number') {
      p.mediaAt = now - p.mediaPausedAt * 1000
      delete p.mediaPausedAt
    }
    if (command.action === 'seek') {
      if (typeof p.mediaPausedAt === 'number') p.mediaPausedAt = clamp(command.seconds)
      else p.mediaAt = now - clamp(command.seconds) * 1000
    }
  }

  /** The operator at this desk puts a looping video up. */
  playVideo(id = 'clip-1'): void {
    this.program.media = { type: 'video', assetId: id, value: `asset://${id}`, loop: true } as ProgramState['media']
    this.program.mediaAt = this.now()
    delete this.program.mediaPausedAt
    this.program = { ...this.program }
    this.broadcast('program')
  }

  /** The operator uses the media controls here. */
  moveVideo(command: MediaTransport): void {
    this.transport(command)
    this.program = { ...this.program }
    this.broadcast('program')
  }

  /** Where the video here has got to, in seconds into the clip, and whether it is paused. */
  videoPlace(): { seconds: number; paused: boolean } {
    const p = this.program
    if (typeof p.mediaPausedAt === 'number') return { seconds: p.mediaPausedAt, paused: true }
    const elapsed = (this.now() - (p.mediaAt ?? this.now())) / 1000
    return { seconds: this.videoLength ? elapsed % this.videoLength : elapsed, paused: false }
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
const make = async (id: string, mode: SyncMode, heartbeatMs?: number, skewMs?: number): Promise<Desk> => {
  const desk = new Desk(id, mode, heartbeatMs, skewMs)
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
const pair = async (skewB = 0): Promise<[Desk, Desk]> => {
  const a = await make('desk-a', 'peer')
  const b = await make('desk-b', 'peer', undefined, skewB)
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

  it('is answered by a change made here, however far apart the two clocks are', async () => {
    // B's clock runs five seconds ahead of A's, as a computer with no time server often does.
    const [a, b] = await pair(5000)

    b.say('FROM B')
    await until(() => a.text() === 'FROM B', 6000, 'A to show B’s change')
    await settle(300)

    // Well inside those five seconds, the operator at A changes the slide.
    a.say('FROM A')
    await until(() => b.text() === 'FROM A', 4000, 'B to take the change made at A after its own')

    // And B answers it.
    b.say('B AGAIN')
    await until(() => a.text() === 'B AGAIN', 4000, 'A to take B’s answer')
    expect(b.text()).toBe('B AGAIN')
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

describe('the timer of a desk from before there were several', () => {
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

describe('the timers', () => {
  const service: AppTimerState = { id: 'service', name: 'Service', mode: 'countdown', running: true, seconds: 90, value: 89.6, moved: 5 }

  it('of a desk that has several are followed one by one, and not by the one in its corner', async () => {
    const leader = await make('desk-a', 'master')
    const follower = await make('desk-b', 'slave')
    follower.follow(leader)
    await until(() => linked(follower, leader), 6000, 'the link')

    leader.timer = clock({ running: true, remaining: 90, timerId: 'service' })
    leader.broadcast('timer')
    leader.timers = [service]
    leader.broadcast('timers')
    await until(() => follower.adopted.some((a) => Array.isArray(a.from) && a.from.length === 1), 6000, 'the timers to arrive')
    expect(follower.adopted.at(-1)).toEqual({ from: [service], origin: 'desk-a', follow: true })
    await settle(100)
    expect(follower.calls, 'the corner’s timer was taken for the Session timer').toEqual([])
  })

  it('reach a peer as one of two that may each move them', async () => {
    const [a, b] = await pair()
    a.timers = [service]
    a.broadcast('timers')
    await until(() => b.adopted.some((x) => Array.isArray(x.from) && x.from.length === 1), 6000, 'the timers to arrive')
    expect(b.adopted.at(-1)).toEqual({ from: [service], origin: 'desk-a', follow: false })
  })
})

describe('the video on the media layer', () => {
  const apart = (a: Desk, b: Desk): number => Math.abs(a.videoPlace().seconds - b.videoPlace().seconds)

  it('is paused, sought and played again with the desk it follows', async () => {
    const leader = await make('desk-a', 'master')
    const follower = await make('desk-b', 'slave')
    follower.follow(leader)
    await until(() => linked(follower, leader), 6000, 'the link')

    leader.playVideo()
    await until(() => follower.program.media?.type === 'video', 6000, 'the video to go up')

    leader.moveVideo({ action: 'seek', seconds: 40 })
    await until(() => apart(follower, leader) < 0.3, 6000, 'the seek to arrive')

    leader.moveVideo({ action: 'pause' })
    await until(() => follower.videoPlace().paused, 6000, 'the pause to arrive')
    await settle(100)
    expect(apart(follower, leader), 'a paused video holds the same frame').toBeLessThanOrEqual(0.05)

    leader.moveVideo({ action: 'seek', seconds: 12.5 })
    await until(() => follower.videoPlace().seconds === 12.5, 6000, 'a seek while paused to arrive')
    expect(follower.videoPlace().paused).toBe(true)

    leader.moveVideo({ action: 'play' })
    await until(() => !follower.videoPlace().paused, 6000, 'play to arrive')
    expect(apart(follower, leader)).toBeLessThan(0.5)
  })

  it('is lined up on a desk that joins after it went up, whatever the two clocks say', async () => {
    const leader = await make('desk-a', 'master')
    // The follower's clock is a minute and a half ahead of the leader's.
    const follower = await make('desk-b', 'slave', undefined, 90_000)
    leader.playVideo()
    leader.moveVideo({ action: 'seek', seconds: 30 })
    await settle(200)

    follower.follow(leader)
    await until(() => follower.calls.includes('media:seek'), 6000, 'the follower to find the place')
    expect(follower.program.media?.type).toBe('video')
    expect(apart(follower, leader)).toBeLessThan(0.5)
    expect(follower.videoPlace().seconds).toBeGreaterThan(29)
  })

  it('is not sought back and forth by two desks that follow each other', async () => {
    // B's clock is four seconds behind A's.
    const [a, b] = await pair(-4000)
    a.playVideo()
    await until(() => b.program.media?.type === 'video', 6000, 'B to put the video up')
    a.moveVideo({ action: 'seek', seconds: 50 })
    await until(() => b.calls.includes('media:seek'), 6000, 'B to follow the seek')
    await settle(200)

    const moved = (): number => [...a.calls, ...b.calls].filter((c) => c.startsWith('media:')).length
    const before = moved()
    // Each desk changes the slide in turn, and every frame carries the video as it plays.
    for (const word of ['ONE', 'TWO', 'THREE']) {
      a.say(word)
      await until(() => b.text() === word, 4000, `B to show ${word}`)
      b.say(`${word} BACK`)
      await until(() => a.text() === `${word} BACK`, 4000, `A to show ${word} BACK`)
    }
    await settle(200)
    expect(moved(), 'the two videos agree, so neither may be moved again').toBe(before)
    expect(apart(a, b)).toBeLessThan(0.5)
  })
})

describe('a page that subscribes late', () => {
  it('is given the program with this computer’s clock as it is now, and the change’s own stamp', async () => {
    const desk = await make('desk-a', 'master')
    desk.say('UP')
    const said = Date.now()
    await settle(1200)

    const socket = new WebSocket(`ws://127.0.0.1:${desk.port}/ws`)
    try {
      const frame = await new Promise<{ at: number; data: { display: { serverNow: number } } }>((resolve, reject) => {
        socket.on('open', () => socket.send(JSON.stringify({ sub: ['program'] })))
        socket.on('message', (raw) => {
          const message = JSON.parse(raw.toString())
          if (message.ch === 'program') resolve(message)
        })
        socket.on('error', reject)
      })
      // A TV that comes back from a wi-fi drop sets its clock by this; a stale one put its tickers out of step.
      expect(Math.abs(Date.now() - frame.data.display.serverNow)).toBeLessThan(500)
      expect(frame.at, 'sync goes by when the change was made').toBeLessThanOrEqual(said)
    } finally {
      socket.close()
    }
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

/**
 * Timer, recorder and media library — the behaviour specs 04, 09, 18 and 19
 * leave untested.
 *
 * Those specs prove the transport moves and the IPC answers: the clock counts,
 * a take goes from idle to recording and back, `media:list` returns an array.
 * None of them checks the part an operator actually pays for — that a schedule
 * absorbs an overrun, that a session's slide trigger fires exactly once, that a
 * take on disk contains the bytes the encoder produced, or that the importer
 * accepts every format it advertises and refuses everything else.
 *
 * Every test here asserts a consequence: a file on disk, a slide on the
 * audience output, a duration that changed, a URL that stopped resolving.
 * Ids and file names are prefixed `s36`/`36-` so this spec cannot collide with
 * another agent's fixtures.
 */
import { expect, test } from '@playwright/test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { deflateSync } from 'node:zlib'
import { goTo, invoke, launch, type Harness } from './helpers'
import type {
  MediaAsset,
  ProgramState,
  RecorderStatus,
  Schedule,
  ServiceItem,
  Session,
  TimerState
} from '../../src/shared/types'
import type { ImportResult, SaveDialogResult, ServerStatus } from '../../src/shared/ipc'

let h: Harness
/** Real main-process paths, read once so no test has to guess the layout. */
let paths: Record<string, string> = {}

/** This spec's own scratch directory for fixture files. */
const FIX = join(tmpdir(), 'autosermon-e2e-36')

test.beforeAll(async () => {
  h = await launch()
  paths = (await invoke<{ paths: Record<string, string> }>(h.page, 'app:info')).paths
  mkdirSync(FIX, { recursive: true })
})

test.afterAll(async () => {
  await h?.close()
  rmSync(FIX, { recursive: true, force: true })
})

/* ------------------------------------------------------------- shortcuts */

const timerState = (): Promise<TimerState> => invoke<TimerState>(h.page, 'timer:state')
const setTimer = (patch: unknown): Promise<TimerState> => invoke<TimerState>(h.page, 'timer:set', patch)
const recStatus = (): Promise<RecorderStatus> => invoke<RecorderStatus>(h.page, 'recorder:status')
const programState = (): Promise<ProgramState> => invoke<ProgramState>(h.page, 'program:state')
const snapshot = (): Promise<{ items: ServiceItem[]; schedules: Schedule[]; playlists: Array<{ id: string; itemIds: string[] }> }> =>
  invoke(h.page, 'library:snapshot')
const wait = (ms: number): Promise<void> => h.page.waitForTimeout(ms)

/** The timer persists its own copy of the schedule here, debounced by 400ms. */
async function timerFile(): Promise<{ schedule: Schedule | null } & Record<string, unknown>> {
  await wait(700)
  return JSON.parse(readFileSync(join(paths.root, 'timer.json'), 'utf8')) as {
    schedule: Schedule | null
  } & Record<string, unknown>
}

/** Toast text, as the operator would read it in the corner of the window. */
const toast = (text: string | RegExp) => h.page.getByRole('status').filter({ hasText: text })

interface Row {
  name: string
  start?: string
  duration: number
  triggerItemId?: string | null
  triggerSlideIndex?: number | null
}

let scheduleSeq = 0

/** A schedule owned by this spec: fixed, greppable ids, no collision risk. */
function schedule36(rows: Row[]): Schedule {
  scheduleSeq += 1
  const at = Date.now()
  return {
    id: `s36-schedule-${scheduleSeq}`,
    name: `s36 Schedule ${scheduleSeq}`,
    sessions: rows.map((row, i) => ({
      id: `s36-${scheduleSeq}-${i}`,
      name: row.name,
      start: row.start,
      duration: row.duration,
      minister: '',
      triggerItemId: row.triggerItemId ?? null,
      triggerSlideIndex: row.triggerSlideIndex ?? null,
      triggered: false
    })),
    createdAt: at,
    updatedAt: at
  }
}

const minutesOfDay = (clock: string): number => {
  const [hh, mm] = clock.split(':').map(Number)
  return hh * 60 + mm
}

/* -------------------------------------------------------- image fixtures */

const CRC = ((): Int32Array => {
  const table = new Int32Array(256)
  for (let n = 0; n < 256; n += 1) {
    let c = n
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    table[n] = c
  }
  return table
})()

const crc32 = (buf: Buffer): number => {
  let c = -1
  for (const byte of buf) c = CRC[(c ^ byte) & 0xff] ^ (c >>> 8)
  return (c ^ -1) >>> 0
}

const pngChunk = (type: string, data: Buffer): Buffer => {
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length)
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data])
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(body))
  return Buffer.concat([len, body, crc])
}

/** A genuinely decodable PNG of exactly w x h — the importer reads its IHDR. */
function png(w: number, h: number, tint = 0x40): Buffer {
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(w, 0)
  ihdr.writeUInt32BE(h, 4)
  ihdr[8] = 8 // bit depth
  ihdr[9] = 2 // truecolour RGB
  const stride = 1 + w * 3
  const raw = Buffer.alloc(h * stride)
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      raw[y * stride + 1 + x * 3] = tint
      raw[y * stride + 2 + x * 3] = (tint + 60) & 0xff
      raw[y * stride + 3 + x * 3] = (tint + 120) & 0xff
    }
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', deflateSync(raw)),
    pngChunk('IEND', Buffer.alloc(0))
  ])
}

/** JFIF header + a start-of-frame carrying the size the probe must find. */
function jpeg(w: number, h: number): Buffer {
  const app0 = Buffer.from([
    0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01,
    0x00, 0x01, 0x00, 0x00
  ])
  const sof = Buffer.alloc(19)
  sof[0] = 0xff
  sof[1] = 0xc0
  sof.writeUInt16BE(17, 2)
  sof[4] = 8
  sof.writeUInt16BE(h, 5)
  sof.writeUInt16BE(w, 7)
  sof[9] = 3
  return Buffer.concat([app0, sof, Buffer.from([0xff, 0xd9])])
}

function gif(w: number, h: number): Buffer {
  const b = Buffer.alloc(32)
  b.write('GIF89a', 0, 'ascii')
  b.writeUInt16LE(w, 6)
  b.writeUInt16LE(h, 8)
  b.write(';', 31, 'ascii')
  return b
}

function bmp(w: number, h: number): Buffer {
  const b = Buffer.alloc(54)
  b.write('BM', 0, 'ascii')
  b.writeUInt32LE(54, 2)
  b.writeUInt32LE(54, 10)
  b.writeUInt32LE(40, 14)
  b.writeInt32LE(w, 18)
  b.writeInt32LE(h, 22)
  b.writeUInt16LE(1, 26)
  b.writeUInt16LE(24, 28)
  return b
}

/** RIFF/WEBP with a VP8X chunk: the canvas size is stored minus one. */
function webp(w: number, h: number): Buffer {
  const b = Buffer.alloc(30)
  b.write('RIFF', 0, 'ascii')
  b.writeUInt32LE(22, 4)
  b.write('WEBP', 8, 'ascii')
  b.write('VP8X', 12, 'ascii')
  b.writeUInt32LE(10, 16)
  for (const [at, value] of [
    [24, w - 1],
    [27, h - 1]
  ] as const) {
    b[at] = value & 0xff
    b[at + 1] = (value >> 8) & 0xff
    b[at + 2] = (value >> 16) & 0xff
  }
  return b
}

/** Writes a fixture and returns its absolute path. */
function fixture(name: string, data: Buffer | string): string {
  const file = join(FIX, name)
  writeFileSync(file, data)
  return file
}

/* ========================================================== timer: input */

test.describe('timer — the countdown a duration is typed into', () => {
  test('a duration is stored as whole, non-negative seconds', async () => {
    // The three fields on the screen are free text; a typo must not put the
    // clock into a state the display cannot show.
    await setTimer({ mode: 'countdown', duration: -30 })
    await invoke(h.page, 'timer:reset')
    expect((await timerState()).duration).toBe(0)
    expect((await timerState()).remaining).toBe(0)

    await setTimer({ duration: 12.7 })
    await invoke(h.page, 'timer:reset')
    expect((await timerState()).duration, 'a fractional second is rounded').toBe(13)

    // Something that is not a number at all leaves the last good value alone —
    // silently zeroing the clock mid-service would be far worse.
    await setTimer({ duration: Number.NaN })
    expect((await timerState()).duration).toBe(13)
    await setTimer({ duration: 'ten minutes' })
    expect((await timerState()).duration).toBe(13)
  })

  test('starting a spent countdown re-arms it instead of sitting at zero', async () => {
    await setTimer({ mode: 'countdown', duration: 3, allowOverrun: false, autoPlay: false })
    await invoke(h.page, 'timer:reset')
    await invoke(h.page, 'timer:start')

    await expect.poll(async () => (await timerState()).running, { timeout: 12_000 }).toBe(false)
    expect((await timerState()).remaining, 'without overrun the clock parks on zero').toBe(0)

    // Pressing Start again is the operator asking for the same slot over
    // again; it must not be a no-op on a spent clock.
    await invoke(h.page, 'timer:start')
    const restarted = await timerState()
    expect(restarted.running).toBe(true)
    expect(restarted.remaining).toBeGreaterThan(1)
    await invoke(h.page, 'timer:pause')
  })

  test('changing the duration while running re-arms the clock from now', async () => {
    await setTimer({ mode: 'countdown', duration: 600, allowOverrun: true })
    await invoke(h.page, 'timer:reset')
    await invoke(h.page, 'timer:start')
    await wait(1500)

    // Editing the minutes field mid-run means "now make it 30 seconds", not
    // "take 30 seconds off what is left".
    await setTimer({ duration: 30 })
    const after = await timerState()
    expect(after.running).toBe(true)
    expect(after.remaining).toBeGreaterThan(28)
    expect(after.remaining).toBeLessThanOrEqual(30)
    await invoke(h.page, 'timer:pause')
  })
})

test.describe('timer — the countdown to a clock time', () => {
  test('an out-of-range time is clamped and an unreadable one is refused', async () => {
    for (const [input, expected] of [
      ['9.5', '09:05'],
      ['0:0', '00:00'],
      ['25:70', '23:59']
    ] as const) {
      const s = await setTimer({ mode: 'countto', targetTime: input })
      expect(s.targetTime, `"${input}" should normalise`).toBe(expected)
    }

    // Nothing usable in the string: keep the last good target rather than
    // resetting the platform clock to midnight.
    const kept = await setTimer({ targetTime: 'half past ten' })
    expect(kept.targetTime).toBe('23:59')
  })

  test('the target is fixed when the clock starts, not re-read every tick', async () => {
    // Re-resolving the target on every tick would let it flip a whole day as
    // soon as the wall clock crossed it. The reported target must survive a
    // run, and the remaining time must fall against the real clock.
    const target = new Date(Date.now() + 20 * 60_000)
    const clock = `${String(target.getHours()).padStart(2, '0')}:${String(target.getMinutes()).padStart(2, '0')}`
    await setTimer({ mode: 'countto', targetTime: clock })
    await invoke(h.page, 'timer:reset')
    await invoke(h.page, 'timer:start')
    const first = (await timerState()).remaining
    await wait(2200)
    const later = await timerState()

    expect(later.targetTime).toBe(clock)
    expect(later.remaining).toBeLessThan(first - 1)
    expect(later.remaining).toBeGreaterThan(17 * 60)
    await invoke(h.page, 'timer:pause')
  })
})

/* ====================================================== timer: schedules */

test.describe('timer — running a schedule', () => {
  test('a session with no duration of its own falls back to five minutes', async () => {
    // A zero-length session would otherwise expire the instant it started and,
    // with auto play on, stampede through the rest of the service.
    const sch = schedule36([{ name: 's36 Unset', duration: 0 }])
    await invoke(h.page, 'timer:setSchedule', sch)
    await setTimer({ useDurations: true, autoPlay: false, allowOverrun: true })
    await invoke(h.page, 'timer:startSession', sch.sessions[0].id)

    expect((await timerState()).duration).toBe(300)
    await invoke(h.page, 'timer:pause')
  })

  test('"use durations" off runs each session up to the next start time', async () => {
    const sch = schedule36([
      { name: 's36 Opening', start: '10:00', duration: 60 },
      { name: 's36 Notices', start: '10:07', duration: 60 }
    ])
    await invoke(h.page, 'timer:setSchedule', sch)

    // With the switch off the printed running order wins: 10:00 to 10:07 is a
    // seven minute slot, whatever the stored duration says.
    await setTimer({ useDurations: false, autoPlay: false })
    await invoke(h.page, 'timer:startSession', sch.sessions[0].id)
    expect((await timerState()).duration).toBe(7 * 60)
    await invoke(h.page, 'timer:pause')

    await setTimer({ useDurations: true })
    await invoke(h.page, 'timer:startSession', sch.sessions[0].id)
    expect((await timerState()).duration).toBe(60)
    await invoke(h.page, 'timer:pause')
  })

  test('auto play rolls straight into the next session when one runs out', async () => {
    const sch = schedule36([
      { name: 's36 One', duration: 2 },
      { name: 's36 Two', duration: 120 }
    ])
    await invoke(h.page, 'timer:setSchedule', sch)
    await setTimer({ autoPlay: true, allowOverrun: true, useDurations: true, overrunPolicy: 'none' })
    await invoke(h.page, 'timer:startSession', sch.sessions[0].id)

    // Nobody presses anything: the tick itself must hand over.
    await expect
      .poll(async () => (await timerState()).currentSessionId, { timeout: 15_000 })
      .toBe(sch.sessions[1].id)
    const rolled = await timerState()
    expect(rolled.running).toBe(true)
    expect(rolled.duration).toBe(120)
    await invoke(h.page, 'timer:pause')
  })

  test('the last session ends the schedule instead of looping back to the top', async () => {
    const sch = schedule36([
      { name: 's36 First', duration: 120 },
      { name: 's36 Last', duration: 2 }
    ])
    await invoke(h.page, 'timer:setSchedule', sch)
    await setTimer({ autoPlay: true, allowOverrun: false, useDurations: true })
    await invoke(h.page, 'timer:startSession', sch.sessions[1].id)

    await expect.poll(async () => (await timerState()).running, { timeout: 15_000 }).toBe(false)
    const ended = await timerState()
    expect(ended.currentSessionId, 'the run must not wrap round to the first session').toBe(
      sch.sessions[1].id
    )
    expect(ended.remaining).toBe(0)

    // And "next" at the end is a stop, not a wrap either.
    await invoke(h.page, 'timer:next')
    const after = await timerState()
    expect(after.running).toBe(false)
    expect(after.currentSessionId).toBe(sch.sessions[1].id)
  })

  test('replacing the schedule drops a current session that no longer exists', async () => {
    const first = schedule36([{ name: 's36 Held', duration: 120 }])
    await invoke(h.page, 'timer:setSchedule', first)
    await invoke(h.page, 'timer:startSession', first.sessions[0].id)
    expect((await timerState()).currentSessionId).toBe(first.sessions[0].id)
    await invoke(h.page, 'timer:pause')

    // Loading a different run sheet must not leave the timer pointing at a
    // session that is no longer in it.
    const second = schedule36([{ name: 's36 Fresh', duration: 120 }])
    await invoke(h.page, 'timer:setSchedule', second)
    expect((await timerState()).currentSessionId).toBeNull()
  })
})

/* ======================================================= timer: triggers */

test.describe('timer — slide triggers', () => {
  /** The seeded hymn: several slides, so an index means something. */
  const deck = async (): Promise<ServiceItem> => {
    const { items } = await snapshot()
    const item = items.find((i) => i.slides.length >= 3)
    expect(item, 'the seeded library should hold a multi-slide item').toBeTruthy()
    return item as ServiceItem
  }

  test('starting a session pushes its linked slide to the audience output', async () => {
    const item = await deck()
    await invoke(h.page, 'program:clear')

    const sch = schedule36([
      { name: 's36 Trigger', duration: 120, triggerItemId: item.id, triggerSlideIndex: 2 }
    ])
    await invoke(h.page, 'timer:setSchedule', sch)
    await setTimer({ triggerOnce: true, autoPlay: false })
    await invoke(h.page, 'timer:startSession', sch.sessions[0].id)

    const content = (await programState()).content
    expect(content?.type).toBe('slide')
    expect((content as { itemId: string }).itemId).toBe(item.id)
    expect((content as { slideIndex: number }).slideIndex).toBe(2)
    expect((content as { slide: { id: string } }).slide.id).toBe(item.slides[2].id)
    await invoke(h.page, 'timer:pause')
  })

  test('trigger once fires on the first start only, and reset triggers re-arms it', async () => {
    const item = await deck()
    const sch = schedule36([
      { name: 's36 Once', duration: 120, triggerItemId: item.id, triggerSlideIndex: 1 }
    ])
    await invoke(h.page, 'timer:setSchedule', sch)
    await setTimer({ triggerOnce: true, autoPlay: false })

    await invoke(h.page, 'program:clear')
    await invoke(h.page, 'timer:startSession', sch.sessions[0].id)
    expect((await programState()).content?.type).toBe('slide')
    await invoke(h.page, 'timer:pause')

    // Restarting a session that already fired must not throw the slide back on
    // air over whatever is showing now.
    await invoke(h.page, 'program:clear')
    await invoke(h.page, 'timer:startSession', sch.sessions[0].id)
    expect((await programState()).content).toBeNull()
    await invoke(h.page, 'timer:pause')

    await invoke(h.page, 'timer:resetTriggers')
    await invoke(h.page, 'timer:startSession', sch.sessions[0].id)
    expect((await programState()).content?.type, 'reset triggers should re-arm it').toBe('slide')
    await invoke(h.page, 'timer:pause')
    await invoke(h.page, 'program:clear')
  })

  test('with trigger once off the same session fires every time it starts', async () => {
    const item = await deck()
    const sch = schedule36([
      { name: 's36 Always', duration: 120, triggerItemId: item.id, triggerSlideIndex: 0 }
    ])
    await invoke(h.page, 'timer:setSchedule', sch)
    await setTimer({ triggerOnce: false, autoPlay: false })

    for (const attempt of [1, 2]) {
      await invoke(h.page, 'program:clear')
      await invoke(h.page, 'timer:startSession', sch.sessions[0].id)
      expect((await programState()).content?.type, `start ${attempt}`).toBe('slide')
      await invoke(h.page, 'timer:pause')
    }
    await setTimer({ triggerOnce: true })
    await invoke(h.page, 'program:clear')
  })

  test('a slide index past the end of the deck clamps to the last slide', async () => {
    const item = await deck()
    const sch = schedule36([
      { name: 's36 Clamped', duration: 120, triggerItemId: item.id, triggerSlideIndex: 999 }
    ])
    await invoke(h.page, 'timer:setSchedule', sch)
    await invoke(h.page, 'program:clear')
    await invoke(h.page, 'timer:startSession', sch.sessions[0].id)

    // Slides get deleted after a schedule is built; a stale index must show the
    // end of the deck rather than nothing at all.
    const content = (await programState()).content
    expect(content?.type).toBe('slide')
    expect((content as { slideIndex: number }).slideIndex).toBe(item.slides.length - 1)
    await invoke(h.page, 'timer:pause')
    await invoke(h.page, 'program:clear')
  })

  test('a trigger for a deleted item says so and leaves the output alone', async () => {
    const sch = schedule36([
      {
        name: 's36 Ghost',
        duration: 120,
        triggerItemId: 's36-item-that-never-existed',
        triggerSlideIndex: 0
      }
    ])
    await invoke(h.page, 'timer:setSchedule', sch)
    await invoke(h.page, 'program:clear')
    await invoke(h.page, 'timer:startSession', sch.sessions[0].id)

    expect((await programState()).content, 'nothing should reach the audience').toBeNull()
    await expect(toast(/no longer exists/i)).toBeVisible()
    // The session still runs: only its trigger was broken.
    expect((await timerState()).currentSessionId).toBe(sch.sessions[0].id)
    await invoke(h.page, 'timer:pause')
  })
})

/* ======================================================== timer: overrun */

test.describe('timer — absorbing an overrun', () => {
  /**
   * Runs `sch` as the timer's schedule, overruns its first session by at least
   * `overrunSeconds`, then presses Next — which is where the dynamic
   * adjustment policy is applied. The running session is collapsed to zero so
   * the overrun starts immediately; waiting out a real session length would
   * make these tests minutes long.
   *
   * The first session is started with no adjustment and the test's policy put
   * back before Next. A start by hand is adjusted too, for how late it is
   * against its printed time, and these sessions are printed for 10:00 whatever
   * the time the suite runs; that would move everything before the overrun
   * under test happened.
   */
  async function overrunFirstSession(sch: Schedule, overrunSeconds: number): Promise<void> {
    const policy = (await timerState()).overrunPolicy
    await setTimer({ overrunPolicy: 'none' })
    await invoke(h.page, 'timer:setSchedule', sch)
    await invoke(h.page, 'timer:startSession', sch.sessions[0].id)
    await setTimer({ overrunPolicy: policy })
    // A session counts to its end; a countdown of nothing overruns at once.
    await setTimer({ mode: 'countdown', duration: 0 })
    await expect
      .poll(async () => (await timerState()).remaining, {
        timeout: (overrunSeconds + 20) * 1000,
        intervals: [250]
      })
      .toBeLessThanOrEqual(-overrunSeconds)
    await invoke(h.page, 'timer:next')
  }

  test('no adjustment leaves the rest of the running order exactly as it was', async () => {
    const sch = schedule36([
      { name: 's36 Overrunning', start: '10:00', duration: 60 },
      { name: 's36 Later A', start: '10:01', duration: 31 },
      { name: 's36 Later B', start: '10:02', duration: 31 }
    ])
    await setTimer({ overrunPolicy: 'none', autoPlay: false, allowOverrun: true, useDurations: true })
    await overrunFirstSession(sch, 3)

    expect((await timerState()).duration, 'the next session keeps its own length').toBe(31)
    const saved = await timerFile()
    expect(saved.schedule?.sessions.map((s) => s.duration)).toEqual([60, 31, 31])
    expect(saved.schedule?.sessions.map((s) => s.start)).toEqual(['10:00', '10:01', '10:02'])
    await invoke(h.page, 'timer:pause')
  })

  test('compress shrinks the sessions still to come, never below thirty seconds', async () => {
    const sch = schedule36([
      { name: 's36 Overrunning', start: '10:00', duration: 60 },
      { name: 's36 Later A', start: '10:01', duration: 31 },
      { name: 's36 Later B', start: '10:02', duration: 31 }
    ])
    await setTimer({ overrunPolicy: 'compress', autoPlay: false, allowOverrun: true, useDurations: true })
    await overrunFirstSession(sch, 3)

    // 62s of programme left and a floor of 2 x 30s: the overrun is absorbed
    // down to the floor and no further, so no session is squeezed to nothing.
    expect(
      (await timerState()).duration,
      'the session that just started runs the compressed length'
    ).toBe(30)
    const saved = await timerFile()
    expect(saved.schedule?.sessions.map((s) => s.duration)).toEqual([60, 30, 30])
    // The remaining start times are re-flowed from now, so they must have left
    // the printed 10:0x times behind.
    expect(saved.schedule?.sessions[1].start).not.toBe('10:01')
    expect(saved.schedule?.sessions[2].start).not.toBe('10:02')
    await invoke(h.page, 'timer:pause')
  })

  test('shift pushes every later start time back by the whole minutes overrun', async () => {
    const sch = schedule36([
      { name: 's36 Overrunning', start: '10:00', duration: 60 },
      { name: 's36 Later A', start: '10:30', duration: 60 },
      { name: 's36 Later B', start: '11:00', duration: 60 }
    ])
    await setTimer({ overrunPolicy: 'shift', autoPlay: false, allowOverrun: true, useDurations: true })
    // The policy moves whole minutes, so the overrun has to be worth one.
    await overrunFirstSession(sch, 35)

    const saved = await timerFile()
    expect(saved.schedule?.sessions.map((s) => s.start)).toEqual(['10:00', '10:31', '11:01'])
    expect(saved.schedule?.sessions.map((s) => s.duration), 'shift moves times, not lengths').toEqual([
      60, 60, 60
    ])
    await invoke(h.page, 'timer:pause')
  })

  test('an adjusted schedule is what the operator sees on the schedule table', async () => {
    // The point of "dynamic adjustment" is that the printed running order
    // matches reality after an overrun. That table is fed from the library, and
    // the renderer pushes the library copy back into the timer on every edit,
    // so an adjustment that only lives inside the timer is both invisible and
    // doomed to be overwritten.
    const sch = schedule36([
      { name: 's36 Visible Overrun', start: '10:00', duration: 60 },
      { name: 's36 Visible Later A', start: '10:01', duration: 31 },
      { name: 's36 Visible Later B', start: '10:02', duration: 31 }
    ])
    const stored = await invoke<Schedule>(h.page, 'library:saveSchedule', sch)
    await setTimer({ overrunPolicy: 'compress', autoPlay: false, allowOverrun: true, useDurations: true })
    await overrunFirstSession(stored, 3)
    await invoke(h.page, 'timer:pause')

    const { schedules } = await snapshot()
    const shown = schedules.find((s) => s.id === stored.id)
    expect(shown, 'the schedule under test should still be in the library').toBeTruthy()
    expect(
      shown?.sessions.map((s) => s.duration),
      'the compressed lengths should be what the schedule table shows'
    ).toEqual([60, 30, 30])
  })
})

/* ============================================== timer: loading a schedule */

test.describe('timer — where a schedule comes from', () => {
  test('a schedule built from a playlist chains its start times', async () => {
    const { items, playlists } = await snapshot()
    const playlist = playlists[0]
    expect(playlist, 'a sample playlist should be seeded').toBeTruthy()

    const built = await invoke<Session[]>(h.page, 'timer:sessionFromPlaylist', playlist.id)
    expect(built.length).toBeGreaterThan(1)

    for (const session of built) {
      const item = items.find((i) => i.id === session.triggerItemId)
      expect(item, `${session.name} should be linked back to its item`).toBeTruthy()
      const slides =
        item!.arrangement && item!.arrangement.length > 0 ? item!.arrangement.length : item!.slides.length
      // Twenty seconds a slide with a one minute floor: a running order of five
      // second sessions would be useless.
      expect(session.duration, `${session.name} length`).toBe(Math.max(60, slides * 20))
      // A song's session names the playlist under Songs, or Auto follows nothing there.
      expect(session.playlistId ?? null, `${session.name} songs`).toBe(item!.kind === 'song' ? playlist.id : null)
    }

    // Each session starts when the one before it ends, so the result reads as a
    // real timetable rather than a pile of identical times.
    for (let i = 1; i < built.length; i += 1) {
      const gap = (minutesOfDay(built[i].start!) - minutesOfDay(built[i - 1].start!) + 1440) % 1440
      expect(gap, `gap before ${built[i].name}`).toBe(Math.round(built[i - 1].duration / 60))
    }
  })

  test('a schedule exported to a file loads back with its sessions intact', async () => {
    // This is "Load schedule -> From file" minus the OS dialog: export the
    // document, then import it exactly as the menu item does.
    const mine = await invoke<Schedule>(h.page, 'library:saveSchedule', {
      id: 's36-file-schedule',
      name: 's36 Run Sheet',
      sessions: [
        { id: 's36-file-a', name: 's36 Welcome', start: '09:30', duration: 300, triggered: false },
        { id: 's36-file-b', name: 's36 Sermon', start: '09:35', duration: 1800, triggered: false }
      ],
      createdAt: Date.now(),
      updatedAt: Date.now()
    })

    const exported = await invoke<SaveDialogResult>(h.page, 'doc:export', 'schedule', [mine.id])
    expect(exported.canceled).toBe(false)
    expect(existsSync(exported.path!)).toBe(true)
    // The harness writes exports to a shared temp path, so take a private copy
    // before importing: a spec exporting at the same moment must not be able to
    // make this pass or fail for the wrong reason.
    const copy = fixture('36-run-sheet.assched', readFileSync(exported.path!))

    const result = await invoke<ImportResult>(h.page, 'doc:import', [copy])
    expect(result.ok).toBe(true)
    expect(result.created.schedules.length).toBe(1)

    const { schedules } = await snapshot()
    const loaded = schedules.find((s) => s.id === result.created.schedules[0])
    expect(loaded?.sessions.map((s) => s.name)).toEqual(['s36 Welcome', 's36 Sermon'])
    expect(loaded?.sessions.map((s) => s.duration)).toEqual([300, 1800])
    expect(loaded?.sessions.map((s) => s.start)).toEqual(['09:30', '09:35'])

    // And it can actually be run once loaded.
    await invoke(h.page, 'timer:setSchedule', loaded)
    await invoke(h.page, 'timer:startSession', loaded!.sessions[1].id)
    expect((await timerState()).duration).toBe(1800)
    await invoke(h.page, 'timer:pause')
  })

  test('a run sheet that is not an image yields no sessions rather than nonsense', async () => {
    // "From image (AI)" hands the file straight to the vision model. With no
    // provider configured — or a file that is not an image — the caller must
    // get an empty list back, never a half-invented running order.
    const notAnImage = fixture('36-run-sheet.txt', Buffer.from('10:00 Welcome\n10:05 Songs\n'))
    const built = await invoke<Session[]>(h.page, 'ai:scheduleFromImage', notAnImage)
    expect(built).toEqual([])
  })

  test('a peer on the network serves the schedule the import expects', async () => {
    // "Load schedule -> From network" scans the LAN, then has the main process
    // fetch `<peer>/api/v1/schedule` with no credentials at all. From the
    // renderer the page's content security policy refuses every address but
    // this computer's, which is why this used to pass here and fail between
    // two real computers. Point the scanner at this very machine so the whole
    // path is exercised.
    const port = 39360
    await invoke(h.page, 'settings:patch', {
      network: { port, autoStart: false, syncPeers: [`127.0.0.1:${port}`] }
    })
    const mine = await invoke<Schedule>(h.page, 'library:saveSchedule', {
      id: 's36-network-schedule',
      name: 's36 Network Order',
      sessions: [
        { id: 's36-net-a', name: 's36 Gathering', start: '09:00', duration: 600, triggered: false }
      ],
      createdAt: Date.now(),
      updatedAt: Date.now()
    })

    const started = await invoke<ServerStatus>(h.page, 'server:start')
    try {
      expect(started.running).toBe(true)

      const peers = await invoke<Array<{ name: string; url: string }>>(h.page, 'server:scan')
      const peer = peers.find((p) => p.url.includes(String(started.port)))
      expect(peer, 'a hand-configured peer should be discovered by the scan').toBeTruthy()

      // Exactly the call TimerScreen.adoptFromPeer makes.
      const answer = await invoke<{ schedule: Schedule | null; error: string | null }>(
        h.page,
        'timer:scheduleFromPeer',
        peer!.url,
        peer!.name
      )
      expect(answer.error, '"Load schedule from network" cannot read it').toBeNull()
      expect(answer.schedule?.sessions.length ?? 0).toBeGreaterThan(0)
    } finally {
      await invoke(h.page, 'server:stop').catch(() => undefined)
      await invoke(h.page, 'library:deleteSchedule', mine.id).catch(() => undefined)
    }
  })

  test('only a listed peer may read it, and reading is all it may do', async () => {
    // The peer list is the credential, so it has to be worth something: an
    // unlisted machine gets nothing, and a listed one cannot drive the program
    // — which is what the API token is still for.
    const port = 39361
    const started = await invoke<ServerStatus>(h.page, 'server:start')
    try {
      // Same request, same machine, but no longer a declared partner.
      await invoke(h.page, 'settings:patch', { network: { port, autoStart: false, syncPeers: [] } })
      const refused = await fetchFromPage(`${peerUrl(started)}/api/v1/schedule`)
      expect(refused.status, 'an unlisted machine must not be served').toBe(404)

      // And the operator is told what to do about it, with the address the
      // other computer has to list — nothing in the app used to say so.
      const told = await invoke<{ schedule: Schedule | null; error: string | null }>(
        h.page,
        'timer:scheduleFromPeer',
        peerUrl(started),
        's36 Desk'
      )
      expect(told.schedule).toBeNull()
      expect(told.error).toBe(
        's36 Desk does not share its schedule with this computer. On s36 Desk, add this computer (127.0.0.1) in Settings → Network → Network sync → Peers.'
      )

      // Listed again, the read works — and a write still does not.
      await invoke(h.page, 'settings:patch', {
        network: { syncPeers: [`127.0.0.1:${started.port}`] }
      })
      const allowed = await fetchFromPage(`${peerUrl(started)}/api/v1/schedule`)
      expect(allowed.status, 'a listed peer may read the running order').toBe(200)

      const write = await fetchFromPage(`${peerUrl(started)}/api/v1/output/blackout`, 'POST')
      expect(
        write.status,
        'a peer must not be able to black out the congregation without the API token'
      ).not.toBe(200)
    } finally {
      await invoke(h.page, 'server:stop').catch(() => undefined)
      await invoke(h.page, 'settings:patch', { network: { syncPeers: [] } }).catch(() => undefined)
    }
  })
})

const peerUrl = (started: ServerStatus): string => `http://127.0.0.1:${started.port}`

/**
 * Issues a raw request from the renderer, to see what the peer's server itself
 * answers. The Timer screen goes through `timer:scheduleFromPeer` instead.
 */
async function fetchFromPage(
  url: string,
  method: 'GET' | 'POST' = 'GET'
): Promise<{ status: number; body: string }> {
  return h.page.evaluate(async ([target, verb]) => {
    try {
      const res = await fetch(target as string, { method: verb as string })
      return { status: res.status, body: await res.text() }
    } catch (err) {
      return { status: -1, body: err instanceof Error ? err.message : String(err) }
    }
  }, [url, method])
}

/* =============================================================== recorder */

/** Hands the main process a chunk exactly as MediaRecorder would. */
async function writeChunk(kind: 'video' | 'audio', bytes: number[]): Promise<void> {
  await h.page.evaluate(async (args) => {
    const [what, values] = args as [string, number[]]
    const api = (window as unknown as { autosermon: Record<string, (...a: unknown[]) => Promise<unknown>> })
      .autosermon
    await api['recorder:writeChunk'](what, new Uint8Array(values).buffer)
  }, [kind, bytes])
}

const listing = (dir: string): string[] => (existsSync(dir) ? readdirSync(dir).sort() : [])

test.describe('recorder', () => {
  test.afterAll(async () => {
    // Never leave a take running for the next describe block.
    await invoke(h.page, 'recorder:stop', 'both').catch(() => undefined)
    await invoke(h.page, 'settings:patch', { recorder: { outputFolder: '', naming: 'session-timestamp' } })
  })

  test('a take contains exactly the bytes the encoder handed over', async () => {
    await invoke(h.page, 'recorder:start', 'audio')
    const started = await recStatus()
    expect(started.audio.state).toBe('recording')
    expect(started.audio.file, 'the status must name the file being written').toBeTruthy()
    // Chromium encodes WebM; labelling the file .mp4 would produce something no
    // player could open.
    expect(started.audio.file!.endsWith('.webm')).toBe(true)
    expect(dirname(started.audio.file!)).toBe(join(paths.recordings, 'audio'))

    await writeChunk('audio', [0x1a, 0x45, 0xdf, 0xa3])
    await writeChunk('audio', [1, 2, 3, 4, 5])
    await invoke(h.page, 'recorder:stop', 'audio')

    // Byte-for-byte, in order: a recording that drops or reorders chunks is
    // an unplayable file nobody notices until Monday.
    expect([...readFileSync(started.audio.file!)]).toEqual([0x1a, 0x45, 0xdf, 0xa3, 1, 2, 3, 4, 5])
    expect((await recStatus()).audio.state).toBe('idle')
    await expect(toast(/Saved audio recording/i)).toBeVisible()
  })

  test('a second take never overwrites the first', async () => {
    await invoke(h.page, 'recorder:start', 'audio')
    const first = (await recStatus()).audio.file!
    await writeChunk('audio', [11, 11, 11])
    await invoke(h.page, 'recorder:stop', 'audio')

    await invoke(h.page, 'recorder:start', 'audio')
    const second = (await recStatus()).audio.file!
    await writeChunk('audio', [22, 22])
    await invoke(h.page, 'recorder:stop', 'audio')

    expect(second, 'two takes in the same service must not share a path').not.toBe(first)
    expect(readFileSync(first).length).toBe(3)
    expect(readFileSync(second).length).toBe(2)
  })

  test('starting a take that is already running does not rotate the file', async () => {
    await invoke(h.page, 'recorder:start', 'audio')
    const file = (await recStatus()).audio.file!
    await writeChunk('audio', [5])

    // A double-press of Record — or the hotkey racing the button — must not
    // silently abandon the file the first press opened.
    await invoke(h.page, 'recorder:start', 'audio')
    expect((await recStatus()).audio.file).toBe(file)
    await writeChunk('audio', [6])
    await invoke(h.page, 'recorder:stop', 'audio')
    expect([...readFileSync(file)]).toEqual([5, 6])
  })

  test('pause freezes the take clock and resuming continues the same file', async () => {
    await invoke(h.page, 'recorder:start', 'audio')
    const file = (await recStatus()).audio.file!
    await writeChunk('audio', [1])
    await wait(2200)

    await invoke(h.page, 'recorder:pause', 'audio')
    const paused = await recStatus()
    expect(paused.audio.state).toBe('paused')
    expect(paused.audio.elapsed).toBeGreaterThanOrEqual(2)

    await wait(2000)
    expect((await recStatus()).audio.elapsed, 'a paused take must not bank time').toBe(paused.audio.elapsed)

    await invoke(h.page, 'recorder:pause', 'audio')
    expect((await recStatus()).audio.state).toBe('recording')
    await wait(1500)
    const resumed = await recStatus()
    expect(resumed.audio.elapsed).toBeGreaterThan(paused.audio.elapsed)
    expect(resumed.audio.file, 'a pause is not a new take').toBe(file)

    await writeChunk('audio', [2])
    await invoke(h.page, 'recorder:stop', 'audio')
    /*
     * The file holds more than the two bytes written here, because capture is
     * live: a take started over IPC now opens the microphone from wherever the
     * operator is, which is the whole point of the Shift+R fix. What matters
     * is that the pause did not start a new file and nothing was truncated.
     */
    expect(readFileSync(file).length, 'the take kept its data across the pause').toBeGreaterThan(1)
  })

  test('video and audio run as independent takes', async () => {
    // "both" covers the tracks that are switched on, so the separate audio
    // recording has to be enabled for there to be two takes to run.
    await invoke(h.page, 'settings:patch', { recorder: { audioOnlyEnabled: true } })
    await invoke(h.page, 'recorder:start', 'both')
    const both = await recStatus()
    expect(both.video.state).toBe('recording')
    expect(both.audio.state).toBe('recording')
    expect(dirname(both.video.file!)).toBe(join(paths.recordings, 'video'))
    expect(dirname(both.audio.file!)).toBe(join(paths.recordings, 'audio'))

    await writeChunk('video', [1, 1, 1])
    await writeChunk('audio', [2, 2])

    // Stopping the camera take must not end the audio one: the audio recording
    // is the one the church actually keeps.
    await invoke(h.page, 'recorder:stop', 'video')
    const half = await recStatus()
    expect(half.video.state).toBe('idle')
    expect(half.audio.state).toBe('recording')

    await invoke(h.page, 'recorder:stop', 'audio')
    expect(readFileSync(both.video.file!).length).toBeGreaterThanOrEqual(3)
    expect(readFileSync(both.audio.file!).length).toBeGreaterThanOrEqual(2)
    await invoke(h.page, 'settings:patch', { recorder: { audioOnlyEnabled: false } })
  })

  test('"both" does not open a take nothing is capturing for', async () => {
    /*
     * The separate audio-only recording is off by default, so nothing captures
     * for it. Starting it anyway finished every single take with a 0-byte file
     * and "check the selected device" — a false alarm on a working recorder,
     * which teaches an operator to ignore a real one.
     */
    await invoke(h.page, 'settings:patch', { recorder: { audioOnlyEnabled: false } })
    await invoke(h.page, 'recorder:start', 'both')
    const status = await recStatus()
    expect(status.video.state, 'the camera take still runs').toBe('recording')
    expect(status.audio.state, 'no phantom audio take').toBe('idle')

    const before = listing(join(paths.recordings, 'audio'))
    await writeChunk('video', [7])
    await invoke(h.page, 'recorder:stop', 'both')
    expect(listing(join(paths.recordings, 'audio')), 'no empty file left behind').toEqual(before)
  })

  test('a take started from another screen still records', async () => {
    /*
     * Capture used to be created inside the Recorder screen, so Shift+R from
     * Service or Bible started the main process writing a file with no
     * MediaRecorder attached: the take closed at zero bytes and the sermon was
     * gone. It lives above the screens now.
     */
    await goTo(h.page, 'service')
    const cameras = await h.page.evaluate(
      async () => (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'videoinput').length
    )
    // Started and stopped the way an operator does it, with Shift+R.
    await h.page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
    await h.page.keyboard.press('Shift+R')
    await expect.poll(async () => (await recStatus()).video.state).not.toBe('idle')
    const file = (await recStatus()).video.file!

    if (cameras === 0) {
      /*
       * No camera at all (a CI machine, WSL). The take used to run its clock
       * on nothing until someone stopped it; it closes now, and says why.
       */
      await expect.poll(async () => (await recStatus()).video.state, { timeout: 10_000 }).toBe('idle')
      return
    }

    /*
     * Stopped after two and a half seconds, which is less than some H.264
     * encoders take to hand over anything at all: Shift+R used to close the
     * file first and throw that away, and a short take was empty.
     */
    await h.page.waitForTimeout(2500)
    await h.page.keyboard.press('Shift+R')
    await expect
      .poll(async () => (existsSync(file) ? statSync(file).size : 0), {
        message: 'a take started away from the Recorder tab captured nothing',
        timeout: 15_000
      })
      .toBeGreaterThan(0)
    await expect.poll(async () => (await recStatus()).video.state).toBe('idle')
  })

  test('a chunk arriving while nothing is recording is discarded', async () => {
    await invoke(h.page, 'recorder:stop', 'both')
    const before = listing(join(paths.recordings, 'audio'))

    // The encoder can emit one last blob after the transport has stopped; it
    // must not reopen a file or append to the finished take.
    await writeChunk('audio', [9, 9, 9])
    expect((await recStatus()).audio.state).toBe('idle')
    expect(listing(join(paths.recordings, 'audio'))).toEqual(before)
  })

  test('a take that captured nothing warns instead of pretending it saved', async () => {
    await invoke(h.page, 'recorder:start', 'audio')
    const file = (await recStatus()).audio.file!
    await invoke(h.page, 'recorder:stop', 'audio')

    await expect(toast(/audio recording is empty/i)).toBeVisible()
    // Evidence for the report: what the failed take leaves behind on disk.
    console.log(
      `[36] empty take left behind: ${basename(file)} exists=${existsSync(file)} bytes=${
        existsSync(file) ? readFileSync(file).length : 'n/a'
      }`
    )
  })

  test('the output folder setting decides where takes are written', async () => {
    const dir = join(FIX, 'recordings-36')
    await invoke(h.page, 'settings:patch', { recorder: { outputFolder: dir } })
    try {
      await invoke(h.page, 'recorder:start', 'audio')
      const file = (await recStatus()).audio.file!
      await writeChunk('audio', [3, 3, 3])
      await invoke(h.page, 'recorder:stop', 'audio')

      expect(dirname(file)).toBe(join(dir, 'audio'))
      expect(readFileSync(file).length).toBe(3)
      // The disk gauge on the screen must measure the folder actually in use.
      const status = await recStatus()
      expect(status.diskTotal).toBeGreaterThan(0)
      expect(status.diskFree).toBeGreaterThan(0)
      expect(status.diskFree).toBeLessThanOrEqual(status.diskTotal)
    } finally {
      await invoke(h.page, 'settings:patch', { recorder: { outputFolder: '' } })
    }
  })

  test('the naming setting shapes the file name it promises', async () => {
    const take = async (): Promise<string> => {
      await invoke(h.page, 'recorder:start', 'audio')
      const file = (await recStatus()).audio.file!
      await writeChunk('audio', [1])
      await invoke(h.page, 'recorder:stop', 'audio')
      return basename(file)
    }

    await invoke(h.page, 'settings:patch', { recorder: { naming: 'timestamp' } })
    expect(await take(), 'timestamp naming is a bare stamp').toMatch(
      /^\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}(-\d+)?\.webm$/
    )

    /*
     * A service session gives the take something to be named after.
     *
     * The schedule is emptied first because the recorder prefers the running
     * schedule item's name, which is right — a take belongs to "The WORD"
     * rather than to a timestamp — and an earlier test in this file left one
     * running, so the takes came out named after its sermon.
     */
    await invoke(h.page, 'timer:setSchedule', {
      id: 's36-naming',
      name: 's36 Naming',
      sessions: [],
      createdAt: Date.now(),
      updatedAt: Date.now()
    })
    await invoke(h.page, 'transcribe:newSession')
    await invoke(h.page, 'settings:patch', { recorder: { naming: 'session-timestamp' } })
    expect(await take(), 'the session name is prefixed and made filesystem-safe').toMatch(
      /^Service-\d{4}-\d{2}-\d{2}-\d{2}-\d{2}-\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}(-\d+)?\.webm$/
    )

    // Timestamp only is the one way back to the stamp alone.
    await invoke(h.page, 'settings:patch', { recorder: { naming: 'timestamp' } })
    expect(await take()).toMatch(/^\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}(-\d+)?\.webm$/)
  })
})

/* ========================================================== media library */

interface Fixture {
  file: string
  data: Buffer | string
  kind: MediaAsset['kind']
  mime: string
  size?: { width: number; height: number }
}

/** Every extension `media.ts` claims to support, one file each. */
const SUPPORTED: Fixture[] = [
  { file: '36-shot.png', data: png(6, 4), kind: 'image', mime: 'image/png', size: { width: 6, height: 4 } },
  { file: '36-shot.jpg', data: jpeg(20, 10), kind: 'image', mime: 'image/jpeg', size: { width: 20, height: 10 } },
  { file: '36-other.jpeg', data: jpeg(21, 11), kind: 'image', mime: 'image/jpeg', size: { width: 21, height: 11 } },
  { file: '36-loop.gif', data: gif(7, 3), kind: 'image', mime: 'image/gif', size: { width: 7, height: 3 } },
  { file: '36-flat.bmp', data: bmp(9, 5), kind: 'image', mime: 'image/bmp', size: { width: 9, height: 5 } },
  { file: '36-card.webp', data: webp(30, 20), kind: 'image', mime: 'image/webp', size: { width: 30, height: 20 } },
  {
    file: '36-logo.svg',
    data: '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360"><rect width="640" height="360" fill="#123456"/></svg>',
    kind: 'image',
    mime: 'image/svg+xml',
    size: { width: 640, height: 360 }
  },
  { file: '36-modern.avif', data: Buffer.from('36-avif-fixture-payload-bytes'), kind: 'image', mime: 'image/avif' },
  { file: '36-clip.mp4', data: Buffer.from('36-mp4-fixture-payload-bytes'), kind: 'video', mime: 'video/mp4' },
  { file: '36-clip.m4v', data: Buffer.from('36-m4v-fixture-payload-bytes'), kind: 'video', mime: 'video/mp4' },
  { file: '36-clip.mov', data: Buffer.from('36-mov-fixture-payload-bytes'), kind: 'video', mime: 'video/quicktime' },
  { file: '36-clip.webm', data: Buffer.from('36-webm-fixture-payload-bytes'), kind: 'video', mime: 'video/webm' },
  { file: '36-track.mp3', data: Buffer.from('36-mp3-fixture-payload-bytes'), kind: 'audio', mime: 'audio/mpeg' },
  { file: '36-track.m4a', data: Buffer.from('36-m4a-fixture-payload-bytes'), kind: 'audio', mime: 'audio/mp4' },
  { file: '36-track.aac', data: Buffer.from('36-aac-fixture-payload-bytes'), kind: 'audio', mime: 'audio/aac' },
  { file: '36-track.wav', data: Buffer.from('36-wav-fixture-payload-bytes'), kind: 'audio', mime: 'audio/wav' },
  { file: '36-track.ogg', data: Buffer.from('36-ogg-fixture-payload-bytes'), kind: 'audio', mime: 'audio/ogg' },
  { file: '36-track.oga', data: Buffer.from('36-oga-fixture-payload-bytes'), kind: 'audio', mime: 'audio/ogg' },
  { file: '36-track.flac', data: Buffer.from('36-flac-fixture-payload-bytes'), kind: 'audio', mime: 'audio/flac' }
]

test.describe('media library', () => {
  /** Everything this block imported, removed again in afterAll. */
  const mine = new Set<string>()

  const importFiles = async (files: string[]): Promise<MediaAsset[]> => {
    const assets = await invoke<MediaAsset[]>(h.page, 'media:import', files)
    for (const asset of assets) mine.add(asset.id)
    return assets
  }

  test.afterAll(async () => {
    for (const id of mine) await invoke(h.page, 'media:delete', id).catch(() => undefined)
  })

  test('every advertised format imports as the right kind', async () => {
    const files = SUPPORTED.map((f) => fixture(f.file, typeof f.data === 'string' ? Buffer.from(f.data) : f.data))
    const before = (await invoke<MediaAsset[]>(h.page, 'media:list')).length

    const imported = await importFiles(files)
    expect(imported.length, 'every supported extension should be accepted').toBe(SUPPORTED.length)
    expect((await invoke<MediaAsset[]>(h.page, 'media:list')).length).toBe(before + SUPPORTED.length)

    for (const expected of SUPPORTED) {
      const asset = imported.find((a) => a.name === expected.file)
      expect(asset, `${expected.file} should have been imported`).toBeTruthy()
      // The kind decides whether a slide renders an <img>, a <video> or an
      // audio player, and the mime is what the asset:// server declares.
      expect(asset!.kind, `${expected.file} kind`).toBe(expected.kind)
      expect(asset!.mime, `${expected.file} mime`).toBe(expected.mime)
      expect(existsSync(join(paths.media, asset!.file)), `${expected.file} on disk`).toBe(true)
    }
  })

  test('image dimensions are read out of the file header', async () => {
    // The editor lays a picture out from these numbers, so a wrong or missing
    // size means a stretched background on the audience display.
    const assets = await invoke<MediaAsset[]>(h.page, 'media:list')
    for (const expected of SUPPORTED.filter((f) => f.size)) {
      const asset = assets.find((a) => a.name === expected.file)
      expect(asset, `${expected.file} should be in the library`).toBeTruthy()
      expect({ width: asset!.width, height: asset!.height }, `${expected.file} size`).toEqual(expected.size)
    }
  })

  test('images get a thumbnail and playable media does not', async () => {
    const assets = await invoke<MediaAsset[]>(h.page, 'media:list')
    const decodable = assets.find((a) => a.name === '36-shot.png')
    // A small file of its own beside the media, which the index names by address.
    expect(decodable!.thumb, 'the picker shows this without loading the full file').toMatch(
      /^asset:\/\/media\/thumbs\/[\w-]+\.jpg$/
    )
    expect(existsSync(join(paths.media, 'thumbs', `${decodable!.id}.jpg`)), 'the thumbnail file is on disk').toBe(true)

    for (const expected of SUPPORTED.filter((f) => f.kind !== 'image')) {
      const asset = assets.find((a) => a.name === expected.file)
      // Video and audio are not rasterised: the grid falls back to a <video>
      // element rather than paying for a Chromium render per file.
      expect(asset!.thumb, `${expected.file} should have no thumbnail`).toBeUndefined()
    }
  })

  test('the same bytes under a different name import once', async () => {
    const bytes = png(12, 8, 0x90)
    const first = fixture('36-dedupe-one.png', bytes)
    const second = fixture('36-dedupe-two.png', bytes)

    const [a] = await importFiles([first])
    const countAfterFirst = (await invoke<MediaAsset[]>(h.page, 'media:list')).length
    const [b] = await importFiles([second])

    // Content-addressed storage: importing the same picture from a USB stick
    // twice must not double the library or the disk it uses.
    expect(b.id).toBe(a.id)
    expect((await invoke<MediaAsset[]>(h.page, 'media:list')).length).toBe(countAfterFirst)

    // Different bytes, same shape: a genuinely new file.
    const [c] = await importFiles([fixture('36-dedupe-three.png', png(12, 8, 0x20))])
    expect(c.id).not.toBe(a.id)
  })

  test('a file that is not media is refused by name, not silently dropped', async () => {
    const junk = fixture('36-notes.txt', 'this is not an image')
    const before = await invoke<MediaAsset[]>(h.page, 'media:list')

    const imported = await invoke<MediaAsset[]>(h.page, 'media:import', [junk]).catch(() => [])
    expect(imported.length).toBe(0)
    expect((await invoke<MediaAsset[]>(h.page, 'media:list')).length).toBe(before.length)
    await expect(toast(/36-notes\.txt is not an image, video or audio file/)).toBeVisible()
  })

  test('media the app cannot play is refused, with what to convert it to', async () => {
    /*
     * AVI, MKV, MPEG and HEIC were offered by the picker and imported without
     * a word, and nothing converts them: the slide showed a black frame.
     */
    const before = (await invoke<MediaAsset[]>(h.page, 'media:list')).length
    const one = await invoke<MediaAsset[]>(h.page, 'media:import', [
      fixture('36-refused.avi', Buffer.from('36-avi-refused-payload'))
    ])
    expect(one.length).toBe(0)
    await expect(toast(/can't play 36-refused\.avi; convert it to MP4 or WebM/)).toBeVisible()

    const many = await invoke<MediaAsset[]>(h.page, 'media:import', [
      fixture('36-refused.mkv', Buffer.from('36-mkv-refused-payload')),
      fixture('36-refused.mpg', Buffer.from('36-mpg-refused-payload')),
      fixture('36-refused.heic', Buffer.from('36-heic-refused-payload'))
    ])
    expect(many.length).toBe(0)
    await expect(toast(/can't play 3 of those files/)).toBeVisible()
    expect((await invoke<MediaAsset[]>(h.page, 'media:list')).length).toBe(before)
  })

  test('a mixed selection imports the media and reports how much it skipped', async () => {
    const good = fixture('36-mixed.png', png(3, 3, 0x11))
    const bad = [
      fixture('36-mixed.pdf', Buffer.from('%PDF-1.4 not really')),
      fixture('36-mixed.exe', Buffer.from('MZ not really')),
      fixture('36-mixed', Buffer.from('no extension at all'))
    ]

    const imported = await importFiles([good, ...bad])
    expect(imported.map((a) => a.name)).toEqual(['36-mixed.png'])
    // A silent drop would look like the whole selection had imported.
    await expect(toast(/3 files were skipped/)).toBeVisible()
  })

  test('deleting removes the file from disk as well as the index', async () => {
    const [asset] = await importFiles([fixture('36-doomed.png', png(5, 5, 0x77))])
    const onDisk = join(paths.media, asset.file)
    expect(existsSync(onDisk)).toBe(true)

    await invoke(h.page, 'media:delete', asset.id)
    mine.delete(asset.id)

    expect((await invoke<MediaAsset[]>(h.page, 'media:list')).some((a) => a.id === asset.id)).toBe(false)
    // Leaving the bytes behind would grow the library folder forever.
    expect(existsSync(onDisk), 'the file should be gone, not just unlisted').toBe(false)

    let message = ''
    await invoke<string>(h.page, 'media:url', asset.id).catch((err: Error) => {
      message = err.message
    })
    expect(message).toMatch(/no longer in the library/i)
  })

  test('revealing a file that is gone warns instead of throwing', async () => {
    // Reveal is a fire-and-forget menu item; an unhandled rejection here would
    // surface as a mystery error dialog.
    await invoke(h.page, 'media:reveal', 's36-no-such-asset')
    await expect(toast(/no longer in the library/i)).toBeVisible()
  })

  test('a media file on the screens is not deleted until it is cleared', async () => {
    const [asset] = await importFiles([fixture('36-live.png', png(16, 9, 0x33))])
    const url = await invoke<string>(h.page, 'media:url', asset.id)
    const onDisk = join(paths.media, asset.file)

    const item = await invoke<ServiceItem>(h.page, 'library:saveItem', {
      id: 's36-live-item',
      kind: 'media',
      name: 's36 Live Media',
      color: '#8b9cf5',
      slides: [
        {
          id: 's36-live-slide',
          kind: 'image',
          title: 's36 Live Media',
          background: { type: 'image', value: url, assetId: asset.id, fit: 'cover' },
          layers: [],
          transition: { kind: 'fade', duration: 220 }
        }
      ],
      createdAt: Date.now(),
      updatedAt: Date.now()
    })

    const loadable = async (): Promise<boolean> =>
      h.page.evaluate(
        (src: string) =>
          new Promise<boolean>((resolve) => {
            const img = new Image()
            img.onload = () => resolve(img.naturalWidth > 0)
            img.onerror = () => resolve(false)
            img.src = `${src}${src.includes('?') ? '&' : '?'}t=${Date.now()}`
          }),
        url
      )

    try {
      await invoke(h.page, 'program:show', {
        type: 'slide',
        itemId: item.id,
        slideIndex: 0,
        slide: item.slides[0]
      })
      expect(await loadable(), 'the live background should render before the delete').toBe(true)

      // Deleting it would take it off the screens mid-service: refused, saying what to do.
      let message = ''
      await invoke(h.page, 'media:delete', asset.id).catch((err: Error) => {
        message = err.message
      })
      expect(message).toMatch(/on the screens/i)
      expect(await loadable(), 'the picture should still show').toBe(true)
      expect(existsSync(onDisk), 'the file should still be on disk').toBe(true)
      expect((await invoke<MediaAsset[]>(h.page, 'media:list')).some((a) => a.id === asset.id)).toBe(true)
      expect((await programState()).content?.type).toBe('slide')

      // Cleared, it leaves the library; the slide that shows it keeps it, as ProPresenter's media bin leaves its presentations alone.
      await invoke(h.page, 'program:clear')
      await invoke(h.page, 'media:delete', asset.id)
      expect((await invoke<MediaAsset[]>(h.page, 'media:list')).some((a) => a.id === asset.id)).toBe(false)
      expect(existsSync(onDisk), 'the slide that uses it lost its picture').toBe(true)
      expect(await loadable(), 'the slide that uses it can no longer draw it').toBe(true)

      // With the slide gone for good, out of Recovery too, the file goes with it, and the protocol answers instead of hanging.
      await invoke(h.page, 'library:deleteItem', item.id)
      await invoke(h.page, 'library:purgeDeleted', item.id)
      mine.delete(asset.id)
      await expect.poll(() => existsSync(onDisk), { message: 'the file should be gone, not just unlisted' }).toBe(false)
      expect(await loadable()).toBe(false)
    } finally {
      await invoke(h.page, 'program:clear').catch(() => undefined)
      await invoke(h.page, 'library:deleteItem', item.id).catch(() => undefined)
    }
  })
})

test.describe('ProPresenter output', () => {
  /*
   * The switch and the folder picker existed and nothing was ever written: the
   * folder lived in the renderer's local storage, which the main process — the
   * only part that can write to disk — cannot read.
   */
  const watched = join(tmpdir(), `autosermon-pro-${Date.now()}`)

  /*
   * The output is a Standard plan feature, and the main process now holds the
   * line (a settings import or the assistant could switch it on for a Free
   * profile). This block therefore runs on its own profile signed in on
   * Standard — the same account.json the app keeps after a gateway sync.
   * Spec 132-propresenter-output.spec.ts covers the plan and every kind of content.
   */
  let pro: Harness
  test.beforeAll(async () => {
    const dir = mkdtempSync(join(tmpdir(), 'autosermon-e2e-36-pro-'))
    writeFileSync(
      join(dir, 'account.json'),
      JSON.stringify({
        version: 1,
        account: {
          signedIn: true,
          email: 'spec36@church.test',
          plan: 'standard',
          active: true,
          usage: { credits: 0, minutes: 0, since: new Date().toISOString(), devices: 1 }
        },
        unreported: { credits: 0, minutes: 0 }
      }),
      'utf8'
    )
    pro = await launch({ userData: dir })
  })

  test.afterAll(async () => {
    await invoke(pro.page, 'settings:patch', {
      integrations: { proPresenter: false, proPresenterFolder: '' }
    }).catch(() => undefined)
    await pro?.close()
    rmSync(watched, { recursive: true, force: true })
  })

  const read = (name: string): string => {
    const file = join(watched, name)
    return existsSync(file) ? readFileSync(file, 'utf8') : '(missing)'
  }

  test('writes what the congregation sees into the watched folder', async () => {
    await invoke(pro.page, 'settings:patch', {
      integrations: { proPresenter: true, proPresenterFolder: watched }
    })
    await invoke(pro.page, 'program:setDisplay', null)
    await invoke(pro.page, 'program:setLive', true)

    await invoke(pro.page, 'program:show', {
      type: 'scripture',
      verses: [{ book: 'John', chapter: 3, verse: 16, ref: 'John 3:16', bookIndex: 43, translation: 'KJV', text: 'For God so loved the world' }],
      ref: 'John 3:16',
      translation: 'KJV'
    })

    await expect.poll(() => read('autosermon-text.txt'), { timeout: 10_000 }).toContain('For God so loved')
    expect(read('autosermon-reference.txt')).toBe('John 3:16')
    expect(read('autosermon-translation.txt')).toBe('KJV')
    expect(read('autosermon-status.txt')).toBe('live')
  })

  test('empties the files when the output is cleared, rather than deleting them', async () => {
    await invoke(pro.page, 'program:clear')
    // Emptied, not removed: a watcher pointed at a file that has vanished
    // usually keeps showing the last thing it read, so the verse would stay up.
    await expect.poll(() => read('autosermon-status.txt'), { timeout: 10_000 }).toBe('clear')
    expect(read('autosermon-text.txt')).toBe('')
    expect(existsSync(join(watched, 'autosermon-text.txt'))).toBe(true)
    await invoke(pro.page, 'program:setLive', false)
  })

  test('writes nothing once the integration is switched off', async () => {
    await invoke(pro.page, 'settings:patch', { integrations: { proPresenter: false } })
    rmSync(watched, { recursive: true, force: true })
    await invoke(pro.page, 'program:show', {
      type: 'message',
      text: 'this must not be written'
    })
    await h.page.waitForTimeout(800)
    expect(existsSync(watched), 'a switched-off integration must not touch the disk').toBe(false)
  })
})

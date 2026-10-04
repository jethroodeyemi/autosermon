/**
 * Two desks following each other, the way a church with an overflow room runs them.
 *
 * Two real AutoSermons, each with its own profile and port (20191 and 20192),
 * set to Peer and pointed at one another. What matters here is what the
 * operator at either desk sees on the other: every layer, the clock, a late
 * arrival, a desk that turns the other one away. Spec 60 covers who may follow
 * whom; this covers what travels.
 */
import { expect, test } from '@playwright/test'
import { invoke, launch, type Harness } from './helpers'
import type { ProgramState, ServerStatus, TimerState } from '../../src/shared/types'

const PORT_A = 20_191
const PORT_B = 20_192

let A: Harness
let B: Harness

const program = (h: Harness): Promise<ProgramState> => invoke<ProgramState>(h.page, 'program:state')
const text = async (h: Harness): Promise<string | null> => {
  const content = (await program(h)).content
  return content && content.type === 'message' ? content.text : null
}
const clock = (h: Harness): Promise<TimerState> => invoke<TimerState>(h.page, 'timer:state')
const syncOf = async (h: Harness): Promise<ServerStatus['sync']> => (await invoke<ServerStatus>(h.page, 'server:status')).sync

/** A time of day this far ahead, as the clock's target field takes it. */
function inMinutes(minutes: number): string {
  const at = new Date(Date.now() + minutes * 60_000)
  return `${String(at.getHours()).padStart(2, '0')}:${String(at.getMinutes()).padStart(2, '0')}`
}

async function setMode(h: Harness, syncMode: string, peers: string[] = []): Promise<void> {
  await invoke(h.page, 'settings:patch', { network: { syncMode, syncPeers: peers } })
}

async function quiet(): Promise<void> {
  for (const h of [A, B]) {
    await invoke(h.page, 'program:clear').catch(() => undefined)
    await invoke(h.page, 'program:blackout', false).catch(() => undefined)
    await invoke(h.page, 'program:clearProps').catch(() => undefined)
    await invoke(h.page, 'program:clearMessages').catch(() => undefined)
    await invoke(h.page, 'program:stageMessage', null).catch(() => undefined)
    await invoke(h.page, 'timer:pause').catch(() => undefined)
  }
}

test.describe.configure({ mode: 'serial' })

test.beforeAll(async () => {
  A = await launch({ env: { AUTOSERMON_E2E_SUFFIX: 'a' } })
  B = await launch({ env: { AUTOSERMON_E2E_SUFFIX: 'b' } })
  await invoke(A.page, 'settings:patch', { network: { port: PORT_A, syncMode: 'peer', syncPeers: [`127.0.0.1:${PORT_B}`] } })
  await invoke(B.page, 'settings:patch', { network: { port: PORT_B, syncMode: 'peer', syncPeers: [`127.0.0.1:${PORT_A}`] } })
  expect((await invoke<ServerStatus>(A.page, 'server:start')).running).toBe(true)
  expect((await invoke<ServerStatus>(B.page, 'server:start')).running).toBe(true)
  await invoke(A.page, 'program:setLive', true)
  await invoke(B.page, 'program:setLive', true)
  // The first exchange of state when a link comes up is stamped with its own moment; let it pass.
  await expect
    .poll(async () => [(await syncOf(A)).peers[0]?.connected, (await syncOf(B)).peers[0]?.connected], { timeout: 20_000 })
    .toEqual([true, true])
  await A.page.waitForTimeout(1500)
})

test.afterAll(async () => {
  if (A && B) await quiet().catch(() => undefined)
  await invoke(A?.page, 'server:stop').catch(() => undefined)
  await invoke(B?.page, 'server:stop').catch(() => undefined)
  await A?.close()
  await B?.close()
})

test.afterEach(async () => {
  await quiet()
  await A.page.waitForTimeout(600)
})

test('a change made on a desk right after the other one sent nothing new is not lost', async () => {
  await invoke(A.page, 'program:show', { type: 'message', text: '131 ONE' })
  await expect.poll(() => text(B), { timeout: 15_000 }).toBe('131 ONE')

  // A sends B a state with nothing in it for B to change (only the Live switch moved):
  // B must not remember having been told something.
  await invoke(A.page, 'program:setLive', false)
  await invoke(A.page, 'program:setLive', true)
  await A.page.waitForTimeout(250)

  await invoke(B.page, 'program:show', { type: 'message', text: '131 TWO' })
  await expect.poll(() => text(A), { timeout: 15_000 }).toBe('131 TWO')
  await A.page.waitForTimeout(1500)
  expect(await text(B), 'the change bounced back and was undone').toBe('131 TWO')
})

test('media, props, messages, the stage message and blackout all travel', async () => {
  await invoke(A.page, 'program:showMedia', { type: 'solid', value: '#123456' })
  await expect.poll(async () => (await program(B)).media?.value, { timeout: 15_000 }).toBe('#123456')

  await invoke(A.page, 'program:showProp', 'prop-corner-text')
  await expect.poll(async () => (await program(B)).props.map((p) => p.id), { timeout: 15_000 }).toEqual(['prop-corner-text'])

  await invoke(A.page, 'program:showMessage', 'msg-nursery', { Child: 'Noah' })
  await expect
    .poll(async () => (await program(B)).messages.map((m) => `${m.id}:${m.values?.Child ?? ''}`), { timeout: 15_000 })
    .toEqual(['msg-nursery:Noah'])

  await invoke(A.page, 'program:stageMessage', '131 WRAP UP')
  await expect.poll(async () => (await program(B)).stageMessage?.text, { timeout: 15_000 }).toBe('131 WRAP UP')

  await invoke(A.page, 'program:blackout', true)
  await expect.poll(async () => (await program(B)).blackout, { timeout: 15_000 }).toBe(true)

  // And back down, layer by layer, in the other direction.
  await invoke(B.page, 'program:blackout', false)
  await expect.poll(async () => (await program(A)).blackout, { timeout: 15_000 }).toBe(false)
  await invoke(B.page, 'program:clearMessages')
  await expect.poll(async () => (await program(A)).messages.length, { timeout: 15_000 }).toBe(0)
  await invoke(B.page, 'program:clearProps')
  await expect.poll(async () => (await program(A)).props.length, { timeout: 15_000 }).toBe(0)
  await invoke(B.page, 'program:clearMedia')
  await expect.poll(async () => (await program(A)).media, { timeout: 15_000 }).toBeNull()
  await invoke(B.page, 'program:stageMessage', null)
  await expect.poll(async () => (await program(A)).stageMessage?.text ?? null, { timeout: 15_000 }).toBeNull()
})

test('a count-to-time clock arrives as a count-to-time clock', async () => {
  const target = inMinutes(45)
  await invoke(A.page, 'timer:set', { mode: 'countto', targetTime: target })
  await invoke(A.page, 'timer:start')

  await expect.poll(async () => (await clock(B)).running, { timeout: 15_000 }).toBe(true)
  const there = await clock(B)
  expect(there.mode, 'a count-to-time on one desk became a countdown on the other').toBe('countto')
  expect(there.targetTime).toBe(target)
  expect(there.remaining, 'about 45 minutes to go').toBeGreaterThan(40 * 60)

  await invoke(A.page, 'timer:pause')
  await expect.poll(async () => (await clock(B)).running, { timeout: 15_000 }).toBe(false)
})

test('two desks keep one length for a countdown and do not reset each other', async () => {
  await invoke(A.page, 'timer:set', { mode: 'countdown', duration: 600 })
  await invoke(A.page, 'timer:reset')
  await invoke(A.page, 'timer:start')
  await expect.poll(async () => (await clock(B)).running, { timeout: 15_000 }).toBe(true)

  // Several ticks go both ways. Had either desk adopted the other's remaining seconds as its length
  // the lengths would drift apart and each would keep resetting the other.
  await A.page.waitForTimeout(4500)
  const [a, b] = [await clock(A), await clock(B)]
  expect([a.mode, b.mode]).toEqual(['countdown', 'countdown'])
  expect([a.duration, b.duration], 'both desks run the same ten minutes').toEqual([600, 600])
  expect(a.running && b.running).toBe(true)
  expect(Math.abs(a.remaining - b.remaining), 'the two clocks agree to within a couple of seconds').toBeLessThanOrEqual(2)
  expect(a.remaining, 'and the clock has been running, not restarting').toBeLessThan(598)
  expect(a.remaining).toBeGreaterThan(560)

  await invoke(B.page, 'timer:pause')
  await expect.poll(async () => (await clock(A)).running, { timeout: 15_000 }).toBe(false)
})

test('a desk that turns the other one away says so, and feeds it again once it will', async () => {
  // B is a peer of A; A stops feeding anyone.
  await setMode(A, 'off', [])
  await expect
    .poll(async () => (await syncOf(B)).peers[0], { timeout: 30_000, message: 'B never learned A turned it away' })
    .toMatchObject({ connected: false, refused: true })

  await invoke(A.page, 'program:show', { type: 'message', text: '131 WHILE OFF' })
  await B.page.waitForTimeout(1500)
  expect(await text(B), 'a desk set to Off must not feed another').toBeNull()

  await setMode(A, 'peer', [`127.0.0.1:${PORT_B}`])
  await expect.poll(() => text(B), { timeout: 40_000, message: 'B was never fed again' }).toBe('131 WHILE OFF')
  await expect.poll(async () => (await syncOf(B)).peers[0], { timeout: 20_000 }).toMatchObject({ connected: true, refused: false })
})

test('a desk that joins late is given what is on screen', async () => {
  await setMode(B, 'off', [])
  await invoke(A.page, 'program:show', { type: 'message', text: '131 BEFORE YOU ARRIVED' })
  await invoke(A.page, 'program:blackout', true)
  await A.page.waitForTimeout(600)
  expect(await text(B)).toBeNull()

  await setMode(B, 'peer', [`127.0.0.1:${PORT_A}`])
  await expect.poll(() => text(B), { timeout: 30_000 }).toBe('131 BEFORE YOU ARRIVED')
  await expect.poll(async () => (await program(B)).blackout, { timeout: 30_000 }).toBe(true)
})

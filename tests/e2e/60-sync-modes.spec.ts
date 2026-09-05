/**
 * Sync mode decides who may follow whom.
 *
 * Two real AutoSermons, each with its own profile, its own port and its own
 * server. The mode is the whole point: before this, every mode behaved the
 * same — a desk set to Off still fed anything that asked, and a Slave could
 * drive the desk it was supposed to be following, because the hub served
 * whoever subscribed and never asked what they were.
 *
 * Follower B always points at leader A. What changes between tests is A's mode
 * and, in one case, whether A is allowed to follow B back.
 */
import { expect, test } from '@playwright/test'
import { WebSocket } from 'ws'
import { invoke, launch, type Harness } from './helpers'
import type { ProgramState, ServerStatus } from '../../src/shared/types'

let A: Harness
let B: Harness

const PORT_A = 19_861
const PORT_B = 19_862

const program = (h: Harness): Promise<ProgramState> => invoke<ProgramState>(h.page, 'program:state')
const text = async (h: Harness): Promise<string | null> => {
  const content = (await program(h)).content
  return content && content.type === 'message' ? content.text : null
}

/** Sets one desk's mode and peer list, then lets the outbound client settle. */
async function mode(h: Harness, syncMode: string, peers: string[] = []): Promise<void> {
  await invoke(h.page, 'settings:patch', { network: { syncMode, syncPeers: peers } })
  await h.page.waitForTimeout(1200)
}

test.beforeAll(async () => {
  A = await launch({ env: { AUTOSERMON_E2E_SUFFIX: 'a' } })
  B = await launch({ env: { AUTOSERMON_E2E_SUFFIX: 'b' } })

  await invoke(A.page, 'settings:patch', { network: { port: PORT_A, syncMode: 'master', syncPeers: [] } })
  await invoke(B.page, 'settings:patch', { network: { port: PORT_B, syncMode: 'off', syncPeers: [] } })

  const a = await invoke<ServerStatus>(A.page, 'server:start')
  const b = await invoke<ServerStatus>(B.page, 'server:start')
  expect(a.running, 'leader server did not start').toBe(true)
  expect(b.running, 'follower server did not start').toBe(true)

  await invoke(A.page, 'program:setLive', true)
  await invoke(B.page, 'program:setLive', true)
})

test.afterAll(async () => {
  await invoke(A?.page, 'server:stop').catch(() => undefined)
  await invoke(B?.page, 'server:stop').catch(() => undefined)
  await A?.close()
  await B?.close()
})

test('a slave follows the master', async () => {
  await mode(A, 'master')
  await mode(B, 'slave', [`127.0.0.1:${PORT_A}`])

  await invoke(A.page, 'program:show', { type: 'message', text: '60 FROM THE LEADER' })
  await expect.poll(() => text(B), { timeout: 15_000 }).toBe('60 FROM THE LEADER')

  // And the clear travels too — a follower stuck on the last slide is worse
  // than one that never followed.
  await invoke(A.page, 'program:clear')
  await expect.poll(() => text(B), { timeout: 15_000 }).toBeNull()
})

test('a desk with sync off feeds nobody', async () => {
  await mode(A, 'off')

  await invoke(A.page, 'program:show', { type: 'message', text: '60 OFF MUST NOT TRAVEL' })
  await expect.poll(() => text(A), { timeout: 5000 }).toBe('60 OFF MUST NOT TRAVEL')

  await B.page.waitForTimeout(3000)
  expect(await text(B), 'a desk set to Off must not drive another machine').toBeNull()

  await invoke(A.page, 'program:clear')
})

test('turning sync back on resumes without a restart', async () => {
  await mode(A, 'master')

  await invoke(A.page, 'program:show', { type: 'message', text: '60 BACK ON' })
  await expect.poll(() => text(B), { timeout: 15_000 }).toBe('60 BACK ON')

  await invoke(A.page, 'program:clear')
  await expect.poll(() => text(B), { timeout: 15_000 }).toBeNull()
})

test('a slave does not drive the desk it is following', async () => {
  /*
   * A is put in `peer` so it actually dials out — a master never opens an
   * outbound connection, so it could not follow anyone even if it wanted to.
   * B stays a slave, and B's own hub must therefore refuse to feed A.
   */
  await mode(A, 'peer', [`127.0.0.1:${PORT_B}`])
  await mode(B, 'slave', [`127.0.0.1:${PORT_A}`])
  await A.page.waitForTimeout(1500)

  await invoke(B.page, 'program:show', { type: 'message', text: '60 SLAVE SHOUTING' })
  await expect.poll(() => text(B), { timeout: 5000 }).toBe('60 SLAVE SHOUTING')

  await A.page.waitForTimeout(3000)
  expect(await text(A), 'a slave must not push its program back up the link').toBeNull()

  await invoke(B.page, 'program:clear')
  await B.page.waitForTimeout(500)
})

test('two peers drive each other', async () => {
  await mode(A, 'peer', [`127.0.0.1:${PORT_B}`])
  await mode(B, 'peer', [`127.0.0.1:${PORT_A}`])
  await A.page.waitForTimeout(1500)

  await invoke(A.page, 'program:show', { type: 'message', text: '60 PEER A' })
  await expect.poll(() => text(B), { timeout: 15_000 }).toBe('60 PEER A')

  await invoke(B.page, 'program:show', { type: 'message', text: '60 PEER B' })
  await expect.poll(() => text(A), { timeout: 15_000 }).toBe('60 PEER B')

  // The echo stamp has to hold: neither desk may bounce the change back and
  // leave the pair flapping between two slides.
  await A.page.waitForTimeout(2500)
  expect(await text(A), 'the peer link bounced the change back').toBe('60 PEER B')
  expect(await text(B), 'the peer link bounced the change back').toBe('60 PEER B')

  await invoke(A.page, 'program:clear')
  await expect.poll(() => text(B), { timeout: 15_000 }).toBeNull()
})

test('an ordinary display is still fed while sync is off', async () => {
  /*
   * The gate is about other AutoSermons only.
   *
   * A browser display and a phone remote are this machine's own surfaces and
   * must never be cut off by a sync setting — so this subscribes exactly as
   * they do, without the `sync` marker, and expects to be served.
   */
  await mode(A, 'off')
  const status = await invoke<ServerStatus>(A.page, 'server:status')
  const socket = new WebSocket(`ws://127.0.0.1:${status.port}/ws`)
  const seen: string[] = []

  try {
    await new Promise<void>((resolve, reject) => {
      socket.on('open', () => resolve())
      socket.on('error', reject)
      setTimeout(() => reject(new Error('the display socket never opened')), 8000)
    })
    socket.on('message', (raw) => {
      const frame = JSON.parse(raw.toString()) as { ch?: string; data?: { state?: { content?: { text?: string } } } }
      if (frame.ch === 'program') seen.push(frame.data?.state?.content?.text ?? '')
    })
    socket.send(JSON.stringify({ sub: ['program'] }))
    await A.page.waitForTimeout(500)

    await invoke(A.page, 'program:show', { type: 'message', text: '60 DISPLAY STILL FED' })
    await expect
      .poll(() => seen.join(' '), { timeout: 10_000 })
      .toContain('60 DISPLAY STILL FED')
  } finally {
    socket.close()
  }

  await invoke(A.page, 'program:clear')
})

test('the settings page says whether each peer is actually connected', async () => {
  await mode(A, 'peer', [`127.0.0.1:${PORT_B}`, '10.255.255.1'])
  await mode(B, 'peer', [`127.0.0.1:${PORT_A}`])

  await A.page.evaluate(() => {
    const store = (window as unknown as {
      __STORE__: { getState: () => { setSettingsPage: (p: string) => void } }
    }).__STORE__
    store.getState().setSettingsPage('network')
  })
  await A.page.waitForTimeout(1500)

  const good = A.page.locator('[class*="listRow"]').filter({ hasText: `127.0.0.1:${PORT_B}` })
  await expect(good, 'a working peer must say so').toContainText('connected', { timeout: 15_000 })

  // A peer that cannot be reached must not read the same as one that can.
  const bad = A.page.locator('[class*="listRow"]').filter({ hasText: '10.255.255.1' })
  await expect(bad, 'an unreachable peer was reported as fine').not.toContainText('connected', {
    timeout: 15_000
  })

  await mode(A, 'peer', [`127.0.0.1:${PORT_B}`])
})

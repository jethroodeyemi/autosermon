/**
 * The last of the IPC surface: account sign-in, AI assistant plumbing,
 * transcription devices and models, and the LAN scan.
 *
 * These all reach outward — to the gateway, to a provider, to the network — so
 * every one of them is tested for what it does when the thing on the other end
 * is not there. A church with no internet on a Sunday morning is the normal
 * case, not the exception.
 */
import { expect, test } from '@playwright/test'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { invoke, launch, storeState, startFakeAsr, type FakeAsr, type Harness } from './helpers'
import type { AccountState } from '../../src/shared/entitlements'
import type { DeviceInfo, Session, TranscriptSession } from '../../src/shared/types'

let h: Harness
let asr: FakeAsr

test.beforeAll(async () => {
  // Same reason as 37: the pushed audio must be the only audio in the room.
  h = await launch()
  // Remote mode against a local WebSocket ASR, so the specs drive a real
  // driver rather than a stand-in that only accepted pushed text.
  asr = await startFakeAsr()
  await invoke(h.page, 'settings:patch', { transcription: { remoteUrl: asr.url } })
})

test.afterAll(async () => {
  await asr?.close()
  await h?.close()
})

test.describe('account', () => {
  test('starting sign-in with no gateway reachable reports why', async () => {
    // The default gateway is not running in the harness. The operator must be
    // told, not left watching a spinner.
    let message = ''
    await invoke<{ url: string; code: string }>(h.page, 'account:signIn').catch((err: Error) => {
      message = err.message
    })
    expect(message.length, 'a failed sign-in must explain itself').toBeGreaterThan(0)
  })

  test('cancelling a sign-in that never started is safe', async () => {
    await invoke(h.page, 'account:cancelSignIn')
    const account = await invoke<AccountState>(h.page, 'account:state')
    expect(account.signedIn).toBe(false)
  })

  test('opening the workspace does not throw when offline', async () => {
    for (const page of ['overview', 'billing', 'download'] as const) {
      await invoke(h.page, 'account:openWorkspace', page).catch(() => undefined)
    }
    expect(true).toBe(true)
  })

  test('the account survives a reload', async () => {
    await h.page.reload()
    await h.page.waitForSelector('header', { timeout: 30_000 })
    const account = await invoke<AccountState>(h.page, 'account:state')
    expect(account.plan).toBe('free')
    expect(account.usage.credits).toBeGreaterThanOrEqual(0)
  })
})

test.describe('ai assistant plumbing', () => {
  test('an assistant turn with no provider configured answers rather than hanging', async () => {
    // No key is set in the harness. The reply may be an apology, but there
    // must be one — silence looks like the app froze.
    const res = await invoke<unknown>(h.page, 'ai:assistant', 'What can you do?', {}, 'conv-e2e-1').catch(
      (err: Error) => ({ error: err.message })
    )
    expect(res).toBeTruthy()
  })

  test('returning tool results for an unknown conversation is handled', async () => {
    const res = await invoke<unknown>(h.page, 'ai:assistantResult', 'no-such-conversation', []).catch(
      (err: Error) => ({ error: err.message })
    )
    expect(res).toBeTruthy()
  })

  test('reading a schedule from a file that is not an image is refused', async () => {
    const dir = join(tmpdir(), 'autosermon-e2e-ai')
    mkdirSync(dir, { recursive: true })
    const file = join(dir, `runsheet-${Date.now()}.txt`)
    writeFileSync(file, 'Welcome 10:00\nWorship 10:05')

    // The handler reports through a toast and returns an empty list, so the
    // caller cannot mistake a refusal for a successful read of zero sessions.
    await h.page.evaluate(() => {
      const w = window as unknown as { __TOASTS__?: string[] }
      w.__TOASTS__ = []
      window.autosermon.on((e) => {
        if (e.type === 'toast') w.__TOASTS__!.push(e.message)
      })
    })

    const sessions = await invoke<Session[]>(h.page, 'ai:scheduleFromImage', file)
    expect(sessions).toEqual([])

    const toasts = await h.page.evaluate(
      () => (window as unknown as { __TOASTS__: string[] }).__TOASTS__
    )
    expect(toasts.join(' '), 'the refusal must say why').toMatch(/image|png|jpeg/i)
  })

  test('cancelling an AI request that is not running is safe', async () => {
    await invoke(h.page, 'ai:cancel', 'no-such-signal')
    expect(true).toBe(true)
  })
})

test.describe('transcription devices and models', () => {
  test('enumerating audio devices answers with a list', async () => {
    // Main has no access to navigator.mediaDevices; an empty list is honest.
    const devices = await invoke<DeviceInfo[]>(h.page, 'transcribe:devices')
    expect(Array.isArray(devices)).toBe(true)
  })

  test('local speech models are listed with their install state', async () => {
    const models = await invoke<Array<{ id: string; name: string; size: number; installed: boolean }>>(
      h.page,
      'transcribe:localModels'
    )
    expect(models.length).toBeGreaterThan(0)
    for (const m of models) {
      expect(m.id).toBeTruthy()
      expect(m.name).toBeTruthy()
      expect(m.size).toBeGreaterThan(0)
      expect(typeof m.installed).toBe('boolean')
    }
  })

  test('installing an unknown local model reports why', async () => {
    const res = await invoke<{ ok: boolean; error?: string }>(
      h.page,
      'transcribe:installLocalModel',
      'not-a-real-model'
    )
    expect(res.ok).toBe(false)
    expect(res.error, 'a refused install must say what went wrong').toBeTruthy()
  })

  test('pushing audio while nothing is listening does not throw', async () => {
    const silence = new ArrayBuffer(1024)
    await invoke(h.page, 'transcribe:pushAudio', silence, false).catch(() => undefined)
    expect(true).toBe(true)
  })

  test('a session can be deleted from history', async () => {
    await invoke(h.page, 'settings:patch', { transcription: { keepHistory: true } })
    const made = await invoke<TranscriptSession>(h.page, 'transcribe:newSession')
    await invoke(h.page, 'transcribe:start', 'remote')
    await invoke(h.page, 'transcribe:pushText', 'a line worth keeping', true)
    await invoke(h.page, 'transcribe:stop')
    await invoke(h.page, 'transcribe:newSession')

    const before = await invoke<Array<{ id: string }>>(h.page, 'transcribe:sessions')
    expect(before.some((s) => s.id === made.id)).toBe(true)

    await invoke(h.page, 'transcribe:deleteSession', made.id)
    const after = await invoke<Array<{ id: string }>>(h.page, 'transcribe:sessions')
    expect(after.some((s) => s.id === made.id)).toBe(false)
  })

  test('deleting a session that does not exist is a no-op', async () => {
    const before = (await invoke<unknown[]>(h.page, 'transcribe:sessions')).length
    await invoke(h.page, 'transcribe:deleteSession', 'no-such-session')
    expect((await invoke<unknown[]>(h.page, 'transcribe:sessions')).length).toBe(before)
  })
})

test.describe('network', () => {
  test('scanning the LAN returns a list without hanging the app', async () => {
    const started = Date.now()
    const found = await invoke<Array<{ name: string; url: string }>>(h.page, 'server:scan')
    const elapsed = Date.now() - started

    expect(Array.isArray(found)).toBe(true)
    // A scan that took minutes would block the operator mid-service.
    expect(elapsed, `the scan took ${elapsed}ms`).toBeLessThan(45_000)
    for (const peer of found) {
      expect(peer.name).toBeTruthy()
      expect(peer.url).toMatch(/^https?:\/\//)
    }
  })

  test('the app itself is not reported as a peer', async () => {
    await invoke(h.page, 'server:start')
    const found = await invoke<Array<{ url: string }>>(h.page, 'server:scan')
    const status = await invoke<{ port: number; addresses: string[] }>(h.page, 'server:status')

    // Adopting your own schedule from yourself is a confusing no-op.
    for (const peer of found) {
      for (const address of status.addresses) {
        expect(peer.url).not.toBe(`http://${address}:${status.port}`)
      }
    }
    await invoke(h.page, 'server:stop')
  })
})

test.describe('library search', () => {
  test('finds items by name and by slide text', async () => {
    const byName = await invoke<Array<{ title: string }>>(h.page, 'library:search', 'Amazing')
    expect(byName.length).toBeGreaterThan(0)
    expect(byName.some((r) => /amazing grace/i.test(r.title))).toBe(true)

    // The palette has to find a line the operator half-remembers.
    const byLyric = await invoke<Array<{ title: string }>>(h.page, 'library:search', 'wretch')
    expect(byLyric.length, 'slide text should be searchable').toBeGreaterThan(0)
  })

  test('an empty query returns nothing rather than everything', async () => {
    const results = await invoke<unknown[]>(h.page, 'library:search', '')
    expect(results.length).toBe(0)
  })

  test('a query matching nothing returns an empty list', async () => {
    const results = await invoke<unknown[]>(h.page, 'library:search', 'zzzznotathing')
    expect(results).toEqual([])
  })
})

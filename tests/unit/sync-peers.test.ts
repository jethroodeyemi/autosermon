/**
 * Sync peers: how an address typed in Settings → Network is read, and which
 * addresses are refused. The same reading opens the link in main.
 */
import { describe, expect, it } from 'vitest'
import { checkPeer, peerWsUrl } from '../../src/shared/sync-peers'

describe('peerWsUrl', () => {
  it('turns every spelling of an address into one sync link', () => {
    const same = ['10.0.0.4', '10.0.0.4:9876', 'http://10.0.0.4:9876', 'ws://10.0.0.4/ws', 'HTTP://10.0.0.4:9876/remote?x=1#y']
    for (const typed of same) expect(peerWsUrl(typed, 9876)).toBe('ws://10.0.0.4:9876/ws')
  })

  it('keeps a secure scheme and an explicit port', () => {
    expect(peerWsUrl('https://desk.local:8443', 9876)).toBe('wss://desk.local:8443/ws')
    expect(peerWsUrl('[::1]:9000', 9876)).toBe('ws://[::1]:9000/ws')
  })

  it('reads nothing from an empty, hostless or portless-by-error address', () => {
    for (const typed of ['', '   ', 'ws://', 'http://:9876', 'host with spaces', 'not%20an%20address', 'a b:9000', 'host:99999', 'host:0', 'ftp://10.0.0.4']) {
      expect(peerWsUrl(typed, 9876), typed).toBeNull()
    }
  })
})

describe('checkPeer', () => {
  it('accepts a host, a host and port, or a URL, and stores what was typed, trimmed', () => {
    expect(checkPeer('  10.0.0.4  ', [], 9876)).toEqual({ ok: true, entry: '10.0.0.4' })
    expect(checkPeer('http://10.0.0.5:9000', [], 9876)).toEqual({ ok: true, entry: 'http://10.0.0.5:9000' })
  })

  it('refuses an empty entry', () => {
    expect(checkPeer('   ', [], 9876)).toMatchObject({ ok: false, why: 'empty' })
  })

  it('refuses what is not an address, and a port outside 1 to 65535', () => {
    for (const typed of ['not an address', 'ftp://10.0.0.4', '10.0.0.4:70000', '10.0.0.4:0', 'http://']) {
      expect(checkPeer(typed, [], 9876), typed).toMatchObject({ ok: false, why: 'invalid' })
    }
  })

  it('refuses an address already listed, however it was spelled', () => {
    const listed = ['10.0.0.4']
    for (const typed of ['10.0.0.4', '10.0.0.4:9876', 'http://10.0.0.4:9876', 'ws://10.0.0.4/ws']) {
      expect(checkPeer(typed, listed, 9876), typed).toMatchObject({ ok: false, why: 'duplicate' })
    }
    expect(checkPeer('10.0.0.4:9000', listed, 9876)).toMatchObject({ ok: true })
    expect(checkPeer('10.0.0.5', listed, 9876)).toMatchObject({ ok: true })
  })

  it('counts the default port as the one the server listens on', () => {
    expect(checkPeer('10.0.0.4:9000', ['10.0.0.4'], 9000)).toMatchObject({ ok: false, why: 'duplicate' })
  })
})

describe('the assistant sets peers the way the Network page does', () => {
  const run = async (peers: string[]): Promise<{ patched: unknown[]; error: unknown }> => {
    const { systemActions } = await import('../../src/main/services/ai/actions/domains/system')
    const action = systemActions.find((a) => a.name === 'set_sync')!
    const patched: unknown[] = []
    const env = {
      ctx: {
        settings: () => ({ network: { port: 9876, syncMode: 'off', syncPeers: [] } }),
        invoke: async (_key: string, patch: unknown) => void patched.push(patch)
      },
      undo: { remember: () => undefined }
    }
    let error: unknown = null
    try {
      await action.run({ mode: 'peer', peers }, env as never)
    } catch (err) {
      error = err
    }
    return { patched, error }
  }

  it('keeps good addresses once each', async () => {
    const { patched, error } = await run(['10.0.0.4', 'http://10.0.0.4:9876', '10.0.0.5:9000'])
    expect(error).toBeNull()
    expect(patched).toEqual([{ network: { syncMode: 'peer', syncPeers: ['10.0.0.4', '10.0.0.5:9000'] } }])
  })

  it('refuses an address that is not one, and changes nothing', async () => {
    const { patched, error } = await run(['10.0.0.4', 'not an address'])
    expect(String(error)).toMatch(/not an address.*not a valid address/i)
    expect(patched).toEqual([])
  })
})

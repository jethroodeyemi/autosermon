/**
 * What keeps a bought translation safe: the download must arrive intact, and
 * a copy at rest must be unreadable to anything but this computer's keyring.
 */
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { createHash } from 'node:crypto'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'

const fakeStorage = vi.hoisted(() => ({
  available: true,
  backend: 'gnome_libsecret' as string,
  encrypt: (text: string) => Buffer.from(`enc:${text}`, 'utf8'),
  decrypt: (bytes: Buffer) => bytes.toString('utf8').replace(/^enc:/, '')
}))

vi.mock('electron', () => ({
  safeStorage: {
    isEncryptionAvailable: () => fakeStorage.available,
    getSelectedStorageBackend: () => fakeStorage.backend,
    encryptString: (text: string) => fakeStorage.encrypt(text),
    decryptString: (bytes: Buffer) => fakeStorage.decrypt(bytes)
  }
}))

import { canSeal, seal, unseal, sealUnavailable } from '../../src/main/services/bible/sealed'
import { downloadText, sha256Hex, type StoreDeps } from '../../src/main/services/bible/licensed'

const realPlatform = process.platform

afterEach(() => {
  fakeStorage.available = true
  fakeStorage.backend = 'gnome_libsecret'
  Object.defineProperty(process, 'platform', { value: realPlatform })
})

describe('a translation at rest', () => {
  it('seals and unseals through the OS keyring when one is there', () => {
    expect(canSeal()).toBe(true)
    const sealed = seal('In the beginning...')
    expect(unseal(sealed)).toBe('In the beginning...')
  })

  it('refuses to seal, rather than store it readable, with no OS protection at all', () => {
    fakeStorage.available = false
    expect(canSeal()).toBe(false)
    expect(() => seal('text')).toThrow(sealUnavailable())
  })

  it('counts Linux’s basic_text fallback as no protection, though isEncryptionAvailable says yes', () => {
    Object.defineProperty(process, 'platform', { value: 'linux' })
    fakeStorage.available = true
    fakeStorage.backend = 'basic_text'
    expect(canSeal(), 'the key would be one built into Chromium, readable by anyone').toBe(false)
    expect(() => seal('text')).toThrow(sealUnavailable())
  })

  it('a real Linux keyring is not basic_text, and is accepted', () => {
    Object.defineProperty(process, 'platform', { value: 'linux' })
    fakeStorage.backend = 'gnome_libsecret'
    expect(canSeal()).toBe(true)
  })

  it('a file that is not the sealed format, or one unseal cannot read, throws rather than handing back garbage', () => {
    expect(() => unseal(Buffer.from('not sealed at all'))).toThrow(/not a sealed translation/)
  })
})

describe('downloading a licensed translation', () => {
  let server: Server
  let url = ''
  let nextBody = 'KJV but licensed'
  let nextHashOverride: string | null = null
  let omitHashHeader = false

  beforeAll(async () => {
    server = createServer((req, res) => {
      const bytes = Buffer.from(nextBody, 'utf8')
      const headers: Record<string, string> = { 'content-type': 'application/octet-stream' }
      if (!omitHashHeader) headers['x-autosermon-sha256'] = nextHashOverride ?? createHash('sha256').update(bytes).digest('hex')
      res.writeHead(200, headers)
      res.end(bytes)
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  })

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()))
  })

  afterEach(() => {
    nextBody = 'KJV but licensed'
    nextHashOverride = null
    omitHashHeader = false
  })

  const deps: StoreDeps = { gateway: () => url, token: async () => 'spec-token' }

  it('accepts a download whose sha256 matches what the gateway sent', async () => {
    const text = await downloadText(deps, 'NIV', 5000)
    expect(text).toBe('KJV but licensed')
  })

  it('refuses a download whose bytes do not match the sha256 header: truncated or altered in transit', async () => {
    nextHashOverride = sha256Hex(new TextEncoder().encode('something else entirely'))
    await expect(downloadText(deps, 'NIV', 5000)).rejects.toThrow(/did not arrive intact/)
  })

  it('refuses a download with no integrity header at all, rather than trusting it blindly', async () => {
    omitHashHeader = true
    await expect(downloadText(deps, 'NIV', 5000)).rejects.toThrow(/did not arrive intact/)
  })
})

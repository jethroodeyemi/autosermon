/**
 * The app's daily anonymous check-in.
 *
 * The reader is checked on its own: it must keep exactly what the privacy
 * notice lists and nothing else. The endpoint is checked against a running
 * site and its database (TEST_BASE_URL), as gateway.test.ts is, and skipped
 * when there is none.
 */
import { PrismaClient } from '@prisma/client'
import { afterAll, describe, expect, it } from 'vitest'
import { countryOf, readCheckIn } from '../src/lib/installs'
import { PRIVACY } from '../src/lib/legal'

const BASE = process.env.TEST_BASE_URL ?? 'http://localhost:3000'
const up: boolean = await fetch(`${BASE}/`)
  .then((r) => r.ok)
  .catch(() => false)

const good = {
  installId: 'mgx1abc0k2f9qz',
  version: '1.0.2',
  platform: 'win32',
  arch: 'x64',
  source: 'website',
  channel: 'main',
  signedIn: false
}

describe('reading a check-in', () => {
  it('keeps the listed fields and nothing else', () => {
    const read = readCheckIn({ ...good, email: 'pastor@church.test', library: ['secret'], hostname: 'OFFICE-PC' })
    expect(read).toEqual({
      installId: good.installId,
      appVersion: '1.0.2',
      platform: 'WINDOWS',
      arch: 'x64',
      source: 'website',
      channel: 'main',
      signedIn: false
    })
  })

  it('refuses a body without a usable id or version', () => {
    expect(readCheckIn(null)).toHaveProperty('error')
    expect(readCheckIn({ ...good, installId: '' })).toHaveProperty('error')
    expect(readCheckIn({ ...good, installId: 'a b c d e f' })).toHaveProperty('error')
    expect(readCheckIn({ ...good, installId: 'x'.repeat(65) })).toHaveProperty('error')
    expect(readCheckIn({ ...good, version: 'latest' })).toHaveProperty('error')
  })

  it('reads unknown values as unknown, not as whatever was sent', () => {
    const read = readCheckIn({ ...good, platform: 'plan9', arch: 'z80', source: 'torrent', channel: 'secret', signedIn: 'yes' })
    expect(read).toMatchObject({ platform: null, arch: null, source: 'website', channel: null, signedIn: false })
  })

  it('takes the country from the edge header, and never an address', () => {
    expect(countryOf(new Headers({ 'cf-ipcountry': 'ca' }))).toBe('CA')
    expect(countryOf(new Headers({ 'cf-ipcountry': 'XX' }))).toBeNull()
    expect(countryOf(new Headers({ 'cf-ipcountry': 'T1' }))).toBeNull()
    expect(countryOf(new Headers({ 'x-forwarded-for': '203.0.113.9' }))).toBeNull()
  })

  it('looks up the address the App Platform passes when no edge names the country', () => {
    expect(countryOf(new Headers({ 'do-connecting-ip': '24.72.0.1' }))).toBe('CA')
    expect(countryOf(new Headers({ 'do-connecting-ip': '102.89.0.1' }))).toBe('NG')
    expect(countryOf(new Headers({ 'do-connecting-ip': '2c0f:f5c0::1' }))).toBe('NG')
    // The edge's own answer wins, and a private, reserved or junk address is unknown.
    expect(countryOf(new Headers({ 'cf-ipcountry': 'GB', 'do-connecting-ip': '24.72.0.1' }))).toBe('GB')
    expect(countryOf(new Headers({ 'do-connecting-ip': '10.0.0.1' }))).toBeNull()
    expect(countryOf(new Headers({ 'do-connecting-ip': '100.127.28.248' }))).toBeNull()
    expect(countryOf(new Headers({ 'do-connecting-ip': 'not an address' }))).toBeNull()
    // The platform's ingress is in X-Forwarded-For: never read as the church's country.
    expect(countryOf(new Headers({ 'x-forwarded-for': '8.8.8.8' }))).toBeNull()
  })

  it('is what the privacy notice says is sent', () => {
    const section = PRIVACY.sections.find((s) => s.heading === 'The daily check-in')
    expect(section, 'the privacy notice must describe the check-in').toBeTruthy()
    const text = [...section!.body, ...(section!.points ?? []), ...(section!.after ?? [])].join(' ')
    for (const said of ['random id', 'app version', 'operating system', 'Microsoft Store', 'signed in', 'country', 'IP address is not stored', 'Settings → Account']) {
      expect(text).toContain(said)
    }
  })
})

describe.skipIf(!up)('the check-in endpoint', () => {
  const prisma = new PrismaClient()
  const id = `e2etest${Date.now().toString(36)}`

  afterAll(async () => {
    await prisma.install.deleteMany({ where: { id } }).catch(() => undefined)
    await prisma.$disconnect()
  })

  const post = (body: unknown, headers: Record<string, string> = {}) =>
    fetch(`${BASE}/api/v1/installs`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body)
    })

  it('counts a copy the first time it checks in, with its country', async () => {
    const res = await post({ ...good, installId: id }, { 'cf-ipcountry': 'NG' })
    expect(res.status).toBe(200)
    const row = await prisma.install.findUnique({ where: { id } })
    expect(row).toMatchObject({ appVersion: '1.0.2', platform: 'WINDOWS', source: 'website', country: 'NG', checkIns: 1, signedIn: false })
  })

  it('does not count a second check-in within the hour', async () => {
    const res = await post({ ...good, installId: id, version: '1.0.3' })
    expect(res.status).toBe(200)
    const row = await prisma.install.findUnique({ where: { id } })
    expect(row?.checkIns).toBe(1)
    expect(row?.appVersion).toBe('1.0.2')
  })

  it('counts the next day’s, with what changed', async () => {
    await prisma.install.update({ where: { id }, data: { lastSeenAt: new Date(Date.now() - 25 * 60 * 60 * 1000) } })
    const res = await post({ ...good, installId: id, version: '1.0.3', signedIn: true })
    expect(res.status).toBe(200)
    const row = await prisma.install.findUnique({ where: { id } })
    expect(row).toMatchObject({ checkIns: 2, appVersion: '1.0.3', signedIn: true, country: 'NG' })
  })

  it('refuses junk without writing anything', async () => {
    const res = await post({ installId: 'bad id', version: '1' })
    expect(res.status).toBe(400)
    expect(await prisma.install.count({ where: { id: 'bad id' } })).toBe(0)
  })
})

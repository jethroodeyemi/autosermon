/**
 * The app's error report, as the site reads it.
 *
 * The reader is checked on its own: it must keep exactly what the privacy
 * notice lists and nothing else. The endpoint is checked against a running
 * site and its database (TEST_BASE_URL), as installs.test.ts is, and skipped
 * when there is none.
 */
import { PrismaClient } from '@prisma/client'
import { afterAll, describe, expect, it } from 'vitest'
import { readErrorReport, rescrub } from '../src/lib/error-reports'
import { PRIVACY } from '../src/lib/legal'

const BASE = process.env.TEST_BASE_URL ?? 'http://localhost:3000'
const up: boolean = await fetch(`${BASE}/`)
  .then((r) => r.ok)
  .catch(() => false)

const NOW = Date.UTC(2026, 11, 7, 12)
const error = { where: 'main', message: 'library: could not write <path>', stack: 'save index.js:1:2', count: 3, firstAt: NOW - 60_000, lastAt: NOW - 1000 }
const good = {
  installId: 'mgx1abc0k2f9qz',
  version: '1.0.11',
  platform: 'win32',
  arch: 'x64',
  source: 'website',
  errors: [error]
}

describe('reading an error report', () => {
  it('keeps the listed fields and nothing else', () => {
    const read = readErrorReport({ ...good, email: 'pastor@church.test', hostname: 'OFFICE-PC', errors: [{ ...error, library: ['secret'] }] }, NOW)
    expect(read).toEqual({
      installId: good.installId,
      appVersion: '1.0.11',
      platform: 'WINDOWS',
      arch: 'x64',
      source: 'website',
      errors: [{ where: 'main', message: error.message, stack: error.stack, count: 3, firstAt: new Date(error.firstAt), lastAt: new Date(error.lastAt) }]
    })
  })

  it('refuses a report without a usable id, version or error', () => {
    expect(readErrorReport(null, NOW)).toHaveProperty('error')
    expect(readErrorReport({ ...good, installId: 'a b' }, NOW)).toHaveProperty('error')
    expect(readErrorReport({ ...good, version: 'latest' }, NOW)).toHaveProperty('error')
    expect(readErrorReport({ ...good, errors: [] }, NOW)).toHaveProperty('error')
    expect(readErrorReport({ ...good, errors: [{ ...error, where: 'kernel' }] }, NOW)).toHaveProperty('error')
    expect(readErrorReport({ ...good, errors: [{ ...error, firstAt: NOW + 86_400_000 }] }, NOW)).toHaveProperty('error')
  })

  it('caps what one report can hold', () => {
    const many = Array.from({ length: 80 }, () => ({ ...error, message: 'x'.repeat(2000), stack: 'y'.repeat(5000), count: 1e12 }))
    const read = readErrorReport({ ...good, errors: many }, NOW)
    if ('error' in read) throw new Error(read.error)
    expect(read.errors).toHaveLength(50)
    expect(read.errors[0].message.length).toBeLessThanOrEqual(300)
    expect(read.errors[0].stack.length).toBeLessThanOrEqual(1200)
    expect(read.errors[0].count).toBe(1_000_000)
  })

  it('scrubs paths, URLs and addresses an altered copy might send', () => {
    expect(rescrub('open C:\\Users\\pastor\\x.pro and /Users/bob/y.pro or /home/ann/z via https://a.b/c?k=1 for bob@x.org')).toBe(
      'open <path> and <path> or <path> via <url> for <email>'
    )
  })

  it('is what the privacy notice says is sent', () => {
    const section = PRIVACY.sections.find((s) => s.heading === 'Error reports')
    expect(section, 'the privacy notice must describe the error report').toBeTruthy()
    const text = [...section!.body, ...(section!.points ?? []), ...(section!.after ?? [])].join(' ')
    for (const said of ['off unless', 'random id', 'app version', 'operating system', 'error message', 'where in the app', 'file names and line numbers', 'how many times', 'IP address is not stored', 'one year', 'Settings → Account → Error reports']) {
      expect(text).toContain(said)
    }
  })
})

describe.skipIf(!up)('the error report endpoint', () => {
  const prisma = new PrismaClient()
  const id = `e2etest${Date.now().toString(36)}`
  const now = Date.now()
  const fresh = { ...error, firstAt: now - 60_000, lastAt: now - 1000 }

  afterAll(async () => {
    await prisma.errorReport.deleteMany({ where: { installId: id } }).catch(() => undefined)
    await prisma.$disconnect()
  })

  const post = (body: unknown) =>
    fetch(`${BASE}/api/v1/errors`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })

  it('keeps each error of a report', async () => {
    const res = await post({ ...good, installId: id, errors: [fresh, { ...fresh, where: 'engine', message: 'transcription: engine stopped' }] })
    expect(res.status).toBe(200)
    const rows = await prisma.errorReport.findMany({ where: { installId: id } })
    expect(rows).toHaveLength(2)
    expect(rows.find((r) => r.where === 'main')).toMatchObject({ appVersion: '1.0.11', platform: 'WINDOWS', count: 3, message: error.message })
  })

  it('does not take a second report within half an hour', async () => {
    const res = await post({ ...good, installId: id, errors: [fresh] })
    expect(res.status).toBe(200)
    expect(await prisma.errorReport.count({ where: { installId: id } })).toBe(2)
  })

  it('refuses junk without writing anything', async () => {
    const res = await post({ installId: 'bad id', version: '1', errors: [] })
    expect(res.status).toBe(400)
  })
})

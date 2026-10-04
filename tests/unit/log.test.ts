/**
 * main.log rotates to main.1.log at 5 MB, on both paths that can hit the
 * limit: a file already over it when the app starts, and one that crosses
 * it mid-session.
 */
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { flushLog, initLog, log } from '../../src/main/log'

const MAX_BYTES = 5 * 1024 * 1024

describe('main.log rotation', () => {
  let dir: string

  afterEach(() => {
    if (dir) rmSync(dir, { recursive: true, force: true })
  })

  it('rotates a file already over the limit before the first line is written', async () => {
    dir = mkdtempSync(join(tmpdir(), 'autosermon-log-'))
    const file = join(dir, 'main.log')
    writeFileSync(file, 'x'.repeat(MAX_BYTES + 10))

    await initLog(dir)
    log.info('after the oversized file')
    await flushLog()

    expect(existsSync(join(dir, 'main.1.log')), 'the old oversized file is kept as the rotated one').toBe(true)
    expect(statSync(join(dir, 'main.1.log')).size).toBe(MAX_BYTES + 10)
    expect(readFileSync(file, 'utf8')).toContain('after the oversized file')
    expect(statSync(file).size, 'the new file holds only what was logged after it').toBeLessThan(1000)
  })

  it('rotates mid-session the moment a line would push it over the limit', async () => {
    dir = mkdtempSync(join(tmpdir(), 'autosermon-log-'))
    const file = join(dir, 'main.log')
    // Just under the limit, so nothing rotates yet.
    writeFileSync(file, 'x'.repeat(MAX_BYTES - 10))

    await initLog(dir)
    // error flushes synchronously (write() calls flushAsync at once), so one
    // await on the chain is enough; a small line still pushes the total over.
    log.error('the line that tips it over')
    await flushLog()

    expect(existsSync(join(dir, 'main.1.log')), 'crossing the limit mid-session rotates too').toBe(true)
    expect(statSync(join(dir, 'main.1.log')).size).toBe(MAX_BYTES - 10)
    const kept = readFileSync(file, 'utf8')
    expect(kept).toContain('the line that tips it over')
    expect(kept).not.toContain('x'.repeat(100))
  })

  it('a second rotation replaces the first, rather than keeping both', async () => {
    dir = mkdtempSync(join(tmpdir(), 'autosermon-log-'))
    const file = join(dir, 'main.log')
    writeFileSync(join(dir, 'main.1.log'), 'the previous rotation')
    writeFileSync(file, 'y'.repeat(MAX_BYTES + 1))

    await initLog(dir)
    log.info('fresh after a second rotation')
    await flushLog()

    const rotated = readFileSync(join(dir, 'main.1.log'), 'utf8')
    expect(rotated).not.toContain('the previous rotation')
    expect(rotated).toContain('y')
  })
})

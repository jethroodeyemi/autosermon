/**
 * The daily anonymous check-in: when it is due, when it may happen at all,
 * and exactly what it says. What it says is what the privacy notice promises,
 * so a field added here without the notice changing should fail a test.
 */
import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ app: { getVersion: () => '9.9.9', isPackaged: true } }))

import { CHECK_IN_EVERY_MS, checkInDue, checkInPayload, installSource, mayCheckIn } from '../../src/main/services/checkin'
import { defaultSettings } from '../../src/shared/defaults'
import { CHECK_IN_FIELDS, checkInDescription } from '../../src/shared/checkin-fields'

describe('when a check-in is due', () => {
  const now = 1_800_000_000_000

  it('is due on the first run, and once a day after', () => {
    expect(checkInDue(null, now)).toBe(true)
    expect(checkInDue(now - 1000, now)).toBe(false)
    expect(checkInDue(now - CHECK_IN_EVERY_MS + 1, now)).toBe(false)
    expect(checkInDue(now - CHECK_IN_EVERY_MS, now)).toBe(true)
  })

  it('is due when the last one is in the future, so a clock set wrong once cannot stop it for good', () => {
    expect(checkInDue(now + 60_000, now)).toBe(true)
    expect(checkInDue(Number.NaN, now)).toBe(true)
  })
})

describe('whether this run may check in', () => {
  const settings = defaultSettings()

  it('is on for a fresh install', () => {
    expect(settings.account.checkIn).toBe(true)
    expect(mayCheckIn(settings, true, {})).toBe(true)
  })

  it('never from a development run or a test run', () => {
    expect(mayCheckIn(settings, false, {})).toBe(false)
    expect(mayCheckIn(settings, true, { AUTOSERMON_NO_CHECKIN: '1' })).toBe(false)
  })

  it('never once it is turned off', () => {
    const off = defaultSettings({ account: { ...settings.account, checkIn: false } })
    expect(mayCheckIn(off, true, {})).toBe(false)
  })
})

describe('what a check-in says', () => {
  it('is the id, the version, the system, where it came from and whether it is signed in: nothing else', () => {
    const settings = defaultSettings()
    const payload = checkInPayload(settings, false)
    expect(Object.keys(payload).sort()).toEqual(['arch', 'installId', 'platform', 'signedIn', 'source', 'version'])
    expect(payload.installId).toBe(settings.account.deviceId)
    expect(payload.version).toBe('9.9.9')
    expect(payload.platform).toBe(process.platform)
  })

  it('has no update channel: there is one release track', () => {
    expect(Object.keys(checkInPayload(defaultSettings(), true))).not.toContain('channel')
  })

  it('is described on the Account page field for field, plus the country the server adds', () => {
    expect(Object.keys(CHECK_IN_FIELDS).sort()).toEqual(Object.keys(checkInPayload(defaultSettings(), false)).sort())
    const text = checkInDescription()
    for (const label of Object.values(CHECK_IN_FIELDS)) expect(text).toContain(label)
    expect(text).toContain('country')
    expect(text).not.toMatch(/\.$/)
  })

  it('names the Store’s copy, the portable one, and the website’s installers', () => {
    expect(installSource({ windowsStore: true, env: {} })).toBe('store')
    expect(installSource({ mas: true, env: {} })).toBe('store')
    expect(installSource({ env: { PORTABLE_EXECUTABLE_DIR: 'C:\\Tools' } })).toBe('portable')
    expect(installSource({ env: {} })).toBe('website')
  })
})

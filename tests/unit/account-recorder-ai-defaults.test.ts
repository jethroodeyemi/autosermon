/**
 * Four fixes from the setup / account / AI / recorder pass, pinned where they
 * are decided rather than only in the running app.
 */
import { describe, expect, it } from 'vitest'
import type { AiProviderInfo } from '../../src/shared/types'
import { defaultSettings } from '../../src/shared/defaults'
import { CLOUD_AI_LIVE } from '../../src/shared/cloud'
import { recordingBaseName, sanitizeRecordingName } from '../../src/shared/recording-name'
import { migrateSettings } from '../../src/main/services/settings'
import { cleanDeviceName, computerName, LEGACY_DEVICE_NAME } from '../../src/main/services/device-name'
import { effectiveAiProvider } from '../../src/renderer/src/lib/aiProvider'

const AT = new Date(2026, 0, 17, 10, 30, 0)

describe('recording file names', () => {
  it('are what the settings example says they are', () => {
    // The example used to be typed by hand as "worship_…", which no file was.
    expect(recordingBaseName('session-timestamp', 'Worship', AT)).toBe('Worship-2026-01-17_10-30-00')
    expect(recordingBaseName('timestamp', 'Worship', AT)).toBe('2026-01-17_10-30-00')
  })

  it('make a session name safe for every file system', () => {
    expect(sanitizeRecordingName('Sunday: 10am / Main hall.')).toBe('Sunday-10am-Main-hall')
    expect(sanitizeRecordingName('   ')).toBe('Service')
  })
})

describe('the recorder naming migration', () => {
  it('keeps timestamp-only names for a church that had switched the session name off', () => {
    const data = migrateSettings({ version: 2, recorder: { naming: 'session-timestamp', includeSessionName: false } })
    const recorder = data.recorder as Record<string, unknown>
    expect(recorder.naming).toBe('timestamp')
    expect('includeSessionName' in recorder).toBe(false)
  })

  it('changes nothing else, and drops the switch', () => {
    for (const naming of ['session-timestamp', 'timestamp']) {
      const data = migrateSettings({ version: 2, recorder: { naming, includeSessionName: true } })
      const recorder = data.recorder as Record<string, unknown>
      expect(recorder.naming).toBe(naming)
      expect('includeSessionName' in recorder).toBe(false)
    }
    const stamped = migrateSettings({ version: 2, recorder: { naming: 'timestamp', includeSessionName: false } })
    expect((stamped.recorder as Record<string, unknown>).naming).toBe('timestamp')
  })

  it('brings a file to the version a fresh install writes', () => {
    expect(migrateSettings({ version: 2 }).version).toBe(defaultSettings().version)
    expect('includeSessionName' in defaultSettings().recorder).toBe(false)
  })
})

describe('the device name', () => {
  it('comes from the computer, made readable', () => {
    expect(computerName('Jethros-MacBook-Pro.local', 'darwin')).toBe('Jethros MacBook Pro')
    expect(computerName('DESKTOP-4F3K2L1', 'win32')).toBe('DESKTOP 4F3K2L1')
    expect(computerName('sound_desk', 'linux')).toBe('sound desk')
  })

  it('falls back to the platform, never to the old shared placeholder', () => {
    expect(computerName('', 'win32')).toBe('Windows PC')
    expect(computerName('...', 'darwin')).toBe('Mac')
    expect(computerName()).not.toBe(LEGACY_DEVICE_NAME)
    expect(computerName().length).toBeGreaterThan(0)
  })

  it('is cleaned and bounded when typed', () => {
    expect(cleanDeviceName('  Sound   desk  ')).toBe('Sound desk')
    expect(cleanDeviceName('x'.repeat(200))).toHaveLength(60)
  })
})

describe('the AI provider in use', () => {
  const info = (id: AiProviderInfo['id'], configured: boolean): AiProviderInfo => ({
    id,
    name: id,
    configured,
    models: []
  })

  it('is none on a fresh install: Cloud is not the default any more', () => {
    expect(defaultSettings().ai.defaultProvider).toBe('')
    expect(effectiveAiProvider([info('cloud', false), info('openai', false)], '')).toBeNull()
  })

  it('is the first connected provider until one is chosen', () => {
    expect(effectiveAiProvider([info('openai', false), info('gemini', true)], '')?.id).toBe('gemini')
  })

  it('is the chosen provider when it is connected, the first connected one when not', () => {
    const list = [info('openai', true), info('groq', true)]
    expect(effectiveAiProvider(list, 'groq')?.id).toBe('groq')
    expect(effectiveAiProvider([info('openai', true), info('groq', false)], 'groq')?.id).toBe('openai')
  })

  it('is AutoSermon Cloud only while Cloud AI is live, whatever the account says', () => {
    const got = effectiveAiProvider([info('cloud', true)], 'cloud')
    expect(got === null).toBe(!CLOUD_AI_LIVE)
  })
})

/**
 * Stream settings (shared/stream.ts): what they start as, and how they are
 * read back from a settings file, an import or another desk.
 */
import { describe, expect, it } from 'vitest'
import {
  MAX_CAMERAS,
  SUGGESTED_KBPS,
  YOUTUBE_RTMPS,
  coerceServerUrl,
  coerceSourceKey,
  coerceStreamSettings,
  defaultStreamSettings,
  ingestUrl,
  sourceName
} from '../../src/shared/stream'
import { defaultSettings } from '../../src/shared/defaults'

describe('a new desk', () => {
  it('streams from this computer to YouTube, assists with switching, and follows the church’s rules', () => {
    const s = defaultStreamSettings()
    expect(s).toMatchObject({ switcher: 'app', sender: 'app', service: 'youtube', resolution: '1080p', fps: 30, videoKbps: 6000 })
    expect(s.auto.mode).toBe('assist')
    expect(s.auto.rules.map((r) => [r.kind, r.enabled])).toEqual([
      ['cover', true],
      ['activity', true],
      ['event', false]
    ])
    expect(defaultSettings().stream).toEqual(s)
    expect(defaultSettings().features.stream).toBe(true)
  })

  it('reads its own defaults back unchanged', () => {
    expect(coerceStreamSettings(defaultStreamSettings())).toEqual(defaultStreamSettings())
    expect(coerceStreamSettings(JSON.parse(JSON.stringify(defaultStreamSettings())))).toEqual(defaultStreamSettings())
  })
})

describe('reading stream settings', () => {
  it('anything that is not settings is the defaults', () => {
    expect(coerceStreamSettings(null)).toEqual(defaultStreamSettings())
    expect(coerceStreamSettings('stream')).toEqual(defaultStreamSettings())
  })

  it('forces every field back into shape', () => {
    const s = coerceStreamSettings({
      switcher: 'obs',
      sender: 'atem',
      service: 'twitch',
      serverUrl: 'https://example.com/live',
      resolution: '4k',
      fps: 24,
      videoKbps: 999_999,
      transition: { style: 'wipe', durationMs: 1 },
      atem: { address: '  192.168.1.240 ', multiviewDevice: 'Blackmagic Design' }
    })
    expect(s).toMatchObject({
      switcher: 'app',
      sender: 'atem',
      service: 'youtube',
      serverUrl: '',
      resolution: '1080p',
      fps: 30,
      videoKbps: 20_000,
      transition: { style: 'mix', durationMs: 100 },
      atem: { address: '192.168.1.240', multiviewDevice: 'Blackmagic Design', programDevice: '' }
    })
  })

  it('a missing bitrate is YouTube’s suggestion for the resolution and frame rate', () => {
    expect(coerceStreamSettings({ resolution: '720p', fps: 60 }).videoKbps).toBe(SUGGESTED_KBPS['720p'][60])
  })

  it('keeps whole cameras, once each, and no more than the cap', () => {
    const cams = [
      { id: 'a', name: 'Pulpit', device: 'USB Camera (046d:0825)' },
      { id: 'a', name: 'Again', device: 'Other' },
      { id: 'b', device: 'Elgato Cam Link 4K' },
      { id: 'bad id!', name: 'x', device: 'y' },
      { id: 'c', name: 'No device' },
      ...Array.from({ length: 12 }, (_, i) => ({ id: `n${i}`, name: `N${i}`, device: `Dev ${i}` }))
    ]
    const s = coerceStreamSettings({ cameras: cams })
    expect(s.cameras.slice(0, 2)).toEqual([
      { id: 'a', name: 'Pulpit', device: 'USB Camera (046d:0825)' },
      { id: 'b', name: 'Elgato Cam Link 4K', device: 'Elgato Cam Link 4K' }
    ])
    expect(s.cameras).toHaveLength(MAX_CAMERAS)
  })

  it('keeps whole rules and drops the rest; lead and media name real sources only', () => {
    const s = coerceStreamSettings({
      auto: {
        mode: 'auto',
        vision: 'online',
        lead: 'cam:a',
        media: '@media',
        rules: [
          { id: 'x', kind: 'cover', watch: '@lead', to: '@cameras' },
          { id: 'y', kind: 'activity', sources: ['atem:2', 'atem:2', 'nope', '@cameras'], level: 'extreme', afterSeconds: -5 },
          { id: 'y', kind: 'event', event: 'scripture', to: 'atem:5', holdSeconds: 99_999 },
          { id: 'z', kind: 'event', event: 'dance', to: 'atem:5' },
          { kind: 'cover', watch: 'atem:1', to: 'atem:5' },
          'rule'
        ]
      }
    })
    expect(s.auto).toMatchObject({ mode: 'auto', vision: 'online', lead: 'cam:a', media: null })
    expect(s.auto.rules).toEqual([
      { id: 'y', enabled: true, kind: 'activity', sources: ['atem:2', '@cameras'], level: 'medium', afterSeconds: 0, maxSeconds: 12 },
      { id: 'y-2', enabled: true, kind: 'event', event: 'scripture', to: 'atem:5', holdSeconds: 3600 },
      { id: 'rule-5', enabled: true, kind: 'cover', watch: 'atem:1', to: 'atem:5', afterSeconds: 6, backSeconds: 3 }
    ])
  })

  it('a source key is a camera, the slides, an ATEM input or a part', () => {
    expect(['cam:abc-1', 'slides', 'atem:3010', '@lead', '@media', '@cameras'].map(coerceSourceKey)).toEqual([
      'cam:abc-1',
      'slides',
      'atem:3010',
      '@lead',
      '@media',
      '@cameras'
    ])
    expect(['cam:', 'atem:x', '@anything', 'javascript:alert(1)', 7].map(coerceSourceKey)).toEqual([null, null, null, null, null])
  })
})

describe('where the stream goes', () => {
  it('YouTube needs only the key; a custom service its server too', () => {
    expect(ingestUrl({ service: 'youtube', serverUrl: '' }, ' abcd-efgh ')).toBe(`${YOUTUBE_RTMPS}/abcd-efgh`)
    expect(ingestUrl({ service: 'custom', serverUrl: 'rtmp://live.example.com/app/' }, 'k')).toBe('rtmp://live.example.com/app/k')
    expect(ingestUrl({ service: 'custom', serverUrl: '' }, 'k')).toBeNull()
    expect(ingestUrl({ service: 'youtube', serverUrl: '' }, '   ')).toBeNull()
  })

  it('a custom server is RTMP or RTMPS only', () => {
    expect(coerceServerUrl('rtmps://x.example.com:443/live')).toBe('rtmps://x.example.com:443/live')
    expect(coerceServerUrl('http://x.example.com/live')).toBe('')
    expect(coerceServerUrl('not a url')).toBe('')
  })
})

describe('naming sources', () => {
  it('names cameras, inputs and parts as the operator knows them', () => {
    const ctx = { cameras: [{ id: 'a', name: 'Pulpit', device: 'USB' }], atemInputs: [{ id: 2, name: 'Choir' }] }
    expect(['cam:a', 'cam:z', 'atem:2', 'atem:7', 'slides', '@lead', '@media', '@cameras'].map((k) => sourceName(k, ctx))).toEqual([
      'Pulpit',
      'Camera (missing)',
      'Choir',
      'Input 7',
      'Slides',
      'Lead camera',
      'Media feed',
      'Other cameras'
    ])
  })
})

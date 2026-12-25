/**
 * Stream settings (shared/stream.ts): what they start as, and how they are
 * read back from a settings file, an import or another desk.
 */
import { describe, expect, it } from 'vitest'
import {
  SUGGESTED_KBPS,
  YOUTUBE_RTMPS,
  coerceServerUrl,
  coerceSourceKey,
  coerceStreamSettings,
  defaultStreamSettings,
  ingestUrl,
  sourceName,
  switcherCameras
} from '../../src/shared/stream'
import { MAX_INPUTS, appSources, defaultPanel } from '../../src/shared/switcher'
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
    expect(s).toMatchObject({ panel: defaultPanel(), inputsAdded: false })
    expect(defaultSettings().features.live).toBe(true)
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
      panel: { style: 'spin', rates: { mix: 1 } },
      inputsAdded: 'yes',
      atem: { address: '  192.168.1.240 ', multiviewDevice: 'Blackmagic Design', programAudio: 7 }
    })
    expect(s).toMatchObject({
      switcher: 'app',
      sender: 'atem',
      service: 'youtube',
      serverUrl: '',
      resolution: '1080p',
      fps: 30,
      videoKbps: 20_000,
      inputsAdded: false,
      atem: { address: '192.168.1.240', multiviewDevice: 'Blackmagic Design', programDevice: '', programAudio: null }
    })
    expect(s.panel).toMatchObject({ style: 'mix', rates: { mix: 100 } })
  })

  it('drops what the cameras and the transition were kept in before they were the switcher’s own', () => {
    const s = coerceStreamSettings({ cameras: [{ id: 'a', name: 'Pulpit', device: 'USB' }], audioDevice: 'USB Audio', overlayOutputId: 'o1', transition: { style: 'mix', durationMs: 400 } })
    expect(s).toEqual(defaultStreamSettings())
  })

  it('a missing bitrate is YouTube’s suggestion for the resolution and frame rate', () => {
    expect(coerceStreamSettings({ resolution: '720p', fps: 60 }).videoKbps).toBe(SUGGESTED_KBPS['720p'][60])
  })

  it('the first eight video inputs are the switcher’s cameras', () => {
    const video = Array.from({ length: 12 }, (_, i) => ({ id: `n${i}`, name: `N${i}`, device: `Dev ${i}`, resolution: 'auto' as const, frameRate: 30 as const, audioInputId: null, mirror: false }))
    expect(switcherCameras(video).map((v) => v.id)).toEqual(video.slice(0, MAX_INPUTS).map((v) => v.id))
    expect(MAX_INPUTS).toBe(8)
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

  it('a source key is a camera, one of the switcher’s own, an ATEM input or a part', () => {
    const keys = ['cam:abc-1', 'slides', 'media:1', 'super', 'color:2', 'bars', 'black', 'atem:3010', '@lead', '@media', '@cameras']
    expect(keys.map(coerceSourceKey)).toEqual(keys)
    // A screen fills a key; it is not a source to cut to.
    expect(['cam:', 'atem:x', '@anything', 'javascript:alert(1)', 'screen:o1', 'media:9', 7].map(coerceSourceKey)).toEqual([null, null, null, null, null, null, null])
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
    const here = appSources([{ id: 'a', name: 'Pulpit', device: 'USB', resolution: 'auto', frameRate: 30, audioInputId: null, mirror: false }])
    const atem = [{ key: 'atem:2', short: 'CH', long: 'Choir', kind: 'input' as const }]
    expect(['cam:a', 'cam:z', 'slides'].map((k) => sourceName(k, here))).toEqual(['Pulpit', 'Camera (missing)', 'Slides'])
    expect(['atem:2', 'atem:7', 'slides', '@lead', '@media', '@cameras'].map((k) => sourceName(k, atem))).toEqual([
      'Choir',
      'Input 7',
      'Slides',
      'Lead camera',
      'Media feed',
      'Other cameras'
    ])
  })
})

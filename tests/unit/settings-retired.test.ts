/**
 * The settings retired on 22 Dec (settings migration 6): what each shipped as
 * is how the app works now. A file that still holds them loses them, and
 * keeps everything a church chose that is still a choice.
 */
import { describe, expect, it } from 'vitest'
import { migrateSettings } from '../../src/main/services/settings'
import { defaultSettings } from '../../src/shared/defaults'

/** A 1.0.15 settings file, with a church's own choices in the parts that stay. */
const saved = (): Record<string, unknown> => ({
  version: 6,
  transcription: { mode: 'local', language: 'en', sampleRate: 44100, silenceTimeout: 30, keepHistory: true, retentionDays: 30 },
  bible: {
    threshold: 72,
    paraphrase: { enabled: false, threshold: 81, mode: 'ai', model: 'default', strict: false, minChunkWords: 4, maxChunkWords: 12, priorChunks: 1 },
    general: {
      followNamedVersion: false,
      autoLiveKinds: ['song', 'verse'],
      followNewDetections: true,
      addDetectedToHistory: false,
      addDetectedToChatOnGoLive: true,
      followLiveInBibleTab: false,
      openBibleOnGoLive: true,
      goLiveOnEnter: false,
      hoverPreview: false,
      directColor: '#ff0000',
      paraphraseColor: '#00ff00'
    }
  },
  voice: { requests: { mode: 'act', scripture: 'suggest', holdTimer: true, takeDown: true, deskWords: ['desk'], holdRenewals: 5 } },
  display: {
    timer: { fontSize: 40 },
    autoClearSeconds: 20,
    outputs: [{ id: 'main', name: 'Audience', enabled: true, showTimer: true, blackout: true }]
  },
  songs: { onlyWhenLyricDeck: true, followOutside: false },
  recorder: { naming: 'timestamp', format: 'wav' },
  midi: {
    inputId: 'pad',
    deviceId: 'keys',
    channel: 3,
    note: 60,
    velocity: 90,
    bindings: [
      { id: 'a', action: 'nextSlide', note: 36 },
      { id: 'b', action: 'blackout', note: 37 }
    ]
  },
  ai: { defaultProvider: 'gemini', defaultModel: ' gemini-pro-latest ', providers: { gemini: { defaultModel: 'gemini-flash-latest' }, openai: { defaultModel: 'gpt-4o-mini' } } },
  hotkeys: { blackout: { key: 'Shift+B', enabled: true }, clearOutput: { key: 'F1', enabled: true } }
})

describe('settings migration 6: the settings retired', () => {
  it('takes them out, and leaves what is still a choice as it was', () => {
    expect(migrateSettings(saved())).toEqual({
      version: defaultSettings().version,
      transcription: { mode: 'local', language: 'en', keepHistory: true, retentionDays: 30 },
      bible: { threshold: 72, paraphrase: { enabled: false, threshold: 81 }, general: { followNamedVersion: false, autoLiveKinds: ['verse'] } },
      voice: { requests: { mode: 'act' } },
      display: { autoClearSeconds: 20, outputs: [{ id: 'main', name: 'Audience', enabled: true }] },
      songs: { followOutside: false },
      recorder: { format: 'wav' },
      midi: { inputId: 'pad', bindings: [{ id: 'a', action: 'nextSlide', note: 36 }] },
      // The model chosen for the default provider is that provider's own now.
      ai: { defaultProvider: 'gemini', providers: { gemini: { defaultModel: 'gemini-pro-latest' }, openai: { defaultModel: 'gpt-4o-mini' } } },
      hotkeys: { clearOutput: { key: 'F1', enabled: true } }
    })
  })

  it('has nothing to do in a file without them', () => {
    expect(migrateSettings({ version: 6 })).toEqual({ version: defaultSettings().version })
    expect(migrateSettings({ version: 6, ai: { defaultModel: 'gpt-4o' }, midi: 'broken', display: { outputs: 'broken' } })).toEqual({
      version: defaultSettings().version,
      ai: {},
      midi: 'broken',
      display: { outputs: 'broken' }
    })
  })

  it('leaves none of them in what a fresh install writes', () => {
    const fresh = JSON.parse(JSON.stringify(defaultSettings())) as Record<string, unknown>
    // Migrated as if it were the version before, a fresh file is unchanged.
    expect(migrateSettings({ ...structuredClone(fresh), version: 6 })).toEqual(fresh)
  })
})

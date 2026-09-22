/**
 * The Moonshine catalogue, which is a download manifest as much as a list.
 *
 * Every entry names files on somebody else's CDN with the sizes this app was
 * measured against, and an install is judged complete by those sizes — so a
 * typo here does not fail loudly, it leaves a church with a model that loads
 * a truncated tensor mid-service. These are the checks that catch that
 * without the network.
 */
import { describe, expect, it } from 'vitest'
import { MOONSHINE_MODELS, isMoonshine, modelBytes, moonshineModel } from '../../src/main/services/transcription/moonshine/install'
import { ARCH } from '../../src/main/services/transcription/moonshine/native'

describe('the Moonshine model catalogue', () => {
  it('offers the three streaming sizes, by an architecture the library knows', () => {
    expect(MOONSHINE_MODELS.map((m) => m.id)).toEqual(['moonshine-tiny', 'moonshine-small', 'moonshine-medium'])
    for (const def of MOONSHINE_MODELS) {
      expect(Object.keys(ARCH), def.id).toContain(def.arch)
      expect(def.arch, def.id).toContain('streaming')
    }
  })

  it('names every file an engine needs, with a size', () => {
    /* What the library loads: weights, the tokeniser and the streaming shape. */
    const needed = ['encoder.ort', 'decoder_kv.ort', 'cross_kv.ort', 'adapter.ort', 'frontend.model.ort', 'frontend.weights.ort', 'tokenizer.bin', 'streaming_config.json']
    for (const def of MOONSHINE_MODELS) {
      const names = def.files.map(([name]) => name)
      for (const file of needed) expect(names, `${def.id} is missing ${file}`).toContain(file)
      for (const [name, size] of def.files) expect(size, `${def.id} ${name}`).toBeGreaterThan(0)
      expect(new Set(names).size, `${def.id} lists a file twice`).toBe(names.length)
    }
  })

  it('grows with the size of the model, and says so honestly', () => {
    const [tiny, small, medium] = MOONSHINE_MODELS.map(modelBytes)
    expect(tiny).toBeGreaterThan(40_000_000)
    expect(small).toBeGreaterThan(tiny)
    expect(medium).toBeGreaterThan(small)
    // Medium alone is over 400 MB: worth knowing before it is offered.
    expect(medium).toBeGreaterThan(400_000_000)
  })

  it('knows its own ids apart from whisper ones', () => {
    expect(isMoonshine('moonshine-small')).toBe(true)
    expect(isMoonshine('whisper-small')).toBe(false)
    expect(moonshineModel('moonshine-small')?.arch).toBe('small-streaming')
    expect(moonshineModel('whisper-small')).toBeUndefined()
  })
})

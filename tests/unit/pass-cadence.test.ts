/**
 * How often the local driver asks the model again.
 *
 * The gate judges the room a whole second at a time; a pass may start every
 * half second. Waiting for a fresh voiced verdict before every pass held the
 * driver to one pass a second on the GPU, where a pass takes about half that,
 * so each word waited up to a second longer than the engine needed.
 */
import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ safeStorage: {}, app: { getPath: () => '' } }))

const { voicedSince } = await import('../../src/main/services/transcription/modes')

describe('whether the room was heard recently enough to ask again', () => {
  it('asks nothing before anybody has been heard', () => {
    // Room tone comes back invented, not empty.
    expect(voicedSince(-1, -1)).toBe(false)
    expect(voicedSince(-1, 3)).toBe(false)
  })

  it('asks again within the second after a voiced one', () => {
    // The gate called 10–11 s voiced and the last pass began at 11.0: the
    // half second after it is taken as still sung, rather than waiting for
    // the gate to judge 11–12 s.
    expect(voicedSince(11, 11)).toBe(true)
    expect(voicedSince(11, 11.5)).toBe(true)
  })

  it('stops a slice after the room does', () => {
    expect(voicedSince(11, 12)).toBe(false)
    expect(voicedSince(11, 14)).toBe(false)
  })

  it('still asks whenever the gate has heard something new', () => {
    expect(voicedSince(12, 11.5)).toBe(true)
  })
})

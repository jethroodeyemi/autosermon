/**
 * When the voice separator runs: while the room sings, and not through a
 * sermon, from the gate's one-second verdicts.
 */
import { describe, expect, it } from 'vitest'
import { SingingSwitch } from '../../src/main/services/transcription/separation/link'

const run = (pattern: boolean[]): Array<'start' | 'stop' | null> => {
  const s = new SingingSwitch()
  return pattern.map((v) => s.observe(v))
}
const seconds = (n: number, voiced: (i: number) => boolean): boolean[] => Array.from({ length: n }, (_, i) => voiced(i))

describe('the singing switch', () => {
  it('starts once most of ten seconds are sung, and says so once', () => {
    const changes = run(seconds(30, () => true))
    expect(changes.indexOf('start')).toBe(7)
    expect(changes.filter((c) => c === 'start')).toHaveLength(1)
  })

  it('does not start on a sermon the gate hears as speech with a stray sung second', () => {
    expect(run(seconds(600, (i) => i % 7 === 0))).not.toContain('start')
  })

  it('stops once the singing has mostly stopped for twenty seconds, not at the first breath', () => {
    const song = seconds(60, () => true)
    // A breath between verses: three quiet seconds.
    const breath = seconds(3, () => false)
    const after = seconds(40, () => false)
    const changes = run([...song, ...breath, ...song, ...after])
    expect(changes.filter((c) => c === 'stop')).toHaveLength(1)
    const stopAt = changes.indexOf('stop')
    expect(stopAt).toBeGreaterThan(123)
    expect(stopAt).toBeLessThan(123 + 20)
  })
})

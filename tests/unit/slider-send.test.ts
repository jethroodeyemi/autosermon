/**
 * A volume slider dragged across: the first value goes at once, then at most
 * one every so often, always the latest, and what is left goes the moment it
 * is let go — never one program broadcast per pixel of the drag.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SliderSender } from '../../src/renderer/src/screens/service/sliderSend'

describe('a slider sent while it is dragged', () => {
  let clock = 0
  let sent: number[] = []
  const make = (): SliderSender => new SliderSender((v) => sent.push(v), 50, () => clock)
  const wait = (ms: number): void => {
    clock += ms
    vi.advanceTimersByTime(ms)
  }

  beforeEach(() => {
    vi.useFakeTimers()
    clock = 1000
    sent = []
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('sends the first value at once', () => {
    const s = make()
    s.change(40)
    expect(sent).toEqual([40])
    expect(s.sent).toBe(40)
    expect(s.waiting).toBe(false)
  })

  it('sends at most one value every 50 ms while it moves, always the latest', () => {
    const s = make()
    // A drag of a step a millisecond for 120 ms.
    for (let v = 0; v < 120; v += 1) {
      s.change(v)
      wait(1)
    }
    wait(60)
    expect(sent.length).toBeLessThanOrEqual(4)
    expect(sent[0]).toBe(0)
    expect(sent[sent.length - 1]).toBe(119)
    for (let i = 1; i < sent.length; i += 1) expect(sent[i]).toBeGreaterThan(sent[i - 1]!)
  })

  it('sends what is left the moment it is let go, and nothing after', () => {
    const s = make()
    s.change(10)
    wait(5)
    s.change(20)
    s.change(30)
    expect(s.waiting).toBe(true)
    s.flush()
    expect(sent).toEqual([10, 30])
    expect(s.waiting).toBe(false)
    wait(200)
    expect(sent).toEqual([10, 30])
  })

  it('lets go of nothing twice, and sends again at once after a rest', () => {
    const s = make()
    s.change(10)
    s.flush()
    s.flush()
    expect(sent).toEqual([10])
    wait(80)
    s.change(70)
    expect(sent).toEqual([10, 70])
  })
})

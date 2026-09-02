import { describe, expect, it } from 'vitest'
import { bytes, hms, minutes, ms, pad, timeRange, timerDisplay } from '../../src/renderer/src/lib/format'

describe('pad', () => {
  it('pads to two digits', () => {
    expect(pad(0)).toBe('00')
    expect(pad(7)).toBe('07')
    expect(pad(59)).toBe('59')
  })

  it('uses the magnitude so a negative value still reads correctly', () => {
    expect(pad(-5)).toBe('05')
  })
})

describe('hms', () => {
  it('formats hours, minutes and seconds', () => {
    expect(hms(0)).toBe('00:00:00')
    expect(hms(59)).toBe('00:00:59')
    expect(hms(60)).toBe('00:01:00')
    expect(hms(3661)).toBe('01:01:01')
    expect(hms(86_399)).toBe('23:59:59')
  })
})

describe('ms', () => {
  it('formats minutes and seconds', () => {
    expect(ms(0)).toBe('00:00')
    expect(ms(65)).toBe('01:05')
    expect(ms(600)).toBe('10:00')
  })
})

describe('timerDisplay', () => {
  it('drops the hour segment under an hour', () => {
    expect(timerDisplay(300)).toBe('5:00')
    expect(timerDisplay(59)).toBe('0:59')
  })

  it('keeps hours once past one', () => {
    expect(timerDisplay(3600)).toBe('01:00:00')
  })

  it('signs an overrun so the stage sees it counting past zero', () => {
    expect(timerDisplay(-45)).toBe('-0:45')
    expect(timerDisplay(-3600)).toBe('-01:00:00')
  })
})

describe('bytes', () => {
  it('scales to a readable unit', () => {
    expect(bytes(0)).toBe('0 B')
    expect(bytes(512)).toBe('512 B')
    expect(bytes(2048)).toBe('2.0 KB')
    expect(bytes(1024 ** 3 * 1.5)).toBe('1.5 GB')
  })
})

describe('timeRange', () => {
  it('renders a start and computed end', () => {
    expect(timeRange('10:30', 120)).toBe('10:30 – 10:32')
    expect(timeRange('10:45', 13 * 60)).toBe('10:45 – 10:58')
  })

  it('rolls over the hour', () => {
    expect(timeRange('10:50', 20 * 60)).toBe('10:50 – 11:10')
  })

  it('falls back to a duration when there is no start time', () => {
    expect(timeRange(undefined, 300)).toBe('5 min')
    expect(timeRange('nonsense', 300)).toBe('5 min')
  })
})

describe('minutes', () => {
  it('rounds to whole minutes', () => {
    expect(minutes(300)).toBe('5 min')
    expect(minutes(90)).toBe('2 min')
  })
})

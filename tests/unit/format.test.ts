import { describe, expect, it } from 'vitest'
import { bytes, hms, minutes, ms, pad, timeRange, timerDisplay } from '../../src/renderer/src/lib/format'
import { chordFromEvent, keyLabel, sameChord } from '../../src/renderer/src/lib/chord'
import { coerceSchedule, coerceTheme } from '../../src/main/services/formats'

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

describe('keyboard chords', () => {
  /*
   * The Hotkeys page recorded a chord in one modifier order and the dispatcher
   * compared against another — Alt before Shift on one side, Shift before Alt
   * on the other. A shortcut using both was saved, listed as if it worked, and
   * never fired. One normaliser now serves both, so the order cannot drift.
   */
  const press = (key: string, mods: Partial<KeyboardEvent> = {}): KeyboardEvent =>
    ({ key, shiftKey: false, altKey: false, ctrlKey: false, metaKey: false, ...mods }) as KeyboardEvent

  it('describes a chord the same way whatever the modifier order', () => {
    expect(chordFromEvent(press('r', { altKey: true, shiftKey: true }))).toBe('Shift+Alt+R')
    expect(chordFromEvent(press('k', { ctrlKey: true }))).toBe('Mod+K')
    expect(chordFromEvent(press('k', { metaKey: true }))).toBe('Mod+K')
    expect(chordFromEvent(press(' '))).toBe('Space')
    expect(chordFromEvent(press('ArrowRight'))).toBe('ArrowRight')
  })

  it('is not a chord while only a modifier is held', () => {
    for (const key of ['Shift', 'Control', 'Alt', 'Meta', 'CapsLock']) {
      expect(chordFromEvent(press(key, { shiftKey: true })), key).toBeNull()
    }
  })

  it('matches a stored binding regardless of case', () => {
    expect(sameChord('shift+alt+r', chordFromEvent(press('R', { altKey: true, shiftKey: true })))).toBe(true)
    expect(sameChord('Shift+R', chordFromEvent(press('r', { shiftKey: true })))).toBe(true)
    expect(sameChord('Alt+R', chordFromEvent(press('r', { shiftKey: true })))).toBe(false)
  })

  it('is labelled with the keys this keyboard has', () => {
    expect(keyLabel('Mod+K', false)).toBe('Ctrl+K')
    expect(keyLabel('Mod+Shift+Z', false)).toBe('Ctrl+Shift+Z')
    expect(keyLabel('Shift+Enter', false)).toBe('Shift+Enter')
    expect(keyLabel('Mod+K', true)).toBe('⌘K')
    // A Mac writes its modifiers in its own order: ⌥ ⇧ ⌘.
    expect(keyLabel('Mod+Shift+Z', true)).toBe('⇧⌘Z')
    expect(keyLabel('Mod+Alt+B', true)).toBe('⌥⌘B')
    expect(keyLabel('Shift+Enter', true)).toBe('⇧↵')
    expect(keyLabel('Backspace', true)).toBe('⌫')
  })
})

/*
 * Everything a service is made of has to survive being written to disk and
 * read back. Two fields did not, and neither failure was visible until the
 * next launch: an order of service came back with no idea which part was the
 * sermon, and the four screens came back all showing the same thing.
 */
describe('reading a service back off disk', () => {
  it('keeps what the app should be doing in each segment', () => {
    const saved = coerceSchedule({
      id: 'sched',
      name: '1st Service',
      sessions: [
        { id: 'a', name: 'Praise & Worship', duration: 1200, kind: 'praise', start: '08:00' },
        { id: 'b', name: 'The WORD', duration: 1800, kind: 'word' }
      ]
    })

    expect(saved?.sessions.map((s) => s.kind)).toEqual(['praise', 'word'])
    expect(saved?.sessions[0].start).toBe('08:00')
  })

  it('leaves a schedule written before segments existed alone', () => {
    const old = coerceSchedule({ id: 's', name: 'Old', sessions: [{ id: 'a', name: 'Item', duration: 300 }] })
    // Undefined, not guessed at: reading a name is the importer's job.
    expect(old?.sessions[0].kind).toBeUndefined()
  })

  it('refuses a segment kind it does not know', () => {
    const odd = coerceSchedule({ id: 's', name: 'S', sessions: [{ id: 'a', name: 'X', duration: 60, kind: 'brunch' }] })
    expect(odd?.sessions[0].kind).toBeUndefined()
  })

  it('keeps where a theme puts the words', () => {
    const theme = coerceTheme({
      id: 'theme-livestream',
      name: 'Livestream',
      textRect: { x: 120, y: 726, w: 1680, h: 250 }
    })
    // Without this the lower third comes back centred, and the livestream,
    // the audience screen and the stage all show the same thing.
    expect(theme?.textRect).toEqual({ x: 120, y: 726, w: 1680, h: 250 })
  })

  it('leaves a theme that says nothing about placement saying nothing', () => {
    expect(coerceTheme({ id: 't', name: 'Plain' })?.textRect).toBeUndefined()
  })
})

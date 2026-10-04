import { describe, expect, it } from 'vitest'
import { chordToAccelerator } from '../../src/shared/accelerator'

describe('chordToAccelerator', () => {
  it('spells the default bindings as the menu always had them', () => {
    expect(chordToAccelerator('Mod+K')).toBe('CmdOrCtrl+K')
    expect(chordToAccelerator('Mod+,')).toBe('CmdOrCtrl+,')
  })

  it('keeps the modifiers in the order given and upper-cases a letter', () => {
    expect(chordToAccelerator('Mod+Shift+Alt+f')).toBe('CmdOrCtrl+Shift+Alt+F')
    expect(chordToAccelerator('Alt+7')).toBe('Alt+7')
  })

  it('names the keys that have names', () => {
    expect(chordToAccelerator('Mod+Enter')).toBe('CmdOrCtrl+Return')
    expect(chordToAccelerator('Mod+ArrowUp')).toBe('CmdOrCtrl+Up')
    expect(chordToAccelerator('Mod+Escape')).toBe('CmdOrCtrl+Esc')
    expect(chordToAccelerator('Mod++')).toBe('CmdOrCtrl+Plus')
    expect(chordToAccelerator('Mod+PageDown')).toBe('CmdOrCtrl+PageDown')
    expect(chordToAccelerator('Mod+Space')).toBe('CmdOrCtrl+Space')
  })

  it('takes a function key alone', () => {
    expect(chordToAccelerator('F5')).toBe('F5')
    expect(chordToAccelerator('Shift+F12')).toBe('Shift+F12')
    expect(chordToAccelerator('F25')).toBeNull()
  })

  it('has no shortcut for a key that is typing', () => {
    expect(chordToAccelerator('K')).toBeNull()
    expect(chordToAccelerator('Shift+K')).toBeNull()
    expect(chordToAccelerator('Space')).toBeNull()
    expect(chordToAccelerator('Shift+Space')).toBeNull()
  })

  it('has no shortcut for what it cannot spell, rather than one the menu would refuse', () => {
    expect(chordToAccelerator('')).toBeNull()
    expect(chordToAccelerator(null)).toBeNull()
    expect(chordToAccelerator('Mod+')).toBeNull()
    expect(chordToAccelerator('Mod+Mod+K')).toBeNull()
    expect(chordToAccelerator('Mod+Dead')).toBeNull()
    expect(chordToAccelerator('Mod+é')).toBeNull()
    expect(chordToAccelerator('Mod+?')).toBeNull()
  })
})

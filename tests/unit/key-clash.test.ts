import { describe, expect, it } from 'vitest'
import { DEFAULT_HOTKEYS, SONG_GROUPS } from '../../src/shared/defaults'
import {
  FIXED_CHORDS,
  hotkeyClash,
  isTypingChord,
  normaliseChord,
  sectionKeyClash,
  type KeyBindings,
  type KeyPlatform
} from '../../src/shared/keyClash'

const groups = SONG_GROUPS.map(([name, , key]) => ({ name, key, enabled: key !== 'Off' }))
const bindings = (over: Partial<KeyBindings> = {}): KeyBindings => ({ hotkeys: DEFAULT_HOTKEYS, songs: { groups }, ...over })
const PLATFORMS: KeyPlatform[] = ['win32', 'darwin', 'linux']

describe('the keys shipped with the app', () => {
  it('put the clears on ProPresenter’s function keys, and Edit slide on its Ctrl+E', () => {
    const keys = Object.fromEntries(Object.entries(DEFAULT_HOTKEYS).map(([id, b]) => [id, b.key]))
    expect(keys).toMatchObject({ clearOutput: 'F1', clearSlideLayer: 'F2', clearMediaLayer: 'F3', clearPropsLayer: 'F4', clearAudioLayer: 'F5', clearMessagesLayer: 'F6' })
    for (const platform of PLATFORMS) expect(hotkeyClash('blackout', 'Mod+E', bindings(), platform), platform).toEqual({ kind: 'fixed', use: 'Edit slide' })
  })

  it('do not clash with one another, the menus or the song sections', () => {
    for (const platform of PLATFORMS) {
      for (const [id, b] of Object.entries(DEFAULT_HOTKEYS)) {
        if (!b.key) continue
        expect(hotkeyClash(id, b.key, bindings(), platform), `${id} on ${platform}`).toBeNull()
      }
      groups.forEach((g, i) => {
        if (g.key === 'Off') return
        expect(sectionKeyClash(i, g.key, bindings()), g.name).toBeNull()
      })
    }
  })

  it('are listed once each on a computer', () => {
    // Two entries of one chord on one platform would hide the second use.
    for (const platform of PLATFORMS) {
      const seen = FIXED_CHORDS.filter((f) => !f.platforms || f.platforms.includes(platform)).map((f) => f.chord.toLowerCase())
      expect(new Set(seen).size, platform).toBe(seen.length)
    }
  })
})

describe('hotkeyClash', () => {
  it('finds another shortcut that is on, and not one that is off', () => {
    expect(hotkeyClash('blackout', 'F1', bindings(), 'win32')).toEqual({ kind: 'hotkey', id: 'clearOutput' })
    expect(hotkeyClash('blackout', 'f1', bindings(), 'win32')).toEqual({ kind: 'hotkey', id: 'clearOutput' })
    const off = { ...DEFAULT_HOTKEYS, clearOutput: { ...DEFAULT_HOTKEYS.clearOutput, enabled: false } }
    expect(hotkeyClash('blackout', 'F1', bindings({ hotkeys: off }), 'win32')).toBeNull()
  })

  it('finds the menu commands', () => {
    expect(hotkeyClash('blackout', 'Mod+N', bindings(), 'win32')).toEqual({ kind: 'fixed', use: 'New Presentation' })
    expect(hotkeyClash('blackout', 'Mod+Shift+E', bindings(), 'linux')).toEqual({ kind: 'fixed', use: 'Export' })
    expect(hotkeyClash('blackout', 'Mod+Enter', bindings(), 'darwin')).toEqual({ kind: 'fixed', use: 'Audience On' })
  })

  it('knows which menu keys belong to which computer', () => {
    expect(hotkeyClash('blackout', 'Mod+Y', bindings(), 'win32')).toEqual({ kind: 'fixed', use: 'Redo' })
    expect(hotkeyClash('blackout', 'Mod+Y', bindings(), 'darwin')).toBeNull()
    expect(hotkeyClash('blackout', 'Mod+Shift+Z', bindings(), 'darwin')).toEqual({ kind: 'fixed', use: 'Redo' })
    expect(hotkeyClash('blackout', 'Mod+Shift+Z', bindings(), 'win32')).toBeNull()
    expect(hotkeyClash('blackout', 'F11', bindings(), 'linux')).toEqual({ kind: 'fixed', use: 'Toggle Full Screen' })
    expect(hotkeyClash('blackout', 'F11', bindings(), 'darwin')).toBeNull()
  })

  it('finds the title bar menus, which the Mac does not have', () => {
    expect(hotkeyClash('blackout', 'Alt+F', bindings(), 'win32')).toEqual({ kind: 'fixed', use: 'the File menu' })
    expect(hotkeyClash('blackout', 'Alt+H', bindings(), 'linux')).toEqual({ kind: 'fixed', use: 'the Help menu' })
    expect(hotkeyClash('blackout', 'Alt+F', bindings(), 'darwin')).toBeNull()
  })

  it('finds the window’s own keys, except for the shortcut they are', () => {
    expect(hotkeyClash('blackout', '?', bindings(), 'win32')).toEqual({ kind: 'fixed', use: 'the shortcut sheet' })
    expect(hotkeyClash('blackout', 'Shift+?', bindings(), 'win32')).toEqual({ kind: 'fixed', use: 'the shortcut sheet' })
    expect(hotkeyClash('blackout', 'ArrowRight', bindings(), 'win32')).toEqual({ kind: 'fixed', use: 'Next slide' })
    expect(hotkeyClash('nextSlide', 'ArrowRight', bindings(), 'win32')).toBeNull()
    expect(hotkeyClash('nextSlide', 'ArrowLeft', bindings(), 'win32')).toEqual({ kind: 'fixed', use: 'Previous slide' })
    expect(hotkeyClash('prevSlide', 'PageUp', bindings(), 'win32')).toBeNull()
    expect(hotkeyClash('blackout', 'Escape', bindings(), 'win32')).toEqual({ kind: 'fixed', use: 'closing a window' })
    expect(hotkeyClash('blackout', 'Shift+Enter', bindings(), 'win32')).toEqual({ kind: 'fixed', use: 'Go live' })
  })

  it('finds a song section’s key, and only while the section has it on', () => {
    expect(hotkeyClash('blackout', 'C', bindings(), 'win32')).toEqual({ kind: 'section', name: 'Chorus' })
    expect(hotkeyClash('blackout', 'c', bindings(), 'win32')).toEqual({ kind: 'section', name: 'Chorus' })
    // The section keys also answer to Shift, but a shortcut there leaves the section its bare key: Shift+C is free
    // now the clears are on the function keys, and a shortcut on it comes first.
    expect(hotkeyClash('blackout', 'Shift+C', bindings(), 'win32')).toBeNull()
    const lettered = { ...DEFAULT_HOTKEYS, clearSlideLayer: { key: 'Shift+C', enabled: true } }
    expect(hotkeyClash('blackout', 'Shift+C', bindings({ hotkeys: lettered }), 'win32')).toEqual({ kind: 'hotkey', id: 'clearSlideLayer' })
    expect(hotkeyClash('blackout', 'Shift+J', bindings(), 'win32')).toBeNull()
    const off = groups.map((g) => (g.name === 'Chorus' ? { ...g, enabled: false } : g))
    expect(hotkeyClash('blackout', 'C', bindings({ songs: { groups: off } }), 'win32')).toBeNull()
  })

  it('never counts the voice setting, which has no key', () => {
    const hotkeys = { ...DEFAULT_HOTKEYS, voiceSlideControl: { key: 'J', enabled: true } }
    expect(hotkeyClash('blackout', 'J', bindings({ hotkeys }), 'win32')).toBeNull()
  })

  it('has nothing to say about an empty key', () => {
    expect(hotkeyClash('blackout', '', bindings(), 'win32')).toBeNull()
  })
})

describe('sectionKeyClash', () => {
  const at = (name: string): number => groups.findIndex((g) => g.name === name)

  it('finds a hotkey on the bare key', () => {
    expect(sectionKeyClash(at('Chorus 1'), 'A', bindings())).toEqual({ kind: 'hotkey', id: 'toggleAutoTrigger' })
    expect(sectionKeyClash(at('Chorus 1'), 'a', bindings())).toEqual({ kind: 'hotkey', id: 'toggleAutoTrigger' })
  })

  it('finds another section, but not the section itself', () => {
    expect(sectionKeyClash(at('Chorus 1'), 'C', bindings())).toEqual({ kind: 'section', name: 'Chorus' })
    expect(sectionKeyClash(at('Chorus'), 'C', bindings())).toBeNull()
  })

  it('finds the shortcut sheet’s key', () => {
    expect(sectionKeyClash(at('Vamp'), '?', bindings())).toEqual({ kind: 'fixed', use: 'the shortcut sheet' })
    expect(sectionKeyClash(at('Vamp'), 'Z', bindings())).toBeNull()
  })

  it('finds Next slide on the space bar, which a hotkey calls Space', () => {
    expect(sectionKeyClash(at('Vamp'), ' ', bindings())).toEqual({ kind: 'hotkey', id: 'nextSlide' })
    const moved = { ...DEFAULT_HOTKEYS, nextSlide: { ...DEFAULT_HOTKEYS.nextSlide, key: 'N' } }
    expect(sectionKeyClash(at('Vamp'), ' ', bindings({ hotkeys: moved }))).toBeNull()
  })

  it('does not count a hotkey that is off', () => {
    const off = { ...DEFAULT_HOTKEYS, toggleAutoTrigger: { ...DEFAULT_HOTKEYS.toggleAutoTrigger, enabled: false } }
    expect(sectionKeyClash(at('Chorus 1'), 'A', bindings({ hotkeys: off }))).toBeNull()
  })
})

describe('isTypingChord', () => {
  it('is a key the operator would also type', () => {
    for (const chord of ['K', 'Shift+K', 'Space', 'Shift+Space', 'ArrowUp', '7', ',']) expect(isTypingChord(chord), chord).toBe(true)
  })

  it('is not one with Ctrl or Alt held, or a function key', () => {
    for (const chord of ['Mod+K', 'Mod+Shift+K', 'Alt+K', 'Mod+,', 'F5', 'Shift+F9', 'Mod++']) expect(isTypingChord(chord), chord).toBe(false)
  })
})

describe('normaliseChord', () => {
  it('spells a chord as the recorder does', () => {
    expect(normaliseChord('Ctrl+K')).toBe('Mod+K')
    expect(normaliseChord('Cmd+K')).toBe('Mod+K')
    expect(normaliseChord('Alt+Shift+Ctrl+j')).toBe('Mod+Shift+Alt+J')
    expect(normaliseChord('Shift+B')).toBe('Shift+B')
    expect(normaliseChord('Space')).toBe('Space')
    expect(normaliseChord('Ctrl++')).toBe('Mod++')
    expect(normaliseChord('f5')).toBe('F5')
  })
})

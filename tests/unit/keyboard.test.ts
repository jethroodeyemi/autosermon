/**
 * Keys on keyboards that are not Latin (renderer lib/keyboard.ts): a shortcut
 * is the key's Latin letter, and what is typed stays what was typed.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'

const heard: Array<(e: KeyboardEvent) => void> = []
vi.stubGlobal('window', { addEventListener: (_type: string, fn: (e: KeyboardEvent) => void) => heard.push(fn) })
const { latinKey } = await import('../../src/renderer/src/lib/keyboard')
const { chordFromEvent } = await import('../../src/renderer/src/lib/chord')

afterEach(() => vi.restoreAllMocks())

/** The key as everything after the first listener hears it, or null where it hears nothing. */
const press = (e: Partial<KeyboardEvent>, tag = 'DIV'): KeyboardEvent | null => {
  let stopped = false
  const event = { ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, isComposing: false, keyCode: 65, code: '', target: { tagName: tag }, stopImmediatePropagation: () => (stopped = true), ...e } as unknown as KeyboardEvent
  for (const fn of heard) fn(event)
  return stopped ? null : event
}

describe('a key of another alphabet', () => {
  it('is its Latin letter, in the same case', () => {
    expect(latinKey({ key: 'л', code: 'KeyK' })).toBe('k')
    expect(latinKey({ key: 'Л', code: 'KeyK' })).toBe('K')
    expect(latinKey({ key: 'б', code: 'Comma' })).toBe(',')
    expect(latinKey({ key: 'χ', code: 'KeyX' })).toBe('x')
    expect(latinKey({ key: 'ㅏ', code: 'KeyK' })).toBe('k')
  })

  it('is left as it is where it is Latin, or no letter', () => {
    // A French A is on the key marked Q elsewhere, and is still an A.
    for (const [key, code] of [['a', 'KeyQ'], ['é', 'Digit2'], ['ñ', 'Semicolon'], ['ł', 'KeyL'], ['1', 'Digit1'], ['?', 'Digit7'], ['Enter', 'Enter'], ['Dead', 'BracketLeft']]) expect(latinKey({ key: key!, code: code! }), key).toBeNull()
  })

  it('makes the shortcuts work', () => {
    expect(chordFromEvent(press({ key: 'л', code: 'KeyK', ctrlKey: true })!)).toBe('Mod+K')
    expect(chordFromEvent(press({ key: 'б', code: 'Comma', ctrlKey: true })!)).toBe('Mod+,')
    expect(chordFromEvent(press({ key: 'Е', code: 'KeyT', shiftKey: true })!)).toBe('Shift+T')
    expect(chordFromEvent(press({ key: 'ф', code: 'KeyA' })!)).toBe('A')
    // Ctrl works from inside a box too.
    expect(chordFromEvent(press({ key: 'л', code: 'KeyK', ctrlKey: true }, 'INPUT')!)).toBe('Mod+K')
  })

  it('stays what was typed in a box, and for a menu’s own letter', () => {
    expect(press({ key: 'л', code: 'KeyK' }, 'INPUT')!.key).toBe('л')
    expect(press({ key: 'л', code: 'KeyK' }, 'TEXTAREA')!.key).toBe('л')
    expect(press({ key: 'ф', code: 'KeyA', altKey: true })!.key).toBe('ф')
  })
})

describe('a word being composed', () => {
  it('keeps its keys to itself', () => {
    expect(press({ key: 'Enter', code: 'Enter', isComposing: true }, 'INPUT')).toBeNull()
    expect(press({ key: 'Process', code: 'Enter', keyCode: 229 }, 'INPUT')).toBeNull()
    expect(press({ key: 'Escape', code: 'Escape', isComposing: true }, 'INPUT')).toBeNull()
    // And the Enter after it is an Enter.
    expect(press({ key: 'Enter', code: 'Enter', keyCode: 13 }, 'INPUT')!.key).toBe('Enter')
  })
})

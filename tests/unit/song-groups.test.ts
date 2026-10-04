import { describe, expect, it } from 'vitest'
import { SONG_GROUPS } from '../../src/shared/defaults'
import { normaliseHex } from '../../src/shared/hexColor'
import { coerceSongGroups } from '../../src/shared/songGroups'

describe('normaliseHex', () => {
  it('takes #rrggbb, rrggbb and the short forms, and returns #rrggbb in lower case', () => {
    expect(normaliseHex('#3B82F6')).toBe('#3b82f6')
    expect(normaliseHex('3b82f6')).toBe('#3b82f6')
    expect(normaliseHex(' #38f ')).toBe('#3388ff')
    expect(normaliseHex('abc')).toBe('#aabbcc')
  })

  it('refuses text that is not a colour', () => {
    for (const bad of ['', '#', '#3b', '#3b82', '#3b82f', '#3b82f6aa', 'red', 'red;', '#ggg', 12, null, undefined]) {
      expect(normaliseHex(bad), String(bad)).toBeNull()
    }
  })
})

describe('coerceSongGroups', () => {
  const group = (over: Record<string, unknown>): unknown => ({ name: 'Chorus', color: '#e0407a', key: 'C', enabled: true, ...over })

  it('leaves a good list as it is', () => {
    const list = SONG_GROUPS.map(([name, color, key]) => ({ name, color, key, enabled: key !== 'Off' }))
    expect(coerceSongGroups(list)).toEqual(list)
  })

  it('gives back the defaults when there is no list', () => {
    expect(coerceSongGroups('x')).toHaveLength(SONG_GROUPS.length)
    expect(coerceSongGroups(undefined)).toHaveLength(SONG_GROUPS.length)
  })

  it('writes a colour as #rrggbb, or falls back to the group’s own', () => {
    expect(coerceSongGroups([group({ color: 'E0407A' })])[0].color).toBe('#e0407a')
    expect(coerceSongGroups([group({ color: '#3b8' })])[0].color).toBe('#33bb88')
    expect(coerceSongGroups([group({ color: 'red;' })])[0].color).toBe('#e0407a')
    expect(coerceSongGroups([group({ name: 'Ad lib', color: 5 })])[0].color).toBe('#8e8e93')
  })

  it('keeps a key off when it is off, and a missing key means off', () => {
    expect(coerceSongGroups([group({ key: 'Off', enabled: true })])[0]).toMatchObject({ key: 'Off', enabled: false })
    expect(coerceSongGroups([group({ key: 7 })])[0]).toMatchObject({ key: 'Off', enabled: false })
    expect(coerceSongGroups([group({ enabled: 'yes' })])[0].enabled).toBe(false)
  })

  it('drops what is not a group, and lists a name once', () => {
    const out = coerceSongGroups([group({}), null, 'x', group({ name: '' }), group({ name: 'chorus', key: 'X' }), group({ name: 'Bridge', key: 'B' })])
    expect(out.map((g) => g.name)).toEqual(['Chorus', 'Bridge'])
  })
})

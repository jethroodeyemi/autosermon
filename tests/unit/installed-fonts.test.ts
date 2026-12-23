/**
 * The font list every text box is set from (22 Dec): each font installed on
 * the computer, not a fixed dozen, and a name written so that CSS takes it.
 */
import { describe, expect, it } from 'vitest'
import { BUNDLED_FONTS, fontCss, fontNames } from '@shared/fonts'
import { fontOptions } from '@/lib/fonts'

const face = (family: string, fullName = family): { family: string; fullName: string } => ({ family, fullName })

describe('a font written as CSS', () => {
  it('is quoted, so a name with a number or a dot in it is still valid', () => {
    expect(fontCss('Bauhaus 93')).toBe('"Bauhaus 93", Geist, sans-serif')
    expect(fontCss('Modern No. 20')).toBe('"Modern No. 20", Geist, sans-serif')
    expect(fontCss('Inter')).toBe('"Inter", Geist, sans-serif')
  })

  it('keeps the monospace fallback of Geist Mono', () => {
    expect(fontCss('Geist Mono')).toBe('"Geist Mono", monospace')
  })

  it('quotes each name of a list an older file holds, and leaves the generic ones bare', () => {
    expect(fontCss("'Playfair Display', Georgia, serif")).toBe('"Playfair Display", "Georgia", serif, Geist, sans-serif')
  })

  it('cannot be ended early by a quote or a backslash in the name', () => {
    expect(fontCss('A"b\\c')).toBe('"Abc", Geist, sans-serif')
    expect(fontCss('')).toBe('Geist, sans-serif')
  })
})

describe('the names a computer offers', () => {
  const arial = [face('Arial', 'Arial'), face('Arial', 'Arial Bold'), face('Arial', 'Arial Black'), face('Arial', 'Arial Narrow'), face('Arial', 'Arial Narrow Bold Italic')]

  it('has each family once, in order', () => {
    expect(fontNames([face('Verdana'), face('Calibri'), face('Calibri', 'Calibri Bold'), face('algerian', 'Algerian')], false)).toEqual(['algerian', 'Calibri', 'Verdana'])
  })

  it('has the weights and widths other apps list by themselves on Windows, where CSS takes them by that name', () => {
    expect(fontNames(arial, true)).toEqual(['Arial', 'Arial Black', 'Arial Narrow'])
    expect(fontNames(arial, false)).toEqual(['Arial'])
  })

  it('leaves out the names CSS would not find: two styles at once, or a style said twice', () => {
    const faces = [
      face('Bahnschrift', 'Bahnschrift Bold Condensed'),
      face('Segoe UI', 'Segoe UI Semilight'),
      face('Open Sans Condensed', 'Open Sans Condensed Condensed')
    ]
    expect(fontNames(faces, true)).toEqual(['Bahnschrift', 'Open Sans Condensed', 'Segoe UI'])
  })

  it('leaves out icon fonts with no letters and the ones the system keeps for itself', () => {
    expect(fontNames([face('Marlett'), face('Segoe MDL2 Assets'), face('.SF NS'), face('@SimSun'), face('Wingdings')], true)).toEqual(['Wingdings'])
  })
})

describe('the font list', () => {
  it('has AutoSermon’s own fonts first, then the computer’s, each once', () => {
    const list = fontOptions(['Anton', 'Arial', 'Zapfino'], 'Arial')
    expect(list.map((o) => o.value)).toEqual([...BUNDLED_FONTS, 'Arial', 'Zapfino'])
    expect(list.find((o) => o.value === 'Zapfino')?.group).toBe('On this computer')
    expect(list[0]).toMatchObject({ value: 'Geist', label: 'Geist (default)', group: 'Included' })
  })

  it('keeps a chosen font this computer lacks, and says it is not installed', () => {
    const lacking = fontOptions(['Arial'], 'Gotham', () => false)
    expect(lacking[0]).toEqual({ value: 'Gotham', label: 'Gotham (not installed)' })
    const answered = fontOptions(['Arial'], 'Helvetica', () => true)
    expect(answered[0]).toEqual({ value: 'Helvetica', label: 'Helvetica' })
  })

  it('finds a font whatever case a file wrote it in', () => {
    const list = fontOptions(['Georgia'], 'georgia', () => false)
    expect(list.find((o) => o.value === 'georgia')).toMatchObject({ label: 'Georgia', group: 'On this computer' })
    expect(list.some((o) => o.label.includes('not installed'))).toBe(false)
  })

  it('offers the common fonts until the computer has said what it has', () => {
    expect(fontOptions(null, 'Geist').map((o) => o.value)).toContain('Georgia')
  })
})

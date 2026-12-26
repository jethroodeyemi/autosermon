import { afterEach, describe, expect, it } from 'vitest'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { starterLibrary } from '../../src/main/services/library'
import { builtInThemes } from '../../src/shared/defaults'
import { setLanguage, type Messages } from '../../src/shared/i18n'
import { builtInScriptureThemes } from '../../src/shared/scripture-themes'
import { inOtherWords, renamed, settingsInOtherWords, starterNames } from '../../src/shared/starter-words'
import type { Schedule, Settings } from '../../src/shared/types'

const es: Messages = JSON.parse(readFileSync('resources/locales/es.json', 'utf8'))
const inSpanish = <T>(make: () => T): T => {
  setLanguage('es', es)
  try {
    return make()
  } finally {
    setLanguage('en', {})
  }
}
afterEach(() => setLanguage('en', {}))

describe('what the app wrote itself, in another language', () => {
  const themes = () => [...builtInThemes(), ...builtInScriptureThemes(0)]

  it('is in the new words, and nothing else about it changes', () => {
    const was = themes()
    const is = inSpanish(themes)
    const next = inOtherWords(was, was, is)
    expect(next.map((t) => t.name)).toEqual(is.map((t) => t.name))
    expect(next.map((t) => t.name)).not.toEqual(was.map((t) => t.name))
    expect(next.map((t) => t.id)).toEqual(was.map((t) => t.id))
    expect(inOtherWords(next, is, was)).toEqual(was)
  })

  it('leaves alone what the church changed, moved or made', () => {
    const was = themes()
    const is = inSpanish(themes)
    const mine = { ...was[0]!, id: 'mine' }
    const stored = [mine, { ...was[1]!, name: 'Ours' }, was[0]!]
    const next = inOtherWords(stored, was, is)
    expect(next[1]!.name).toBe('Ours')
    expect(next[2]!.name).toBe(is[0]!.name)
    // One of the church's own is not taken for the starter theme that was in its place.
    expect(next[0]).toBe(mine)
  })

  it('gives lines with accents the room they need, and takes it back, unless the church set its own', () => {
    const lines = (list: ReturnType<typeof themes>): number => list.find((t) => t.id === 'theme-bold')!.textStyle.lineHeight
    const was = themes()
    const is = inSpanish(themes)
    expect(lines(is)).toBeGreaterThan(lines(was))
    expect(lines(inOtherWords(was, was, is))).toBe(lines(is))
    expect(lines(inOtherWords(is, is, was))).toBe(lines(was))
    const own = was.map((t) => (t.id === 'theme-bold' ? { ...t, textStyle: { ...t.textStyle, lineHeight: 1.5 } } : t))
    expect(lines(inOtherWords(own, was, is))).toBe(1.5)
  })

  it('is the same object when there is nothing to change', () => {
    const was = themes()
    const stored = [{ ...was[0]!, name: 'Ours' }]
    expect(inOtherWords(stored, was, was)).toBe(stored)
  })
})

describe('the names the app gives a screen, a look and an input', () => {
  const was = starterNames()
  const is = inSpanish(starterNames)

  it('keep their number', () => {
    expect(renamed('Main screen', was, is)).toBe(es['Main screen'])
    expect(renamed('Camera 2', was, is)).toBe((es['Camera {n}'] as string).replace('{n}', '2'))
    expect(renamed('Camera two', was, is)).toBe('Camera two')
    expect(renamed('Balcony', was, is)).toBe('Balcony')
    for (const name of was.map((n) => n.replace(/\{\w+\}/, '3'))) expect(renamed(renamed(name, was, is), is, was)).toBe(name)
  })

  it('are saved only where one of them is there', () => {
    const settings = (outputs: string[], video: string[]): Settings =>
      ({ display: { outputs: outputs.map((name) => ({ id: name, name })), looks: [] }, inputs: { video: video.map((name) => ({ id: name, name })), audio: [] } }) as unknown as Settings
    expect(settingsInOtherWords(settings(['Balcony'], ['Pulpit']), was, is)).toBeNull()
    expect(settingsInOtherWords(settings(['Main screen', 'Balcony'], ['Pulpit']), was, is)).toEqual({
      display: { outputs: [{ id: 'Main screen', name: es['Main screen'] }, { id: 'Balcony', name: 'Balcony' }] }
    })
  })
})

describe('the schedule the timer has loaded', () => {
  it('follows the library into the new words, and keeps what the church named', async () => {
    const root = mkdtempSync(join(tmpdir(), 'starter-words-'))
    const { startTimers } = await import('./timer-rig')
    const made = (): Schedule[] => starterLibrary().schedules
    const was = made()
    const is = inSpanish(made)
    const rig = await startTimers(root)
    try {
      const mine = { ...was[0]!, sessions: was[0]!.sessions.map((s, i) => (i === 1 ? { ...s, name: 'Choir' } : s)) }
      const name = (): string | null => rig.state().currentSessionName
      await rig.call('timer:setSchedule', mine)
      await rig.call('timer:startSession', mine.sessions[0]!.id)
      expect(name()).toBe(was[0]!.sessions[0]!.name)
      rig.ctx.services.timer!.putInOtherWords!(was, is)
      expect(rig.state().currentSessionId, 'the session running goes on').toBe(mine.sessions[0]!.id)
      expect(name()).toBe(is[0]!.sessions[0]!.name)
      await rig.call('timer:startSession', mine.sessions[1]!.id)
      expect(name()).toBe('Choir')
      await rig.call('timer:startSession', mine.sessions[2]!.id)
      expect(name()).toBe(is[0]!.sessions[2]!.name)
    } finally {
      await rig.close()
      rmSync(root, { recursive: true, force: true })
    }
  })
})

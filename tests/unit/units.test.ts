/** Decimals and units as the app's language writes them, and a decimal comma typed by hand. */
import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it } from 'vitest'
import { bytes } from '../../src/renderer/src/lib/format'
import { draftValue, settledValue, shownValue } from '../../src/renderer/src/overlays/editor/numberDraft'
import { goToNextLabel } from '../../src/shared/go-to-next'
import { setLanguage, type Messages } from '../../src/shared/i18n'
import { fixed, inMbps, inSeconds } from '../../src/shared/units'

const speak = (code: string): void => setLanguage(code, JSON.parse(readFileSync(`resources/locales/${code}.json`, 'utf8')) as Messages)
afterEach(() => setLanguage('en', {}))

describe('decimals and units', () => {
  it('are as they were in English', () => {
    expect([fixed(1.25, 1), fixed(3, 2), bytes(2048), inSeconds(fixed(0.6, 1)), inMbps(6000), goToNextLabel(2.5)]).toEqual([(1.25).toFixed(1), '3.00', '2.0 KB', '0.6 s', '6.0 Mb/s', '2.5 s'])
  })

  it('follow the language', () => {
    speak('fr')
    expect([bytes(2_400_000), inSeconds(fixed(0.6, 1)), inMbps(6000), goToNextLabel(2.5)]).toEqual(['2,3 Mo', '0,6 s', '6,0 Mbit/s', '2,5 s'])
    speak('ru')
    expect([bytes(2_400_000), inSeconds(fixed(0.6, 1)), inMbps(6000)]).toEqual(['2,3 МБ', '0,6 с', '6,0 Мбит/с'])
    speak('ja')
    expect([bytes(2_400_000), inSeconds(fixed(0.6, 1))]).toEqual(['2.3 MB', '0.6秒'])
    speak('sw')
    expect(inSeconds(fixed(0.6, 1))).toBe('sek 0.6')
  })
})

describe('a number typed by hand', () => {
  it('takes a decimal comma where the language writes one, and a point everywhere', () => {
    for (const code of ['es', 'pt', 'fr', 'de', 'it', 'nl', 'pl', 'ro', 'ru', 'vi', 'id']) {
      speak(code)
      expect([draftValue('0,6'), settledValue('0,6'), draftValue('0.6'), settledValue('-1,25'), draftValue('1,')], code).toEqual([0.6, 0.6, 0.6, -1.25, 1])
      expect([shownValue(0.6, 2), shownValue(1920, 0)], code).toEqual(['0,6', '1920'])
    }
  })

  it('is not one with a comma in English, Chinese, Japanese or Korean', () => {
    for (const code of ['en', 'zh', 'ja', 'ko']) {
      if (code !== 'en') speak(code)
      expect([draftValue('0,6'), settledValue('0,6'), shownValue(0.6, 2)], code).toEqual([null, null, '0.6'])
    }
  })
})

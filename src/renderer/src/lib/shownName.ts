import { tr, trx } from '@shared/i18n'

/** Names the app gives and then looks for in English: song groups, the first folders, a theme's text boxes. */
const BUILT_IN: Record<string, string> = {
  Verse: trx('song', 'Verse'),
  'Pre-Chorus': tr('Pre-Chorus'),
  Chorus: tr('Chorus'),
  Bridge: tr('Bridge'),
  Tag: tr('Tag'),
  Intro: tr('Intro'),
  Ending: tr('Ending'),
  Outro: tr('Outro'),
  Interlude: tr('Interlude'),
  Vamp: tr('Vamp'),
  Refrain: tr('Refrain'),
  Blank: tr('Blank'),
  Songs: tr('Songs'),
  Presentations: tr('Presentations'),
  Scripture: tr('Scripture'),
  'Service assets': tr('Service assets'),
  Text: tr('Text'),
  Title: tr('Title'),
  Subtitle: tr('Subtitle'),
  Reference: tr('Reference')
}

/** A stored name as it is shown: 'Verse 2' keeps its number. A name of the church's own is itself. */
export const shownName = (name: string): string => {
  const [, word, rest] = /^(.*?)( \d+\w?)?$/s.exec(name) ?? []
  return word !== undefined && Object.hasOwn(BUILT_IN, word) ? BUILT_IN[word] + (rest ?? '') : name
}

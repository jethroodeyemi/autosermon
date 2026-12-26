import { tr, trx } from '@shared/i18n'

/** Names the app gives and then looks for in English: song groups, the first folders, a theme's text boxes. */
const BUILT_IN: Record<string, string> = {
  get Verse() { return trx('song', 'Verse') },
  get 'Pre-Chorus'() { return tr('Pre-Chorus') },
  get Chorus() { return tr('Chorus') },
  get Bridge() { return tr('Bridge') },
  get Tag() { return tr('Tag') },
  get Intro() { return tr('Intro') },
  get Ending() { return tr('Ending') },
  get Outro() { return tr('Outro') },
  get Interlude() { return tr('Interlude') },
  get Vamp() { return tr('Vamp') },
  get Refrain() { return tr('Refrain') },
  get Blank() { return tr('Blank') },
  get Songs() { return tr('Songs') },
  get Presentations() { return tr('Presentations') },
  get Scripture() { return tr('Scripture') },
  get 'Service assets'() { return tr('Service assets') },
  get Text() { return tr('Text') },
  get Title() { return tr('Title') },
  get Subtitle() { return tr('Subtitle') },
  get Reference() { return tr('Reference') }
}

/** A stored name as it is shown: 'Verse 2' keeps its number. A name of the church's own is itself. */
export const shownName = (name: string): string => {
  const [, word, rest] = /^(.*?)( \d+\w?)?$/s.exec(name) ?? []
  return word !== undefined && Object.hasOwn(BUILT_IN, word) ? BUILT_IN[word] + (rest ?? '') : name
}

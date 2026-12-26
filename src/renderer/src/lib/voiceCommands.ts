/**
 * The spoken commands behind Settings › Hotkeys › Screen commands, as
 * `transcription/voice.ts` matches them. Every one changes the screens, so
 * every one waits for that switch; the Hotkeys page and the shortcut sheet
 * both list them from here.
 */
import { tr } from '@shared/i18n'
import type { SpokenExamples } from '@shared/spoken-examples'

const quoted = (...said: string[]): string => said.map((text) => tr('“{text}”', { text })).join(' · ')

/** `said` is in the sermon's language (shared/spoken-examples.ts): it is what the app listens for. */
export const voiceCommands = (said: SpokenExamples): ReadonlyArray<readonly [label: string, said: string]> => [
  [tr('Verse navigation'), quoted(said.nextVerse, said.previousVerse, said.nextChapter)],
  [tr('Verse jumps'), quoted(said.goToVerse, said.jumpToVerse)],
  [tr('Slides'), quoted(said.nextSlide, said.previousSlide)],
  [tr('Screen'), quoted(said.clearScreen)]
]

/** Said aloud, a reference is found by verse detection and needs no switch. */
export const spokenReferences = (said: SpokenExamples): readonly [label: string, said: string] => [
  tr('Bible references'),
  quoted(said.reference, said.referenceInWords)
]

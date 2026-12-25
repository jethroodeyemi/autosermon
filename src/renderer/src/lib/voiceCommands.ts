/**
 * The spoken commands behind Settings › Hotkeys › Screen commands, as
 * `transcription/voice.ts` matches them. Every one changes the screens, so
 * every one waits for that switch; the Hotkeys page and the shortcut sheet
 * both list them from here.
 */
import { tr } from '@shared/i18n'

/* What is said stays as it is: voice.ts knows the commands in English only. */
export const VOICE_COMMANDS: ReadonlyArray<readonly [label: string, said: string]> = [
  [tr('Verse navigation'), '“next verse” · “previous verse” · “next chapter”'],
  [tr('Verse jumps'), '“go to verse 5” · “jump to verse 16”'],
  [tr('Slides'), '“next slide” · “previous slide”'],
  [tr('Screen'), '“clear screen”']
]

/** Said aloud, a reference is found by verse detection and needs no switch. */
export const SPOKEN_REFERENCES: readonly [label: string, said: string] = [
  tr('Bible references'),
  tr('“John 3:16” · “Romans chapter 8 verse 28”')
]

/**
 * The spoken commands behind Settings › Hotkeys › Screen commands, as
 * `transcription/voice.ts` matches them. Every one changes the screens, so
 * every one waits for that switch; the Hotkeys page and the shortcut sheet
 * both list them from here.
 */
export const VOICE_COMMANDS: ReadonlyArray<readonly [label: string, said: string]> = [
  ['Verse navigation', '“next verse” · “previous verse” · “next chapter”'],
  ['Verse jumps', '“go to verse 5” · “jump to verse 16”'],
  ['Slides', '“next slide” · “previous slide”'],
  ['Screen', '“clear screen” · “blackout”']
]

/** Said aloud, a reference is found by verse detection and needs no switch. */
export const SPOKEN_REFERENCES: readonly [label: string, said: string] = [
  'Bible references',
  '“John 3:16” · “Romans chapter 8 verse 28”'
]

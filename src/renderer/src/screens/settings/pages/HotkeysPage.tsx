/**
 * Hotkeys.
 *
 * Every binding in `settings.hotkeys` is listed, recordable and disable-able.
 * Recording captures the next chord, rejects a chord already in use, and writes
 * straight through to settings.
 */
import React, { useEffect, useState } from 'react'
import type { Settings } from '@shared/types'
import { DEFAULT_HOTKEYS } from '@shared/defaults'
import { useStore } from '@/store'
import { Button, Card, ConfirmDialog, Kbd, useToast } from '@/components/ui'
import { InfoRow, NoteRow, PageBusy, PageHead, Stack, SwitchRow, useSettings } from '../SettingsScreen'
import c from '../settings.module.css'
import { chordFromEvent, isMac } from '@/lib/chord'
import { SPOKEN_REFERENCES, VOICE_COMMANDS } from '@/lib/voiceCommands'

/** Stored in the hotkey map so it persists with everything else. */
const VOICE_KEY = 'voiceSlideControl'

/*
 * Named for what the operator sees. `toggleAutoTrigger` flips the Auto live
 * switch in the Detected panel, and `toggleStageTimer` starts or pauses the
 * countdown that is up (useHotkeys.ts: timer:start / timer:pause); it neither
 * stops a timer nor starts the next item, which is Stage go next.
 */
const LABELS: Record<string, { label: string; desc?: string }> = {
  toggleAutoTrigger: { label: 'Auto live on / off' },
  toggleTranscription: { label: 'Start / stop transcription' },
  toggleRecording: { label: 'Start / stop recording', desc: 'Video and audio together' },
  clearOutput: { label: 'Clear output' },
  clearSlideLayer: { label: 'Clear slide layer', desc: 'Leaves the background up' },
  clearMediaLayer: { label: 'Clear media layer', desc: 'Leaves the slide up' },
  clearPropsLayer: { label: 'Clear props' },
  clearMessagesLayer: { label: 'Clear messages' },
  stageGoNext: { label: 'Stage go next', desc: 'Start the next schedule item' },
  toggleStageTimer: { label: 'Start / pause stage timer' },
  quickTimer: { label: 'Quick timer' },
  quickImport: { label: 'Quick import', desc: 'Paste text to make slides' },
  slideSearch: { label: 'Slide search', desc: 'Search titles, artists and slide text' },
  openAssistant: { label: 'Open AI assistant' },
  nextSlide: { label: 'Next slide' },
  prevSlide: { label: 'Previous slide' },
  blackout: { label: 'Blackout' },
  openSettings: { label: 'Settings' }
}

const humanise = (id: string): string =>
  id.replace(/([A-Z])/g, ' $1').replace(/^./, (m) => m.toUpperCase())

/** "Mod+K" reads as "⌘ K" on macOS and "Ctrl + K" everywhere else. */
export const formatChord = (chord: string): string =>
  chord
    .split('+')
    .map((part) => (part === 'Mod' ? (isMac ? '⌘' : 'Ctrl') : part))
    .join(isMac ? ' ' : ' + ')


export const HotkeysPage: React.FC = () => {
  const settings = useSettings()
  const patchSettings = useStore((s) => s.patchSettings)
  const { push } = useToast()
  const [arming, setArming] = useState<string | null>(null)
  const [resetOpen, setResetOpen] = useState(false)

  const hotkeys = settings?.hotkeys ?? {}

  useEffect(() => {
    if (!arming) return
    const onKey = (e: KeyboardEvent): void => {
      e.preventDefault()
      e.stopPropagation()
      if (e.key === 'Escape') {
        setArming(null)
        return
      }
      const chord = chordFromEvent(e)
      if (!chord) return
      const clash = Object.entries(hotkeys).find(
        ([id, binding]) => id !== arming && id !== VOICE_KEY && binding.enabled && binding.key === chord
      )
      setArming(null)
      if (clash) {
        push('error', `${formatChord(chord)} is already used by ${LABELS[clash[0]]?.label ?? humanise(clash[0])}.`)
        return
      }
      const next: Settings['hotkeys'] = { ...hotkeys, [arming]: { ...hotkeys[arming], key: chord } }
      void patchSettings({ hotkeys: next })
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [arming, hotkeys, patchSettings, push])

  if (!settings) return <PageBusy />

  const ids = Object.keys(hotkeys).filter((id) => id !== VOICE_KEY)
  const voice = hotkeys[VOICE_KEY]?.enabled ?? false

  const setEnabled = (id: string, enabled: boolean): void => {
    void patchSettings({ hotkeys: { ...hotkeys, [id]: { ...hotkeys[id], enabled } } })
  }

  return (
    <>
      <PageHead
        id="hotkeys"
        actions={
          <Button onClick={() => setResetOpen(true)}>
            Reset to defaults
          </Button>
        }
      />
      <Stack>
        <Card title="Global">
          {ids.length === 0 ? (
            <NoteRow>No shortcuts are configured.</NoteRow>
          ) : (
            ids.map((id) => {
              const binding = hotkeys[id]
              const meta = LABELS[id] ?? { label: humanise(id) }
              return (
                <div key={id} className={c.listRow} style={{ minHeight: 52 }}>
                  <span className={c.listMain}>
                    <span style={{ fontWeight: 500 }}>{meta.label}</span>
                    {meta.desc ? <span className={c.listSub}>{meta.desc}</span> : null}
                  </span>
                  {arming === id ? (
                    <span className={`${c.keyCap} ${c.keyCapArmed}`}>Press keys…</span>
                  ) : (
                    <Kbd>{formatChord(binding.key)}</Kbd>
                  )}
                  <Button
                    size="sm"
                    variant={arming === id ? 'primary' : 'subtle'}
                    title={arming === id ? 'Press Esc to cancel' : 'Record a new shortcut'}
                    onClick={() => setArming(arming === id ? null : id)}
                  >
                    {arming === id ? 'Cancel' : 'Set'}
                  </Button>
                  <input
                    type="checkbox"
                    checked={binding.enabled}
                    title={`Enable ${meta.label}`}
                    aria-label={`Enable ${meta.label}`}
                    onChange={(e) => setEnabled(id, e.target.checked)}
                  />
                </div>
              )
            })
          )}
        </Card>

        {/*
          Every spoken command changes what is on the screens, so every one
          of them waits for this one switch (transcription/voice.ts). Only a
          reference said aloud works without it, and that is verse
          detection, not a command.
        */}
        <Card title="Voice commands" desc="Work while transcription is running">
          <InfoRow label={SPOKEN_REFERENCES[0]} value={SPOKEN_REFERENCES[1]} />
          <SwitchRow
            label="Screen commands"
            checked={voice}
            onChange={(enabled) =>
              void patchSettings({ hotkeys: { ...hotkeys, [VOICE_KEY]: { key: '', enabled } } })
            }
          />
          <div className={voice ? undefined : c.disabledBlock} aria-disabled={!voice}>
            {VOICE_COMMANDS.map(([label, value]) => (
              <InfoRow key={label} label={label} value={value} />
            ))}
          </div>
        </Card>
      </Stack>

      <ConfirmDialog
        open={resetOpen}
        title="Reset shortcuts"
        confirmLabel="Reset"
        message="All shortcuts go back to their defaults."
        onConfirm={() => {
          void patchSettings({ hotkeys: { ...DEFAULT_HOTKEYS, [VOICE_KEY]: { key: '', enabled: voice } } })
          push('success', 'Shortcuts reset.')
        }}
        onClose={() => setResetOpen(false)}
      />
    </>
  )
}

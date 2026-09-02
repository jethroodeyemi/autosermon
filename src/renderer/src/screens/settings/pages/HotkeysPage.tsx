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

/** Stored in the hotkey map so it persists with everything else. */
const VOICE_KEY = 'voiceSlideControl'

const LABELS: Record<string, { label: string; desc: string }> = {
  toggleAutoTrigger: { label: 'Toggle auto trigger', desc: 'Enable or disable auto trigger without changing tabs.' },
  toggleTranscription: { label: 'Start / stop transcription', desc: 'Start or stop transcription.' },
  toggleRecording: { label: 'Start / stop recording', desc: 'Start or stop video and audio recording together.' },
  clearOutput: { label: 'Clear / off live', desc: 'Clear the current live program output.' },
  stageGoNext: { label: 'Stage go next', desc: 'Start the next schedule item.' },
  toggleStageTimer: { label: 'Start / stop stage timer', desc: 'Stop the active timer, or start the next item.' },
  quickTimer: { label: 'Quick timer', desc: 'Open the quick timer entry box.' },
  quickImport: { label: 'Quick import', desc: 'Open the slides quick import text box.' },
  slideSearch: { label: 'Slide search', desc: 'Open quick search across titles, artists, and slide text.' },
  openAssistant: { label: 'Open AI assistant', desc: 'Open or close the global AI assistant.' },
  nextSlide: { label: 'Next slide', desc: 'Advance the program output to the next slide.' },
  prevSlide: { label: 'Previous slide', desc: 'Go back to the previous slide.' },
  blackout: { label: 'Blackout', desc: 'Cut the audience display to black.' },
  openSettings: { label: 'Settings', desc: 'Open the settings screen.' }
}

const isMac = typeof navigator !== 'undefined' && navigator.userAgent.includes('Mac')

const humanise = (id: string): string =>
  id.replace(/([A-Z])/g, ' $1').replace(/^./, (m) => m.toUpperCase())

/** "Mod+K" reads as "⌘ K" on macOS and "Ctrl + K" everywhere else. */
export const formatChord = (chord: string): string =>
  chord
    .split('+')
    .map((part) => (part === 'Mod' ? (isMac ? '⌘' : 'Ctrl') : part))
    .join(isMac ? ' ' : ' + ')

const chordFromEvent = (e: KeyboardEvent): string | null => {
  if (['Shift', 'Control', 'Alt', 'Meta', 'CapsLock'].includes(e.key)) return null
  const parts: string[] = []
  if (e.ctrlKey || e.metaKey) parts.push('Mod')
  if (e.altKey) parts.push('Alt')
  if (e.shiftKey) parts.push('Shift')
  const name = e.key === ' ' ? 'Space' : e.key.length === 1 ? e.key.toUpperCase() : e.key
  parts.push(name)
  return parts.join('+')
}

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
          <Button onClick={() => setResetOpen(true)} title="Restore the shipped shortcuts">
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
              const meta = LABELS[id] ?? { label: humanise(id), desc: 'Custom shortcut.' }
              return (
                <div key={id} className={c.listRow} style={{ minHeight: 52 }}>
                  <span className={c.listMain}>
                    <span style={{ fontWeight: 500 }}>{meta.label}</span>
                    <span className={c.listSub}>{meta.desc}</span>
                  </span>
                  {arming === id ? (
                    <span className={`${c.keyCap} ${c.keyCapArmed}`}>Press a chord…</span>
                  ) : (
                    <Kbd>{formatChord(binding.key)}</Kbd>
                  )}
                  <Button
                    size="sm"
                    variant={arming === id ? 'primary' : 'subtle'}
                    title={arming === id ? 'Press a chord, or Escape to cancel' : 'Record a new shortcut'}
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

        <Card title="Voice commands" desc="Uses the current transcription stream.">
          <InfoRow label="Bible references" value="“John 3:16” · “Romans chapter 8 verse 28”" />
          <InfoRow label="Verse navigation" value="“next verse” · “previous verse” · “next chapter”" />
          <InfoRow label="Verse jumps" value="“go to verse 5” · “jump to verse 16”" />
          <SwitchRow
            label="Enable slide control voice commands"
            desc="Also listens for “next slide”, “previous slide” and “clear screen”."
            checked={voice}
            onChange={(enabled) =>
              void patchSettings({ hotkeys: { ...hotkeys, [VOICE_KEY]: { key: '', enabled } } })
            }
          />
        </Card>
      </Stack>

      <ConfirmDialog
        open={resetOpen}
        title="Reset shortcuts"
        confirmLabel="Reset"
        message="Every shortcut goes back to the binding AutoSermon ships with."
        onConfirm={() => {
          void patchSettings({ hotkeys: { ...DEFAULT_HOTKEYS, [VOICE_KEY]: { key: '', enabled: voice } } })
          push('success', 'Shortcuts reset.')
        }}
        onClose={() => setResetOpen(false)}
      />
    </>
  )
}

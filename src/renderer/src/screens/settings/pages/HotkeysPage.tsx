/**
 * Hotkeys.
 *
 * Every binding in `settings.hotkeys` is listed, recordable and disable-able.
 * Recording captures the next chord, rejects a chord already in use, and writes
 * straight through to settings.
 */
import { tr } from '@shared/i18n'
import React, { useEffect, useState } from 'react'
import type { Settings } from '@shared/types'
import { DEFAULT_HOTKEYS } from '@shared/defaults'
import { useStore } from '@/store'
import { Button, Card, ConfirmDialog, Kbd, useToast } from '@/components/ui'
import { InfoRow, NoteRow, PageBusy, PageHead, Stack, SwitchRow, useSettings } from '../SettingsScreen'
import c from '../settings.module.css'
import { clashName, hotkeyClash, isTypingChord, NEEDS_MODIFIER } from '@shared/keyClash'
import { chordFromEvent, isMac, keyLabel, keyPlatform } from '@/lib/chord'
import { useKeyCapture } from '@/lib/keyCapture'
import { spokenReferences, voiceCommands } from '@/lib/voiceCommands'
import { sermonLanguage } from '@shared/languages'
import { spokenExamples } from '@shared/spoken-examples'

/** Stored in the hotkey map so it persists with everything else. */
const VOICE_KEY = 'voiceSlideControl'

/*
 * Named for what the operator sees. `toggleAutoTrigger` flips the Auto live
 * switch in the Detected panel, and `toggleStageTimer` starts or pauses the
 * countdown that is up (useHotkeys.ts: timer:start / timer:pause); it neither
 * stops a timer nor starts the next session, which is Next session.
 */
const LABELS: Record<string, { label: string; desc?: string }> = {
  toggleAutoTrigger: { get label() { return tr('Auto live on / off') } },
  toggleTranscription: { get label() { return tr('Start / stop transcription') } },
  toggleRecording: { get label() { return tr('Start / stop recording') }, get desc() { return tr('Video and audio together') } },
  clearOutput: { get label() { return tr('Clear output') } },
  clearSlideLayer: { get label() { return tr('Clear slide layer') } },
  clearMediaLayer: { get label() { return tr('Clear media layer') } },
  clearPropsLayer: { get label() { return tr('Clear props') } },
  clearMessagesLayer: { get label() { return tr('Clear messages') } },
  clearVideoInputLayer: { get label() { return tr('Clear video input') } },
  clearAudioLayer: { get label() { return tr('Clear audio') } },
  stageGoNext: { get label() { return tr('Next session') } },
  toggleStageTimer: { get label() { return tr('Start / pause timer') } },
  quickTimer: { get label() { return tr('Quick timer') } },
  quickImport: { get label() { return tr('Import text') } },
  slideSearch: { get label() { return tr('Slide search') } },
  openAssistant: { get label() { return tr('Open AI assistant') } },
  nextSlide: { get label() { return tr('Next slide') } },
  prevSlide: { get label() { return tr('Previous slide') } },
  openSettings: { get label() { return tr('Settings') } }
}

const humanise = (id: string): string =>
  id.replace(/([A-Z])/g, ' $1').replace(/^./, (m) => m.toUpperCase())

/** "Mod+Shift+K" reads as ⇧⌘K on a Mac, as every other hint there does, and "Ctrl + Shift + K" everywhere else. */
export const formatChord = (chord: string): string => (isMac ? keyLabel(chord) : chord.split('+').map((part) => keyLabel(part)).join(' + '))

export const labelOf = (id: string): string => LABELS[id]?.label ?? humanise(id)

/**
 * Why `chord` cannot be `id`'s key, or null when it can: another shortcut, a
 * menu command, a menu of the title bar or a song's section key has it already
 * (shared/keyClash.ts), or the shortcut works inside text boxes and needs Ctrl.
 */
export function keyProblem(id: string, chord: string, settings: Pick<Settings, 'hotkeys' | 'songs'>): string | null {
  if (NEEDS_MODIFIER.includes(id) && isTypingChord(chord)) {
    return isMac
      ? tr('{action} needs ⌘ or ⌥, or a function key.', { action: labelOf(id) })
      : tr('{action} needs Ctrl or Alt, or a function key.', { action: labelOf(id) })
  }
  const clash = hotkeyClash(id, chord, settings, keyPlatform)
  return clash ? tr('{key} is already used by {name}.', { key: formatChord(chord), name: clashName(clash, labelOf) }) : null
}

export const HotkeysPage: React.FC = () => {
  const settings = useSettings()
  const patchSettings = useStore((s) => s.patchSettings)
  const { push } = useToast()
  const [arming, setArming] = useState<string | null>(null)
  const [resetOpen, setResetOpen] = useState(false)

  const hotkeys = settings?.hotkeys ?? {}
  useKeyCapture(arming !== null)

  useEffect(() => {
    if (!arming || !settings) return
    const onKey = (e: KeyboardEvent): void => {
      e.preventDefault()
      e.stopPropagation()
      if (e.key === 'Escape') {
        setArming(null)
        return
      }
      const chord = chordFromEvent(e)
      if (!chord) return
      setArming(null)
      const problem = keyProblem(arming, chord, settings)
      if (problem) {
        push('error', problem)
        return
      }
      const next: Settings['hotkeys'] = { ...hotkeys, [arming]: { ...hotkeys[arming], key: chord } }
      void patchSettings({ hotkeys: next })
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [arming, hotkeys, patchSettings, push, settings])

  if (!settings) return <PageBusy />

  const ids = Object.keys(hotkeys).filter((id) => id !== VOICE_KEY)
  const voice = hotkeys[VOICE_KEY]?.enabled ?? false
  const said = spokenExamples(settings ? sermonLanguage(settings) : 'en')

  const setEnabled = (id: string, enabled: boolean): void => {
    // Turning one on gives its key back, so it is checked as a new key is.
    const problem = enabled && hotkeys[id].key ? keyProblem(id, hotkeys[id].key, settings) : null
    if (problem) {
      push('error', problem)
      return
    }
    void patchSettings({ hotkeys: { ...hotkeys, [id]: { ...hotkeys[id], enabled } } })
  }

  return (
    <>
      <PageHead
        id="hotkeys"
        actions={
          <Button onClick={() => setResetOpen(true)}>
            {tr('Reset to defaults')}
          </Button>
        }
      />
      <Stack>
        <Card title={tr('Global')}>
          {ids.length === 0 ? (
            <NoteRow>{tr('No shortcuts')}</NoteRow>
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
                    <span className={`${c.keyCap} ${c.keyCapArmed}`}>{tr('Press keys…')}</span>
                  ) : (
                    <Kbd>{formatChord(binding.key)}</Kbd>
                  )}
                  <Button
                    size="sm"
                    variant={arming === id ? 'primary' : 'subtle'}
                    title={arming === id ? tr('Press Esc to cancel') : tr('Record a new shortcut')}
                    onClick={() => setArming(arming === id ? null : id)}
                  >
                    {arming === id ? tr('Cancel') : tr('Set')}
                  </Button>
                  <input
                    type="checkbox"
                    checked={binding.enabled}
                    title={tr('Enable {label}', { label: meta.label })}
                    aria-label={tr('Enable {label}', { label: meta.label })}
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
        <Card title={tr('Voice commands')} desc={tr('Available while transcribing')}>
          <InfoRow label={spokenReferences(said)[0]} value={spokenReferences(said)[1]} />
          <SwitchRow
            label={tr('Screen commands')}
            checked={voice}
            onChange={(enabled) =>
              void patchSettings({ hotkeys: { ...hotkeys, [VOICE_KEY]: { key: '', enabled } } })
            }
          />
          <div className={voice ? undefined : c.disabledBlock} aria-disabled={!voice}>
            {voiceCommands(said).map(([label, value]) => (
              <InfoRow key={label} label={label} value={value} />
            ))}
          </div>
        </Card>
      </Stack>

      <ConfirmDialog
        open={resetOpen}
        title={tr('Reset all shortcuts?')}
        confirmLabel={tr('Reset')}
        onConfirm={() => {
          void patchSettings({ hotkeys: { ...DEFAULT_HOTKEYS, [VOICE_KEY]: { key: '', enabled: voice } } })
          push('success', tr('Shortcuts reset.'))
        }}
        onClose={() => setResetOpen(false)}
      />
    </>
  )
}

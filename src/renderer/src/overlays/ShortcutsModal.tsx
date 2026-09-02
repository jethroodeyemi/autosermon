/**
 * Keyboard shortcuts.
 *
 * Every binding is read from `settings.hotkeys`, so this sheet always shows what
 * is actually live — including bindings the operator has rebound or switched
 * off. Fixed keys the app implements outside the rebindable set are listed too,
 * with the voice-command reference underneath.
 */
import React, { useCallback } from 'react'
import type { Settings } from '@shared/types'
import { useStore } from '@/store'
import { Badge, Button, Kbd, Modal, cx } from '@/components/ui'
import s from './overlays.module.css'

type GroupId = 'Global' | 'Slides' | 'Bible' | 'Timer' | 'Recorder'

interface BindingSpec {
  /** Key into `settings.hotkeys`; absent for keys that cannot be rebound. */
  name?: keyof Settings['hotkeys'] | string
  label: string
  desc: string
  /** Literal chips for fixed keys. */
  fixed?: string[][]
}

const GROUPS: Array<{ id: GroupId; bindings: BindingSpec[] }> = [
  {
    id: 'Global',
    bindings: [
      { name: 'slideSearch', label: 'Slide search', desc: 'Open quick search across titles, artists, and slide text.' },
      { name: 'openAssistant', label: 'Open AI assistant', desc: 'Open or close the global AI assistant.' },
      { name: 'toggleAutoTrigger', label: 'Toggle auto trigger', desc: 'Enable or disable auto trigger without changing tabs.' },
      { name: 'toggleTranscription', label: 'Start / stop transcription', desc: 'Start or stop transcription.' },
      { name: 'openSettings', label: 'Open settings', desc: 'Jump to the settings workspace.' },
      { label: 'Close the topmost overlay', desc: 'Closes the palette, a modal, the editor or the assistant.', fixed: [['Esc']] },
      {
        label: 'Move through search results',
        desc: 'In the command palette: move the selection, open it, or send it live.',
        fixed: [['↑'], ['↓'], ['↵'], ['⇧', '↵']]
      }
    ]
  },
  {
    id: 'Slides',
    bindings: [
      { name: 'nextSlide', label: 'Next slide', desc: 'Advance the live deck, rolling onto the next item at the end.' },
      { name: 'prevSlide', label: 'Previous slide', desc: 'Step back through the live deck.' },
      { name: 'clearOutput', label: 'Clear / off live', desc: 'Clear the current live program output.' },
      { name: 'blackout', label: 'Blackout', desc: 'Hide the audience output without clearing what is loaded.' },
      { name: 'quickImport', label: 'Quick import', desc: 'Open the slides quick import text box.' },
      {
        label: 'Also advances the deck',
        desc: 'Arrow and page keys work anywhere on the Service and Bible screens.',
        fixed: [['←'], ['→'], ['PageUp'], ['PageDown']]
      }
    ]
  },
  {
    id: 'Bible',
    bindings: [
      {
        label: 'Go live on the selected verse',
        desc: 'Requires “Go live on Enter key” in Settings → Bible & AI → General.',
        fixed: [['↵']]
      },
      {
        label: 'Compare translations',
        desc: 'Right-click a verse to compare it across every installed translation.',
        fixed: [['Right', 'click']]
      }
    ]
  },
  {
    id: 'Timer',
    bindings: [
      { name: 'toggleStageTimer', label: 'Start / stop stage timer', desc: 'Stop the active timer, or start the next item.' },
      { name: 'stageGoNext', label: 'Stage go next', desc: 'Start the next schedule item.' },
      { name: 'quickTimer', label: 'Quick timer', desc: 'Open the quick timer entry box.' }
    ]
  },
  {
    id: 'Recorder',
    bindings: [
      { name: 'toggleRecording', label: 'Start / stop recording', desc: 'Start or stop video and audio recording together.' }
    ]
  }
]

const VOICE: Array<[string, string]> = [
  ['Bible references', '“John 3:16” · “Romans chapter 8 verse 28”'],
  ['Verse navigation', '“next verse” · “previous verse” · “next chapter”'],
  ['Verse jumps', '“go to verse 5” · “jump to verse 16”']
]

const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.userAgent)

/** "Shift+T" -> ["⇧", "T"], "Mod+K" -> ["⌘", "K"] (or Ctrl on Windows/Linux). */
const chips = (combo: string): string[] =>
  combo.split('+').map((part) => {
    const p = part.trim()
    if (p === 'Mod') return isMac ? '⌘' : 'Ctrl'
    if (p === 'Shift') return '⇧'
    if (p === 'Alt') return isMac ? '⌥' : 'Alt'
    if (p === 'Backspace') return '⌫'
    if (p === 'ArrowRight') return '→'
    if (p === 'ArrowLeft') return '←'
    return p
  })

export const ShortcutsModal: React.FC = () => {
  const open = useStore((st) => st.shortcutsOpen)
  const setOverlay = useStore((st) => st.setOverlay)
  const setSettingsPage = useStore((st) => st.setSettingsPage)
  const hotkeys = useStore((st) => st.settings?.hotkeys)
  const songGroups = useStore((st) => st.settings?.songs.groups) ?? []
  const songKeysOn = useStore((st) => st.settings?.songs.hotkeysEnabled ?? false)

  const close = useCallback(() => setOverlay({ shortcutsOpen: false }), [setOverlay])

  const sections = GROUPS.map((group) => ({
    id: group.id,
    rows: group.bindings
      .map((b) => {
        if (!b.name) return { label: b.label, desc: b.desc, combos: b.fixed ?? [], enabled: true, isFixed: true }
        const binding = hotkeys?.[b.name]
        if (!binding) return null
        return { label: b.label, desc: b.desc, combos: [chips(binding.key)], enabled: binding.enabled, isFixed: false }
      })
      .filter((x): x is NonNullable<typeof x> => x !== null)
  })).filter((sec) => sec.rows.length > 0)

  const enabledSongKeys = songGroups.filter((g) => g.enabled && g.key && g.key !== 'Off')

  return (
    <Modal
      open={open}
      onClose={close}
      width={720}
      title="Keyboard shortcuts"
      sub="Every binding currently active on this computer"
      footer={
        <>
          <span style={{ flex: 1, fontSize: 12, color: 'var(--fg-subtle)' }}>
            <button
              type="button"
              className={s.linkButton}
              title="Open the hotkeys settings page"
              onClick={() => {
                setSettingsPage('hotkeys')
                close()
              }}
            >
              Settings → Hotkeys
            </button>{' '}
            to rebind or disable any of these.
          </span>
          <Button onClick={close} title="Close (Esc)">
            Close
          </Button>
        </>
      }
    >
      <div className={s.stack}>
        {!hotkeys && (
          <div className={`${s.noteBox} ${s.noteBoxDashed}`}>Shortcuts load with your settings.</div>
        )}

        {sections.map((sec) => (
          <React.Fragment key={sec.id}>
            <div className={s.sectionLabel}>{sec.id}</div>
            <div className={s.hkCard}>
              {sec.rows.map((row) => (
                <div key={row.label} className={cx(s.hkRow, !row.enabled && s.hkOff)}>
                  <span className={s.hkLabel}>
                    <span>{row.label}</span>
                    <span className={s.hkDesc}>{row.desc}</span>
                  </span>
                  {!row.enabled && <Badge title="This binding is switched off">Off</Badge>}
                  {row.isFixed && <Badge title="This key cannot be rebound">Fixed</Badge>}
                  <span className={s.hkKeys}>
                    {row.combos.map((combo, i) => (
                      <React.Fragment key={i}>
                        {i > 0 && <span style={{ color: 'var(--fg-ghost)' }}>·</span>}
                        {combo.map((part, j) => (
                          <Kbd key={`${i}-${j}`}>{part}</Kbd>
                        ))}
                      </React.Fragment>
                    ))}
                  </span>
                </div>
              ))}
            </div>
          </React.Fragment>
        ))}

        <div className={s.sectionLabel}>Song sections</div>
        <div className={s.hkCard}>
          <div className={cx(s.hkRow, !songKeysOn && s.hkOff)}>
            <span className={s.hkLabel}>
              <span>Jump to a song section</span>
              <span className={s.hkDesc}>
                {songKeysOn
                  ? 'Sends the first slide of that section live while a lyric deck is open.'
                  : 'Turn “Enable song section hotkeys” on in Settings → Songs & lyrics.'}
              </span>
            </span>
            <span className={s.hkKeys}>
              {enabledSongKeys.length ? (
                enabledSongKeys.slice(0, 10).map((g) => (
                  <span key={g.name} className={s.songKey} title={g.name}>
                    <Kbd>{g.key}</Kbd>
                    <span style={{ color: g.color }}>{g.name}</span>
                  </span>
                ))
              ) : (
                <span style={{ color: 'var(--fg-subtle)' }}>None assigned</span>
              )}
            </span>
          </div>
        </div>

        <div className={s.sectionLabel}>Voice commands</div>
        <div className={s.hkCard}>
          {VOICE.map(([label, value]) => (
            <div key={label} className={s.hkRow}>
              <span className={s.hkLabel}>
                <span>{label}</span>
                <span className={s.hkDesc}>Uses the current transcription stream.</span>
              </span>
              <span className="mono" style={{ fontSize: 12, color: 'var(--fg-muted)' }}>
                {value}
              </span>
            </div>
          ))}
        </div>
      </div>
    </Modal>
  )
}

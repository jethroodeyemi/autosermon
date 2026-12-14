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
import { isMac, keyLabel, keyPlatform } from '@/lib/chord'
import { SPOKEN_REFERENCES, VOICE_COMMANDS } from '@/lib/voiceCommands'
import s from './overlays.module.css'

type GroupId =
  | 'Global'
  | 'Slides'
  | 'Slide deck'
  | 'Menus'
  | 'Bible'
  | 'Timer'
  | 'Recorder'
  | 'Slide editor'
  | 'Stage layout editor'

interface BindingSpec {
  /** Key into `settings.hotkeys`; absent for keys that cannot be rebound. */
  name?: keyof Settings['hotkeys'] | string
  label: string
  desc?: string
  /** Literal chips for fixed keys. */
  fixed?: string[][]
  /** Rebindable keys that do the same here, shown after the fixed ones while they are on. */
  also?: string[]
}

/** "Shift+T" -> ["⇧", "T"] on a Mac and ["Shift", "T"] elsewhere; "Mod+K" -> ["⌘", "K"] or ["Ctrl", "K"]. */
const chips = (combo: string): string[] => combo.split('+').map((part) => keyLabel(part))

const GROUPS: Array<{ id: GroupId; bindings: BindingSpec[] }> = [
  {
    id: 'Global',
    bindings: [
      { name: 'slideSearch', label: 'Slide search' },
      { name: 'openAssistant', label: 'Open AI assistant' },
      { name: 'toggleAutoTrigger', label: 'Auto live on / off' },
      { name: 'toggleTranscription', label: 'Start / stop transcription' },
      { name: 'openSettings', label: 'Open settings' },
      { label: 'Keyboard shortcuts', fixed: [['?'], chips('Mod+/')] },
      { label: 'Close dialog or panel', fixed: [['Esc']] },
      {
        label: 'Move through search results',
        desc: 'In the command palette',
        fixed: [['↑'], ['↓'], chips('Enter'), chips('Shift+Enter')]
      }
    ]
  },
  {
    id: 'Slides',
    bindings: [
      { name: 'nextSlide', label: 'Next slide', desc: 'Continues into the next item at the end' },
      { name: 'prevSlide', label: 'Previous slide' },
      { name: 'clearOutput', label: 'Clear output' },
      { name: 'clearSlideLayer', label: 'Clear slide layer', desc: 'Leaves the background up' },
      { name: 'clearMediaLayer', label: 'Clear media layer', desc: 'Leaves the slide up' },
      { name: 'clearPropsLayer', label: 'Clear props' },
      { name: 'clearMessagesLayer', label: 'Clear messages' },
      { name: 'clearVideoInputLayer', label: 'Clear video input' },
      { name: 'clearAudioLayer', label: 'Clear audio' },
      { name: 'blackout', label: 'Blackout', desc: 'Hides the output without clearing it' },
      { name: 'quickImport', label: 'Quick import' },
      {
        label: 'Also advances the deck',
        desc: 'On the Presentation screen',
        fixed: [['←'], ['→'], ['PageUp'], ['PageDown']]
      }
    ]
  },
  {
    // With a slide selected in the deck (ServiceScreen.tsx).
    id: 'Slide deck',
    bindings: [
      { label: 'Quick edit', desc: 'The selected slide', fixed: [chips('Enter')] },
      { label: 'Go live', desc: 'The selected slide', fixed: [chips('Shift+Enter')] },
      { label: 'Edit slide', desc: 'Opens the editor', fixed: [chips('Mod+E'), ['E']] },
      { label: 'Reflow', desc: 'Every slide’s words in one list', fixed: [chips('Mod+R')] },
      {
        label: 'Delete',
        desc: 'Asks first',
        fixed: isMac ? [['Del'], [keyLabel('Mod+Backspace')]] : [['Del']]
      },
      { label: 'Select all', fixed: [chips('Mod+A')] },
      { label: 'Cut, copy, paste', desc: 'Slides', fixed: [chips('Mod+X'), chips('Mod+C'), chips('Mod+V')] },
      { label: 'Duplicate', fixed: [chips('Mod+D')] }
    ]
  },
  {
    // The application menu's keys (main/menu.ts); the menu is the other way to each.
    id: 'Menus',
    bindings: [
      { label: 'New playlist', fixed: [chips('Mod+Shift+N')] },
      { label: 'New item', fixed: [chips('Mod+N')] },
      { label: 'Import…', fixed: [chips('Mod+O')] },
      { label: 'Export…', fixed: [chips('Mod+Shift+E')] },
      // A Mac's only: Ctrl+Alt is AltGr elsewhere (main/menu.ts).
      ...(isMac ? [{ label: 'Back up…', fixed: [chips('Mod+Alt+B')] }] : []),
      {
        label: 'Undo, redo',
        fixed: [chips('Mod+Z'), chips(keyPlatform === 'win32' ? 'Mod+Y' : 'Mod+Shift+Z')]
      },
      { label: 'Audience on', fixed: [chips('Mod+Enter')] },
      { label: 'Clear output', fixed: [chips('Mod+Shift+X')] },
      { label: 'Blackout', fixed: [chips('Mod+Shift+B')] },
      { label: 'Zoom in, out, actual size', fixed: [chips('Mod+='), chips('Mod+-'), chips('Mod+0')] },
      { label: 'Full screen', fixed: [isMac ? ['⌃⌘F'] : ['F11']] }
    ]
  },
  {
    id: 'Bible',
    bindings: [
      {
        label: 'Go live on the selected verse or detection',
        fixed: [chips('Shift+Enter')]
      },
      {
        label: 'Go live on the selected verse',
        desc: 'In the chapter browser, when “Go live on Enter key” is on',
        fixed: [chips('Enter')]
      },
      // On the Bible screen the deck's keys are the verses' (useHotkeys.ts, store stepVerse).
      {
        label: 'Previous, next verse',
        desc: 'Live while a verse is up',
        fixed: [['←'], ['→'], ['PageUp'], ['PageDown']],
        also: ['prevSlide', 'nextSlide']
      },
      {
        label: 'Move through the verses',
        desc: 'In the chapter browser; live while a verse is up',
        fixed: [['↑'], ['↓'], ['Home'], ['End']]
      },
      {
        label: 'Compare translations',
        fixed: [['Right', 'click']]
      }
    ]
  },
  {
    id: 'Timer',
    bindings: [
      { name: 'toggleStageTimer', label: 'Start / pause stage timer' },
      { name: 'stageGoNext', label: 'Stage go next', desc: 'Starts the next schedule item' },
      { name: 'quickTimer', label: 'Quick timer', desc: 'A countdown from any screen' },
      { label: 'Exit compact', desc: 'In the compact stage view', fixed: [['Esc']] }
    ]
  },
  {
    id: 'Recorder',
    bindings: [{ name: 'toggleRecording', label: 'Start / stop recording' }]
  },
  {
    // The editor for slides, props, message themes and slide themes.
    id: 'Slide editor',
    bindings: [
      { label: 'Delete', fixed: [['Del'], [keyLabel('Backspace')]] },
      {
        label: 'Cut, copy, paste',
        desc: 'Layers; with none selected, Copy takes the slide',
        fixed: [chips('Mod+X'), chips('Mod+C'), chips('Mod+V')]
      },
      { label: 'Duplicate', fixed: [chips('Mod+D')] },
      { label: 'Undo', fixed: [chips('Mod+Z')] },
      { label: 'Redo', fixed: [chips('Mod+Shift+Z'), chips('Mod+Y')] },
      { label: 'Select all', fixed: [chips('Mod+A')] },
      { label: 'Nudge', desc: 'Shift moves ten times as far', fixed: [['←'], ['→'], ['↑'], ['↓']] },
      { label: 'Previous, next in the list', desc: 'With nothing selected', fixed: [['↑'], ['↓']] },
      { label: 'Bring forward, send backward', fixed: [chips('Mod+]'), chips('Mod+[')] },
      { label: 'Bring to front, send to back', fixed: [chips('Mod+Shift+]'), chips('Mod+Shift+[')] },
      { label: 'Add a text box', fixed: [['T']] },
      { label: 'Edit the selected text', fixed: [chips('Enter')] },
      { label: 'Bold, italic, underline', desc: 'The selected text box', fixed: [chips('Mod+B'), chips('Mod+I'), chips('Mod+U')] },
      { label: 'Hand tool', desc: 'Drag to move around the canvas', fixed: [['H']] },
      { label: 'Go live', desc: 'The slide being edited', fixed: [chips('Shift+Enter')] },
      { label: 'Save', fixed: [chips('Mod+S')] },
      { label: 'Clear selection, then close', fixed: [['Esc']] }
    ]
  },
  {
    id: 'Stage layout editor',
    bindings: [
      { label: 'Delete', fixed: [['Del'], [keyLabel('Backspace')]] },
      { label: 'Cut, copy, paste', fixed: [chips('Mod+X'), chips('Mod+C'), chips('Mod+V')] },
      { label: 'Duplicate', fixed: [chips('Mod+D')] },
      { label: 'Undo', desc: 'Also in the scripture theme editor', fixed: [chips('Mod+Z')] },
      { label: 'Redo', desc: 'Also in the scripture theme editor', fixed: [chips('Mod+Shift+Z'), chips('Mod+Y')] },
      { label: 'Select all', fixed: [chips('Mod+A')] },
      { label: 'Select several', fixed: [chips('Shift+Click'), chips('Mod+Click')] },
      { label: 'Bold, italic, underline', desc: 'The selected text box', fixed: [chips('Mod+B'), chips('Mod+I'), chips('Mod+U')] },
      { label: 'Nudge', desc: 'Shift moves ten times as far', fixed: [['←'], ['→'], ['↑'], ['↓']] },
      { label: 'Bring forward, send backward', fixed: [chips('Mod+]'), chips('Mod+[')] },
      { label: 'Bring to front, send to back', fixed: [chips('Mod+Shift+]'), chips('Mod+Shift+[')] },
      { label: 'Save', desc: 'Also in the scripture theme editor', fixed: [chips('Mod+S')] },
      { label: 'Clear selection, then close', fixed: [['Esc']] }
    ]
  }
]

/**
 * Spoken commands. All but a reference need Screen commands on in
 * Settings › Hotkeys (voice.ts gates every one of them on it), so the sheet
 * marks them off when it is.
 */
const VOICE: Array<{ label: string; value: string; needsSwitch: boolean }> = [
  { label: SPOKEN_REFERENCES[0], value: SPOKEN_REFERENCES[1], needsSwitch: false },
  ...VOICE_COMMANDS.map(([label, value]) => ({ label, value, needsSwitch: true }))
]


export const ShortcutsModal: React.FC = () => {
  const open = useStore((st) => st.shortcutsOpen)
  const setOverlay = useStore((st) => st.setOverlay)
  const setSettingsPage = useStore((st) => st.setSettingsPage)
  const hotkeys = useStore((st) => st.settings?.hotkeys)
  const songGroups = useStore((st) => st.settings?.songs.groups) ?? []
  const songKeysOn = useStore((st) => st.settings?.songs.hotkeysEnabled ?? false)
  const screenCommandsOn = useStore((st) => st.settings?.hotkeys.voiceSlideControl?.enabled === true)

  const close = useCallback(() => setOverlay({ shortcutsOpen: false }), [setOverlay])

  const sections = GROUPS.map((group) => ({
    id: group.id,
    rows: group.bindings
      .map((b) => {
        if (!b.name) {
          const fixed = b.fixed ?? []
          const also = (b.also ?? [])
            .flatMap((name) => (hotkeys?.[name]?.enabled ? [chips(hotkeys[name]!.key)] : []))
            .filter((combo) => !fixed.some((f) => f.join('+') === combo.join('+')))
          return { label: b.label, desc: b.desc, combos: [...fixed, ...also], enabled: true, isFixed: !b.also }
        }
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
      footer={
        <>
          <span style={{ flex: 1, fontSize: 12, color: 'var(--fg-subtle)' }}>
            <button
              type="button"
              className={s.linkButton}
              onClick={() => {
                setSettingsPage('hotkeys')
                close()
              }}
            >
              Edit shortcuts…
            </button>
          </span>
          <Button onClick={close} title="Close (Esc)">
            Close
          </Button>
        </>
      }
    >
      <div className={s.stack}>
        {!hotkeys && (
          <div className={`${s.noteBox} ${s.noteBoxDashed}`}>Loading…</div>
        )}

        {sections.map((sec) => (
          <React.Fragment key={sec.id}>
            <div className={s.sectionLabel}>{sec.id}</div>
            <div className={s.hkCard}>
              {sec.rows.map((row) => (
                <div key={row.label} className={cx(s.hkRow, !row.enabled && s.hkOff)}>
                  <span className={s.hkLabel}>
                    <span>{row.label}</span>
                    {row.desc && <span className={s.hkDesc}>{row.desc}</span>}
                  </span>
                  {!row.enabled && <Badge>Off</Badge>}
                  {row.isFixed && <Badge title="Cannot be rebound">Fixed</Badge>}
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
                  ? 'While a song is open'
                  : 'Turned off in Settings → Songs & lyrics'}
              </span>
            </span>
            <span className={cx(s.hkKeys, s.songKeys)}>
              {enabledSongKeys.length ? (
                enabledSongKeys.map((g) => (
                  <span key={g.name} className={s.songKey} title={g.name}>
                    <Kbd>{g.key === ' ' ? 'Space' : g.key}</Kbd>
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
          {VOICE.map(({ label, value, needsSwitch }) => {
            const off = needsSwitch && !screenCommandsOn
            return (
              <div key={label} className={cx(s.hkRow, off && s.hkOff)}>
                <span className={s.hkLabel}>
                  <span>{label}</span>
                  {off && <span className={s.hkDesc}>Turned off in Settings → Hotkeys</span>}
                </span>
                {off && <Badge>Off</Badge>}
                <span className="mono" style={{ fontSize: 12, color: 'var(--fg-muted)' }}>
                  {value}
                </span>
              </div>
            )
          })}
        </div>
      </div>
    </Modal>
  )
}

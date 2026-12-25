/**
 * Keyboard shortcuts.
 *
 * Every binding is read from `settings.hotkeys`, so this sheet always shows what
 * is actually live — including bindings the operator has rebound or switched
 * off. Fixed keys the app implements outside the rebindable set are listed too,
 * with the voice-command reference underneath.
 */
import { tr, trx } from '@shared/i18n'
import { shownName } from '@/lib/shownName'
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
  | 'Live'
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

const GROUP_LABELS: Record<GroupId, string> = {
  Global: tr('Global'),
  Slides: tr('Slides'),
  'Slide deck': tr('Slide deck'),
  Menus: tr('Menus'),
  Bible: tr('Bible'),
  Timer: tr('Timer'),
  Live: trx('page', 'Live'),
  'Slide editor': tr('Slide editor'),
  'Stage layout editor': tr('Stage layout editor')
}

const GROUPS: Array<{ id: GroupId; bindings: BindingSpec[] }> = [
  {
    id: 'Global',
    bindings: [
      { name: 'slideSearch', label: tr('Slide search') },
      { name: 'openAssistant', label: tr('Open AI assistant') },
      { name: 'toggleAutoTrigger', label: tr('Auto live on / off') },
      { name: 'toggleTranscription', label: tr('Start / stop transcription') },
      { name: 'openSettings', label: tr('Open settings') },
      { label: tr('Keyboard shortcuts'), fixed: [['?'], chips('Mod+/')] },
      { label: tr('Close dialog or panel'), fixed: [['Esc']] },
      {
        label: tr('Move through search results'),
        fixed: [['↑'], ['↓'], chips('Enter'), chips('Shift+Enter')]
      }
    ]
  },
  {
    id: 'Slides',
    bindings: [
      { name: 'nextSlide', label: tr('Next slide') },
      { name: 'prevSlide', label: tr('Previous slide') },
      { name: 'clearOutput', label: tr('Clear output') },
      { name: 'clearSlideLayer', label: tr('Clear slide layer') },
      { name: 'clearMediaLayer', label: tr('Clear media layer') },
      { name: 'clearPropsLayer', label: tr('Clear props') },
      { name: 'clearMessagesLayer', label: tr('Clear messages') },
      { name: 'clearVideoInputLayer', label: tr('Clear video input') },
      { name: 'clearAudioLayer', label: tr('Clear audio') },
      { name: 'quickImport', label: tr('Import text') },
      {
        label: tr('Previous, next slide'),
        desc: tr('On the Presentation screen'),
        fixed: [['←'], ['→'], ['PageUp'], ['PageDown']]
      }
    ]
  },
  {
    // With a slide selected in the deck (ServiceScreen.tsx).
    id: 'Slide deck',
    bindings: [
      { label: tr('Quick edit'), fixed: [chips('Enter')] },
      { label: tr('Go live'), fixed: [chips('Shift+Enter')] },
      { label: tr('Edit slide'), fixed: [chips('Mod+E'), ['E']] },
      { label: tr('Reflow'), fixed: [chips('Mod+R')] },
      {
        label: tr('Delete'),
        fixed: isMac ? [['Del'], [keyLabel('Mod+Backspace')]] : [['Del']]
      },
      { label: tr('Select all'), fixed: [chips('Mod+A')] },
      { label: tr('Cut, copy, paste'), fixed: [chips('Mod+X'), chips('Mod+C'), chips('Mod+V')] },
      { label: tr('Duplicate'), fixed: [chips('Mod+D')] }
    ]
  },
  {
    // The application menu's keys (main/menu.ts); the menu is the other way to each.
    id: 'Menus',
    bindings: [
      { label: tr('New playlist'), fixed: [chips('Mod+Shift+N')] },
      { label: tr('New presentation'), fixed: [chips('Mod+N')] },
      { label: tr('Import…'), fixed: [chips('Mod+O')] },
      { label: tr('Export…'), fixed: [chips('Mod+Shift+E')] },
      // A Mac's only: Ctrl+Alt is AltGr elsewhere (main/menu.ts).
      ...(isMac ? [{ label: tr('Back up…'), fixed: [chips('Mod+Alt+B')] }] : []),
      {
        label: tr('Undo, redo'),
        fixed: [chips('Mod+Z'), chips(keyPlatform === 'win32' ? 'Mod+Y' : 'Mod+Shift+Z')]
      },
      { label: tr('Audience on'), fixed: [chips('Mod+Enter')] },
      { label: tr('Clear output'), fixed: [chips('Mod+Shift+X')] },
      { label: tr('Zoom in, out, actual size'), fixed: [chips('Mod+='), chips('Mod+-'), chips('Mod+0')] },
      { label: tr('Full screen'), fixed: [isMac ? ['⌃⌘F'] : ['F11']] }
    ]
  },
  {
    id: 'Bible',
    bindings: [
      {
        label: tr('Go live on the selected verse or detection'),
        fixed: [chips('Shift+Enter')]
      },
      {
        label: tr('Go live on the selected verse'),
        desc: tr('With “Go live on Enter key” on'),
        fixed: [chips('Enter')]
      },
      // On the Bible screen the deck's keys are the verses' (useHotkeys.ts, store stepVerse).
      {
        label: tr('Previous, next verse'),
        fixed: [['←'], ['→'], ['PageUp'], ['PageDown']],
        also: ['prevSlide', 'nextSlide']
      },
      {
        label: tr('Move through the verses'),
        desc: tr('In the chapter browser'),
        fixed: [['↑'], ['↓'], ['Home'], ['End']]
      },
      {
        label: tr('Compare translations'),
        fixed: [tr('Right click').split(' ')]
      }
    ]
  },
  {
    id: 'Timer',
    bindings: [
      { name: 'toggleStageTimer', label: tr('Start / pause timer') },
      { name: 'stageGoNext', label: tr('Next session') },
      { name: 'quickTimer', label: tr('Quick timer') }
    ]
  },
  {
    // On the Live page (LiveScreen.tsx).
    id: 'Live',
    bindings: [
      { label: tr('Input 1–10 to Preview'), fixed: [['1–9'], ['0']] },
      { label: tr('Cut to input 1–10'), fixed: [chips('Mod+1–9'), chips('Mod+0')] },
      { label: trx('transition', 'Cut'), fixed: [['Space']] },
      { label: trx('transition', 'Auto'), fixed: [chips('Enter')] },
      { name: 'toggleRecording', label: tr('Start / stop recording') }
    ]
  },
  {
    // The editor for slides, props, message themes and slide themes.
    id: 'Slide editor',
    bindings: [
      { label: tr('Delete'), fixed: [['Del'], [keyLabel('Backspace')]] },
      {
        label: tr('Cut, copy, paste'),
        fixed: [chips('Mod+X'), chips('Mod+C'), chips('Mod+V')]
      },
      { label: tr('Duplicate'), fixed: [chips('Mod+D')] },
      { label: tr('Undo'), fixed: [chips('Mod+Z')] },
      { label: tr('Redo'), fixed: [chips('Mod+Shift+Z'), chips('Mod+Y')] },
      { label: tr('Select all'), fixed: [chips('Mod+A')] },
      { label: tr('Nudge'), desc: tr('Hold Shift for 10×'), fixed: [['←'], ['→'], ['↑'], ['↓']] },
      { label: tr('Previous, next in the list'), desc: tr('With nothing selected'), fixed: [['↑'], ['↓']] },
      { label: tr('Bring forward, send backward'), fixed: [chips('Mod+]'), chips('Mod+[')] },
      { label: tr('Bring to front, send to back'), fixed: [chips('Mod+Shift+]'), chips('Mod+Shift+[')] },
      { label: tr('Add a text box'), fixed: [['T']] },
      { label: tr('Edit the selected text'), fixed: [chips('Enter')] },
      { label: tr('Bold, italic, underline'), fixed: [chips('Mod+B'), chips('Mod+I'), chips('Mod+U')] },
      { label: tr('Hand tool'), fixed: [['H']] },
      { label: tr('Go live'), fixed: [chips('Shift+Enter')] },
      { label: tr('Save'), fixed: [chips('Mod+S')] },
      { label: tr('Clear selection, then close'), fixed: [['Esc']] }
    ]
  },
  {
    id: 'Stage layout editor',
    bindings: [
      { label: tr('Delete'), fixed: [['Del'], [keyLabel('Backspace')]] },
      { label: tr('Cut, copy, paste'), fixed: [chips('Mod+X'), chips('Mod+C'), chips('Mod+V')] },
      { label: tr('Duplicate'), fixed: [chips('Mod+D')] },
      { label: tr('Undo'), fixed: [chips('Mod+Z')] },
      { label: tr('Redo'), fixed: [chips('Mod+Shift+Z'), chips('Mod+Y')] },
      { label: tr('Select all'), fixed: [chips('Mod+A')] },
      { label: tr('Select several'), fixed: [chips('Shift+Click'), chips('Mod+Click')] },
      { label: tr('Bold, italic, underline'), fixed: [chips('Mod+B'), chips('Mod+I'), chips('Mod+U')] },
      { label: tr('Nudge'), desc: tr('Hold Shift for 10×'), fixed: [['←'], ['→'], ['↑'], ['↓']] },
      { label: tr('Bring forward, send backward'), fixed: [chips('Mod+]'), chips('Mod+[')] },
      { label: tr('Bring to front, send to back'), fixed: [chips('Mod+Shift+]'), chips('Mod+Shift+[')] },
      { label: tr('Save'), fixed: [chips('Mod+S')] },
      { label: tr('Clear selection, then close'), fixed: [['Esc']] }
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
      title={tr('Keyboard shortcuts')}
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
              {tr('Edit shortcuts…')}
            </button>
          </span>
          <Button onClick={close} title={tr('Close (Esc)')}>
            {tr('Close')}
          </Button>
        </>
      }
    >
      <div className={s.stack}>
        {!hotkeys && (
          <div className={`${s.noteBox} ${s.noteBoxDashed}`}>{tr('Loading…')}</div>
        )}

        {sections.map((sec) => (
          <React.Fragment key={sec.id}>
            <div className={s.sectionLabel}>{GROUP_LABELS[sec.id]}</div>
            <div className={s.hkCard}>
              {sec.rows.map((row) => (
                <div key={row.label} className={cx(s.hkRow, !row.enabled && s.hkOff)}>
                  <span className={s.hkLabel}>
                    <span>{row.label}</span>
                    {row.desc && <span className={s.hkDesc}>{row.desc}</span>}
                  </span>
                  {!row.enabled && <Badge>{tr('Off')}</Badge>}
                  {row.isFixed && <Badge title={tr('Cannot be rebound')}>{tr('Fixed')}</Badge>}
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

        <div className={s.sectionLabel}>{tr('Sections')}</div>
        <div className={s.hkCard}>
          <div className={cx(s.hkRow, !songKeysOn && s.hkOff)}>
            <span className={s.hkLabel}>
              <span>{tr('Jump to a section')}</span>
              <span className={s.hkDesc}>
                {songKeysOn
                  ? tr('In the open presentation')
                  : tr('Turned off in Settings → Songs & lyrics')}
              </span>
            </span>
            <span className={cx(s.hkKeys, s.songKeys)}>
              {enabledSongKeys.length ? (
                enabledSongKeys.map((g) => (
                  <span key={g.name} className={s.songKey} title={shownName(g.name)}>
                    <Kbd>{g.key === ' ' ? 'Space' : g.key}</Kbd>
                    <span style={{ color: g.color }}>{shownName(g.name)}</span>
                  </span>
                ))
              ) : (
                <span style={{ color: 'var(--fg-subtle)' }}>{tr('None assigned')}</span>
              )}
            </span>
          </div>
        </div>

        <div className={s.sectionLabel}>{tr('Voice commands')}</div>
        <div className={s.hkCard}>
          {VOICE.map(({ label, value, needsSwitch }) => {
            const off = needsSwitch && !screenCommandsOn
            return (
              <div key={label} className={cx(s.hkRow, off && s.hkOff)}>
                <span className={s.hkLabel}>
                  <span>{label}</span>
                  {off && <span className={s.hkDesc}>{tr('Turned off in Settings → Hotkeys')}</span>}
                </span>
                {off && <Badge>{tr('Off')}</Badge>}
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

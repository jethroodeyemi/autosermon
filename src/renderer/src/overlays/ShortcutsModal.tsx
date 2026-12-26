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
import { sermonLanguage } from '@shared/languages'
import { spokenExamples, type SpokenExamples } from '@shared/spoken-examples'
import { useStore } from '@/store'
import { Badge, Button, Kbd, Modal, cx } from '@/components/ui'
import { isMac, keyLabel, keyPlatform } from '@/lib/chord'
import { spokenReferences, voiceCommands } from '@/lib/voiceCommands'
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
  get Global() { return tr('Global') },
  get Slides() { return tr('Slides') },
  get 'Slide deck'() { return tr('Slide deck') },
  get Menus() { return tr('Menus') },
  get Bible() { return tr('Bible') },
  get Timer() { return tr('Timer') },
  get Live() { return trx('page', 'Live') },
  get 'Slide editor'() { return tr('Slide editor') },
  get 'Stage layout editor'() { return tr('Stage layout editor') }
}

const GROUPS: Array<{ id: GroupId; bindings: BindingSpec[] }> = [
  {
    id: 'Global',
    bindings: [
      { name: 'slideSearch', get label() { return tr('Slide search') } },
      { name: 'openAssistant', get label() { return tr('Open AI assistant') } },
      { name: 'toggleAutoTrigger', get label() { return tr('Auto live on / off') } },
      { name: 'toggleTranscription', get label() { return tr('Start / stop transcription') } },
      { name: 'openSettings', get label() { return tr('Open settings') } },
      { get label() { return tr('Keyboard shortcuts') }, fixed: [['?'], chips('Mod+/')] },
      { get label() { return tr('Close dialog or panel') }, fixed: [chips('Escape')] },
      {
        get label() { return tr('Move through search results') },
        fixed: [['↑'], ['↓'], chips('Enter'), chips('Shift+Enter')]
      }
    ]
  },
  {
    id: 'Slides',
    bindings: [
      { name: 'nextSlide', get label() { return tr('Next slide') } },
      { name: 'prevSlide', get label() { return tr('Previous slide') } },
      { name: 'clearOutput', get label() { return tr('Clear output') } },
      { name: 'clearSlideLayer', get label() { return tr('Clear slide layer') } },
      { name: 'clearMediaLayer', get label() { return tr('Clear media layer') } },
      { name: 'clearPropsLayer', get label() { return tr('Clear props') } },
      { name: 'clearMessagesLayer', get label() { return tr('Clear messages') } },
      { name: 'clearVideoInputLayer', get label() { return tr('Clear video input') } },
      { name: 'clearAudioLayer', get label() { return tr('Clear audio') } },
      { name: 'quickImport', get label() { return tr('Import text') } },
      {
        get label() { return tr('Previous, next slide') },
        get desc() { return tr('On the Presentation screen') },
        fixed: [['←'], ['→'], chips('PageUp'), chips('PageDown')]
      }
    ]
  },
  {
    // With a slide selected in the deck (ServiceScreen.tsx).
    id: 'Slide deck',
    bindings: [
      { get label() { return tr('Quick edit') }, fixed: [chips('Enter')] },
      { get label() { return tr('Go live') }, fixed: [chips('Shift+Enter')] },
      { get label() { return tr('Edit slide') }, fixed: [chips('Mod+E'), ['E']] },
      { get label() { return tr('Reflow') }, fixed: [chips('Mod+R')] },
      {
        get label() { return tr('Delete') },
        fixed: isMac ? [chips('Del'), [keyLabel('Mod+Backspace')]] : [chips('Del')]
      },
      { get label() { return tr('Select all') }, fixed: [chips('Mod+A')] },
      { get label() { return tr('Cut, copy, paste') }, fixed: [chips('Mod+X'), chips('Mod+C'), chips('Mod+V')] },
      { get label() { return tr('Duplicate') }, fixed: [chips('Mod+D')] }
    ]
  },
  {
    // The application menu's keys (main/menu.ts); the menu is the other way to each.
    id: 'Menus',
    bindings: [
      { get label() { return tr('New playlist') }, fixed: [chips('Mod+Shift+N')] },
      { get label() { return tr('New presentation') }, fixed: [chips('Mod+N')] },
      { get label() { return tr('Import…') }, fixed: [chips('Mod+O')] },
      { get label() { return tr('Export…') }, fixed: [chips('Mod+Shift+E')] },
      // A Mac's only: Ctrl+Alt is AltGr elsewhere (main/menu.ts).
      ...(isMac ? [{ get label() { return tr('Back up…') }, fixed: [chips('Mod+Alt+B')] }] : []),
      {
        get label() { return tr('Undo, redo') },
        fixed: [chips('Mod+Z'), chips(keyPlatform === 'win32' ? 'Mod+Y' : 'Mod+Shift+Z')]
      },
      { get label() { return tr('Audience on') }, fixed: [chips('Mod+Enter')] },
      { get label() { return tr('Clear output') }, fixed: [chips('Mod+Shift+X')] },
      { get label() { return tr('Zoom in, out, actual size') }, fixed: [chips('Mod+='), chips('Mod+-'), chips('Mod+0')] },
      { get label() { return tr('Full screen') }, fixed: [isMac ? ['⌃⌘F'] : ['F11']] }
    ]
  },
  {
    id: 'Bible',
    bindings: [
      {
        get label() { return tr('Go live on the selected verse or detection') },
        fixed: [chips('Shift+Enter')]
      },
      {
        get label() { return tr('Go live on the selected verse') },
        get desc() { return tr('In the chapter browser') },
        fixed: [chips('Enter')]
      },
      // On the Bible screen the deck's keys are the verses' (useHotkeys.ts, store stepVerse).
      {
        get label() { return tr('Previous, next verse') },
        fixed: [['←'], ['→'], chips('PageUp'), chips('PageDown')],
        also: ['prevSlide', 'nextSlide']
      },
      {
        get label() { return tr('Move through the verses') },
        get desc() { return tr('In the chapter browser') },
        fixed: [['↑'], ['↓'], chips('Home'), chips('End')]
      },
      {
        get label() { return tr('Compare translations') },
        get fixed() { return [tr('Right click').split(' ')] }
      }
    ]
  },
  {
    id: 'Timer',
    bindings: [
      { name: 'toggleStageTimer', get label() { return tr('Start / pause timer') } },
      { name: 'stageGoNext', get label() { return tr('Next session') } },
      { name: 'quickTimer', get label() { return tr('Quick timer') } }
    ]
  },
  {
    // On the Live page (LiveScreen.tsx).
    id: 'Live',
    bindings: [
      { get label() { return tr('Input 1–10 to Preview') }, fixed: [['1–9'], ['0']] },
      { get label() { return tr('Cut to input 1–10') }, fixed: [chips('Mod+1–9'), chips('Mod+0')] },
      { get label() { return trx('transition', 'Cut') }, fixed: [chips('Space')] },
      { get label() { return trx('transition', 'Auto') }, fixed: [chips('Enter')] },
      { name: 'toggleRecording', get label() { return tr('Start / stop recording') } }
    ]
  },
  {
    // The editor for slides, props, message themes and slide themes.
    id: 'Slide editor',
    bindings: [
      { get label() { return tr('Delete') }, fixed: [chips('Del'), chips('Backspace')] },
      {
        get label() { return tr('Cut, copy, paste') },
        fixed: [chips('Mod+X'), chips('Mod+C'), chips('Mod+V')]
      },
      { get label() { return tr('Duplicate') }, fixed: [chips('Mod+D')] },
      { get label() { return tr('Undo') }, fixed: [chips('Mod+Z')] },
      { get label() { return tr('Redo') }, fixed: [chips('Mod+Shift+Z'), chips('Mod+Y')] },
      { get label() { return tr('Select all') }, fixed: [chips('Mod+A')] },
      { get label() { return tr('Nudge') }, get desc() { return tr('Hold Shift for 10×') }, fixed: [['←'], ['→'], ['↑'], ['↓']] },
      { get label() { return tr('Previous, next in the list') }, get desc() { return tr('With nothing selected') }, fixed: [['↑'], ['↓']] },
      { get label() { return tr('Bring forward, send backward') }, fixed: [chips('Mod+]'), chips('Mod+[')] },
      { get label() { return tr('Bring to front, send to back') }, fixed: [chips('Mod+Shift+]'), chips('Mod+Shift+[')] },
      { get label() { return tr('Add a text box') }, fixed: [['T']] },
      { get label() { return tr('Edit the selected text') }, fixed: [chips('Enter')] },
      { get label() { return tr('Bold, italic, underline') }, fixed: [chips('Mod+B'), chips('Mod+I'), chips('Mod+U')] },
      { get label() { return tr('Hand tool') }, fixed: [['H']] },
      { get label() { return tr('Go live') }, fixed: [chips('Shift+Enter')] },
      { get label() { return tr('Save') }, fixed: [chips('Mod+S')] },
      { get label() { return tr('Clear selection, then close') }, fixed: [chips('Escape')] }
    ]
  },
  {
    id: 'Stage layout editor',
    bindings: [
      { get label() { return tr('Delete') }, fixed: [chips('Del'), chips('Backspace')] },
      { get label() { return tr('Cut, copy, paste') }, fixed: [chips('Mod+X'), chips('Mod+C'), chips('Mod+V')] },
      { get label() { return tr('Duplicate') }, fixed: [chips('Mod+D')] },
      { get label() { return tr('Undo') }, fixed: [chips('Mod+Z')] },
      { get label() { return tr('Redo') }, fixed: [chips('Mod+Shift+Z'), chips('Mod+Y')] },
      { get label() { return tr('Select all') }, fixed: [chips('Mod+A')] },
      { get label() { return tr('Select several') }, fixed: [chips('Shift+Click'), chips('Mod+Click')] },
      { get label() { return tr('Bold, italic, underline') }, fixed: [chips('Mod+B'), chips('Mod+I'), chips('Mod+U')] },
      { get label() { return tr('Nudge') }, get desc() { return tr('Hold Shift for 10×') }, fixed: [['←'], ['→'], ['↑'], ['↓']] },
      { get label() { return tr('Bring forward, send backward') }, fixed: [chips('Mod+]'), chips('Mod+[')] },
      { get label() { return tr('Bring to front, send to back') }, fixed: [chips('Mod+Shift+]'), chips('Mod+Shift+[')] },
      { get label() { return tr('Save') }, fixed: [chips('Mod+S')] },
      { get label() { return tr('Clear selection, then close') }, fixed: [chips('Escape')] }
    ]
  }
]

/**
 * Spoken commands. All but a reference need Screen commands on in
 * Settings › Hotkeys (voice.ts gates every one of them on it), so the sheet
 * marks them off when it is.
 */
const voice = (said: SpokenExamples): Array<{ label: string; value: string; needsSwitch: boolean }> => [
  { label: spokenReferences(said)[0], value: spokenReferences(said)[1], needsSwitch: false },
  ...voiceCommands(said).map(([label, value]) => ({ label, value, needsSwitch: true }))
]

export const ShortcutsModal: React.FC = () => {
  const open = useStore((st) => st.shortcutsOpen)
  const setOverlay = useStore((st) => st.setOverlay)
  const setSettingsPage = useStore((st) => st.setSettingsPage)
  const hotkeys = useStore((st) => st.settings?.hotkeys)
  const songGroups = useStore((st) => st.settings?.songs.groups) ?? []
  const songKeysOn = useStore((st) => st.settings?.songs.hotkeysEnabled ?? false)
  const screenCommandsOn = useStore((st) => st.settings?.hotkeys.voiceSlideControl?.enabled === true)

  const language = useStore((st) => (st.settings ? sermonLanguage(st.settings) : 'en'))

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
          {voice(spokenExamples(language)).map(({ label, value, needsSwitch }) => {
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

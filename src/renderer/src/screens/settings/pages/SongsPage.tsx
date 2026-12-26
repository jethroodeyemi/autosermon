/**
 * Songs & lyrics.
 *
 * The group table is the real `settings.songs.groups` array: colour, hex, the
 * hotkey that jumps to that section, and whether the key is armed.
 */
import { tr } from '@shared/i18n'
import React, { useCallback, useEffect, useState } from 'react'
import type { Settings } from '@shared/types'
import { SONG_GROUPS } from '@shared/defaults'
import { clashName, sectionKeyClash } from '@shared/keyClash'
import { normaliseHex } from '@shared/hexColor'
import { useStore } from '@/store'
import { Button, Card, ConfirmDialog, Input, useToast } from '@/components/ui'
import { isMac, keyLabel } from '@/lib/chord'
import { useKeyCapture } from '@/lib/keyCapture'
import { NoteRow, PageBusy, PageHead, Stack, SwitchRow, useHeldSetting, useSettings } from '../SettingsScreen'
import { labelOf } from './HotkeysPage'
import c from '../settings.module.css'

type Group = Settings['songs']['groups'][number]

const OFF = 'Off'

/** A press of one of these alone is the operator still reaching for the key. */
const MODIFIER_KEYS = ['Shift', 'Control', 'Alt', 'Meta', 'CapsLock']

/** Single printable character, or Off. Modifiers are not part of a section key. */
const keyFromEvent = (e: KeyboardEvent): string | null => {
  if (e.key === 'Backspace' || e.key === 'Delete') return OFF
  if (e.key.length !== 1) return null
  return e.key.toUpperCase()
}

/** A key as the toast names it: the space bar is not a blank. */
const named = (key: string): string => (key === ' ' ? keyLabel('Space') : key)

/**
 * The colour in words: kept as typed until it is one, so a half-typed "#3b8"
 * is never saved. A full #rrggbb applies as it is typed; "#38f" and "38f" on
 * Enter or leaving the box; anything else goes back to the colour it was.
 */
const HexField: React.FC<{ group: Group; onCommit: (hex: string) => void }> = ({ group, onCommit }) => {
  const [draft, setDraft] = useState<string | null>(null)
  const commit = (text: string): void => {
    const hex = normaliseHex(text)
    if (hex && hex !== group.color) onCommit(hex)
  }
  return (
    <Input
      mono
      value={draft ?? group.color}
      aria-label={tr('{name} hex color', { name: group.name })}
      aria-invalid={draft !== null && normaliseHex(draft) === null}
      title={tr('{name} hex color', { name: group.name })}
      style={{ height: 28 }}
      onChange={(e) => {
        setDraft(e.target.value)
        if (/^#?[0-9a-f]{6}$/i.test(e.target.value.trim())) commit(e.target.value)
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur()
      }}
      onBlur={() => {
        if (draft !== null) commit(draft)
        setDraft(null)
      }}
    />
  )
}

/**
 * A group's colour: the swatch and its hex box. A colour dragged in the
 * picker is saved once it rests (useHeldSetting), and the box follows it.
 */
const GroupColor: React.FC<{ group: Group; onSave: (color: string) => Promise<unknown> }> = ({ group, onSave }) => {
  const held = useHeldSetting(group.color, onSave)
  return (
    <>
      <input
        type="color"
        className={c.colorDot}
        value={held.shown}
        title={tr('Pick a color for {name}', { name: group.name })}
        aria-label={tr('{name} color', { name: group.name })}
        onChange={(e) => held.change(e.target.value)}
        onBlur={held.flush}
      />
      <HexField
        group={{ ...group, color: held.shown }}
        onCommit={(color) => {
          held.change(color)
          held.flush()
        }}
      />
    </>
  )
}

export const SongsPage: React.FC = () => {
  const settings = useSettings()
  const patchSettings = useStore((s) => s.patchSettings)
  const { push } = useToast()
  const [arming, setArming] = useState<number | null>(null)
  const [resetOpen, setResetOpen] = useState(false)

  const groups = settings?.songs.groups ?? []
  useKeyCapture(arming !== null)

  const write = useCallback(
    (next: Group[]) => {
      void patchSettings({ songs: { groups: next } })
    },
    [patchSettings]
  )

  useEffect(() => {
    if (arming === null || !settings) return
    const onKey = (e: KeyboardEvent): void => {
      e.preventDefault()
      e.stopPropagation()
      // Shift, Ctrl or Alt on their own are the start of the answer, not the answer.
      if (MODIFIER_KEYS.includes(e.key)) return
      setArming(null)
      if (e.key === 'Escape') return
      if (e.ctrlKey || e.metaKey || e.altKey) {
        push('error', isMac ? tr('Use a key without ⌘ or ⌥.') : tr('Use a key without Ctrl or Alt.'))
        return
      }
      const key = keyFromEvent(e)
      if (key === null) {
        push('error', tr('Use one letter, digit or symbol.'))
        return
      }
      const clash = key === OFF ? null : sectionKeyClash(arming, key, settings)
      if (clash) {
        push('error', tr('{key} is already used by {name}.', { key: named(key), name: clashName(clash, labelOf) }))
        return
      }
      write(groups.map((g, i) => (i === arming ? { ...g, key, enabled: key !== OFF ? g.enabled : false } : g)))
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [arming, groups, push, settings, write])

  if (!settings) return <PageBusy />
  const songs = settings.songs

  return (
    <>
      <PageHead
        id="songs"
        actions={
          <Button onClick={() => setResetOpen(true)}>
            {tr('Reset groups')}
          </Button>
        }
      />
      <Stack>
        <Card title={tr('Hotkeys')}>
          <SwitchRow
            label={tr('Section hotkeys')}
            desc={tr("Press a section's key to jump to it")}
            checked={songs.hotkeysEnabled}
            onChange={(hotkeysEnabled) => void patchSettings({ songs: { hotkeysEnabled } })}
          />
        </Card>

        <Card title={tr('Groups')}>
          {groups.map((g, i) => (
            <div key={g.name} className={c.songRow}>
              <span className={c.songName}>{g.name}</span>
              <GroupColor
                group={g}
                onSave={(color) => patchSettings({ songs: { groups: groups.map((x, j) => (j === i ? { ...x, color } : x)) } })}
              />
              <span
                className={`${c.keyCap} ${arming === i ? c.keyCapArmed : ''} ${g.key === OFF ? c.keyCapOff : ''}`}
              >
                {arming === i ? tr('Press…') : !g.key || g.key === OFF ? tr('Off') : g.key}
              </span>
              <Button
                size="sm"
                variant={arming === i ? 'primary' : 'subtle'}
                title={arming === i ? tr('Press Esc to cancel') : tr('Record a shortcut for {name}', { name: g.name })}
                onClick={() => setArming(arming === i ? null : i)}
              >
                {arming === i ? tr('Cancel') : tr('Set')}
              </Button>
              <input
                type="checkbox"
                checked={g.enabled}
                disabled={g.key === OFF}
                title={g.key === OFF ? tr('Assign a key first') : tr('Enable the {name} shortcut', { name: g.name })}
                aria-label={tr('Enable the {name} shortcut', { name: g.name })}
                onChange={(e) => {
                  // Turning one on gives its key back, so it is checked as a new key is.
                  const clash = e.target.checked ? sectionKeyClash(i, g.key, settings) : null
                  if (clash) {
                    push('error', tr('{key} is already used by {name}.', { key: named(g.key), name: clashName(clash, labelOf) }))
                    return
                  }
                  write(groups.map((x, j) => (j === i ? { ...x, enabled: e.target.checked } : x)))
                }}
              />
            </div>
          ))}
        </Card>
      </Stack>

      <ConfirmDialog
        open={resetOpen}
        title={tr('Reset song groups?')}
        confirmLabel={tr('Reset')}
        onConfirm={() =>
          write(SONG_GROUPS.map(([name, color, key]) => ({ name, color, key, enabled: key !== OFF })))
        }
        onClose={() => setResetOpen(false)}
      />
    </>
  )
}

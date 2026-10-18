/**
 * Songs & lyrics.
 *
 * The group table is the real `settings.songs.groups` array: colour, hex, the
 * hotkey that jumps to that section, and whether the key is armed.
 */
import React, { useCallback, useEffect, useState } from 'react'
import type { Settings } from '@shared/types'
import { SONG_GROUPS } from '@shared/defaults'
import { clashName, sectionKeyClash } from '@shared/keyClash'
import { normaliseHex } from '@shared/hexColor'
import { useStore } from '@/store'
import { Button, Card, ConfirmDialog, Input, useToast } from '@/components/ui'
import { isMac } from '@/lib/chord'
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
const keyName = (key: string): string => (key === ' ' ? 'Space' : key)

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
      aria-label={`${group.name} hex colour`}
      aria-invalid={draft !== null && normaliseHex(draft) === null}
      title={`${group.name} hex colour`}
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
        title={`Pick a colour for ${group.name}`}
        aria-label={`${group.name} colour`}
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
        push('error', `A section key is pressed on its own, without ${isMac ? '⌘ or ⌥' : 'Ctrl or Alt'}.`)
        return
      }
      const key = keyFromEvent(e)
      if (key === null) {
        push('error', 'A section key is one letter, digit or symbol.')
        return
      }
      const clash = key === OFF ? null : sectionKeyClash(arming, key, settings)
      if (clash) {
        push('error', `${keyName(key)} is already used by ${clashName(clash, labelOf)}.`)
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
            Reset groups
          </Button>
        }
      />
      <Stack>
        <Card title="Hotkeys">
          <SwitchRow
            label="Section hotkeys"
            desc="Press a section's key to jump to it"
            checked={songs.hotkeysEnabled}
            onChange={(hotkeysEnabled) => void patchSettings({ songs: { hotkeysEnabled } })}
          />
          <SwitchRow
            label="Only when a song is open"
            checked={songs.onlyWhenLyricDeck}
            disabled={!songs.hotkeysEnabled}
            onChange={(onlyWhenLyricDeck) => void patchSettings({ songs: { onlyWhenLyricDeck } })}
          />
        </Card>

        <Card title="Groups">
          {groups.map((g, i) => (
            <div key={g.name} className={c.songRow}>
              <span className={c.songName}>
                <span className={c.swatch} style={{ background: g.color }} />
                {g.name}
              </span>
              <GroupColor
                group={g}
                onSave={(color) => patchSettings({ songs: { groups: groups.map((x, j) => (j === i ? { ...x, color } : x)) } })}
              />
              <span
                className={`${c.keyCap} ${arming === i ? c.keyCapArmed : ''} ${g.key === OFF ? c.keyCapOff : ''}`}
              >
                {arming === i ? 'Press…' : g.key || OFF}
              </span>
              <Button
                size="sm"
                variant={arming === i ? 'primary' : 'subtle'}
                title={arming === i ? 'Press Esc to cancel' : `Record a shortcut for ${g.name}`}
                onClick={() => setArming(arming === i ? null : i)}
              >
                {arming === i ? 'Cancel' : 'Set'}
              </Button>
              <input
                type="checkbox"
                checked={g.enabled}
                disabled={g.key === OFF}
                title={g.key === OFF ? 'Assign a key first' : `Enable the ${g.name} shortcut`}
                aria-label={`Enable the ${g.name} shortcut`}
                onChange={(e) => {
                  // Turning one on gives its key back, so it is checked as a new key is.
                  const clash = e.target.checked ? sectionKeyClash(i, g.key, settings) : null
                  if (clash) {
                    push('error', `${keyName(g.key)} is already used by ${clashName(clash, labelOf)}.`)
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
        title="Reset song groups"
        confirmLabel="Reset"
        message="Colours and keys go back to their defaults."
        onConfirm={() =>
          write(SONG_GROUPS.map(([name, color, key]) => ({ name, color, key, enabled: key !== OFF })))
        }
        onClose={() => setResetOpen(false)}
      />
    </>
  )
}

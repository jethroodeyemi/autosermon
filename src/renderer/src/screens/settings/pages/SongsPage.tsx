/**
 * Songs & lyrics.
 *
 * The group table is the real `settings.songs.groups` array: colour, hex, the
 * hotkey that jumps to that section, and whether the key is armed.
 */
import React, { useCallback, useEffect, useState } from 'react'
import type { Settings } from '@shared/types'
import { SONG_GROUPS } from '@shared/defaults'
import { useStore } from '@/store'
import { Button, Card, ConfirmDialog, Input, useToast } from '@/components/ui'
import { NoteRow, PageBusy, PageHead, Stack, SwitchRow, useSettings } from '../SettingsScreen'
import c from '../settings.module.css'

type Group = Settings['songs']['groups'][number]

const OFF = 'Off'

/** Single printable character, or Off. Modifiers are not part of a section key. */
const keyFromEvent = (e: KeyboardEvent): string | null => {
  if (e.key === 'Escape') return null
  if (e.key === 'Backspace' || e.key === 'Delete') return OFF
  if (e.key.length !== 1) return null
  return e.key.toUpperCase()
}

export const SongsPage: React.FC = () => {
  const settings = useSettings()
  const patchSettings = useStore((s) => s.patchSettings)
  const { push } = useToast()
  const [arming, setArming] = useState<number | null>(null)
  const [resetOpen, setResetOpen] = useState(false)

  const groups = settings?.songs.groups ?? []

  const write = useCallback(
    (next: Group[]) => {
      void patchSettings({ songs: { groups: next } })
    },
    [patchSettings]
  )

  useEffect(() => {
    if (arming === null) return
    const onKey = (e: KeyboardEvent): void => {
      e.preventDefault()
      e.stopPropagation()
      const key = keyFromEvent(e)
      setArming(null)
      if (key === null) return
      const clash = groups.findIndex((g, i) => i !== arming && g.enabled && g.key.toUpperCase() === key && key !== OFF)
      if (clash >= 0) {
        push('error', `${key} is already used by ${groups[clash].name}.`)
        return
      }
      write(groups.map((g, i) => (i === arming ? { ...g, key, enabled: key !== OFF ? g.enabled : false } : g)))
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [arming, groups, push, write])

  if (!settings) return <PageBusy />
  const songs = settings.songs

  return (
    <>
      <PageHead
        id="songs"
        actions={
          <Button onClick={() => setResetOpen(true)} title="Restore the shipped colours and keys">
            Reset groups
          </Button>
        }
      />
      <Stack>
        <Card title="Hotkeys">
          <SwitchRow
            label="Enable song section hotkeys"
            desc="Press a section key to jump straight to that part of the song."
            checked={songs.hotkeysEnabled}
            onChange={(hotkeysEnabled) => void patchSettings({ songs: { hotkeysEnabled } })}
          />
          <SwitchRow
            label="Only run these keys when the open deck contains lyric sections"
            desc="Keeps letter keys free while a non-lyric item is open."
            checked={songs.onlyWhenLyricDeck}
            disabled={!songs.hotkeysEnabled}
            onChange={(onlyWhenLyricDeck) => void patchSettings({ songs: { onlyWhenLyricDeck } })}
          />
        </Card>

        <Card title="Groups" desc="Colour, shortcut key and availability for each song section.">
          {groups.map((g, i) => (
            <div key={g.name} className={c.songRow}>
              <span className={c.songName}>
                <span className={c.swatch} style={{ background: g.color }} />
                {g.name}
              </span>
              <input
                type="color"
                className={c.colorDot}
                value={g.color}
                title={`Pick a colour for ${g.name}`}
                aria-label={`${g.name} colour`}
                onChange={(e) => write(groups.map((x, j) => (j === i ? { ...x, color: e.target.value } : x)))}
              />
              <Input
                mono
                value={g.color}
                aria-label={`${g.name} hex colour`}
                title={`${g.name} hex colour`}
                style={{ height: 28 }}
                onChange={(e) => write(groups.map((x, j) => (j === i ? { ...x, color: e.target.value } : x)))}
              />
              <span
                className={`${c.keyCap} ${arming === i ? c.keyCapArmed : ''} ${g.key === OFF ? c.keyCapOff : ''}`}
              >
                {arming === i ? 'Press…' : g.key || OFF}
              </span>
              <Button
                size="sm"
                variant={arming === i ? 'primary' : 'subtle'}
                title={arming === i ? 'Press a key, or Escape to cancel' : `Record a shortcut for ${g.name}`}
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
                onChange={(e) => write(groups.map((x, j) => (j === i ? { ...x, enabled: e.target.checked } : x)))}
              />
            </div>
          ))}
        </Card>
      </Stack>

      <ConfirmDialog
        open={resetOpen}
        title="Reset song groups"
        confirmLabel="Reset"
        message="Colours, keys and availability go back to the values AutoSermon ships with."
        onConfirm={() =>
          write(SONG_GROUPS.map(([name, color, key]) => ({ name, color, key, enabled: key !== OFF })))
        }
        onClose={() => setResetOpen(false)}
      />
    </>
  )
}

/**
 * What an import leaves open, asked once the files are picked: how a
 * PowerPoint comes in, and where the new presentations go. Lyrics are offered
 * the songs' folder, which their words say they are (shared/lyrics.ts).
 *
 * PowerPoint always came in as pictures of its slides, which nothing said and
 * nobody could change (22 Dec). The last answers are offered again.
 */
import { tr, trn } from '@shared/i18n'
import React, { useEffect, useRef, useState } from 'react'
import type { Id } from '@shared/types'
import { isPowerPointFile, isTextFile, type PowerPointImport } from '@shared/import-files'
import { useStore } from '@/store'
import { Button, Modal, Select, useToast, cx } from '@/components/ui'
import { folderFor, rememberAddTo, rememberedPlaylist } from '@/lib/addTo'
import { folderTree, indentedName } from '@/lib/folders'
import { importFiles } from '@/lib/importFiles'
import s from './overlays.module.css'

const POWERPOINT_CHOICES: Array<{ value: PowerPointImport; label: string; desc: string }> = [
  { value: 'images', get label() { return tr('Images') }, get desc() { return tr('Looks exactly as in PowerPoint') } },
  { value: 'slides', get label() { return tr('Editable slides') }, get desc() { return tr('Text, pictures and shapes stay editable') } },
  { value: 'text', get label() { return tr('Text only') }, get desc() { return tr('Uses your default theme') } }
]

const nameOf = (path: string): string => path.split(/[\\/]/).pop() ?? path

export const ImportDialog: React.FC = () => {
  const paths = useStore((st) => st.importPaths)
  const setOverlay = useStore((st) => st.setOverlay)
  const folders = useStore((st) => st.folders)
  const playlists = useStore((st) => st.playlists)
  const { push } = useToast()

  const [powerPoint, setPowerPoint] = useState<PowerPointImport>('images')
  /** The way was picked by hand, so it is the one to offer next time. */
  const [powerPointChosen, setPowerPointChosen] = useState(false)
  /** Whether PowerPoint is on this computer to draw the slides; null until main has looked. */
  const [installed, setInstalled] = useState<boolean | null>(null)
  const [folderId, setFolderId] = useState<Id>('')
  /** The folder picked by hand, which lyrics leave alone. */
  const folderChosen = useRef(false)
  /** Whether the files are lyrics, once main has read them. */
  const lyrics = useRef<Promise<boolean>>(Promise.resolve(false))
  const [playlistId, setPlaylistId] = useState<Id | ''>('')

  const decks = paths?.some(isPowerPointFile) ?? false
  const texts = paths?.some(isTextFile) ?? false

  useEffect(() => {
    if (!paths) return
    const st = useStore.getState()
    folderChosen.current = false
    setFolderId(folderFor(false))
    setPlaylistId(rememberedPlaylist() ?? st.activePlaylistId ?? '')
    setPowerPoint(st.settings?.ui.powerPointImport ?? 'images')
    setPowerPointChosen(false)
    let open = true
    lyrics.current = paths.some(isTextFile) ? window.autosermon['doc:textIsLyrics'](paths).catch(() => false) : Promise.resolve(false)
    void lyrics.current.then((yes) => {
      if (open && yes && !folderChosen.current) setFolderId(folderFor(true))
    })
    if (paths.some(isPowerPointFile)) {
      setInstalled(null)
      void window.autosermon['doc:hasPowerPoint']()
        .catch(() => false)
        .then((has) => {
          if (!open) return
          setInstalled(has)
          // Without PowerPoint nothing can draw its slides; the next closest is offered.
          if (!has) setPowerPoint((now) => (now === 'images' ? 'slides' : now))
        })
    }
    return () => {
      open = false
    }
  }, [paths])

  const close = (): void => setOverlay({ importPaths: null })

  const run = async (): Promise<void> => {
    if (!paths) return
    if (decks && powerPointChosen) void useStore.getState().patchSettings({ ui: { powerPointImport: powerPoint } }).catch(() => undefined)
    close()
    try {
      // Import pressed before the files were read: they still go where they would have been offered.
      const song = await lyrics.current
      const folder = folderChosen.current ? folderId : folderFor(song)
      rememberAddTo(song, folder || null, playlistId || null)
      await importFiles(paths, {
        ...(folder ? { folderId: folder } : {}),
        ...(decks ? { powerPoint } : {}),
        playlistId: playlistId || null
      })
    } catch (err) {
      push('error', tr('Import failed. {reason}', { reason: err instanceof Error ? err.message : '' }).trim())
    }
  }

  if (!paths) return null
  return (
    <Modal
      open
      onClose={close}
      title={decks && !texts ? tr('Import PowerPoint') : tr('Import files')}
      sub={paths.length === 1 ? nameOf(paths[0]) : trn(paths.length, '{n} file', '{n} files')}
      width={460}
      footer={
        <>
          <Button onClick={close}>{tr('Cancel')}</Button>
          <Button variant="primary" onClick={() => void run()}>
            {tr('Import')}
          </Button>
        </>
      }
    >
      <div
        className={s.stack}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !(e.target instanceof HTMLButtonElement)) void run()
        }}
      >
        {decks && (
          <div className={s.choices} role="radiogroup" aria-label={tr('Import PowerPoint as')}>
            {POWERPOINT_CHOICES.map((c) => {
              const missing = c.value === 'images' && installed === false
              return (
                <label key={c.value} className={cx(s.choice, powerPoint === c.value && s.choiceOn, missing && s.choiceOff)}>
                  <input
                    type="radio"
                    name="powerpoint-import"
                    checked={powerPoint === c.value}
                    disabled={missing}
                    onChange={() => {
                      setPowerPoint(c.value)
                      setPowerPointChosen(true)
                    }}
                  />
                  <span>
                    <span className={s.choiceLabel}>{c.label}</span>
                    <span className={s.choiceDesc}>{missing ? tr('Requires PowerPoint on this computer') : c.desc}</span>
                  </span>
                </label>
              )
            })}
          </div>
        )}

        <label className={s.fieldLabel}>
          {tr('Library folder')}
          <Select
            size="md"
            value={folderId}
            aria-label={tr('Library folder')}
            onChange={(e) => {
              folderChosen.current = true
              setFolderId(e.target.value)
            }}
          >
            {folderTree(folders).map((row) => (
              <option key={row.folder.id} value={row.folder.id}>
                {indentedName(row)}
              </option>
            ))}
          </Select>
        </label>

        <label className={s.fieldLabel}>
          {tr('Playlist (optional)')}
          <Select size="md" value={playlistId} aria-label={tr('Playlist')} onChange={(e) => setPlaylistId(e.target.value)}>
            <option value="">{tr('Not in a playlist')}</option>
            {playlists.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </Select>
        </label>
      </div>
    </Modal>
  )
}

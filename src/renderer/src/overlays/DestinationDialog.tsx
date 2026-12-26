/**
 * "Where does this go?"
 *
 * The library is the entry point: an item lives in a folder, and a playlist is
 * a running order that points at items. So anything that creates content — Add
 * as slide, + Add content, an import — has two questions to answer, and used
 * to answer both by guessing. Slides landed in whatever item happened to be
 * selected, and new items landed nowhere in particular, which is how a verse
 * added during a sermon ended up inside last week's song.
 *
 * The folder is required, because nothing exists outside one. The playlist is
 * optional, because plenty of material is filed now and used later.
 */
import { tr, trn } from '@shared/i18n'
import React, { useEffect, useMemo, useRef, useState } from 'react'
import type { Id, ItemKind } from '@shared/types'
import { useStore } from '@/store'
import { Button, Input, Modal } from '@/components/ui'
import { folderTree, indentedName } from '@/lib/folders'
import { folderFor, rememberAddTo, rememberedFolder, rememberedPlaylist } from '@/lib/addTo'

export interface Destination {
  folderId: Id
  playlistId: Id | null
  /** An existing item, or null to make a new one called `newItemName`. */
  itemId: Id | null
  newItemName: string
}

export interface DestinationDialogProps {
  open: boolean
  title: string
  /** What is being filed, used as the default name for a new item. */
  what: string
  /**
   * Whether the operator picks an item as well as a folder.
   *
   * Slides go INTO an item. A whole item, such as a new presentation, only needs
   * a folder and, if they want it in this Sunday's order, a playlist.
   */
  pickItem?: boolean
  /** What a new one is made of: a song's folder is remembered apart from the rest. */
  kind?: ItemKind
  confirmLabel?: string
  onConfirm: (destination: Destination) => void
  onClose: () => void
}

const NEW_ITEM = ' new'
const NO_PLAYLIST = ' none'

const row: React.CSSProperties = { display: 'flex', flexDirection: 'column', gap: 6 }
const label: React.CSSProperties = { fontSize: 12, color: 'var(--fg-muted)' }
const select: React.CSSProperties = {
  height: 32,
  padding: '0 8px',
  borderRadius: 6,
  border: '1px solid var(--border-strong)',
  background: 'var(--surface)',
  color: 'var(--fg)',
  fontSize: 13
}

export const DestinationDialog: React.FC<DestinationDialogProps> = ({
  open,
  title,
  what,
  pickItem = false,
  kind,
  confirmLabel = tr('Add'),
  onConfirm,
  onClose
}) => {
  const folders = useStore((st) => st.folders)
  const playlists = useStore((st) => st.playlists)
  const items = useStore((st) => st.items)
  const [folderId, setFolderId] = useState<Id | ''>('')
  const [playlistId, setPlaylistId] = useState<string>(NO_PLAYLIST)
  const [itemId, setItemId] = useState<string>(NEW_ITEM)
  const [newName, setNewName] = useState('')

  /*
   * Seeded once, when the dialog opens.
   *
   * Opening picks up where the operator left off: the folder they last filed
   * something in, the playlist they are running, and — when slides are going
   * into an item — the item they are already working on.
   *
   * Deliberately not re-run while it is open. The library is live state, so
   * anything saved anywhere in the app changes `items`, and seeding on every
   * change put the operator's folder and item back to the defaults under
   * their hands, mid-sentence.
   */
  const wasOpen = useRef(false)
  useEffect(() => {
    if (!open) {
      wasOpen.current = false
      return
    }
    if (wasOpen.current) return
    wasOpen.current = true

    const st = useStore.getState()
    const current = st.items.find((i) => i.id === st.activeItemId)
    // The last choice, kept in Settings: a second verse in the same sermon is one Enter away, after a restart too.
    const remembered = rememberedFolder(kind === 'song')
    const working = pickItem && current?.folderId && st.folders.some((f) => f.id === current.folderId) ? current.folderId : null
    setFolderId(remembered ?? working ?? folderFor(kind === 'song'))
    const playlist = rememberedPlaylist()
    setPlaylistId(playlist === '' ? NO_PLAYLIST : (playlist ?? st.activePlaylistId ?? NO_PLAYLIST))
    setItemId(pickItem && current ? current.id : NEW_ITEM)
    setNewName(what)
  }, [open, pickItem, what, kind])

  /** Items already in the chosen folder — the only ones this can land in. */
  const inFolder = useMemo(() => items.filter((i) => i.folderId === folderId), [items, folderId])

  /*
   * The item the slides will go into: only one the list shows. The item
   * the operator was working in is seeded, but the remembered folder can be a
   * different one, and then the list offers "New presentation…" while the old id was
   * still the one sent — slides landed in an item nobody was looking at.
   */
  const chosenItem = itemId !== NEW_ITEM && inFolder.some((i) => i.id === itemId) ? itemId : NEW_ITEM
  const makingNew = chosenItem === NEW_ITEM
  const ready = folderId !== '' && (!pickItem || !makingNew || newName.trim().length > 0)

  const submit = (): void => {
    if (!ready || folderId === '') return
    rememberAddTo(kind === 'song', folderId, playlistId === NO_PLAYLIST ? null : playlistId)
    onConfirm({
      folderId,
      playlistId: playlistId === NO_PLAYLIST ? null : playlistId,
      itemId: pickItem && !makingNew ? chosenItem : null,
      newItemName: newName.trim() || what
    })
    onClose()
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={title}
      width={460}
      zIndex={96}
      footer={
        <>
          <Button onClick={onClose}>{tr('Cancel')}</Button>
          <Button variant="primary" disabled={!ready} onClick={submit}>
            {confirmLabel}
          </Button>
        </>
      }
    >
      <div
        style={{ display: 'flex', flexDirection: 'column', gap: 14 }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') submit()
        }}
      >
        {folders.length === 0 ? (
          <p style={{ margin: 0, fontSize: 13, color: 'var(--fg-muted)' }}>
            {tr('No library folders yet')}
          </p>
        ) : (
          <>
            <div style={row}>
              <span style={label}>{tr('Library folder')}</span>
              <select
                style={select}
                autoFocus
                value={folderId}
                aria-label={tr('Library folder')}
                onChange={(e) => {
                  setFolderId(e.target.value)
                  setItemId(NEW_ITEM)
                }}
              >
                {folderTree(folders).map((row) => (
                  <option key={row.folder.id} value={row.folder.id}>
                    {indentedName(row)}
                  </option>
                ))}
              </select>
            </div>

            {pickItem && (
              <div style={row}>
                <span style={label}>{tr('Presentation')}</span>
                <select style={select} value={chosenItem} aria-label={tr('Presentation')} onChange={(e) => setItemId(e.target.value)}>
                  <option value={NEW_ITEM}>{tr('New presentation…')}</option>
                  {inFolder.map((i) => (
                    <option key={i.id} value={i.id}>
                      {i.name} · {trn(i.slides.length, '{n} slides', '{n} slides')}
                    </option>
                  ))}
                </select>
                {makingNew && (
                  <Input
                    size="md"
                    value={newName}
                    placeholder={tr('Name')}
                    aria-label={tr('Presentation name')}
                    onChange={(e) => setNewName(e.target.value)}
                  />
                )}
              </div>
            )}

            <div style={row}>
              <span style={label}>{tr('Playlist (optional)')}</span>
              <select
                style={select}
                value={playlistId}
                aria-label={tr('Playlist')}
                onChange={(e) => setPlaylistId(e.target.value)}
              >
                <option value={NO_PLAYLIST}>{tr('Not in a playlist')}</option>
                {playlists.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>
          </>
        )}
      </div>
    </Modal>
  )
}

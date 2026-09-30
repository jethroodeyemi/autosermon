/**
 * The media library, docked along the bottom of the Service stage.
 *
 * Media used to live behind a modal, which is the wrong shape for it: putting
 * a background on a slide is something an operator does while looking at the
 * deck, not something worth covering the deck to do. This sits under the
 * slides, resizes upward when more room is wanted, and hands assets to the
 * deck by dragging.
 *
 * Shelves are optional. A church with forty backgrounds and no filing system
 * still gets a working dock — unlike the library's item folders, which are
 * mandatory because an item with no folder has no address at all.
 */
import React, { useCallback, useMemo, useRef, useState } from 'react'
import type { Folder, Id, MediaAsset } from '@shared/types'
import { useStore } from '@/store'
import { newId } from '@/lib/id'
import {
  Button,
  ConfirmDialog,
  FolderIcon,
  GlobeIcon,
  PromptDialog,
  cx,
  useMenu,
  useToast,
  type MenuItemSpec
} from '@/components/ui'
import {
  IMAGE_EXT,
  MEDIA_DRAG,
  VIDEO_EXT,
  assetUrl,
  backgroundForAsset,
  bytes,
  slideForAsset
} from '@/components/media/shared'
import { StockShelf } from './StockShelf'
import s from './service.module.css'

export interface MediaDockProps {
  /** Adds the asset's slide to the open item, at the end. */
  onAddSlide: (asset: MediaAsset) => void
}

interface PromptState {
  kind: 'newFolder' | 'renameFolder'
  id?: Id
  value: string
}

export const MediaDock: React.FC<MediaDockProps> = ({ onAddSlide }) => {
  const media = useStore((st) => st.media)
  const folders = useStore((st) => st.mediaFolders)
  const program = useStore((st) => st.program)
  const showMedia = useStore((st) => st.showMedia)
  const clearMediaLayer = useStore((st) => st.clearMedia)
  const refreshLibrary = useStore((st) => st.refreshLibrary)
  const setOverlay = useStore((st) => st.setOverlay)
  const { menu, openAt } = useMenu()
  const { push } = useToast()

  /**
   * `STOCK` is a shelf that holds nothing of the operator's.
   *
   * It is renderer-local state, never a real folder in media.json — there is
   * nothing to store until they save something, at which point it becomes an
   * ordinary asset on whichever shelf they had open.
   */
  const [shelf, setShelf] = useState<Id | null>(null)
  const [stockOpen, setStockOpen] = useState(false)
  const [prompt, setPrompt] = useState<PromptState | null>(null)
  const [confirm, setConfirm] = useState<Folder | null>(null)
  /** A file waiting on "Delete this media file?". */
  const [doomed, setDoomed] = useState<MediaAsset | null>(null)
  const [dragId, setDragId] = useState<Id | null>(null)
  const [dropOn, setDropOn] = useState<{ id: Id; after: boolean } | null>(null)
  const [busy, setBusy] = useState(false)
  const hoverShelf = useRef<number | null>(null)

  /*
   * Audio is left out on purpose: this dock exists to put something on a
   * screen, and an audio file has nothing to show. It is still reachable
   * through the media modal.
   */
  const shown = useMemo(
    /*
     * "All media" is every file, not the ones nobody has filed.
     *
     * It used to be the null-folder bucket — an ordinary shelf wearing the
     * name of the whole library — so filing a picture onto a shelf took it
     * *out* of All media, and the one place an operator could rely on to hold
     * everything held only the leftovers. Its own tooltip said "Everything,
     * filed or not" while the filter said otherwise.
     */
    () => media.filter((a) => a.kind !== 'audio' && (shelf === null || (a.folderId ?? null) === shelf)),
    [media, shelf]
  )

  /** The asset on the media layer right now, if the audience can see it. */
  const liveMediaId =
    program.live && !program.blackout && program.media ? program.media.assetId ?? null : null
  /*
   * On the media layer but not on the wall: the output is off, or blacked out.
   * Marked the way the slide grid marks a held slide, so an operator can see
   * what will appear the moment the output goes on.
   */
  const heldMediaId = !liveMediaId && program.media ? program.media.assetId ?? null : null
  const heldWhy = program.blackout ? 'blacked out' : 'the output is off'

  const countIn = useCallback(
    (id: Id | null) =>
      media.filter((a) => a.kind !== 'audio' && (id === null || (a.folderId ?? null) === id)).length,
    [media]
  )

  /* ------------------------------------------------------------ import */

  const importFiles = useCallback(async () => {
    setBusy(true)
    try {
      const picked = await window.autosermon['doc:openDialog'](
        [{ name: 'Media', extensions: [...IMAGE_EXT, ...VIDEO_EXT] }],
        true
      )
      if (picked.canceled || picked.paths.length === 0) return
      const added = await window.autosermon['media:import'](picked.paths)
      // Straight onto the shelf that is open, which is where the operator is
      // looking — otherwise every import lands at the root and has to be moved.
      if (shelf) {
        for (const asset of added) await window.autosermon['media:update'](asset.id, { folderId: shelf })
      }
      await refreshLibrary()
      push('success', `Added ${added.length} file${added.length === 1 ? '' : 's'}.`)
    } catch (err) {
      push('error', `Could not add that media. ${err instanceof Error ? err.message : ''}`.trim())
    } finally {
      setBusy(false)
    }
  }, [push, refreshLibrary, shelf])

  /**
   * Files dragged in from the desktop.
   *
   * The obvious gesture for "put this picture in my library", and it did
   * nothing: the dock only listened for its own tiles. Electron removed
   * `File.path`, so the paths come from the preload bridge — the importer
   * copies the original file rather than re-encoding bytes the renderer read.
   */
  const [fileOver, setFileOver] = useState(false)

  const carriesFiles = (e: React.DragEvent): boolean =>
    Array.from(e.dataTransfer.types).includes('Files')

  const onFileDragOver = (e: React.DragEvent): void => {
    if (!carriesFiles(e)) return
    e.preventDefault()
    e.dataTransfer.dropEffect = 'copy'
    setFileOver(true)
  }

  const onFileDrop = (e: React.DragEvent): boolean => {
    if (!carriesFiles(e)) return false
    e.preventDefault()
    e.stopPropagation()
    setFileOver(false)
    const paths = Array.from(e.dataTransfer.files)
      .map((f) => window.autosermon.pathForFile(f))
      .filter(Boolean)
    if (paths.length === 0) {
      push('warn', 'Could not read that file. Use Add media instead.')
      return true
    }
    void (async () => {
      try {
        const added = await window.autosermon['media:import'](paths)
        if (shelf) {
          for (const a of added) await window.autosermon['media:update'](a.id, { folderId: shelf })
        }
        await refreshLibrary()
        push('success', `Added ${added.length} file${added.length === 1 ? '' : 's'}.`)
      } catch (err) {
        push('error', `Could not add that media. ${err instanceof Error ? err.message : ''}`.trim())
      }
    })()
    return true
  }

  /* ------------------------------------------------------- reordering */

  /** Writes the shelf's order after a drop, then lets the snapshot catch up. */
  const commitOrder = useCallback(
    async (ids: Id[]) => {
      try {
        await window.autosermon['media:reorder'](ids, shelf)
        await refreshLibrary()
      } catch (err) {
        push('error', `Could not save that order. ${err instanceof Error ? err.message : ''}`.trim())
      }
    },
    [push, refreshLibrary, shelf]
  )

  const onCellDragStart = (id: Id) => (e: React.DragEvent) => {
    e.dataTransfer.effectAllowed = 'copyMove'
    e.dataTransfer.setData(MEDIA_DRAG, id)
    setDragId(id)
  }

  const onCellDragOver = (id: Id) => (e: React.DragEvent) => {
    if (!dragId || dragId === id) return
    e.preventDefault()
    e.dataTransfer.dropEffect = 'move'
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect()
    const after = e.clientX > r.left + r.width / 2
    setDropOn((prev) => (prev && prev.id === id && prev.after === after ? prev : { id, after }))
  }

  const onCellDrop = (id: Id) => (e: React.DragEvent) => {
    if (onFileDrop(e)) return
    e.preventDefault()
    // The grid has its own drop handler for the empty space after the last
    // cell. Without this both would run and the second would win.
    e.stopPropagation()
    const from = dragId ?? e.dataTransfer.getData(MEDIA_DRAG)
    const target = dropOn?.id === id ? dropOn : { id, after: false }
    setDragId(null)
    setDropOn(null)
    if (!from || from === id) return

    const ids = shown.map((a) => a.id)
    const anchor = ids.indexOf(id)
    if (anchor < 0) return
    const insertAt = anchor + (target.after ? 1 : 0)
    const without = ids.filter((x) => x !== from)
    const shift = ids.indexOf(from) < insertAt ? 1 : 0
    without.splice(Math.max(0, insertAt - shift), 0, from)
    void commitOrder(without)
  }

  const onGridDrop = (e: React.DragEvent): void => {
    if (onFileDrop(e)) return
    e.preventDefault()
    const from = dragId ?? e.dataTransfer.getData(MEDIA_DRAG)
    setDragId(null)
    setDropOn(null)
    if (!from) return
    const ids = shown.map((a) => a.id).filter((x) => x !== from)
    ids.push(from)
    void commitOrder(ids)
  }

  /* ---------------------------------------------------------- shelves */

  /** Hovering a shelf mid-drag opens it, so a cross-shelf move is one gesture. */
  const onShelfDragOver = (id: Id | null) => (e: React.DragEvent) => {
    if (!dragId) return
    e.preventDefault()
    e.dataTransfer.dropEffect = 'move'
    if (shelf === id || hoverShelf.current !== null) return
    hoverShelf.current = window.setTimeout(() => {
      hoverShelf.current = null
      setShelf(id)
    }, 350)
  }

  const clearHover = (): void => {
    if (hoverShelf.current !== null) window.clearTimeout(hoverShelf.current)
    hoverShelf.current = null
  }

  const onShelfDrop = (id: Id | null) => (e: React.DragEvent) => {
    e.preventDefault()
    e.stopPropagation()
    clearHover()
    const from = dragId ?? e.dataTransfer.getData(MEDIA_DRAG)
    setDragId(null)
    setDropOn(null)
    if (!from) return
    void (async () => {
      try {
        await window.autosermon['media:update'](from, { folderId: id })
        await refreshLibrary()
      } catch (err) {
        push('error', `Could not move that file. ${err instanceof Error ? err.message : ''}`.trim())
      }
    })()
  }

  const saveFolder = useCallback(
    async (folder: Folder) => {
      try {
        await window.autosermon['media:saveFolder'](folder)
        await refreshLibrary()
      } catch (err) {
        push('error', `Could not save that shelf. ${err instanceof Error ? err.message : ''}`.trim())
      }
    },
    [push, refreshLibrary]
  )

  /** Right-clicking the space around the tiles, not a tile. */
  const blankMenu = (): MenuItemSpec[] => [
    { label: 'Add media…', onSelect: () => void importFiles() },
    { label: 'New shelf', onSelect: () => setPrompt({ kind: 'newFolder', value: '' }) },
    { sep: true },
    {
      label: 'Clear media layer',
      disabled: !program.media,
      onSelect: () => void clearMediaLayer()
    },
    { label: 'Open media library…', onSelect: () => setOverlay({ mediaModal: 'media' }) }
  ]

  const shelfMenu = (f: Folder): MenuItemSpec[] => [
    { label: 'Open', onSelect: () => setShelf(f.id) },
    { label: 'Rename', onSelect: () => setPrompt({ kind: 'renameFolder', id: f.id, value: f.name }) },
    { sep: true },
    { label: 'Delete', danger: true, onSelect: () => setConfirm(f) }
  ]

  /**
   * Sends the asset to the program's media layer.
   *
   * This is the layer under the slides, so a background put up here stays up
   * while verses and slides come and go on top of it — the same split
   * ProPresenter draws between Media and Slide.
   */
  const sendToOutput = useCallback(
    (a: MediaAsset) => {
      /*
       * Idempotent on purpose — never a toggle.
       *
       * Chromium fires click, click, dblclick for a double click. If clicking
       * took the media back off, double-clicking a tile to make a slide would
       * send the background and instantly retract it. Taking it down is an
       * explicit action instead: the tile's menu, the dock's own menu, or
       * Clear ▾ in the Program panel.
       */
      void showMedia(backgroundForAsset(a))
    },
    [showMedia]
  )

  const assetMenu = (a: MediaAsset): MenuItemSpec[] => [
    // It used to call sendToOutput either way, so "Take off" put the media straight back up.
    program.media?.assetId === a.id
      ? { label: 'Take off the media layer', onSelect: () => void clearMediaLayer() }
      : { label: 'Send to media layer', onSelect: () => sendToOutput(a) },
    { label: 'Add as slide', onSelect: () => onAddSlide(a) },
    {
      label: 'Move to',
      items: [
        {
          label: 'Unfiled',
          checked: (a.folderId ?? null) === null,
          onSelect: () => void moveTo(a.id, null)
        },
        ...folders.map((f) => ({
          label: f.name,
          checked: a.folderId === f.id,
          onSelect: () => void moveTo(a.id, f.id)
        }))
      ]
    },
    { label: 'Show in folder', onSelect: () => void window.autosermon['media:reveal'](a.id) },
    { sep: true },
    { label: 'Open media library…', onSelect: () => setOverlay({ mediaModal: 'media' }) },
    { sep: true },
    {
      label: 'Delete',
      danger: true,
      // After asking, as the media window does: slides using it lose their background.
      onSelect: () => setDoomed(a)
    }
  ]

  const moveTo = useCallback(
    async (id: Id, folderId: Id | null) => {
      await window.autosermon['media:update'](id, { folderId })
      await refreshLibrary()
    },
    [refreshLibrary]
  )

  /* ----------------------------------------------------------- render */

  return (
    <div
      className={cx(s.dock, fileOver && s.dockFileOver)}
      data-media-dock
      onDragOver={onFileDragOver}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setFileOver(false)
      }}
      onDrop={onFileDrop}
    >
      <div className={s.dockHead}>
        <span className="label">Media</span>
        {/*
          Shelves pan sideways on purpose when a church has more of them than
          fit — data-hscroll is how the resize audit is told the difference
          between that and a row that simply does not fit.
        */}
        <div className={s.dockShelves} data-hscroll onDragLeave={clearHover}>
          {/*
            Stock comes first: it is what a church has before it has anything
            of its own, so it is the shelf they need on their first Sunday.
          */}
          <button
            type="button"
            className={cx(s.shelf, s.shelfStock, stockOpen && s.shelfOn)}
            title="Free images and video"
            onClick={() => setStockOpen(true)}
          >
            <GlobeIcon size={10} />
            Stock
          </button>
          {/* The shelves after this one hold the church's own files. */}
          <span className={s.shelfDivide} aria-hidden />
          <button
            type="button"
            className={cx(s.shelf, !stockOpen && shelf === null && s.shelfOn)}
            onClick={() => {
              setStockOpen(false)
              setShelf(null)
            }}
            onDragOver={onShelfDragOver(null)}
            onDrop={onShelfDrop(null)}
          >
            All media
            <span className={s.shelfCount}>{countIn(null)}</span>
          </button>
          {folders.map((f) => (
            <button
              key={f.id}
              type="button"
              className={cx(s.shelf, !stockOpen && shelf === f.id && s.shelfOn)}
              onClick={() => {
                setStockOpen(false)
                setShelf(f.id)
              }}
              onContextMenu={(e) => openAt(e, shelfMenu(f))}
              onDragOver={onShelfDragOver(f.id)}
              onDrop={onShelfDrop(f.id)}
            >
              <FolderIcon size={11} />
              {f.name}
              <span className={s.shelfCount}>{countIn(f.id)}</span>
            </button>
          ))}
          <button
            type="button"
            className={s.shelfAdd}
            title="New shelf"
            aria-label="New media shelf"
            onClick={() => setPrompt({ kind: 'newFolder', value: '' })}
          >
            +
          </button>
        </div>
        <span className="spacer" />
        <Button size="xs" disabled={busy} onClick={() => void importFiles()}>
          Add media
        </Button>
      </div>

      {stockOpen ? (
        <StockShelf />
      ) : shown.length === 0 ? (
        <div className={s.dockEmpty} onContextMenu={(e) => openAt(e, blankMenu())}>
          <p className={s.dockEmptyText}>{media.length === 0 ? 'No media yet' : 'This shelf is empty'}</p>
        </div>
      ) : (
        <div
          className={cx(s.dockGrid, 'scroll')}
          onDragOver={(e) => {
            if (carriesFiles(e)) onFileDragOver(e)
            else if (dragId) e.preventDefault()
          }}
          onDrop={onGridDrop}
          onContextMenu={(e) => {
            // Only the space around the tiles; a tile's own menu wins.
            if (e.target !== e.currentTarget) return
            openAt(e, blankMenu())
          }}
        >
          {shown.map((a) => (
            <button
              key={a.id}
              type="button"
              className={cx(
                s.dockCell,
                dragId === a.id && s.dockCellDragging,
                dropOn?.id === a.id && (dropOn.after ? s.dockCellDropAfter : s.dockCellDropBefore),
                // The slide grid's marks: solid when the congregation is
                // looking at it, dashed when it is up but not showing.
                liveMediaId === a.id && s.dockCellLive,
                heldMediaId === a.id && s.dockCellHeld
              )}
              title={
                heldMediaId === a.id
                  ? `${a.name} · on the media layer, but ${heldWhy}`
                  : `${a.name} · ${a.kind} · ${bytes(a.size)}`
              }
              data-media-live={liveMediaId === a.id || undefined}
              data-media-held={heldMediaId === a.id || undefined}
              data-asset-id={a.id}
              draggable
              onDragStart={onCellDragStart(a.id)}
              onDragOver={onCellDragOver(a.id)}
              onDrop={onCellDrop(a.id)}
              onDragEnd={() => {
                setDragId(null)
                setDropOn(null)
                clearHover()
              }}
              onClick={() => sendToOutput(a)}
              onDoubleClick={() => onAddSlide(a)}
              onContextMenu={(e) => openAt(e, assetMenu(a))}
            >
              <span className={s.dockThumb}>
                {a.thumb ? (
                  <img src={a.thumb} alt="" draggable={false} />
                ) : a.kind === 'video' ? (
                  <video src={assetUrl(a)} muted playsInline preload="metadata" />
                ) : (
                  <img src={assetUrl(a)} alt="" draggable={false} />
                )}
              </span>
              <span className={s.dockName}>{a.name}</span>
            </button>
          ))}
        </div>
      )}

      <PromptDialog
        open={prompt !== null}
        title={prompt?.kind === 'renameFolder' ? 'Rename shelf' : 'New shelf'}
        label="Name"
        defaultValue={prompt?.value ?? ''}
        confirmLabel={prompt?.kind === 'renameFolder' ? 'Rename' : 'Create'}
        onSubmit={(value) => {
          if (!prompt) return
          const id = prompt.kind === 'renameFolder' ? prompt.id! : newId()
          void saveFolder({ id, name: value, parentId: null }).then(() => {
            if (prompt.kind === 'newFolder') setShelf(id)
          })
        }}
        onClose={() => setPrompt(null)}
      />

      <ConfirmDialog
        open={confirm !== null}
        title="Delete shelf"
        confirmLabel="Delete"
        danger
        message={`Delete “${confirm?.name ?? ''}”? Its media stays in All media.`}
        onConfirm={() => {
          if (!confirm) return
          void (async () => {
            await window.autosermon['media:deleteFolder'](confirm.id)
            await refreshLibrary()
            setShelf((cur) => (cur === confirm.id ? null : cur))
          })()
        }}
        onClose={() => setConfirm(null)}
      />
      {/* The same question, in the same words, as the media window's Delete. */}
      <ConfirmDialog
        open={doomed !== null}
        title="Delete this media file?"
        danger
        confirmLabel="Delete"
        message={
          doomed
            ? `${doomed.name} will be removed from the media library. Slides using it will lose their background.`
            : ''
        }
        onConfirm={() => {
          if (!doomed) return
          const asset = doomed
          void (async () => {
            try {
              await window.autosermon['media:delete'](asset.id)
              await refreshLibrary()
              push('info', `${asset.name} deleted.`)
            } catch (err) {
              push('error', `Could not delete that file. ${err instanceof Error ? err.message : ''}`.trim())
            }
          })()
        }}
        onClose={() => setDoomed(null)}
      />
      {menu}
    </div>
  )
}

/** What a dropped asset becomes on the deck. Exported so the screen can use it. */
export { slideForAsset }

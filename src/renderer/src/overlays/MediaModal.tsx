/**
 * "Add media" — the one place images and video enter a service.
 *
 * Three sources: Upload runs a file dialog and imports into the media library,
 * Media library browses what is already there, and Network starts the LAN
 * server and hands over the upload URL. Where the result lands depends on
 * context: inside the slide editor it becomes a layer on the current slide,
 * from the Service screen it becomes a new slide on the active item.
 *
 * There was a fourth, Web, for a YouTube, Vimeo or file link. The screens
 * show only what is in the media library (their pages load nothing from the
 * internet, and a slide's HTML takes no players), so every slide it made was
 * blank on every screen. It is gone until a link can be brought into the
 * library first.
 */
import { tr, trn } from '@shared/i18n'
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import type { Id, MediaAsset, MediaCrop, MediaFit, MediaLayer, Slide } from '@shared/types'
import { CANVAS, makeId } from '@shared/defaults'
import { browsableMedia } from '@shared/media'
import { assetFit } from '@shared/media-fit'
import { folded } from '@shared/words'
import { useStore } from '@/store'
import { Button, Input, Modal, Spinner, useToast, cx } from '@/components/ui'
import { DeleteMediaDialog } from '@/components/media/DeleteMedia'
import { bytes } from '@/lib/format'
import { useAssetResolver } from '@/lib/assets'
import { WINDOW_FROM, wantsPreview, windowRow } from '@/lib/mediaBin'
import { previewSettled, requestPreviews, subscribePreviews } from '@/lib/mediaPreviews'
import { FIRST_ROWS, GRID_COLS as COLS, drawnRows, spacerHeights } from './mediaGrid'
import { sendEditorMedia, type PickOutcome } from './editor/media-pick'
import { sendMediaPick } from '@/lib/mediaPick'
import s from './overlays.module.css'

type Mode = 'sources' | 'library' | 'network'
type MediaKind = 'image' | 'video'

const IMAGE_EXT = ['png', 'jpg', 'jpeg', 'gif', 'webp', 'avif', 'bmp']
// What Chromium plays; the importer refuses AVI, MKV and the rest (main/services/media.ts).
const VIDEO_EXT = ['mp4', 'mov', 'webm', 'm4v']

/** Media files are served to the renderer over the asset:// protocol. */
const assetUrl = (a: MediaAsset): string => `asset://media/${encodeURIComponent(a.file)}`

const fullRect = { x: 0, y: 0, w: CANVAS.width, h: CANVAS.height }

const mediaLayer = (kind: MediaKind, name: string, assetId: Id): MediaLayer => ({
  id: makeId(),
  kind,
  name,
  rect: { ...fullRect },
  rotation: 0,
  opacity: 1,
  visible: true,
  locked: false,
  assetId,
  url: null,
  fit: 'cover',
  loop: kind === 'video',
  autoplay: kind === 'video',
  muted: true,
  radius: 0
})

const mediaSlide = (
  kind: MediaKind,
  name: string,
  assetId: Id,
  fitted: { fit: MediaFit; crop?: MediaCrop } = { fit: 'cover' }
): Slide => ({
  id: makeId(),
  kind,
  title: name,
  background: {
    type: kind,
    value: '',
    assetId,
    ...fitted,
    loop: true,
    autoplay: true,
    muted: true
  },
  layers: [],
  transition: { kind: 'fade', duration: 220 }
})

/** A file from the media library, the only place the screens can show one from. */
interface Choice {
  kind: MediaKind
  name: string
  assetId: Id
}

/* ------------------------------------------------------- library grid */

/**
 * How long the grid rests on a set of tiles before asking for their posters.
 * A little after the media dock under this window asks for its own, so the
 * window's tiles are the ones asked for (lib/mediaPreviews.ts keeps the last ask).
 */
const PREVIEW_REST_MS = 160

const tileGlyph = (kind: MediaAsset['kind']): React.ReactElement => (
  <svg width={16} height={16} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <rect x="3" y="4" width="18" height="16" rx="2" />
    {kind === 'video' ? <path d="M7 4v16M17 4v16M3 9h4M3 15h4M17 9h4M17 15h4" /> : <path d="m21 16-5-5-9 9" />}
  </svg>
)

/**
 * A file with no picture yet: an icon while its poster is made, as the media
 * dock shows it. Once the main process has answered without one, a picture
 * shows the file the screens show (the lighter copy of a huge one); a video
 * keeps its icon rather than opening a player per tile.
 */
const NoPicture: React.FC<{ asset: MediaAsset; loading: 'lazy' | 'eager' }> = ({ asset, loading }) => {
  const settled = useSyncExternalStore(subscribePreviews, () => previewSettled(asset.id))
  const resolveAsset = useAssetResolver()
  if (asset.kind === 'image' && settled) {
    return <img src={resolveAsset(asset.id) ?? assetUrl(asset)} alt="" draggable={false} loading={loading} decoding="async" />
  }
  return tileGlyph(asset.kind)
}

const KIND_NAME: Record<MediaAsset['kind'], string> = { get image() { return tr('image') }, get video() { return tr('video') }, get audio() { return tr('audio') } }

/** One file. Memoised: a click draws the tile chosen and the one it took over from, not the grid. */
const MediaTile = React.memo(function MediaTile({
  asset,
  at,
  selected,
  eager,
  onSelect,
  onChoose
}: {
  asset: MediaAsset
  /** Its place in the grid, for finding which tile has the keyboard. */
  at: number
  selected: boolean
  /** Its picture loads at once: the rows of a long grid are put in the page only near the view. */
  eager: boolean
  onSelect: (id: Id) => void
  onChoose: (asset: MediaAsset) => void
}) {
  const loading = eager ? 'eager' : 'lazy'
  return (
    <button
      type="button"
      data-media-at={at}
      className={cx(s.mediaCell, selected && s.mediaCellOn)}
      title={`${asset.name} · ${bytes(asset.size)}`}
      aria-pressed={selected}
      onClick={() => onSelect(asset.id)}
      onDoubleClick={() => onChoose(asset)}
    >
      <span className={s.mediaThumb}>
        {asset.thumb ? (
          <img src={asset.thumb} alt="" draggable={false} loading={loading} decoding="async" />
        ) : (
          <NoPicture asset={asset} loading={loading} />
        )}
      </span>
      <span className={s.mediaName}>{asset.name}</span>
      <span className={s.mediaMeta}>
        {KIND_NAME[asset.kind]} · {bytes(asset.size)}
      </span>
    </button>
  )
})

/**
 * The Media library's files.
 *
 * Above WINDOW_FROM files only the rows near the view are in the page, moved
 * a few rows at a time, as the media dock does (lib/mediaBin.ts); spacers keep
 * the scroll bar as it was. A short library is all in the page. Posters are
 * asked for the tiles the grid rests on, and a video never gets a player.
 */
const LibraryGrid = React.memo(function LibraryGrid({
  assets,
  query,
  selected,
  onSelect,
  onChoose
}: {
  assets: MediaAsset[]
  /** The search the files were found by. */
  query: string
  selected: Id | null
  onSelect: (id: Id) => void
  onChoose: (asset: MediaAsset) => void
}) {
  const gridRef = useRef<HTMLDivElement>(null)
  /** From one row's top to the next, measured; nought until then. */
  const [pitch, setPitch] = useState(0)
  const [viewHeight, setViewHeight] = useState(300)
  /** Where the rows in the page start: it changes only when a scroll crosses a step. */
  const [firstRow, setFirstRow] = useState(0)

  const windowed = assets.length > WINDOW_FROM
  const rows = Math.ceil(assets.length / COLS)
  const rowsOnScreen = pitch > 0 ? Math.ceil(viewHeight / pitch) + 1 : FIRST_ROWS
  const drawn = windowed ? drawnRows(firstRow, rows, rowsOnScreen, pitch > 0) : { start: 0, end: rows }
  const from = drawn.start * COLS
  const to = Math.min(assets.length, drawn.end * COLS)

  // Read by the scroll handler and the poster timer, which outlive the render that made them.
  const live = useRef({ assets, pitch, rows, rowsOnScreen, windowed })
  live.current = { assets, pitch, rows, rowsOnScreen, windowed }

  /*
   * The row pitch and the view's height: from two drawn rows, so the spacers
   * stay true over thousands of rows. Read after each draw, which lays the
   * grid out before the paint anyway, so a font come in late is caught too.
   */
  const measure = useCallback(() => {
    const grid = gridRef.current
    if (!grid || grid.clientHeight === 0) return
    setViewHeight((h) => (h === grid.clientHeight ? h : grid.clientHeight))
    const tiles = grid.querySelectorAll<HTMLElement>('[data-media-at]')
    if (tiles.length <= COLS) return
    const next = tiles[COLS].getBoundingClientRect().top - tiles[0].getBoundingClientRect().top
    if (next > 0) setPitch((p) => (Math.abs(p - next) < 0.01 ? p : next))
  }, [])
  useLayoutEffect(measure)
  useEffect(() => {
    const grid = gridRef.current
    if (!grid || typeof ResizeObserver === 'undefined') return
    const watch = new ResizeObserver(() => measure())
    watch.observe(grid)
    return () => watch.disconnect()
  }, [measure])

  /** The first row on screen, kept as the grid scrolls. */
  const topRow = useRef(0)
  const previewTimer = useRef<number | null>(null)
  const askPreviews = useCallback(() => {
    if (previewTimer.current !== null) window.clearTimeout(previewTimer.current)
    previewTimer.current = window.setTimeout(() => {
      previewTimer.current = null
      const { assets: list, rowsOnScreen: showing } = live.current
      const start = Math.min(list.length, topRow.current * COLS)
      const end = Math.min(list.length, (topRow.current + showing) * COLS)
      const ids = list
        .slice(start, end)
        .filter(wantsPreview)
        .map((a) => a.id)
      if (ids.length > 0) requestPreviews(ids)
    }, PREVIEW_REST_MS)
  }, [])
  // Asked again whenever what is on screen may have changed without a scroll: a search, a poster come in.
  useEffect(() => askPreviews(), [assets, rowsOnScreen, askPreviews])
  useEffect(
    () => () => {
      if (previewTimer.current !== null) window.clearTimeout(previewTimer.current)
    },
    []
  )

  const onScroll = useCallback(() => {
    const grid = gridRef.current
    const { pitch: step, rows: count, rowsOnScreen: showing, windowed: long } = live.current
    if (!grid || step <= 0) return
    const row = Math.max(0, Math.floor(grid.scrollTop / step))
    if (long) {
      const next = windowRow(row)
      /*
       * The tile with the keyboard leaves the page with its row: the grid
       * takes the keyboard instead, so keys pressed next stay in the dialog
       * rather than falling to the page and moving the live output.
       */
      const focused = document.activeElement
      const at = Math.floor(Number(focused?.closest('[data-media-at]')?.getAttribute('data-media-at')) / COLS)
      const stays = drawnRows(next, count, showing, true)
      if (focused && grid.contains(focused) && Number.isInteger(at) && (at < stays.start || at >= stays.end)) {
        grid.focus({ preventScroll: true })
      }
      setFirstRow(next)
    }
    if (row === topRow.current) return
    topRow.current = row
    askPreviews()
  }, [askPreviews])

  // A new search starts at the top of what it found.
  useEffect(() => {
    topRow.current = 0
    setFirstRow(0)
    if (gridRef.current) gridRef.current.scrollTop = 0
  }, [query])

  // Spacers for the rows not drawn; none before the grid is measured, when it draws its first rows only.
  const spacers = windowed && pitch > 0 ? spacerHeights(drawn, rows, pitch) : { before: 0, after: 0 }
  const tiles: React.ReactNode[] = []
  if (spacers.before > 0) tiles.push(<div key="before" aria-hidden style={{ gridColumn: '1 / -1', height: spacers.before }} />)
  for (let i = from; i < to; i++) {
    const asset = assets[i]
    tiles.push(
      <MediaTile
        key={asset.id}
        asset={asset}
        at={i}
        selected={selected === asset.id}
        eager={windowed}
        onSelect={onSelect}
        onChoose={onChoose}
      />
    )
  }
  if (spacers.after > 0) tiles.push(<div key="after" aria-hidden style={{ gridColumn: '1 / -1', height: spacers.after }} />)

  return (
    <div ref={gridRef} className={s.mediaGrid} tabIndex={-1} onScroll={onScroll}>
      {tiles}
    </div>
  )
})

export const MediaModal: React.FC = () => {
  const target = useStore((st) => st.mediaModal)
  // A PowerPoint deck's slide pictures are the slides' own, and are not listed here.
  const allMedia = useStore((st) => st.media)
  const media = useMemo(() => browsableMedia(allMedia), [allMedia])
  const server = useStore((st) => st.server)
  const setOverlay = useStore((st) => st.setOverlay)
  const refreshServer = useStore((st) => st.refreshServer)
  const refreshLibrary = useStore((st) => st.refreshLibrary)
  /*
   * The upload page, which is off until switched on. The Network tab used to
   * hand out its address regardless, and that address answered "turned off".
   */
  const uploadOn = useStore((st) => st.settings?.network.remoteMedia.enabled ?? false)
  const uploadPin = useStore((st) => Boolean(st.settings?.network.remoteMedia.pin))
  const patchSettings = useStore((st) => st.patchSettings)
  const { push } = useToast()

  const [mode, setMode] = useState<Mode>('sources')
  const [busy, setBusy] = useState(false)
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState<Id | null>(null)
  /** What Delete is asking about. */
  const [doomed, setDoomed] = useState<MediaAsset[] | null>(null)
  const [serverError, setServerError] = useState<string | null>(null)
  const [starting, setStarting] = useState(false)

  const open = target !== null
  const close = useCallback(() => setOverlay({ mediaModal: null }), [setOverlay])

  useEffect(() => {
    if (!open) return
    // A pick is nearly always from what is already in the library, and
    // "Open media library…" means exactly that — not the chooser of sources.
    setMode(target === 'pick' || target === 'library' ? 'library' : 'sources')
    setQuery('')
    setSelected(null)
    setServerError(null)
  }, [open, target])

  const wantsVideo = target === 'video'
  const wantsImage = target === 'image'
  // One library file for a caller, such as a slide's media action: see lib/mediaPick.ts.
  const picking = target === 'pick'
  /*
   * A file brought in here is for a slide, a deck or a slide's action — all
   * but "Open media library…" from the dock — and is kept out of the dock
   * (media:import forSlides): every picture put on a slide used to land in
   * the dock as well and fill it up.
   */
  const forSlides = target !== null && target !== 'library'

  // Image and video are only ever asked for by the slide editor, where the pick goes on the slide.
  const inEditor = useStore((st) => st.editorOpen || st.overlayEditor !== null)
  const title = wantsVideo ? tr('Choose video') : wantsImage ? tr('Choose image') : picking || inEditor ? tr('Choose media') : tr('Add media')

  /* ------------------------------------------------------------ apply */

  const applyAll = useCallback(
    async (choices: Choice[]): Promise<void> => {
      if (!choices.length) return
      const st = useStore.getState()

      // A pick goes to whoever asked for it.
      if (picking) {
        if (!sendMediaPick(choices[0].assetId)) push('error', tr('Could not use that file; try again.'))
        return
      }

      /*
       * Inside the slide editor, or the props and message theme editors (which
       * set overlayEditor, not editorOpen), the pick goes to the editor, which puts it in
       * its own copy — a layer, the selected layer's file or the background,
       * whichever it asked for. This used to write the layer into the saved
       * item as well as the editor adding one: two pictures from one upload.
       * See editor/media-pick.ts.
       */
      if (st.editorOpen || st.overlayEditor) {
        // Every file chosen goes in, a layer each: an upload of three pictures was one picture.
        const outcomes: PickOutcome[] = []
        for (const choice of choices) {
          const layer = mediaLayer(choice.kind, choice.name, choice.assetId)
          const outcome = sendEditorMedia({ ...choice, layer })
          if (!outcome) {
            push('error', tr('Could not reach the slide editor; close it and try again.'))
            return
          }
          outcomes.push(outcome)
        }
        // Said as it happened: the first pick may have replaced a picture or set the background.
        const more = outcomes.length - 1
        const { name } = choices[0]
        const lead =
          outcomes[0] === 'replaced'
            ? more > 0
              ? trn(more, 'Replaced with {name}. Added {n} more.', 'Replaced with {name}. Added {n} more.', { name })
              : tr('Replaced with {name}.', { name })
            : outcomes[0] === 'background'
              ? more > 0
                ? trn(more, 'Background set to {name}. Added {n} more.', 'Background set to {name}. Added {n} more.', { name })
                : tr('Background set to {name}.', { name })
              : null
        if (lead) push('success', lead)
        else push('success', choices.length === 1 ? tr('Added {name}.', { name }) : trn(choices.length, 'Added {n} file.', 'Added {n} files.'))
        return
      }

      // From the Service screen each choice becomes its own slide.
      // A library file goes in fitted as the media dock's Fit menu says.
      const fitOf = (id: Id) => {
        const asset = st.media.find((m) => m.id === id)
        return asset ? assetFit(asset, 'cover') : undefined
      }
      const slides = choices.map((c) => mediaSlide(c.kind, c.name, c.assetId, fitOf(c.assetId)))
      /*
       * Nothing open means nothing to add to — the same guard the media
       * dock's own drop and double-click already keep. This used to make a
       * throwaway "Media" item instead, which also silently filed itself
       * into whatever running order was open and switched the deck to it.
       */
      const itemId = st.activeItemId
      if (!itemId) {
        push('warn', tr('Open a presentation first.'))
        return
      }
      await st.addSlides(itemId, slides)
      const after = useStore.getState().items.find((i) => i.id === itemId)
      if (after) st.selectSlide(Math.max(0, after.slides.length - 1))
      push('success', trn(slides.length, 'Added {n} slide.', 'Added {n} slides.'))
    },
    [picking, push]
  )

  const choose = useCallback(
    async (choices: Choice[]) => {
      setBusy(true)
      try {
        await applyAll(choices)
        close()
      } catch (err) {
        push('error', tr('Could not add that media. {reason}', { reason: err instanceof Error ? err.message : '' }).trim())
      } finally {
        setBusy(false)
      }
    },
    [applyAll, close, push]
  )

  /* ----------------------------------------------------------- upload */

  /**
   * Files dragged in from the desktop.
   *
   * The same gesture the dock accepts, for the same reason: dragging a
   * picture onto a media library is what people expect to work. Electron
   * removed `File.path`, so the paths come from the preload bridge. An empty
   * library takes them too: that is the first time anyone tries it.
   */
  const [fileOver, setFileOver] = useState(false)

  const importPaths = useCallback(
    async (paths: string[]) => {
      if (paths.length === 0) {
        push('warn', tr('Could not read that file; use Upload instead.'))
        return
      }
      setBusy(true)
      try {
        // The main process says what it left out and why; what came in is said here, as the dock does.
        const added = await window.autosermon['media:import'](paths, { forSlides })
        await useStore.getState().refreshLibrary(['media'])
        if (forSlides) {
          // Kept out of the library list, so it goes where it was asked for at once, as an uploaded file does.
          const usable = added.filter((a) => (wantsVideo ? a.kind === 'video' : wantsImage ? a.kind === 'image' : a.kind !== 'audio'))
          if (usable.length) {
            await choose(
              (picking ? usable.slice(0, 1) : usable).map((a) => ({ kind: a.kind === 'video' ? 'video' : 'image', name: a.name, assetId: a.id }))
            )
          } else if (added.length) {
            push('warn', wantsVideo ? tr('That is not a video. Drop a video file.') : wantsImage ? tr('That is not a picture. Drop a picture file.') : tr('Only pictures and videos can go on a slide.'))
          }
          return
        }
        if (added.length) push('success', trn(added.length, 'Added {n} file.', 'Added {n} files.'))
      } catch (err) {
        push('error', tr('Could not add that media. {reason}', { reason: err instanceof Error ? err.message : '' }).trim())
      } finally {
        setBusy(false)
      }
    },
    [push, forSlides, wantsVideo, wantsImage, picking, choose]
  )

  const upload = useCallback(async () => {
    const filters = wantsVideo
      ? [{ name: tr('Videos'), extensions: VIDEO_EXT }]
      : wantsImage
        ? [{ name: tr('Images'), extensions: IMAGE_EXT }]
        : [
            { name: tr('Images and videos'), extensions: [...IMAGE_EXT, ...VIDEO_EXT] },
            { name: tr('Images'), extensions: IMAGE_EXT },
            { name: tr('Videos'), extensions: VIDEO_EXT }
          ]
    setBusy(true)
    try {
      // A pick takes one file, like the image and video asks: the rest would be imported and left unused.
      const picked = await window.autosermon['doc:openDialog'](filters, !wantsVideo && !wantsImage && !picking)
      if (picked.canceled || !picked.paths.length) return
      const assets = await window.autosermon['media:import'](picked.paths, { forSlides })
      if (!assets.length) return
      await refreshLibrary(['media'])
      await choose(
        assets
          .filter((a) => a.kind !== 'audio')
          .map((a) => ({ kind: a.kind === 'video' ? 'video' : 'image', name: a.name, assetId: a.id }))
      )
    } catch (err) {
      push('error', tr('Import failed. {reason}', { reason: err instanceof Error ? err.message : '' }).trim())
    } finally {
      setBusy(false)
    }
  }, [wantsVideo, wantsImage, picking, forSlides, refreshLibrary, choose, push])

  /* ---------------------------------------------------------- network */

  const openNetwork = useCallback(async () => {
    setMode('network')
    setServerError(null)
    setStarting(true)
    try {
      const status = await window.autosermon['server:status']()
      if (!status.running) await window.autosermon['server:start']()
      await refreshServer()
    } catch (err) {
      setServerError(err instanceof Error ? err.message : String(err))
    } finally {
      setStarting(false)
    }
  }, [refreshServer])

  const lanUrl = server.mediaUrl ?? (server.url ? `${server.url.replace(/\/$/, '')}/media` : null)

  /* ---------------------------------------------------------- library */

  const browsable = useMemo(() => {
    const q = folded(query.trim())
    return media
      .filter((a) => (wantsVideo ? a.kind === 'video' : wantsImage ? a.kind === 'image' : a.kind !== 'audio'))
      .filter((a) => !q || folded(a.name).includes(q))
    // No sort: the store already hands these back in the order the operator
    // set in the media dock. Re-sorting by import date here made the same
    // library look different depending on which surface was showing it.
  }, [media, query, wantsVideo, wantsImage])

  const selectedAsset = browsable.find((a) => a.id === selected) ?? null

  // Double-click: the file goes in at once.
  const chooseAsset = useCallback(
    (a: MediaAsset) => void choose([{ kind: a.kind === 'video' ? 'video' : 'image', name: a.name, assetId: a.id }]),
    [choose]
  )

  /* ----------------------------------------------------------- render */

  const sources = [
    {
      id: 'upload',
      glyph: '↑',
      name: tr('Upload'),
      desc: tr('From this computer'),
      run: () => void upload()
    },
    {
      id: 'library',
      glyph: '▣',
      name: tr('Media library'),
      desc: '',
      run: () => setMode('library')
    },
    {
      id: 'network',
      glyph: '⌗',
      name: tr('Network'),
      desc: tr('From another computer'),
      run: () => void openNetwork()
    }
  ]

  const backButton = (
    <Button onClick={() => setMode('sources')}>
      {tr('← Back')}
    </Button>
  )

  const footer =
    mode === 'sources' ? (
      <Button onClick={close} title={tr('Cancel (Esc)')}>
        {tr('Cancel')}
      </Button>
    ) : mode === 'library' ? (
      <>
        {selectedAsset && (
          <Button
            variant="danger"
            onClick={() => setDoomed([selectedAsset])}
            title={tr('Delete from media library')}
          >
            {tr('Delete')}
          </Button>
        )}
        <span className="spacer" />
        {backButton}
        <Button
          variant="primary"
          disabled={!selectedAsset || busy}
          title={selectedAsset ? undefined : tr('Select a file first')}
          onClick={() => {
            if (!selectedAsset) return
            void choose([
              {
                kind: selectedAsset.kind === 'video' ? 'video' : 'image',
                name: selectedAsset.name,
                assetId: selectedAsset.id
              }
            ])
          }}
        >
          {busy ? <Spinner /> : null}
          {picking ? tr('Choose') : tr('Add')}
        </Button>
      </>
    ) : (
      <>
        {backButton}
        <Button onClick={close} title={tr('Close (Esc)')}>
          {tr('Done')}
        </Button>
      </>
    )

  return (
    <>
      <Modal open={open} onClose={close} width={640} title={title} footer={footer}>
        {mode === 'sources' && (
          <div className={s.tiles}>
            {sources.map((src) => (
              <button key={src.id} type="button" className={s.tile} onClick={src.run} disabled={busy}>
                <span className={s.tileGlyph} aria-hidden>
                  {src.glyph}
                </span>
                <span className={s.tileName}>{src.name}</span>
                {src.desc ? <span className={s.tileDesc}>{src.desc}</span> : null}
              </button>
            ))}
          </div>
        )}

        {mode === 'library' && (
          <div
            className={s.stack}
            style={fileOver ? { outline: '2px dashed var(--info)', outlineOffset: 3, borderRadius: 'var(--r-lg)' } : undefined}
            onDragOver={(e) => {
              // Files only: text dragged within the search box is the box's own.
              if (!Array.from(e.dataTransfer.types).includes('Files')) return
              e.preventDefault()
              e.dataTransfer.dropEffect = 'copy'
              setFileOver(true)
            }}
            onDragLeave={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setFileOver(false)
            }}
            onDrop={(e) => {
              if (!Array.from(e.dataTransfer.types).includes('Files')) return
              e.preventDefault()
              setFileOver(false)
              void importPaths(
                Array.from(e.dataTransfer.files)
                  .map((f) => window.autosermon.pathForFile(f))
                  .filter(Boolean)
              )
            }}
          >
            <Input
              size="md"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={tr('Search the media library')}
              aria-label={tr('Search the media library')}
            />
            {browsable.length === 0 ? (
              <div className={`${s.noteBox} ${s.noteBoxDashed}`}>
                {/* With no search, the library has none of the kind asked for. */}
                {query.trim()
                  ? tr('Nothing matches “{query}”', { query: query.trim() })
                  : wantsVideo
                    ? tr('No videos yet')
                    : wantsImage
                      ? tr('No pictures yet')
                      : tr('No media yet')}
              </div>
            ) : (
              <LibraryGrid
                assets={browsable}
                query={query}
                selected={selected}
                onSelect={setSelected}
                onChoose={chooseAsset}
              />
            )}
          </div>
        )}

        {mode === 'network' && (
          <div className={s.stack}>
            {starting && (
              <div className={s.busyRow}>
                <Spinner />
                {tr('Starting server…')}
              </div>
            )}
            {!starting && serverError && (
              <div className={s.errorBox}>
                <span style={{ flex: 1 }}>{tr('Could not start the server. {reason}', { reason: serverError })}</span>
                <Button size="xs" onClick={() => void openNetwork()}>
                  {tr('Retry')}
                </Button>
              </div>
            )}
            {!starting && !serverError && lanUrl && !uploadOn && (
              <div className={s.errorBox}>
                <span style={{ flex: 1 }}>{tr('The upload page is off')}</span>
                <Button
                  size="xs"
                  onClick={() =>
                    void patchSettings({ network: { remoteMedia: { enabled: true } } }).catch((err: unknown) =>
                      push('error', tr('Could not turn on the upload page. {reason}', { reason: err instanceof Error ? err.message : '' }).trim())
                    )
                  }
                >
                  {tr('Turn on')}
                </Button>
              </div>
            )}
            {!starting && !serverError && lanUrl && uploadOn && (
              <>
                <p className={s.copy}>
                  {uploadPin
                    ? tr('Open this address on a device on the same network, then enter the PIN')
                    : tr('Open this address on a device on the same network')}
                </p>
                <div className={s.urlRow}>
                  <span className={s.urlText} title={lanUrl}>
                    {lanUrl}
                  </span>
                  <Button
                    size="sm"
                    onClick={() => {
                      void window.autosermon['system:clipboardWrite'](lanUrl)
                      push('success', tr('Address copied.'))
                    }}
                  >
                    {tr('Copy')}
                  </Button>
                  <Button size="sm" onClick={() => void window.autosermon['app:openExternal'](lanUrl)}>
                    {tr('Open ↗')}
                  </Button>
                </div>
                {server.addresses.length > 1 && (
                  <div className={s.noteBox}>
                    {tr('Other addresses:')}{' '}
                    <span className="mono" style={{ color: 'var(--fg-muted)' }}>
                      {server.addresses.join(' · ')}
                    </span>
                  </div>
                )}
                <div className={s.rowBetween}>
                  <span />
                  <Button size="sm" onClick={() => setMode('library')}>
                    {tr('Browse media library')}
                  </Button>
                </div>
              </>
            )}
            {!starting && !serverError && !lanUrl && (
              <div className={`${s.noteBox} ${s.noteBoxDashed}`}>
                {tr('No network address found; check Settings → Network')}
              </div>
            )}
          </div>
        )}

      </Modal>

      <DeleteMediaDialog assets={doomed} onDeleted={() => setSelected(null)} onClose={() => setDoomed(null)} />
    </>
  )
}

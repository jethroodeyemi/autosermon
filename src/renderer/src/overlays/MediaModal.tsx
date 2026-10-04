/**
 * "Add media" — the one place images and video enter a service.
 *
 * The four sources from the design are all real: Upload runs a file dialog and
 * imports into the media library, Media library browses what is already there,
 * Network starts the LAN server and hands over the upload URL, and Web accepts a
 * YouTube/Vimeo/direct link. Where the result lands depends on context: inside
 * the slide editor it becomes a layer on the current slide, from the Service
 * screen it becomes a new slide on the active item.
 */
import React, { useCallback, useEffect, useMemo, useState } from 'react'
import type { HtmlLayer, Id, MediaAsset, MediaCrop, MediaFit, MediaLayer, Slide } from '@shared/types'
import { CANVAS, makeId } from '@shared/defaults'
import { browsableMedia } from '@shared/media'
import { assetFit } from '@shared/media-fit'
import { useStore } from '@/store'
import { Button, ConfirmDialog, Input, Modal, Spinner, useToast, cx } from '@/components/ui'
import { bytes } from '@/lib/format'
import { sendEditorMedia, type PickOutcome } from './editor/media-pick'
import { sendMediaPick } from '@/lib/mediaPick'
import { showFirstFrame } from '@/components/slide/MediaFrame'
import s from './overlays.module.css'

type Mode = 'sources' | 'library' | 'network' | 'web'
type MediaKind = 'image' | 'video'

const IMAGE_EXT = ['png', 'jpg', 'jpeg', 'gif', 'webp', 'avif', 'bmp']
// What Chromium plays; the importer refuses AVI, MKV and the rest (main/services/media.ts).
const VIDEO_EXT = ['mp4', 'mov', 'webm', 'm4v']

/** Media files are served to the renderer over the asset:// protocol. */
const assetUrl = (a: MediaAsset): string => `asset://media/${encodeURIComponent(a.file)}`

/** Turns a YouTube or Vimeo page link into an embeddable player URL. */
const embedUrl = (url: string): string | null => {
  const yt = /(?:youtube\.com\/(?:watch\?(?:.*&)?v=|embed\/|shorts\/)|youtu\.be\/)([\w-]{6,})/.exec(url)
  if (yt) return `https://www.youtube.com/embed/${yt[1]}?autoplay=1&mute=1&rel=0&playsinline=1`
  const vi = /vimeo\.com\/(?:video\/)?(\d+)/.exec(url)
  if (vi) return `https://player.vimeo.com/video/${vi[1]}?autoplay=1&muted=1`
  return null
}

const extOf = (url: string): string => {
  const clean = url.split(/[?#]/)[0]
  const dot = clean.lastIndexOf('.')
  return dot > 0 ? clean.slice(dot + 1).toLowerCase() : ''
}

const fullRect = { x: 0, y: 0, w: CANVAS.width, h: CANVAS.height }

const mediaLayer = (kind: MediaKind, name: string, assetId: Id | null, url: string | null): MediaLayer => ({
  id: makeId(),
  kind,
  name,
  rect: { ...fullRect },
  rotation: 0,
  opacity: 1,
  visible: true,
  locked: false,
  assetId,
  url,
  fit: 'cover',
  loop: kind === 'video',
  autoplay: kind === 'video',
  muted: true,
  radius: 0
})

const embedLayer = (name: string, src: string): HtmlLayer => ({
  id: makeId(),
  kind: 'html',
  name,
  rect: { ...fullRect },
  rotation: 0,
  opacity: 1,
  visible: true,
  locked: false,
  html: `<iframe src="${src}" allow="autoplay; encrypted-media; picture-in-picture" allowfullscreen frameborder="0"></iframe>`,
  css: 'iframe{width:100%;height:100%;border:0;display:block}'
})

const mediaSlide = (
  kind: MediaKind,
  name: string,
  assetId: Id | undefined,
  url: string | undefined,
  fitted: { fit: MediaFit; crop?: MediaCrop } = { fit: 'cover' }
): Slide => ({
  id: makeId(),
  kind,
  title: name,
  background: {
    type: kind,
    value: url ?? '',
    assetId,
    ...fitted,
    loop: true,
    autoplay: true,
    muted: true
  },
  layers: [],
  transition: { kind: 'fade', duration: 220 }
})

const embedSlide = (name: string, src: string): Slide => ({
  id: makeId(),
  kind: 'video',
  title: name,
  background: { type: 'solid', value: '#000000' },
  layers: [embedLayer(name, src)],
  transition: { kind: 'fade', duration: 220 }
})

interface Choice {
  kind: MediaKind
  name: string
  assetId?: Id
  url?: string
  /** Set for YouTube/Vimeo, which play through an embedded player. */
  embed?: string
}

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
  const [webUrl, setWebUrl] = useState('')
  const [confirmDelete, setConfirmDelete] = useState<MediaAsset | null>(null)
  const [serverError, setServerError] = useState<string | null>(null)
  const [starting, setStarting] = useState(false)

  const open = target !== null
  const close = useCallback(() => setOverlay({ mediaModal: null }), [setOverlay])

  useEffect(() => {
    if (!open) return
    // A pick is nearly always from what is already in the library, and
    // "Open media library…" means exactly that — not the four-tile chooser.
    setMode(target === 'pick' || target === 'library' ? 'library' : 'sources')
    setQuery('')
    setSelected(null)
    setWebUrl('')
    setServerError(null)
  }, [open, target])

  const wantsVideo = target === 'video'
  const wantsImage = target === 'image'
  // One library file for a caller, such as a slide's media action: see lib/mediaPick.ts.
  const picking = target === 'pick'

  // Image and video are only ever asked for by the slide editor, where the pick goes on the slide.
  const title = wantsVideo ? 'Choose video' : wantsImage ? 'Choose image' : picking ? 'Choose media' : 'Add media'

  /* ------------------------------------------------------------ apply */

  const applyAll = useCallback(
    async (choices: Choice[]): Promise<void> => {
      if (!choices.length) return
      const st = useStore.getState()

      // A pick goes to whoever asked for it, and only a file in the library can be picked.
      if (picking) {
        const first = choices[0]
        if (!first.assetId) {
          push('warn', 'Choose a file from the media library.')
          return
        }
        if (!sendMediaPick(first.assetId)) push('error', 'Could not use that file; try again.')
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
          const layer = choice.embed
            ? embedLayer(choice.name, choice.embed)
            : mediaLayer(choice.kind, choice.name, choice.assetId ?? null, choice.url ?? null)
          const outcome = sendEditorMedia({ ...choice, layer })
          if (!outcome) {
            push('error', 'Could not reach the slide editor; close it and try again.')
            return
          }
          outcomes.push(outcome)
        }
        // Said as it happened: the first pick may have replaced a picture or set the background.
        const more = outcomes.length - 1
        const lead =
          outcomes[0] === 'replaced'
            ? `Replaced with ${choices[0].name}.`
            : outcomes[0] === 'background'
              ? `Background set to ${choices[0].name}.`
              : null
        if (lead) push('success', more > 0 ? `${lead} Added ${more} more.` : lead)
        else push('success', choices.length === 1 ? `Added ${choices[0].name}.` : `Added ${choices.length} files.`)
        return
      }

      // From the Service screen each choice becomes its own slide.
      // A library file goes in fitted as the media dock's Fit menu says.
      const fitOf = (id: Id | undefined) => {
        const asset = id ? st.media.find((m) => m.id === id) : undefined
        return asset ? assetFit(asset, 'cover') : undefined
      }
      const slides = choices.map((c) =>
        c.embed ? embedSlide(c.name, c.embed) : mediaSlide(c.kind, c.name, c.assetId, c.url, fitOf(c.assetId))
      )
      /*
       * Nothing open means nothing to add to — the same guard the media
       * dock's own drop and double-click already keep. This used to make a
       * throwaway "Media" item instead, which also silently filed itself
       * into whatever running order was open and switched the deck to it.
       */
      const itemId = st.activeItemId
      if (!itemId) {
        push('warn', 'Open a service item first.')
        return
      }
      await st.addSlides(itemId, slides)
      const after = useStore.getState().items.find((i) => i.id === itemId)
      if (after) st.selectSlide(Math.max(0, after.slides.length - 1))
      push('success', `Added ${slides.length} slide${slides.length === 1 ? '' : 's'}.`)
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
        push('error', `Could not add that media. ${err instanceof Error ? err.message : ''}`.trim())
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
   * removed `File.path`, so the paths come from the preload bridge.
   */
  const [fileOver, setFileOver] = useState(false)

  const importPaths = useCallback(
    async (paths: string[]) => {
      if (paths.length === 0) {
        push('warn', 'Could not read that file; use Upload instead.')
        return
      }
      setBusy(true)
      try {
        const added = await window.autosermon['media:import'](paths)
        await useStore.getState().refreshLibrary(['media'])
        push('success', `Added ${added.length} file${added.length === 1 ? '' : 's'}.`)
      } catch (err) {
        push('error', `Could not add that media. ${err instanceof Error ? err.message : ''}`.trim())
      } finally {
        setBusy(false)
      }
    },
    [push]
  )

  const upload = useCallback(async () => {
    const filters = wantsVideo
      ? [{ name: 'Videos', extensions: VIDEO_EXT }]
      : wantsImage
        ? [{ name: 'Images', extensions: IMAGE_EXT }]
        : [
            { name: 'Images and videos', extensions: [...IMAGE_EXT, ...VIDEO_EXT] },
            { name: 'Images', extensions: IMAGE_EXT },
            { name: 'Videos', extensions: VIDEO_EXT }
          ]
    setBusy(true)
    try {
      // A pick takes one file, like the image and video asks: the rest would be imported and left unused.
      const picked = await window.autosermon['doc:openDialog'](filters, !wantsVideo && !wantsImage && !picking)
      if (picked.canceled || !picked.paths.length) return
      const assets = await window.autosermon['media:import'](picked.paths)
      if (!assets.length) return
      await refreshLibrary(['media'])
      await choose(
        assets
          .filter((a) => a.kind !== 'audio')
          .map((a) => ({ kind: a.kind === 'video' ? 'video' : 'image', name: a.name, assetId: a.id }))
      )
    } catch (err) {
      push('error', `Import failed. ${err instanceof Error ? err.message : ''}`.trim())
    } finally {
      setBusy(false)
    }
  }, [wantsVideo, wantsImage, picking, refreshLibrary, choose, push])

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
    const q = query.trim().toLowerCase()
    return media
      .filter((a) => (wantsVideo ? a.kind === 'video' : wantsImage ? a.kind === 'image' : a.kind !== 'audio'))
      .filter((a) => !q || a.name.toLowerCase().includes(q))
    // No sort: the store already hands these back in the order the operator
    // set in the media dock. Re-sorting by import date here made the same
    // library look different depending on which surface was showing it.
  }, [media, query, wantsVideo, wantsImage])

  const selectedAsset = browsable.find((a) => a.id === selected) ?? null

  const deleteAsset = useCallback(
    async (asset: MediaAsset) => {
      try {
        await window.autosermon['media:delete'](asset.id)
        await refreshLibrary(['media'])
        setSelected((cur) => (cur === asset.id ? null : cur))
        push('info', `${asset.name} deleted.`)
      } catch (err) {
        push('error', `Could not delete that file. ${err instanceof Error ? err.message : ''}`.trim())
      }
    },
    [refreshLibrary, push]
  )

  /* -------------------------------------------------------------- web */

  const webKind: MediaKind = wantsImage
    ? 'image'
    : wantsVideo
      ? 'video'
      : IMAGE_EXT.includes(extOf(webUrl))
        ? 'image'
        : 'video'
  const webEmbed = embedUrl(webUrl.trim())
  const webValid = /^https?:\/\/\S+$/i.test(webUrl.trim())

  const addWeb = useCallback(() => {
    const url = webUrl.trim()
    if (!webValid) return
    const name = url.split('/').filter(Boolean).pop() ?? 'Web media'
    void choose([
      webEmbed && !wantsImage
        ? { kind: 'video', name: 'Web video', embed: webEmbed }
        : { kind: webKind, name: decodeURIComponent(name).slice(0, 60), url }
    ])
  }, [webUrl, webValid, webEmbed, webKind, wantsImage, choose])

  /* ----------------------------------------------------------- render */

  const sources = [
    {
      id: 'upload',
      glyph: '↑',
      name: 'Upload',
      desc: 'From this computer',
      run: () => void upload()
    },
    {
      id: 'library',
      glyph: '▣',
      name: 'Media library',
      desc: '',
      run: () => setMode('library')
    },
    {
      id: 'network',
      glyph: '⌗',
      name: 'Network',
      desc: 'From another computer',
      run: () => void openNetwork()
    },
    {
      id: 'web',
      glyph: '◍',
      name: 'Web',
      desc: 'YouTube or Vimeo',
      run: () => setMode('web')
    }
  ].filter((x) => x.id !== 'web' || (!wantsImage && !picking))

  const backButton = (
    <Button onClick={() => setMode('sources')}>
      ← Back
    </Button>
  )

  const footer =
    mode === 'sources' ? (
      <Button onClick={close} title="Cancel (Esc)">
        Cancel
      </Button>
    ) : mode === 'library' ? (
      <>
        {selectedAsset && (
          <Button
            variant="danger"
            onClick={() => setConfirmDelete(selectedAsset)}
            title="Delete from media library"
          >
            Delete
          </Button>
        )}
        <span className="spacer" />
        {backButton}
        <Button
          variant="primary"
          disabled={!selectedAsset || busy}
          title={selectedAsset ? undefined : 'Select a file first'}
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
          {picking ? 'Choose' : 'Add'}
        </Button>
      </>
    ) : mode === 'web' ? (
      <>
        {backButton}
        <Button variant="primary" disabled={!webValid || busy} onClick={addWeb}>
          {busy ? <Spinner /> : null}
          Add link
        </Button>
      </>
    ) : (
      <>
        {backButton}
        <Button onClick={close} title="Close (Esc)">
          Done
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
          <div className={s.stack}>
            <Input
              size="md"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search the media library"
              aria-label="Search the media library"
            />
            {browsable.length === 0 ? (
              <div className={`${s.noteBox} ${s.noteBoxDashed}`}>
                {media.length === 0
                  ? 'No media yet'
                  : `Nothing matches “${query.trim()}”`}
              </div>
            ) : (
              <div
                className={s.mediaGrid}
                style={fileOver ? { outline: '2px dashed var(--accent)', outlineOffset: -3 } : undefined}
                onDragOver={(e) => {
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
                {browsable.map((a) => (
                  <button
                    key={a.id}
                    type="button"
                    className={cx(s.mediaCell, selected === a.id && s.mediaCellOn)}
                    title={`${a.name} · ${bytes(a.size)}`}
                    aria-pressed={selected === a.id}
                    onClick={() => setSelected(a.id)}
                    onDoubleClick={() =>
                      void choose([{ kind: a.kind === 'video' ? 'video' : 'image', name: a.name, assetId: a.id }])
                    }
                  >
                    <span className={s.mediaThumb}>
                      {a.thumb ? (
                        <img src={a.thumb} alt="" draggable={false} />
                      ) : a.kind === 'video' ? (
                        <video src={assetUrl(a)} muted preload="metadata" onLoadedMetadata={showFirstFrame} />
                      ) : (
                        <img src={assetUrl(a)} alt="" draggable={false} />
                      )}
                    </span>
                    <span className={s.mediaName}>{a.name}</span>
                    <span className={s.mediaMeta}>
                      {a.kind} · {bytes(a.size)}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {mode === 'network' && (
          <div className={s.stack}>
            {starting && (
              <div className={s.busyRow}>
                <Spinner />
                Starting server…
              </div>
            )}
            {!starting && serverError && (
              <div className={s.errorBox}>
                <span style={{ flex: 1 }}>Could not start the server. {serverError}</span>
                <Button size="xs" onClick={() => void openNetwork()}>
                  Retry
                </Button>
              </div>
            )}
            {!starting && !serverError && lanUrl && !uploadOn && (
              <div className={s.errorBox}>
                <span style={{ flex: 1 }}>The upload page is off</span>
                <Button
                  size="xs"
                  onClick={() =>
                    void patchSettings({ network: { remoteMedia: { enabled: true } } }).catch((err: unknown) =>
                      push('error', `Could not turn on the upload page. ${err instanceof Error ? err.message : ''}`.trim())
                    )
                  }
                >
                  Turn on
                </Button>
              </div>
            )}
            {!starting && !serverError && lanUrl && uploadOn && (
              <>
                <p className={s.copy}>
                  {uploadPin
                    ? 'Open this address on a device on the same network, then enter the PIN'
                    : 'Open this address on a device on the same network'}
                </p>
                <div className={s.urlRow}>
                  <span className={s.urlText} title={lanUrl}>
                    {lanUrl}
                  </span>
                  <Button
                    size="sm"
                    onClick={() => {
                      void window.autosermon['system:clipboardWrite'](lanUrl)
                      push('success', 'Address copied.')
                    }}
                  >
                    Copy
                  </Button>
                  <Button size="sm" onClick={() => void window.autosermon['app:openExternal'](lanUrl)}>
                    Open ↗
                  </Button>
                </div>
                {server.addresses.length > 1 && (
                  <div className={s.noteBox}>
                    Other addresses:{' '}
                    <span className="mono" style={{ color: 'var(--fg-muted)' }}>
                      {server.addresses.join(' · ')}
                    </span>
                  </div>
                )}
                <div className={s.rowBetween}>
                  <span />
                  <Button size="sm" onClick={() => setMode('library')}>
                    Browse media library
                  </Button>
                </div>
              </>
            )}
            {!starting && !serverError && !lanUrl && (
              <div className={`${s.noteBox} ${s.noteBoxDashed}`}>
                No network address found; check Settings → Network
              </div>
            )}
          </div>
        )}

        {mode === 'web' && (
          <div className={s.stack}>
            <Input
              size="lg"
              mono
              autoFocus
              value={webUrl}
              onChange={(e) => setWebUrl(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') addWeb()
              }}
              placeholder="https://"
              aria-label="Media URL"
            />
            <p className={s.copySm}>YouTube, Vimeo or a link to a video or image file</p>
            {webUrl.trim() && !webValid && (
              <div className={s.errorBox}>Enter a link that starts with http:// or https://</div>
            )}
          </div>
        )}
      </Modal>

      <ConfirmDialog
        open={confirmDelete !== null}
        title="Delete this media file?"
        danger
        confirmLabel="Delete"
        message={
          confirmDelete
            ? `${confirmDelete.name} will also be removed from any slide that uses it.`
            : ''
        }
        onConfirm={() => {
          if (confirmDelete) void deleteAsset(confirmDelete)
        }}
        onClose={() => setConfirmDelete(null)}
      />
    </>
  )
}

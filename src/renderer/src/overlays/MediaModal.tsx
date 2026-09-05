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
import type { HtmlLayer, Id, MediaAsset, MediaLayer, Slide } from '@shared/types'
import { CANVAS, makeId } from '@shared/defaults'
import { useStore } from '@/store'
import { Badge, Button, ConfirmDialog, Input, Modal, Spinner, useToast, cx } from '@/components/ui'
import { bytes } from '@/lib/format'
import s from './overlays.module.css'

type Mode = 'sources' | 'library' | 'network' | 'web'
type MediaKind = 'image' | 'video'

const IMAGE_EXT = ['png', 'jpg', 'jpeg', 'gif', 'webp', 'avif', 'bmp']
const VIDEO_EXT = ['mp4', 'mov', 'webm', 'mkv', 'm4v', 'avi']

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

const mediaSlide = (kind: MediaKind, name: string, assetId: Id | undefined, url: string | undefined): Slide => ({
  id: makeId(),
  kind,
  title: name,
  background: {
    type: kind,
    value: url ?? '',
    assetId,
    fit: 'cover',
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
  const editorOpen = useStore((st) => st.editorOpen)
  const media = useStore((st) => st.media)
  const server = useStore((st) => st.server)
  const setOverlay = useStore((st) => st.setOverlay)
  const refreshServer = useStore((st) => st.refreshServer)
  const refreshLibrary = useStore((st) => st.refreshLibrary)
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
    setMode('sources')
    setQuery('')
    setSelected(null)
    setWebUrl('')
    setServerError(null)
  }, [open, target])

  const wantsVideo = target === 'video'
  const wantsImage = target === 'image'

  const title = wantsVideo ? 'Add video slide' : wantsImage ? 'Add image slide' : 'Add media'
  const sub =
    target === 'media'
      ? 'Choose where this image or video comes from.'
      : `Choose where this ${target ?? 'file'} comes from.`

  /* ------------------------------------------------------------ apply */

  const applyAll = useCallback(
    async (choices: Choice[]): Promise<void> => {
      if (!choices.length) return
      const st = useStore.getState()

      // Inside the slide editor a chosen file becomes a layer, not a slide.
      if (st.editorOpen) {
        const first = choices[0]
        const layer = first.embed
          ? embedLayer(first.name, first.embed)
          : mediaLayer(first.kind, first.name, first.assetId ?? null, first.url ?? null)

        if (st.editorThemeId) {
          const theme = st.themes.find((t) => t.id === st.editorThemeId)
          if (!theme) {
            push('error', 'That theme is no longer available.')
            return
          }
          await st.saveTheme({ ...theme, layers: [...theme.layers, layer], updatedAt: Date.now() })
          push('success', `Added ${first.name} to ${theme.name}.`)
          return
        }

        const itemId = st.editorItemId ?? st.activeItemId
        const item = st.items.find((i) => i.id === itemId)
        if (!item) {
          push('error', 'Open a service item before adding media.')
          return
        }
        if (!item.slides.length) {
          // Nothing to put a layer on yet — start the deck with one slide.
          await st.addSlides(item.id, [
            {
              id: makeId(),
              kind: first.kind,
              title: first.name,
              background: { type: 'solid', value: '#000000' },
              layers: [layer],
              transition: { kind: 'fade', duration: 220 }
            }
          ])
        } else {
          const index = Math.min(st.selectedSlideIndex, item.slides.length - 1)
          await st.updateSlide(item.id, index, (sl) => ({ ...sl, layers: [...sl.layers, layer] }))
        }
        push('success', `Added ${first.name} to the slide.`)
        return
      }

      // From the Service screen each choice becomes its own slide.
      const slides = choices.map((c) =>
        c.embed ? embedSlide(c.name, c.embed) : mediaSlide(c.kind, c.name, c.assetId, c.url)
      )
      let itemId = st.activeItemId
      if (!itemId) {
        const created = await st.createItem({ name: 'Media', kind: 'media', color: '#8b9cf5' })
        itemId = created.id
      }
      await st.addSlides(itemId, slides)
      const after = useStore.getState().items.find((i) => i.id === itemId)
      if (after) st.selectSlide(Math.max(0, after.slides.length - 1))
      push('success', `Added ${slides.length} slide${slides.length === 1 ? '' : 's'}.`)
    },
    [push]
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
        push('warn', 'That could not be read from disk. Use Upload instead.')
        return
      }
      setBusy(true)
      try {
        const added = await window.autosermon['media:import'](paths)
        await useStore.getState().refreshLibrary()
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
      const picked = await window.autosermon['doc:openDialog'](filters, !wantsVideo && !wantsImage)
      if (picked.canceled || !picked.paths.length) return
      const assets = await window.autosermon['media:import'](picked.paths)
      if (!assets.length) return
      await refreshLibrary()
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
  }, [wantsVideo, wantsImage, refreshLibrary, choose, push])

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
        await refreshLibrary()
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
      desc: wantsVideo ? 'Select a video file' : wantsImage ? 'Select an image file' : 'Select images or videos',
      run: () => void upload()
    },
    {
      id: 'library',
      glyph: '▣',
      name: 'Media library',
      desc: 'Saved in AutoSermon',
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
  ].filter((x) => x.id !== 'web' || !wantsImage)

  const backButton = (
    <Button onClick={() => setMode('sources')} title="Back to the source list">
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
            title={`Delete ${selectedAsset.name} from the media library`}
          >
            Delete
          </Button>
        )}
        <span className="spacer" />
        {backButton}
        <Button
          variant="primary"
          disabled={!selectedAsset || busy}
          title={selectedAsset ? `Add ${selectedAsset.name}` : 'Select a file first'}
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
          Add
        </Button>
      </>
    ) : mode === 'web' ? (
      <>
        {backButton}
        <Button variant="primary" disabled={!webValid || busy} onClick={addWeb} title="Add this link">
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
      <Modal open={open} onClose={close} width={640} title={title} sub={sub} footer={footer}>
        {mode === 'sources' && (
          <div className={s.tiles}>
            {sources.map((src) => (
              <button key={src.id} type="button" className={s.tile} title={src.desc} onClick={src.run} disabled={busy}>
                <span className={s.tileGlyph} aria-hidden>
                  {src.glyph}
                </span>
                <span className={s.tileName}>{src.name}</span>
                <span className={s.tileDesc}>{src.desc}</span>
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
                  ? 'Your media library is empty. Upload a file, or send one from another computer with the Network option.'
                  : `Nothing matches “${query.trim()}”.`}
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
                        <video src={assetUrl(a)} muted preload="metadata" />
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
                Starting the local server…
              </div>
            )}
            {!starting && serverError && (
              <div className={s.errorBox}>
                <span style={{ flex: 1 }}>The local server could not start. {serverError}</span>
                <Button size="xs" onClick={() => void openNetwork()} title="Try starting the server again">
                  Retry
                </Button>
              </div>
            )}
            {!starting && !serverError && lanUrl && (
              <>
                <p className={s.copy}>
                  Open this address on a phone or another computer on the same network, then send images and videos
                  straight into your media library.
                </p>
                <div className={s.urlRow}>
                  <span className={s.urlText} title={lanUrl}>
                    {lanUrl}
                  </span>
                  <Button
                    size="sm"
                    title="Copy this address"
                    onClick={() => {
                      void window.autosermon['system:clipboardWrite'](lanUrl)
                      push('success', 'Address copied.')
                    }}
                  >
                    Copy
                  </Button>
                  <Button
                    size="sm"
                    title="Open this address in your browser"
                    onClick={() => void window.autosermon['app:openExternal'](lanUrl)}
                  >
                    Open ↗
                  </Button>
                </div>
                {server.addresses.length > 1 && (
                  <div className={s.noteBox}>
                    Other addresses for this computer:{' '}
                    <span className="mono" style={{ color: 'var(--fg-muted)' }}>
                      {server.addresses.join(' · ')}
                    </span>
                  </div>
                )}
                <div className={s.rowBetween}>
                  <Badge title="The local media server is running">
                    Server running on port {server.port}
                  </Badge>
                  <Button size="sm" onClick={() => setMode('library')} title="Pick a file that has arrived">
                    Browse media library
                  </Button>
                </div>
              </>
            )}
            {!starting && !serverError && !lanUrl && (
              <div className={`${s.noteBox} ${s.noteBoxDashed}`}>
                The server started but did not report a reachable address. Check Settings → Network.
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
              placeholder="https://youtube.com/watch?v=… or https://example.com/clip.mp4"
              aria-label="Media URL"
            />
            <p className={s.copySm}>
              YouTube and Vimeo links are added as an embedded player. Direct links to a{' '}
              <span className="mono">.mp4</span>, <span className="mono">.webm</span> or image file are added as
              media and preview straight away.
            </p>
            {webUrl.trim() && !webValid && (
              <div className={s.errorBox}>That does not look like a web address. Links must start with http:// or https://.</div>
            )}
            {webValid && (
              <div className={s.noteBox}>
                Will be added as{' '}
                <span style={{ color: 'var(--fg)' }}>
                  {webEmbed && !wantsImage ? 'an embedded player' : `a ${webKind}`}
                </span>
                {editorOpen ? ' layer on the current slide.' : ' slide on the active item.'}
              </div>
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
            ? `${confirmDelete.name} will be removed from the media library. Slides already using it will lose their background.`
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

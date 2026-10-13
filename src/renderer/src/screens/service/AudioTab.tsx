/**
 * Audio, in the rail pane: the audio layer, above the messages (12 Oct).
 *
 * ProPresenter's audio bin: the audio files in the media library, a click to
 * play one, and the transport underneath (previous, play or pause, next, the
 * time and a seek bar, Repeat and the volume). What plays next is the list as
 * it is shown, so a filter is also a playlist. The sound comes out of this
 * computer, not the screens (components/ProgramSound.tsx).
 */
import React, { useEffect, useMemo, useState } from 'react'
import type { AudioTransport, MediaAsset } from '@shared/types'
import { browsableMedia } from '@shared/media'
import { useStore } from '@/store'
import { keyLabel } from '@/lib/chord'
import { ConfirmDialog, PromptDialog, cx, useMenu, useToast, type MenuItemSpec } from '@/components/ui'
import { AUDIO_EXT } from '@/components/media/shared'
import { useTrackLength, wantedAt } from '@/components/ProgramSound'
import r from './rail.module.css'

const errorText = (err: unknown): string => (err instanceof Error ? err.message : String(err))

/** 3:07, or 1:02:09 past the hour. */
export const trackTime = (seconds: number): string => {
  const t = Math.max(0, Math.floor(seconds))
  const h = Math.floor(t / 3600)
  const m = Math.floor((t % 3600) / 60)
  const s = String(t % 60).padStart(2, '0')
  return h ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`
}

const format = (a: MediaAsset): string => (a.file.split('.').pop() ?? '').toUpperCase()
/** A track by its name, without the .mp3 its format already says. */
const title = (a: MediaAsset): string => a.name.replace(/\.(mp3|m4a|aac|wav|ogg|oga|flac)$/i, '') || a.name

export const AudioTab: React.FC = () => {
  const allMedia = useStore((st) => st.media)
  const audio = useStore((st) => st.program.audio)
  const refreshLibrary = useStore((st) => st.refreshLibrary)
  const clearAudio = useStore((st) => st.clearAudio)
  const clearKey = useStore((st) => st.settings?.hotkeys?.clearAudioLayer)
  const length = useTrackLength()
  const { push } = useToast()
  const { menu, openAt } = useMenu()
  const [filter, setFilter] = useState('')
  const [renaming, setRenaming] = useState<MediaAsset | null>(null)
  const [deleting, setDeleting] = useState<MediaAsset | null>(null)
  const [fileOver, setFileOver] = useState(false)

  const tracks = useMemo(
    () => browsableMedia(allMedia).filter((a) => a.kind === 'audio').sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' })),
    [allMedia]
  )
  const query = filter.trim().toLowerCase()
  const shown = query ? tracks.filter((a) => title(a).toLowerCase().includes(query)) : tracks
  const current = audio ? tracks.find((a) => a.id === audio.assetId) : undefined
  const paused = audio?.pausedAt !== undefined

  // The time moves on its own while a track plays.
  const [, tick] = useState(0)
  useEffect(() => {
    if (!audio || paused) return
    const timer = window.setInterval(() => tick((n) => n + 1), 250)
    return () => window.clearInterval(timer)
  }, [audio, paused])
  const at = audio ? Math.min(wantedAt(audio), length || Infinity) : 0

  const play = (a: MediaAsset): void => {
    void window.autosermon['program:playAudio'](a.id, shown.map((t) => t.id)).catch((err: unknown) =>
      push('error', `Could not play “${title(a)}”. ${errorText(err)}`)
    )
  }
  const send = (command: AudioTransport): void => {
    void window.autosermon['program:audioTransport'](command).catch((err: unknown) => push('error', `Could not do that. ${errorText(err)}`))
  }
  const clear = (): void => {
    void clearAudio().catch((err: unknown) => push('error', `Could not clear the audio. ${errorText(err)}`))
  }
  /** The one up pauses and plays again; any other starts. */
  const click = (a: MediaAsset): void => {
    if (current?.id === a.id) send({ action: paused ? 'play' : 'pause' })
    else play(a)
  }

  const importPaths = async (paths: string[]): Promise<void> => {
    const added = await window.autosermon['media:import'](paths)
    await refreshLibrary(['media'])
    const sound = added.filter((a) => a.kind === 'audio').length
    const other = added.length - sound
    if (sound) push('success', `Added ${sound} audio ${sound === 1 ? 'file' : 'files'}.`)
    // Pictures and video dropped here still land in the library, where the dock shows them.
    if (other === 1) push('info', '1 file is not audio. It is in the media dock.')
    else if (other) push('info', `${other} files are not audio. They are in the media dock.`)
  }
  const add = async (): Promise<void> => {
    try {
      const chosen = await window.autosermon['doc:openDialog']([{ name: 'Audio', extensions: AUDIO_EXT }], true)
      if (chosen.canceled || chosen.paths.length === 0) return
      await importPaths(chosen.paths)
    } catch (err) {
      push('error', `Could not add that audio. ${errorText(err)}`)
    }
  }
  const carriesFiles = (e: React.DragEvent): boolean => Array.from(e.dataTransfer.types).includes('Files')
  const onDrop = (e: React.DragEvent): void => {
    setFileOver(false)
    if (!carriesFiles(e)) return
    e.preventDefault()
    const paths = Array.from(e.dataTransfer.files)
      .map((f) => window.autosermon.pathForFile(f))
      .filter(Boolean)
    if (paths.length === 0) return push('warn', 'Could not read that file. Use Add audio instead.')
    void importPaths(paths).catch((err: unknown) => push('error', `Could not add that audio. ${errorText(err)}`))
  }

  const menuFor = (a: MediaAsset): MenuItemSpec[] => [
    { label: current?.id === a.id ? 'Play from the start' : 'Play', onSelect: () => play(a) },
    ...(current?.id === a.id ? [{ label: paused ? 'Resume' : 'Pause', onSelect: () => send({ action: paused ? 'play' : 'pause' }) }] : []),
    { label: 'Rename', onSelect: () => setRenaming(a) },
    { sep: true },
    { label: 'Delete', danger: true, onSelect: () => setDeleting(a) }
  ]

  const clearTitle = clearKey?.enabled && clearKey.key ? `Clear audio (${keyLabel(clearKey.key)})` : 'Clear audio'

  return (
    <>
      <div className={r.toolbar}>
        <input className={r.filter} placeholder="Filter" aria-label="Filter audio" value={filter} onChange={(e) => setFilter(e.target.value)} />
        <button type="button" className={r.iconBtn} title="Add audio" aria-label="Add audio" onClick={() => void add()}>
          +
        </button>
        <button type="button" className={r.iconBtn} title={clearTitle} disabled={!audio} onClick={clear}>
          Clear
        </button>
      </div>

      <div
        className={cx(r.body, fileOver && r.dropOver)}
        data-audio-list=""
        onDragOver={(e) => {
          if (!carriesFiles(e)) return
          e.preventDefault()
          e.dataTransfer.dropEffect = 'copy'
          setFileOver(true)
        }}
        onDragLeave={() => setFileOver(false)}
        onDrop={onDrop}
      >
        {shown.length === 0 ? (
          <p className={r.empty}>{tracks.length === 0 ? 'No audio yet. Press + or drop files here' : `No audio matches “${filter.trim()}”`}</p>
        ) : (
          <div className={r.list} role="listbox" aria-label="Audio">
            {shown.map((a) => {
              const up = current?.id === a.id
              return (
                <button
                  key={a.id}
                  type="button"
                  role="option"
                  aria-selected={up}
                  className={cx(r.row, up && !paused && r.live, up && paused && r.held)}
                  data-audio-track={a.id}
                  data-audio-playing={(up && !paused) || undefined}
                  title={up ? (paused ? `${title(a)} · paused` : `${title(a)} · playing`) : title(a)}
                  onClick={() => click(a)}
                  onDoubleClick={() => play(a)}
                  onContextMenu={(e) => openAt(e, menuFor(a))}
                >
                  <span className={r.trackGlyph} aria-hidden>
                    {up ? (paused ? '❚❚' : '▶') : '♪'}
                  </span>
                  <span className={r.rowText}>
                    <span className={r.rowName}>{title(a)}</span>
                    <span className={r.rowSub}>{up && length ? `${format(a)} · ${trackTime(length)}` : format(a)}</span>
                  </span>
                </button>
              )
            })}
          </div>
        )}
      </div>

      <div className={r.transport} data-audio-transport="">
        <div className={r.transportNow}>
          <span className={r.rowName} data-audio-now="">
            {current ? title(current) : 'Nothing playing'}
          </span>
          {audio && (
            <span className={r.value} data-audio-time="">
              {trackTime(at)}
              {length ? ` / ${trackTime(length)}` : ''}
            </span>
          )}
        </div>
        <input
          type="range"
          className={r.transportSeek}
          min={0}
          max={Math.max(1, Math.round(length))}
          step={1}
          value={Math.round(at)}
          disabled={!audio || !length}
          aria-label="Position"
          onChange={(e) => send({ action: 'seek', seconds: Number(e.target.value) })}
        />
        <div className={r.transportButtons}>
          <button type="button" className={r.iconBtn} title="Previous" aria-label="Previous" disabled={!audio} onClick={() => send({ action: 'previous' })}>
            ⏮
          </button>
          <button
            type="button"
            className={r.iconBtn}
            title={paused ? 'Play' : 'Pause'}
            aria-label={paused ? 'Play' : 'Pause'}
            disabled={!audio}
            onClick={() => send({ action: paused ? 'play' : 'pause' })}
          >
            {audio && !paused ? '❚❚' : '▶'}
          </button>
          <button type="button" className={r.iconBtn} title="Next" aria-label="Next" disabled={!audio} onClick={() => send({ action: 'next' })}>
            ⏭
          </button>
          <button
            type="button"
            className={cx(r.iconBtn, audio?.repeat && r.iconBtnOn)}
            title="Repeat the list"
            aria-label="Repeat"
            aria-pressed={audio?.repeat ?? false}
            disabled={!audio}
            onClick={() => send({ action: 'repeat', on: !audio?.repeat })}
          >
            ↻
          </button>
          <input
            type="range"
            className={r.transportVolume}
            min={0}
            max={100}
            step={1}
            value={Math.round((audio?.volume ?? 1) * 100)}
            disabled={!audio}
            aria-label="Volume"
            title={`Volume ${Math.round((audio?.volume ?? 1) * 100)}%`}
            onChange={(e) => send({ action: 'volume', level: Number(e.target.value) / 100 })}
          />
        </div>
      </div>

      {menu}

      <PromptDialog
        open={renaming !== null}
        title="Rename audio"
        label="Name"
        defaultValue={renaming?.name ?? ''}
        confirmLabel="Rename"
        onSubmit={(name) => {
          const target = renaming
          if (!target || !name.trim()) return
          void window.autosermon['media:update'](target.id, { name: name.trim() })
            .then(() => refreshLibrary(['media']))
            .catch((err: unknown) => push('error', `Could not rename “${target.name}”. ${errorText(err)}`))
        }}
        onClose={() => setRenaming(null)}
      />
      <ConfirmDialog
        open={deleting !== null}
        title="Delete this audio file?"
        danger
        confirmLabel="Delete"
        message={`${deleting?.name ?? ''} is removed from the media library.`}
        onConfirm={() => {
          const target = deleting
          if (!target) return
          void (async () => {
            try {
              if (current?.id === target.id) await clearAudio()
              await window.autosermon['media:delete'](target.id)
              await refreshLibrary(['media'])
            } catch (err) {
              push('error', `Could not delete that file. ${errorText(err)}`)
            }
          })()
        }}
        onClose={() => setDeleting(null)}
      />
    </>
  )
}

/**
 * Audio, in the rail pane: the audio layer, above the messages (12 Oct).
 *
 * ProPresenter's audio bin: the audio files in the media library, a click to
 * play one, and the transport underneath (previous, play or pause, next, the
 * time and a seek bar, Repeat and the volume). What plays next is the list as
 * it is shown, so a filter is also a playlist. The sound comes out of this
 * computer, not the screens (components/ProgramSound.tsx).
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import type { AudioTransport, MediaAsset } from '@shared/types'
import { browsableMedia } from '@shared/media'
import { useStore } from '@/store'
import { keyLabel } from '@/lib/chord'
import { ConfirmDialog, PromptDialog, cx, useMenu, useToast, type MenuItemSpec } from '@/components/ui'
import { AUDIO_EXT } from '@/components/media/shared'
import { droppedFiles, folderDropWarning } from '@/lib/mediaBin'
import { useTrackLength, wantedAt } from '@/components/ProgramSound'
import { LoopIcon, NextIcon, NoteIcon, PauseIcon, PlayIcon, PreviousIcon } from './transportIcons'
import { useSliderSend } from './MediaTransport'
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

/** Names in the order a person reads them: 2 before 10, capitals aside. One collator, not one per comparison. */
const byName = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })

/** Sends a transport command, saying so when it fails. */
const useAudioSend = (): ((command: AudioTransport) => void) => {
  const { push } = useToast()
  return useCallback(
    (command: AudioTransport): void => {
      void window.autosermon['program:audioTransport'](command).catch((err: unknown) => push('error', `Could not do that. ${errorText(err)}`))
    },
    [push]
  )
}

interface TrackHandlers {
  click: (a: MediaAsset) => void
  play: (a: MediaAsset) => void
  menu: (e: React.MouseEvent, a: MediaAsset) => void
}

interface TrackRowProps {
  track: MediaAsset
  up: boolean
  paused: boolean
  /** How long the track that is up runs, once the player has read it; 0 on every other row. */
  length: number
  on: TrackHandlers
}

/** One track in the list: memoised, so a play, a pause or a filter draws only the rows it changes. */
const TrackRow = React.memo(function TrackRow({ track: a, up, paused, length, on }: TrackRowProps) {
  const name = title(a)
  return (
    <button
      type="button"
      role="option"
      aria-selected={up}
      className={cx(r.row, up && !paused && r.live, up && paused && r.held)}
      data-audio-track={a.id}
      data-audio-playing={(up && !paused) || undefined}
      title={up ? (paused ? `${name} · paused` : `${name} · playing`) : name}
      onClick={() => on.click(a)}
      onDoubleClick={() => on.play(a)}
      onContextMenu={(e) => on.menu(e, a)}
    >
      <span className={r.trackGlyph} aria-hidden>
        {up ? paused ? <PauseIcon size={13} /> : <PlayIcon size={13} /> : <NoteIcon size={13} />}
      </span>
      <span className={r.rowText}>
        <span className={r.rowName}>{name}</span>
        <span className={r.rowSub}>{up && length ? `${format(a)} · ${trackTime(length)}` : format(a)}</span>
      </span>
    </button>
  )
})

/**
 * The transport under the list: the time, the seek bar and the buttons.
 *
 * Apart from the list, as the clock it shows moves four times a second while
 * a track plays, and with it every row of a long list was drawn again.
 */
const AudioControls: React.FC<{ current: MediaAsset | undefined }> = ({ current }) => {
  const audio = useStore((st) => st.program.audio)
  const length = useTrackLength()
  const send = useAudioSend()
  const paused = audio?.pausedAt !== undefined
  const playing = Boolean(audio) && !paused

  // The time moves on its own while a track plays.
  const [, tick] = useState(0)
  useEffect(() => {
    if (!playing) return
    const timer = window.setInterval(() => tick((n) => n + 1), 250)
    return () => window.clearInterval(timer)
  }, [playing])
  const at = audio ? Math.min(wantedAt(audio), length || Infinity) : 0

  /** Where the bar is being dragged to; sent when it is let go, as the media controls do. */
  const [drag, setDrag] = useState<number | null>(null)
  const shownAt = drag ?? at
  const commitDrag = (): void => {
    if (drag === null) return
    send({ action: 'seek', seconds: drag })
    setDrag(null)
  }
  // Sent while it is dragged, a few times a second rather than at every step (MediaTransport.tsx).
  const volume = useSliderSend(Math.round((audio?.volume ?? 1) * 100), (level) => send({ action: 'volume', level: level / 100 }))

  return (
    <div className={r.audioTransport} data-audio-transport="" aria-label="Audio controls">
      <div className={r.transportHead}>
        <span className={cx(r.transportName, !current && r.transportIdle)} data-audio-now="" title={current?.name}>
          {current ? title(current) : 'Nothing playing'}
        </span>
        {audio && (
          <span className={r.transportTime} data-audio-time="">
            {trackTime(shownAt)}
            {length ? ` / ${trackTime(length)}` : ''}
          </span>
        )}
      </div>
      <input
        type="range"
        className={r.transportBar}
        aria-label="Position"
        title="Position"
        min={0}
        max={length ? Math.max(0.1, length) : 1}
        step={0.1}
        value={length ? Math.min(shownAt, length) : 0}
        disabled={!audio || !length}
        onChange={(e) => setDrag(Number(e.target.value))}
        onPointerUp={commitDrag}
        onKeyUp={commitDrag}
        onBlur={commitDrag}
      />
      <div className={r.transportButtons} role="toolbar" aria-label="Playback">
        <button type="button" className={r.transportBtn} title="Previous" aria-label="Previous" disabled={!audio} onClick={() => send({ action: 'previous' })}>
          <PreviousIcon />
        </button>
        <button
          type="button"
          className={cx(r.transportBtn, r.transportPlay)}
          title={playing ? 'Pause' : 'Play'}
          aria-label={playing ? 'Pause' : 'Play'}
          disabled={!audio}
          onClick={() => send({ action: playing ? 'pause' : 'play' })}
        >
          {playing ? <PauseIcon /> : <PlayIcon />}
        </button>
        <button type="button" className={r.transportBtn} title="Next" aria-label="Next" disabled={!audio} onClick={() => send({ action: 'next' })}>
          <NextIcon />
        </button>
        <span className="spacer" />
        <button
          type="button"
          className={cx(r.transportBtn, audio?.repeat && r.transportOn)}
          title="Repeat the list"
          aria-label="Repeat"
          aria-pressed={audio?.repeat ?? false}
          disabled={!audio}
          onClick={() => send({ action: 'repeat', on: !audio?.repeat })}
        >
          <LoopIcon />
        </button>
        <input
          type="range"
          className={r.transportVolume}
          aria-label="Volume"
          title={`Volume ${volume.shown}%`}
          min={0}
          max={100}
          step={1}
          value={volume.shown}
          disabled={!audio}
          onChange={(e) => volume.change(Number(e.target.value))}
          onPointerUp={volume.commit}
          onKeyUp={volume.commit}
          onBlur={volume.commit}
        />
      </div>
    </div>
  )
}

export const AudioTab: React.FC = () => {
  // The audio files alone: posters arriving for the dock's videos, or a picture filed on a shelf, redraw nothing here.
  const audioFiles = useStore(useShallow((st) => browsableMedia(st.media).filter((a) => a.kind === 'audio')))
  /*
   * Which track is up and whether it is paused, not the audio layer itself:
   * the program is sent afresh at every slide, and the list has nothing to
   * draw for that.
   */
  const audioId = useStore((st) => st.program.audio?.assetId ?? null)
  const paused = useStore((st) => st.program.audio?.pausedAt !== undefined)
  const clearAudio = useStore((st) => st.clearAudio)
  const clearKey = useStore((st) => st.settings?.hotkeys?.clearAudioLayer)
  const length = useTrackLength()
  const send = useAudioSend()
  const { push } = useToast()
  const { menu, openAt } = useMenu()
  const [filter, setFilter] = useState('')
  const [renaming, setRenaming] = useState<MediaAsset | null>(null)
  const [deleting, setDeleting] = useState<MediaAsset | null>(null)
  const [fileOver, setFileOver] = useState(false)

  const tracks = useMemo(() => [...audioFiles].sort((a, b) => byName.compare(a.name, b.name)), [audioFiles])
  const query = filter.trim().toLowerCase()
  const shown = useMemo(() => (query ? tracks.filter((a) => title(a).toLowerCase().includes(query)) : tracks), [tracks, query])
  const current = audioId !== null ? tracks.find((a) => a.id === audioId) : undefined

  const play = (a: MediaAsset): void => {
    void window.autosermon['program:playAudio'](a.id, shown.map((t) => t.id)).catch((err: unknown) =>
      push('error', `Could not play “${title(a)}”. ${errorText(err)}`)
    )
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
    // Not read back here: the import announces itself, and the store reads the media for it.
    const added = await window.autosermon['media:import'](paths)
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
    // A folder is passed over by the importer without a word, so it is named here.
    const { paths, folders } = droppedFiles(e.dataTransfer, (f) => window.autosermon.pathForFile(f))
    if (folders.length) push('warn', folderDropWarning(folders))
    else if (paths.length === 0) push('warn', 'Could not read that file. Use Add audio instead.')
    if (paths.length === 0) return
    void importPaths(paths).catch((err: unknown) => push('error', `Could not add that audio. ${errorText(err)}`))
  }

  const menuFor = (a: MediaAsset): MenuItemSpec[] => [
    { label: current?.id === a.id ? 'Play from the start' : 'Play', onSelect: () => play(a) },
    ...(current?.id === a.id ? [{ label: paused ? 'Resume' : 'Pause', onSelect: () => send({ action: paused ? 'play' : 'pause' }) }] : []),
    { label: 'Rename', onSelect: () => setRenaming(a) },
    { sep: true },
    { label: 'Delete', danger: true, onSelect: () => setDeleting(a) }
  ]

  // The rows' handlers: one object for the tab's life, so a memoised row never draws again for a new function.
  const handlers = useRef<TrackHandlers | null>(null)
  handlers.current = { click, play, menu: (e, a) => openAt(e, menuFor(a)) }
  const rowOn = useMemo<TrackHandlers>(
    () => ({
      click: (a) => handlers.current?.click(a),
      play: (a) => handlers.current?.play(a),
      menu: (e, a) => handlers.current?.menu(e, a)
    }),
    []
  )

  const clearTitle = clearKey?.enabled && clearKey.key ? `Clear audio (${keyLabel(clearKey.key)})` : 'Clear audio'

  return (
    <>
      <div className={r.toolbar}>
        <input className={r.filter} placeholder="Filter" aria-label="Filter audio" value={filter} onChange={(e) => setFilter(e.target.value)} />
        <button type="button" className={r.iconBtn} title="Add audio" aria-label="Add audio" onClick={() => void add()}>
          +
        </button>
        <button type="button" className={r.iconBtn} title={clearTitle} disabled={audioId === null} onClick={clear}>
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
        // Not when the pointer only moves onto a row inside the list: the highlight would flicker over every row.
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setFileOver(false)
        }}
        onDrop={onDrop}
      >
        {shown.length === 0 ? (
          <p className={r.empty}>{tracks.length === 0 ? 'No audio yet. Press + or drop files here' : `No audio matches “${filter.trim()}”`}</p>
        ) : (
          <div className={r.list} role="listbox" aria-label="Audio">
            {shown.map((a) => {
              const up = current?.id === a.id
              return <TrackRow key={a.id} track={a} up={up} paused={up && paused} length={up ? length : 0} on={rowOn} />
            })}
          </div>
        )}
      </div>

      <AudioControls current={current} />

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
          void window.autosermon['media:update'](target.id, { name: name.trim() }).catch((err: unknown) =>
            push('error', `Could not rename “${target.name}”. ${errorText(err)}`)
          )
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

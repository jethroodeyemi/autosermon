/**
 * Create / edit one schedule session.
 *
 * Beyond the obvious fields this owns the "Trigger" picker: a service item plus
 * a slide index that is pushed to the audience display the moment the session
 * starts, which is how the design wires the schedule to the program output.
 */
import React, { useMemo, useState } from 'react'
import type { AutoLiveKind, Folder, Playlist, PlaylistFolder, Session, SegmentKind, ServiceItem, Slide } from '@shared/types'
import { AUTO_LIVE_KINDS, OFFERED_SEGMENT_KINDS, SEGMENT_KIND_NAMES, inheritedAutoLive, offeredKind, segmentKind } from '@shared/types'
import { makeId } from '@shared/defaults'
import { playlistTree } from '@shared/playlist-tree'
import { useStore } from '@/store'
import { Button, Input, Modal, Select, Textarea, cx } from '@/components/ui'
import { SearchSelect, type SearchOption } from '@/components/ui/SearchSelect'
import { folderTree } from '@/lib/folders'
import { minutes, timeRange } from '@/lib/format'
import css from './timer.module.css'

export interface SessionDialogProps {
  open: boolean
  /** null creates a new session. */
  session: Session | null
  /** Library items offered by the trigger picker. */
  items: ServiceItem[]
  /** Song lists an item of the service can be told to sing from. */
  playlists: Playlist[]
  /**
   * What the church allows live by itself (Settings → Bible & AI). A session
   * that has not overridden it is shown its part of that: the songs in a
   * singing item, the rest elsewhere (inheritedAutoLive).
   */
  churchAutoLive: AutoLiveKind[]
  onClose: () => void
  onSubmit: (session: Session) => void
}

interface Draft {
  name: string
  /**
   * What part of the service this is.
   *
   * Empty means "read it from the name", which is what the app has always done
   * and is right nearly always. It is a field because a name can defeat any
   * reading of it: a sermon called "Work as Worship" is not a singing item, and
   * a singing item called "Choir Ministration" was followed for songs by
   * nothing until an operator could say so.
   */
  kind: SegmentKind | ''
  /** The song list this part of the service sings from; '' means the service's own. */
  playlistId: string
  /** The presentation this part is preached from; '' means none. */
  presentationId: string
  /**
   * What may go live by itself here, or null to leave it to the church's
   * setting. An empty list is a real answer and not the same as null.
   */
  autoLive: AutoLiveKind[] | null
  start: string
  durationMin: string
  minister: string
  notes: string
  triggerItemId: string
  triggerSlideIndex: number
}

const emptyDraft = (): Draft => ({
  name: '',
  kind: '',
  playlistId: '',
  presentationId: '',
  autoLive: null,
  start: '',
  durationMin: '5',
  minister: '',
  notes: '',
  triggerItemId: '',
  triggerSlideIndex: 0
})

const toDraft = (s: Session | null): Draft =>
  s
    ? {
        name: s.name,
        kind: s.kind ?? '',
        playlistId: s.playlistId ?? '',
        presentationId: s.presentationId ?? '',
        autoLive: s.autoLive ?? null,
        start: s.start ?? '',
        durationMin: String(Math.max(1, Math.round(s.duration / 60))),
        minister: s.minister ?? '',
        notes: s.notes ?? '',
        triggerItemId: s.triggerItemId ?? '',
        triggerSlideIndex: s.triggerSlideIndex ?? 0
      }
    : emptyDraft()

/** A readable one-line label for a slide inside the trigger picker. */
export const slideLabel = (slide: Slide, index: number): string => {
  const text = slide.layers.find((l): l is Extract<Slide['layers'][number], { kind: 'text' }> =>
    l.kind === 'text' && l.text.trim().length > 0
  )
  const raw = slide.title ?? slide.group ?? (text ? text.text.replace(/\s+/g, ' ').trim() : '')
  const label = raw.length > 46 ? `${raw.slice(0, 46)}…` : raw
  return `${index + 1}. ${label || slide.kind}`
}

/** A folder's name with the folders above it: "Sundays / October". */
const folderPath = <T extends { id: string; name: string; parentId: string | null }>(id: string | null | undefined, all: readonly T[]): string => {
  const names: string[] = []
  for (let at = all.find((x) => x.id === id), steps = 0; at && steps <= all.length; at = all.find((x) => x.id === at!.parentId), steps++) {
    names.unshift(at.name)
  }
  return names.join(' / ')
}

/**
 * Names A to Z as byName orders them, with one collator made once: byName
 * makes one at every comparison, which on a library of thousands of songs
 * took a quarter of a second each time the list was built.
 */
const compareNames = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' }).compare

/** Items under their library folder, the folders as the library lists them and A to Z in each. */
export const itemOptions = (items: readonly ServiceItem[], folders: readonly Folder[], sub?: (item: ServiceItem) => string): SearchOption[] => {
  const order = new Map<string, number>()
  for (const row of folderTree([...folders])) if (!order.has(row.folder.id)) order.set(row.folder.id, order.size)
  const rank = (id: string | null | undefined): number => (id ? order.get(id) : undefined) ?? order.size
  // Each folder's path worked out once, not once for every item in it.
  const paths = new Map<string, string>()
  const pathOf = (id: string | null | undefined): string => {
    if (!id) return ''
    let path = paths.get(id)
    if (path === undefined) paths.set(id, (path = folderPath(id, folders)))
    return path
  }
  return [...items]
    .sort((a, b) => rank(a.folderId) - rank(b.folderId) || compareNames(a.name, b.name))
    .map((item) => ({
      value: item.id,
      label: item.name,
      group: pathOf(item.folderId) || 'Other',
      ...(sub ? { sub: sub(item) } : {})
    }))
}

/** Playlists as the Playlists list orders them, under their playlist folder; those at the top first. */
export const playlistOptions = (playlists: readonly Playlist[], folders: readonly PlaylistFolder[], items: readonly ServiceItem[]): SearchOption[] => {
  const kinds = new Map(items.map((i) => [i.id, i.kind]))
  const rows = playlistTree(playlists, folders, new Set()).flatMap((row) => (row.kind === 'playlist' ? [row.playlist] : []))
  const top = rows.filter((p) => !p.folderId || !folders.some((x) => x.id === p.folderId))
  const inFolders = rows.filter((p) => !top.includes(p))
  return [...top, ...inFolders].map((p) => {
    const songs = p.itemIds.filter((id) => kinds.get(id) === 'song').length
    return {
      value: p.id,
      label: p.name,
      group: top.includes(p) ? 'Playlists' : folderPath(p.folderId, folders),
      sub: `${songs} song${songs === 1 ? '' : 's'}`
    }
  })
}

/**
 * Whether the Trigger fields are shown, and what they hold saved, for the Songs
 * list `playlistId` ('' for None).
 *
 * They go once a list is chosen here, and their trigger with them. A session
 * that came with both keeps its trigger while its list is the one it came
 * with: the importer and Build one from a playlist give a singing item its
 * playlist and the song the Timer starts it on, and editing its start time
 * used to throw that song away without a word.
 */
export const triggerShown = (playlistId: string, session: Session | null): boolean =>
  !playlistId || (playlistId === (session?.playlistId ?? '') && Boolean(session?.triggerItemId))

const KIND_LABELS: Record<string, string> = { song: 'Song', presentation: 'Presentation', scripture: 'Scripture', media: 'Media', assets: 'Assets' }

/**
 * Made only while it is open. The Timer screen holds it closed the rest of the
 * time, and its pickers list the whole library, sorted under its folders: on
 * thousands of songs that was paid on every visit to the screen and on every
 * change to the library while there. It opens on the session it is given.
 */
export const SessionDialog: React.FC<SessionDialogProps> = (props) => (props.open ? <SessionForm {...props} /> : null)

const SessionForm: React.FC<SessionDialogProps> = ({
  open,
  session,
  items,
  playlists,
  churchAutoLive,
  onClose,
  onSubmit
}) => {
  const [draft, setDraft] = useState<Draft>(() => toDraft(session))
  const [touched, setTouched] = useState(false)
  // Another session given while open starts again from it.
  const [seeded, setSeeded] = useState(session)
  if (seeded !== session) {
    setSeeded(session)
    setDraft(toDraft(session))
    setTouched(false)
  }

  const patch = (p: Partial<Draft>): void => setDraft((d) => ({ ...d, ...p }))

  const folders = useStore((st) => st.folders)
  // Settings → Bible & AI → General: whether None here still sings from the rest of the service.
  const outside = useStore((st) => st.settings?.bible.general.followOutsideSession === true)
  const playlistFolders = useStore((st) => st.playlistFolders)
  const presentations = useMemo(() => items.filter((i) => i.kind === 'presentation'), [items])
  const songLists = useMemo(() => playlistOptions(playlists, playlistFolders, items), [playlists, playlistFolders, items])
  const presentationChoices = useMemo(() => itemOptions(presentations, folders), [presentations, folders])
  const itemChoices = useMemo(() => itemOptions(items, folders, (i) => KIND_LABELS[i.kind] ?? i.kind), [items, folders])

  const triggerItem = useMemo(
    () => items.find((i) => i.id === draft.triggerItemId) ?? null,
    [items, draft.triggerItemId]
  )

  const slideChoices = useMemo<SearchOption[]>(
    () => (triggerItem?.slides ?? []).map((sl, i) => ({ value: String(i), label: slideLabel(sl, i), ...(sl.group ? { sub: sl.group } : {}) })),
    [triggerItem]
  )

  const durationSeconds = Math.max(60, Math.round(Number(draft.durationMin) || 0) * 60)
  const nameError = touched && !draft.name.trim() ? 'Give the session a name.' : null
  const durationError =
    touched && (!Number(draft.durationMin) || Number(draft.durationMin) < 1) ? 'At least one minute.' : null
  const valid = !!draft.name.trim() && Number(draft.durationMin) >= 1

  const withTrigger = triggerShown(draft.playlistId, session)

  const submit = (): void => {
    setTouched(true)
    if (!valid) return
    // Hidden Trigger fields are not saved: a trigger nobody can see would still go live.
    const trigger = withTrigger ? triggerItem : null
    const next: Session = {
      id: session?.id ?? makeId(),
      name: draft.name.trim(),
      /*
       * Always written, never dropped.
       *
       * The dialog used to carry no kind at all, so editing a session to move
       * its start time silently threw away what part of the service it was and
       * the app stopped following songs through it.
       */
      kind: draft.kind || segmentKind(draft.name.trim()),
      // Written only when this item overrode the church's setting, so an
      // untouched session stays inheriting rather than being pinned to
      // whatever the setting happened to be the day it was edited.
      ...(draft.autoLive ? { autoLive: draft.autoLive } : {}),
      playlistId: draft.playlistId || null,
      presentationId: draft.presentationId || null,
      start: draft.start.trim() ? draft.start.trim() : undefined,
      duration: durationSeconds,
      minister: draft.minister.trim() ? draft.minister.trim() : undefined,
      notes: draft.notes.trim() ? draft.notes.trim() : undefined,
      triggerItemId: trigger ? trigger.id : null,
      triggerSlideIndex: trigger ? draft.triggerSlideIndex : null,
      // Re-arm the trigger whenever the target changed.
      triggered:
        session?.triggered === true &&
        session.triggerItemId === (trigger ? trigger.id : null) &&
        session.triggerSlideIndex === (trigger ? draft.triggerSlideIndex : null)
    }
    onSubmit(next)
    onClose()
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      width={560}
      title={session ? 'Edit session' : 'Add session'}
      sub={
        draft.start
          ? `${timeRange(draft.start, durationSeconds)} · ${minutes(durationSeconds)}`
          : `${minutes(durationSeconds)} · no fixed start time`
      }
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" onClick={submit} disabled={!draft.name.trim()}>
            {session ? 'Save session' : 'Add session'}
          </Button>
        </>
      }
    >
      <div
        className={css.form}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) submit()
        }}
      >
        <label className={css.formField}>
          <span className={css.formLabel}>Session</span>
          <Input
            size="md"
            autoFocus
            value={draft.name}
            placeholder="Worship & Praise"
            onChange={(e) => patch({ name: e.target.value })}
          />
          {nameError && <span className={css.formError}>{nameError}</span>}
        </label>

        <label className={css.formField}>
          <span className={css.formLabel}>Type</span>
          <Select
            size="md"
            // A finer kind a session already has is shown as its type, and kept unless another is chosen.
            value={draft.kind && offeredKind(draft.kind)}
            onChange={(e) => patch({ kind: e.target.value as SegmentKind | '' })}
          >
            <option value="">
              {`From the name — ${SEGMENT_KIND_NAMES[segmentKind(draft.name.trim() || 'x')]}`}
            </option>
            {OFFERED_SEGMENT_KINDS.map((k) => (
              <option key={k} value={k}>
                {SEGMENT_KIND_NAMES[k]}
              </option>
            ))}
          </Select>
          <span className={css.formHint}>Decides whether songs or scripture are followed</span>
        </label>

        {/*
          What this item may put on the screens without being asked.

          Almost every item wants the church's own setting, so that is the
          default and the operator never meets this. The one that does not is
          the item handled by hand — a testimony is written into slides and put
          up by whoever is running the desk, and a point drawn out of it
          arriving mid-sentence is worse than a blank screen.
        */}
        <div className={css.triggerBox}>
          <div className={css.formField}>
            <span className={css.formLabel}>Auto live</span>
            <span className={css.formHint}>
              {draft.autoLive
                ? draft.autoLive.length === 0
                  ? 'Nothing goes live automatically'
                  : 'Only the selected kinds go live automatically'
                : 'Follows Settings → Bible & AI'}
            </span>
          </div>
          <div className={css.pills}>
            <button
              type="button"
              className={cx(css.pill, !draft.autoLive && css.pillOn)}
              aria-pressed={!draft.autoLive}
              onClick={() => patch({ autoLive: null })}
            >
              Use the setting
            </button>
            <button
              type="button"
              className={cx(css.pill, draft.autoLive?.length === 0 && css.pillOn)}
              aria-pressed={draft.autoLive?.length === 0}
              onClick={() => patch({ autoLive: [] })}
            >
              Nothing
            </button>
            <span className={css.pillGap} aria-hidden="true" />
            {AUTO_LIVE_KINDS.map(({ kind, label, hint }) => {
              // Following the setting, the kinds it allows here are the ones shown on.
              const shown =
                draft.autoLive ?? inheritedAutoLive(draft.kind || segmentKind(draft.name.trim() || 'x'), churchAutoLive)
              const on = shown.includes(kind)
              return (
                <button
                  key={kind}
                  type="button"
                  className={cx(css.pill, on && css.pillOn)}
                  aria-pressed={on}
                  title={hint}
                  onClick={() => {
                    // Picking one out of "use the setting" starts from what
                    // the church allows, so the operator subtracts from a
                    // familiar list rather than building one from nothing.
                    patch({
                      autoLive: AUTO_LIVE_KINDS.map((k) => k.kind).filter((k) => (k === kind ? !on : shown.includes(k)))
                    })
                  }}
                >
                  {label}
                </button>
              )
            })}
          </div>
        </div>

        <div className={css.formRow}>
          <label className={css.formField}>
            <span className={css.formLabel}>Start time</span>
            <Input
              size="md"
              type="time"
              value={draft.start}
              onChange={(e) => patch({ start: e.target.value })}
            />
            <span className={css.formHint}>Leave empty to follow the previous session</span>
          </label>
          <label className={css.formField}>
            <span className={css.formLabel}>Duration (minutes)</span>
            <Input
              size="md"
              type="number"
              min={1}
              max={600}
              value={draft.durationMin}
              onChange={(e) => patch({ durationMin: e.target.value })}
            />
            {durationError && <span className={css.formError}>{durationError}</span>}
          </label>
        </div>

        <label className={css.formField}>
          <span className={css.formLabel}>Minister</span>
          <Input
            size="md"
            value={draft.minister}
            placeholder="Add minister"
            onChange={(e) => patch({ minister: e.target.value })}
          />
        </label>

        <div className={css.triggerBox}>
          {/*
            Which songs this part of the service is singing from.

            A service does not sing one list all morning — the opening worship,
            the thanksgiving set and the closing songs are three lists — and a
            follower given all of them at once is choosing between six settings
            of the same chorus. Naming one here says what is being sung now,
            and the follower moves freely within it.
          */}
          <label className={css.formField}>
            <span className={css.formLabel}>Songs</span>
            <SearchSelect
              aria-label="Songs"
              value={draft.playlistId}
              none={{ value: '', label: 'None' }}
              options={songLists}
              onChange={(playlistId) => patch({ playlistId })}
            />
            {/*
              With None the director sings from the list another session names
              (servicePlaylist) only when the church follows songs outside the
              session; otherwise this session follows none.
            */}
            <span className={css.formHint}>
              {draft.playlistId
                ? 'Only songs in this list are followed'
                : outside
                  ? 'Follows the playlist the rest of the service uses'
                  : 'No songs are followed'}
            </span>
          </label>

          {/*
            The presentation this part of the service is preached from, followed
            the way the songs are: by what the speaker says.
          */}
          <label className={css.formField}>
            <span className={css.formLabel}>Presentation</span>
            <SearchSelect
              aria-label="Presentation"
              value={draft.presentationId}
              none={{ value: '', label: 'None' }}
              options={presentationChoices}
              onChange={(presentationId) => patch({ presentationId })}
            />
            <span className={css.formHint}>
              {presentations.length === 0
                ? 'No presentations yet. Import one on the Presentation screen'
                : 'Slides advance as the speaker preaches'}
            </span>
          </label>

          {/*
            The trigger is for an item that is not singing.

            Once a session names a playlist there is nothing for it to do: the
            follower finds the song and the slide from what it hears, and moves
            between them as the choir does. A fixed slide sent at the start
            would only be the first thing it then replaces. One the session
            already had beside its list stays shown (`triggerShown`): it is what
            the Timer starts the session on when Auto is not running.
          */}
          {withTrigger && (
            <div className={css.formField}>
              <span className={css.formLabel}>Trigger</span>
              <span className={css.formHint}>Sends a slide live when this session starts</span>
            </div>
          )}
          {!withTrigger ? null : items.length === 0 ? (
            <span className={css.formHint}>No service items yet. Add one on the Presentation screen</span>
          ) : (
            <div className={css.formRow}>
              <label className={css.formField}>
                <span className={css.formLabel}>Service item</span>
                <SearchSelect
                  aria-label="Service item"
                  value={draft.triggerItemId}
                  none={{ value: '', label: 'No trigger' }}
                  options={itemChoices}
                  onChange={(triggerItemId) => patch({ triggerItemId, triggerSlideIndex: 0 })}
                />
              </label>
              <label className={css.formField}>
                <span className={css.formLabel}>Slide</span>
                <SearchSelect
                  aria-label="Slide"
                  disabled={!triggerItem || triggerItem.slides.length === 0}
                  value={String(draft.triggerSlideIndex)}
                  placeholder={triggerItem ? 'This item has no slides' : 'Pick an item first'}
                  options={slideChoices}
                  onChange={(v) => patch({ triggerSlideIndex: Number(v) })}
                />
              </label>
            </div>
          )}
        </div>

        <label className={css.formField}>
          <span className={css.formLabel}>Notes</span>
          <Textarea
            rows={3}
            value={draft.notes}
            placeholder="Anything the operator should know…"
            onChange={(e) => patch({ notes: e.target.value })}
          />
        </label>
      </div>
    </Modal>
  )
}

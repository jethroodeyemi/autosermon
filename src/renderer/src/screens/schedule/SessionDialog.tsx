/**
 * Create / edit one schedule session.
 *
 * Beyond the obvious fields it says what the session is linked to, a playlist
 * or any one presentation, which is what Auto follows in it (session-link.ts),
 * and its trigger: a slide sent live the moment the session starts.
 */
import { appLocale, tr, trn } from '@shared/i18n'
import { shownName } from '@/lib/shownName'
import React, { useMemo, useState } from 'react'
import type { AutoLiveKind, Folder, Playlist, PlaylistFolder, Session, SegmentKind, ServiceItem, Slide } from '@shared/types'
import { AUTO_LIVE_KINDS, OFFERED_SEGMENT_KINDS, SEGMENT_KIND_NAMES, inheritedAutoLive, offeredKind, segmentKind } from '@shared/types'
import { makeId } from '@shared/defaults'
import { playlistTree } from '@shared/playlist-tree'
import { presentationCount } from '@shared/running-order'
import { guessedKind, linkIsSung, linkedIds } from '@shared/session-link'
import { useStore } from '@/store'
import { Button, Input, Modal, Select, Textarea, cx } from '@/components/ui'
import { SearchSelect, type SearchOption } from '@/components/ui/SearchSelect'
import { folderTree } from '@/lib/folders'
import { minutes, timeRange } from '@/lib/format'
import css from './schedule.module.css'

export interface SessionDialogProps {
  open: boolean
  /** null creates a new session. */
  session: Session | null
  /** What the session can be linked to, and its trigger be a slide of. */
  items: ServiceItem[]
  playlists: Playlist[]
  /**
   * What the church allows live by itself besides slides (Settings → Bible &
   * AI). A session that has not overridden it is shown its slides alone where
   * it sings, and all of it elsewhere (inheritedAutoLive).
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
   * Empty means "work it out", from the name and from what is linked, which is
   * right nearly always. It is a field because a name can defeat any reading
   * of it: a sermon called "Work as Worship" is not a singing item.
   */
  kind: SegmentKind | ''
  /** What it is linked to: one of these, or both on a schedule from before 22 Dec 2026; '' for none. */
  playlistId: string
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

const EMPTY_DRAFT: Draft = {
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
}

/** `guess` is the type the session would have with none chosen (guessedKind). */
const toDraft = (s: Session | null, guess: (s: Session) => SegmentKind): Draft =>
  s
    ? {
        name: s.name,
        // Every session is saved with a type. One that is what it would be anyway was chosen by nobody.
        kind: !s.kind || s.kind === segmentKind(s.name) || s.kind === guess(s) ? '' : s.kind,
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
    : EMPTY_DRAFT

/** What a slide with no words is called. */
const SLIDE_KINDS: Record<Slide['kind'], string> = {
  get text() { return tr('text') },
  get timer() { return tr('timer') },
  get image() { return tr('image') },
  get video() { return tr('video') },
  get scripture() { return tr('scripture') },
  get blank() { return tr('blank') }
}

/** A readable one-line label for a slide inside the trigger picker. */
export const slideLabel = (slide: Slide, index: number): string => {
  const text = slide.layers.find((l): l is Extract<Slide['layers'][number], { kind: 'text' }> =>
    l.kind === 'text' && l.text.trim().length > 0
  )
  const raw = slide.title ?? (slide.group === undefined ? undefined : shownName(slide.group)) ?? (text ? text.text.replace(/\s+/g, ' ').trim() : '')
  const label = raw.length > 46 ? `${raw.slice(0, 46)}…` : raw
  return `${index + 1}. ${label || SLIDE_KINDS[slide.kind]}`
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
const compareNames = new Intl.Collator(appLocale(), { numeric: true, sensitivity: 'base' }).compare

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
      group: pathOf(item.folderId) || tr('Other'),
      ...(sub ? { sub: sub(item) } : {})
    }))
}

/** Playlists as the Playlists list orders them, under their playlist folder; those at the top first. */
export const playlistOptions = (playlists: readonly Playlist[], folders: readonly PlaylistFolder[]): SearchOption[] => {
  const rows = playlistTree(playlists, folders, new Set()).flatMap((row) => (row.kind === 'playlist' ? [row.playlist] : []))
  const top = rows.filter((p) => !p.folderId || !folders.some((x) => x.id === p.folderId))
  const inFolders = rows.filter((p) => !top.includes(p))
  return [...top, ...inFolders].map((p) => ({
    value: p.id,
    label: p.name,
    group: top.includes(p) ? tr('Playlists') : folderPath(p.folderId, folders),
    sub: trn(presentationCount(p), '{n} presentation', '{n} presentations')
  }))
}

type Link = Pick<Draft, 'playlistId' | 'presentationId'>

/** Both a playlist and a presentation, on a schedule from when a session named each apart: kept, and followed, until something else is chosen. */
const BOTH = 'both'

/** What a session is linked to, as its one picker holds it. */
export const linkValue = ({ playlistId, presentationId }: Link): string =>
  playlistId && presentationId ? BOTH : playlistId ? `playlist:${playlistId}` : presentationId ? `item:${presentationId}` : ''

/** The link a choice in that picker makes; null to leave the one there is. */
export const linkChosen = (value: string): Link | null => {
  if (value === BOTH) return null
  const [what, id = ''] = [value.slice(0, value.indexOf(':')), value.slice(value.indexOf(':') + 1)]
  return { playlistId: what === 'playlist' ? id : '', presentationId: what === 'item' ? id : '' }
}

/** The picker's list: the playlists, then every presentation under its folder; first, a pair from before. */
export const linkOptions = (playlists: readonly SearchOption[], items: readonly SearchOption[], link: Link): SearchOption[] => {
  const all = [
    ...playlists.map((o) => ({ ...o, value: `playlist:${o.value}` })),
    ...items.map((o) => ({ ...o, value: `item:${o.value}` }))
  ]
  if (linkValue(link) !== BOTH) return all
  const name = (list: readonly SearchOption[], id: string): string => list.find((o) => o.value === id)?.label ?? tr('Missing')
  return [{ value: BOTH, label: `${name(playlists, link.playlistId)} + ${name(items, link.presentationId)}`, group: tr('Linked now') }, ...all]
}

/** The trigger's presentations: the linked ones first, then the rest under their folders. */
export const triggerOptions = (items: readonly SearchOption[], linked: readonly string[]): SearchOption[] => {
  if (!linked.length) return [...items]
  const byId = new Map(items.map((o) => [o.value, o]))
  const first = linked.flatMap((id) => byId.get(id) ?? [])
  const taken = new Set(first.map((o) => o.value))
  return [...first.map((o) => ({ ...o, group: tr('Linked') })), ...items.filter((o) => !taken.has(o.value))]
}

/**
 * Made only while it is open. The Schedule screen holds it closed the rest of the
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
  const byId = useMemo(() => new Map(items.map((i) => [i.id, i])), [items])
  /** The type of a session nobody chose one for. */
  const guess = (s: Pick<Session, 'name' | 'playlistId' | 'presentationId'>): SegmentKind =>
    guessedKind(s.name, linkIsSung(s, playlists, (id) => byId.get(id)))
  const [draft, setDraft] = useState<Draft>(() => toDraft(session, guess))
  const [touched, setTouched] = useState(false)
  // Another session given while open starts again from it.
  const [seeded, setSeeded] = useState(session)
  if (seeded !== session) {
    setSeeded(session)
    setDraft(toDraft(session, guess))
    setTouched(false)
  }

  const patch = (p: Partial<Draft>): void => setDraft((d) => ({ ...d, ...p }))

  const folders = useStore((st) => st.folders)
  // Settings → Bible & AI → General: whether None here still sings from the rest of the service.
  const outside = useStore((st) => st.settings?.bible.general.followOutsideSession === true)
  const playlistFolders = useStore((st) => st.playlistFolders)
  const link = useMemo<Link>(
    () => ({ playlistId: draft.playlistId, presentationId: draft.presentationId }),
    [draft.playlistId, draft.presentationId]
  )
  const guessed = guess({ name: draft.name.trim() || 'x', ...link })
  const type = draft.kind || guessed
  const lists = useMemo(() => playlistOptions(playlists, playlistFolders), [playlists, playlistFolders])
  const presentations = useMemo(() => itemOptions(items.filter((i) => i.slides.length > 0), folders), [items, folders])
  const links = useMemo(() => linkOptions(lists, presentations, link), [lists, presentations, link])
  const triggers = useMemo(() => triggerOptions(presentations, linkedIds(link, playlists)), [presentations, link, playlists])

  const triggerItem = byId.get(draft.triggerItemId) ?? null

  const slideChoices = useMemo<SearchOption[]>(
    () => (triggerItem?.slides ?? []).map((sl, i) => ({ value: String(i), label: slideLabel(sl, i), ...(sl.group ? { sub: shownName(sl.group) } : {}) })),
    [triggerItem]
  )

  const durationSeconds = Math.max(60, Math.round(Number(draft.durationMin) || 0) * 60)
  const nameError = touched && !draft.name.trim() ? tr('Give the session a name.') : null
  const durationError =
    touched && (!Number(draft.durationMin) || Number(draft.durationMin) < 1) ? tr('At least one minute.') : null
  const valid = !!draft.name.trim() && Number(draft.durationMin) >= 1

  const submit = (): void => {
    setTouched(true)
    if (!valid) return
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
      kind: type,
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
      triggerItemId: triggerItem ? triggerItem.id : null,
      triggerSlideIndex: triggerItem ? draft.triggerSlideIndex : null,
      // Re-arm the trigger whenever the target changed.
      triggered:
        session?.triggered === true &&
        session.triggerItemId === (triggerItem ? triggerItem.id : null) &&
        session.triggerSlideIndex === (triggerItem ? draft.triggerSlideIndex : null)
    }
    onSubmit(next)
    onClose()
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      width={560}
      title={session ? tr('Edit session') : tr('Add session')}
      sub={
        draft.start
          ? `${timeRange(draft.start, durationSeconds)} · ${minutes(durationSeconds)}`
          : tr('{duration} · no fixed start time', { duration: minutes(durationSeconds) })
      }
      footer={
        <>
          <Button onClick={onClose}>{tr('Cancel')}</Button>
          <Button variant="primary" onClick={submit} disabled={!draft.name.trim()}>
            {session ? tr('Save session') : tr('Add session')}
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
          <span className={css.formLabel}>{tr('Session')}</span>
          <Input
            size="md"
            autoFocus
            value={draft.name}
            placeholder={tr('Worship & Praise')}
            onChange={(e) => patch({ name: e.target.value })}
          />
          {nameError && <span className={css.formError}>{nameError}</span>}
        </label>

        <label className={css.formField}>
          <span className={css.formLabel}>{tr('Type')}</span>
          <Select
            size="md"
            // A finer kind a session already has is shown as its type, and kept unless another is chosen.
            value={draft.kind && offeredKind(draft.kind)}
            onChange={(e) => patch({ kind: e.target.value as SegmentKind | '' })}
          >
            <option value="">{tr('Automatic ({type})', { type: SEGMENT_KIND_NAMES[guessed] })}</option>
            {OFFERED_SEGMENT_KINDS.map((k) => (
              <option key={k} value={k}>
                {SEGMENT_KIND_NAMES[k]}
              </option>
            ))}
          </Select>
          {offeredKind(type) === 'praise' && <span className={css.formHint}>{tr('Verses are not shown')}</span>}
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
            <span className={css.formLabel}>{tr('Auto live')}</span>
            {!draft.autoLive && <span className={css.formHint}>{tr('From Settings → Bible & AI')}</span>}
          </div>
          <div className={css.pills}>
            <button
              type="button"
              className={cx(css.pill, !draft.autoLive && css.pillOn)}
              aria-pressed={!draft.autoLive}
              onClick={() => patch({ autoLive: null })}
            >
              {tr('Default')}
            </button>
            <button
              type="button"
              className={cx(css.pill, draft.autoLive?.length === 0 && css.pillOn)}
              aria-pressed={draft.autoLive?.length === 0}
              onClick={() => patch({ autoLive: [] })}
            >
              {tr('None')}
            </button>
            <span className={css.pillGap} aria-hidden="true" />
            {AUTO_LIVE_KINDS.map(({ kind, label, hint }) => {
              // Following the setting, the kinds it allows here are the ones shown on.
              const shown = draft.autoLive ?? inheritedAutoLive(type, churchAutoLive)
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
            <span className={css.formLabel}>{tr('Start time')}</span>
            <Input
              size="md"
              type="time"
              value={draft.start}
              onChange={(e) => patch({ start: e.target.value })}
            />
            <span className={css.formHint}>{tr('Leave empty to follow the previous session')}</span>
          </label>
          <label className={css.formField}>
            <span className={css.formLabel}>{tr('Duration (minutes)')}</span>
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
          <span className={css.formLabel}>{tr('Minister')}</span>
          <Input
            size="md"
            value={draft.minister}
            placeholder={tr('Add minister')}
            onChange={(e) => patch({ minister: e.target.value })}
          />
        </label>

        <div className={css.triggerBox}>
          {/*
            What this part of the service is sung or spoken from: one choice,
            whatever is in it (session-link.ts). It is what Auto follows here
            and nothing else, so a chorus in six settings is only the one
            being sung this morning.
          */}
          <label className={css.formField}>
            <span className={css.formLabel}>{tr('Presentation or playlist')}</span>
            <SearchSelect
              aria-label={tr('Presentation or playlist')}
              value={linkValue(link)}
              none={{ value: '', label: tr('None') }}
              options={links}
              onChange={(value) => patch(linkChosen(value) ?? {})}
            />
            {/* What Auto follows here with nothing linked, when Follow songs outside the session is on. */}
            {items.length === 0 ? (
              <span className={css.formHint}>{tr('No presentations yet')}</span>
            ) : !draft.playlistId && !draft.presentationId && outside ? (
              <span className={css.formHint}>{tr('Follows the service playlist')}</span>
            ) : null}
          </label>

          <div className={css.formField}>
            <span className={css.formLabel}>{tr('Trigger')}</span>
            <span className={css.formHint}>{tr('Goes live when this session starts')}</span>
          </div>
          <div className={css.formRow}>
            <label className={css.formField}>
              <span className={css.formLabel}>{tr('Presentation')}</span>
              <SearchSelect
                aria-label={tr('Trigger presentation')}
                disabled={items.length === 0}
                value={draft.triggerItemId}
                none={{ value: '', label: tr('No trigger') }}
                options={triggers}
                onChange={(triggerItemId) => patch({ triggerItemId, triggerSlideIndex: 0 })}
              />
            </label>
            <label className={css.formField}>
              <span className={css.formLabel}>{tr('Slide')}</span>
              <SearchSelect
                aria-label={tr('Trigger slide')}
                disabled={!triggerItem || triggerItem.slides.length === 0}
                value={String(draft.triggerSlideIndex)}
                placeholder={triggerItem ? tr('No slides') : tr('Choose a presentation first')}
                options={slideChoices}
                onChange={(v) => patch({ triggerSlideIndex: Number(v) })}
              />
            </label>
          </div>
        </div>

        <label className={css.formField}>
          <span className={css.formLabel}>{tr('Notes')}</span>
          <Textarea
            rows={3}
            value={draft.notes}
            placeholder={tr('Notes for the operator')}
            onChange={(e) => patch({ notes: e.target.value })}
          />
        </label>
      </div>
    </Modal>
  )
}

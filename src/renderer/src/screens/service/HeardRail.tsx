/**
 * What the room asked the desk for, and what the app did about it.
 *
 * Every request writes a line here, including the ones that changed nothing:
 * fifteen recorded services contain six acknowledgements between them, so
 * without this rail nobody at the desk would know a request had been heard,
 * refused, or carried out. In suggest mode — which is the default — nothing
 * reaches the screens and every line is an offer waiting for a click.
 */
import { tr, trx } from '@shared/i18n'
import React from 'react'
import type { HeardRequest, ServiceItem } from '@shared/types'
import { useStore } from '@/store'
import { Button, useToast } from '@/components/ui'
import { songForRequest } from '@/lib/songRequest'
import s from './service.module.css'

const LABEL: Record<HeardRequest['decision'], string> = {
  get acted() { return tr('Did') },
  get offered() { return tr('Offer') },
  get declined() { return tr('No') }
}

/** "show" -> "Show", "next slide" -> "Next slide": the button's own label. */
const cap = (s: string): string => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s)

const line = (request: HeardRequest): string => {
  const what = [request.action, request.target].filter(Boolean).join(' ')
  if (request.decision === 'declined') return request.why ?? tr('nothing to do')
  return what || request.action
}

/**
 * Memoised, and with no props, so the transcript around it — redrawn for
 * every word the recogniser revises — does not redraw it: it changes only
 * when a request arrives or one of its rows does.
 */
export const HeardRail: React.FC = React.memo(function HeardRail() {
  const requests = useStore((st) => st.requests)
  const items = useStore((st) => st.items)
  const setActiveItem = useStore((st) => st.setActiveItem)
  const setScreen = useStore((st) => st.setScreen)
  const { push } = useToast()
  const [dismissed, setDismissed] = React.useState<string[]>([])
  const showing = React.useMemo(
    () => requests.filter((r) => !dismissed.includes(r.id)).slice(0, 4),
    [requests, dismissed]
  )

  /*
   * The library song each offered song names, worked out once per request
   * rather than on every draw: it scores every song title in the library,
   * ten milliseconds and more for a few thousand songs. A library change
   * works it out again.
   */
  const songs = React.useMemo(() => {
    const out = new Map<string, ServiceItem | null>()
    for (const request of showing) {
      if (request.action === 'song' && request.decision === 'offered') {
        out.set(request.id, songForRequest(request.target, items))
      }
    }
    return out
  }, [showing, items])

  /*
   * Nothing else makes this component re-render once a request's undo
   * window has passed, so the button sat there offering an undo that would
   * only ever answer "That can no longer be undone." It draws again when the
   * soonest one runs out, and not at all while there is none.
   */
  const [, tick] = React.useState(0)
  const now = Date.now()
  const nextExpiry = showing.reduce<number | null>((soonest, r) => {
    if (r.decision !== 'acted' || !r.undoUntil || r.undoUntil <= now) return soonest
    return soonest === null || r.undoUntil < soonest ? r.undoUntil : soonest
  }, null)
  React.useEffect(() => {
    if (nextExpiry === null) return
    const id = setTimeout(() => tick((n) => n + 1), Math.max(0, nextExpiry - Date.now()) + 50)
    return () => clearTimeout(id)
  }, [nextExpiry])
  if (!showing.length) return null

  /*
   * A song is only ever offered, never carried out: it is the band's to
   * start. So its line opens the song in the library, ready for the operator
   * to send when the band begins. "Show" on it used to ask the main process
   * to carry it out, which offered it again — a second copy of the line —
   * and reported "That could not be carried out now."
   */
  const openSong = (request: HeardRequest, itemId: string): void => {
    setActiveItem(itemId)
    setScreen('service')
    setDismissed((was) => [...was, request.id])
  }

  const accept = async (request: HeardRequest): Promise<void> => {
    try {
      const done = await window.autosermon['transcribe:requestAccept'](request.id)
      if (!done) push('warn', tr('Could not do that now.'))
    } catch (err) {
      push('error', err instanceof Error ? err.message : tr('Could not do that now.'))
    } finally {
      setDismissed((was) => [...was, request.id])
    }
  }

  const undo = async (request: HeardRequest): Promise<void> => {
    try {
      const done = await window.autosermon['transcribe:requestUndo'](request.id)
      push(done ? 'info' : 'warn', done ? tr('Undone.') : tr('That can no longer be undone.'))
    } catch (err) {
      push('error', err instanceof Error ? err.message : tr('That can no longer be undone.'))
    } finally {
      setDismissed((was) => [...was, request.id])
    }
  }

  return (
    <div className={s.heardRail} aria-label={tr('Requests heard')}>
      {showing.map((request) => {
        const isSong = request.action === 'song'
        const song = songs.get(request.id) ?? null
        return (
          <div key={request.id} className={s.heardRow} data-decision={request.decision}>
            <span className={s.heardTag}>{LABEL[request.decision]}</span>
            <span className={s.heardText} title={`“${request.heard}”`}>
              <span className={s.heardSaid}>“{request.heard.slice(-70)}”</span>{' '}
              {isSong && request.decision === 'offered'
                ? song
                  ? tr('song {name}', { name: song.name })
                  : tr('song {name} · not in the library', { name: request.target })
                : line(request)}
            </span>
            {request.decision === 'offered' && !isSong && (
              <Button size="xs" onClick={() => void accept(request)} title={tr('Do this now')}>
                {cap(request.action)}
              </Button>
            )}
            {song && (
              <Button size="xs" onClick={() => openSong(request, song.id)} title={tr('Open {name}', { name: song.name })}>
                {trx('verb', 'Open')}
              </Button>
            )}
            {request.decision === 'acted' && request.undoUntil && request.undoUntil > now && (
              <Button size="xs" variant="ghost" onClick={() => void undo(request)}>
                {tr('Undo')}
              </Button>
            )}
            <button
              type="button"
              className={s.iconX}
              title={tr('Dismiss')}
              aria-label={tr('Dismiss this request')}
              onClick={() => setDismissed((was) => [...was, request.id])}
            >
              ×
            </button>
          </div>
        )
      })}
    </div>
  )
})

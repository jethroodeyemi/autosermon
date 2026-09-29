/**
 * What the room asked the desk for, and what the app did about it.
 *
 * Every request writes a line here, including the ones that changed nothing:
 * fifteen recorded services contain six acknowledgements between them, so
 * without this rail nobody at the desk would know a request had been heard,
 * refused, or carried out. In suggest mode — which is the default — nothing
 * reaches the screens and every line is an offer waiting for a click.
 */
import React from 'react'
import type { HeardRequest } from '@shared/types'
import { useStore } from '@/store'
import { Button, useToast } from '@/components/ui'
import { songForRequest } from '@/lib/songRequest'
import s from './service.module.css'

const LABEL: Record<HeardRequest['decision'], string> = {
  acted: 'Did',
  offered: 'Offer',
  declined: 'No'
}

const line = (request: HeardRequest): string => {
  const what = [request.action, request.target].filter(Boolean).join(' ')
  if (request.decision === 'declined') return request.why ?? 'nothing to do'
  return what || request.action
}

export const HeardRail: React.FC = () => {
  const requests = useStore((st) => st.requests)
  const items = useStore((st) => st.items)
  const setActiveItem = useStore((st) => st.setActiveItem)
  const setScreen = useStore((st) => st.setScreen)
  const { push } = useToast()
  const [dismissed, setDismissed] = React.useState<string[]>([])
  const now = Date.now()
  const showing = requests.filter((r) => !dismissed.includes(r.id)).slice(0, 4)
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
    const done = await window.autosermon['transcribe:requestAccept'](request.id)
    if (!done) push('warn', 'That could not be carried out now.')
    setDismissed((was) => [...was, request.id])
  }

  const undo = async (request: HeardRequest): Promise<void> => {
    const done = await window.autosermon['transcribe:requestUndo'](request.id)
    push(done ? 'info' : 'warn', done ? 'Put back.' : 'That can no longer be undone.')
    setDismissed((was) => [...was, request.id])
  }

  return (
    <div className={s.heardRail} aria-label="Requests heard">
      {showing.map((request) => {
        const isSong = request.action === 'song'
        const song = isSong && request.decision === 'offered' ? songForRequest(request.target, items) : null
        return (
          <div key={request.id} className={s.heardRow} data-decision={request.decision}>
            <span className={s.heardTag}>{LABEL[request.decision]}</span>
            <span className={s.heardText} title={`“${request.heard}”`}>
              <span className={s.heardSaid}>“{request.heard.slice(-70)}”</span>{' '}
              {isSong && request.decision === 'offered'
                ? song
                  ? `song ${song.name}`
                  : `song ${request.target} · not in the library`
                : line(request)}
            </span>
            {request.decision === 'offered' && !isSong && (
              <Button size="xs" onClick={() => void accept(request)} title="Carry this out now">
                Show
              </Button>
            )}
            {song && (
              <Button size="xs" onClick={() => openSong(request, song.id)} title={`Open ${song.name}`}>
                Open
              </Button>
            )}
            {request.decision === 'acted' && request.undoUntil && request.undoUntil > now && (
              <Button size="xs" variant="ghost" onClick={() => void undo(request)}>
                Undo
              </Button>
            )}
            <button
              type="button"
              className={s.iconX}
              title="Dismiss"
              aria-label="Dismiss this request"
              onClick={() => setDismissed((was) => [...was, request.id])}
            >
              ×
            </button>
          </div>
        )
      })}
    </div>
  )
}

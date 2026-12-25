/**
 * The items this window is saving, so an answer from the library that a save
 * may have crossed does not take the save back.
 *
 * An edit is shown first and sent after (updateItem). A read asked for just
 * before it is answered with the item as it was, and by then the edit is on
 * show. Taken in, that answer put the old slides back; an open editor, seeing
 * slides it had not written, started again from them with nothing to undo,
 * and its next save wrote them over the edit.
 *
 * Such an answer is passed over for that item only. The library tells of a
 * save after it has answered it, so its own copy is read a moment later.
 *
 * Counted, not timed: a change can come from another computer, whose clock is
 * its own, and an item brought back from Recovery keeps its old date.
 */
import type { Id, ServiceItem } from '@shared/types'

export interface SavesUnderWay {
  /** A save of these items begins. Call what it returns once the library has answered it, whatever it said. */
  begin: (ids: Iterable<Id>) => () => void
  /**
   * The library is about to be read. What it returns goes over the answer:
   * each item as answered, or as held where it was being saved at any time since.
   */
  asking: () => (held: readonly ServiceItem[], answer: ServiceItem[]) => ServiceItem[]
}

export const savesUnderWay = (): SavesUnderWay => {
  /** Goes up with each save answered. */
  let answered = 0
  /** How many saves of an item are on their way. */
  const sent = new Map<Id, number>()
  /** What `answered` stood at when the last save of an item was. */
  const lastAnswer = new Map<Id, number>()

  return {
    begin: (ids) => {
      const saving = [...new Set(ids)]
      for (const id of saving) sent.set(id, (sent.get(id) ?? 0) + 1)
      let over = false
      return () => {
        if (over) return
        over = true
        answered += 1
        for (const id of saving) {
          const left = (sent.get(id) ?? 1) - 1
          if (left > 0) sent.set(id, left)
          else sent.delete(id)
          lastAnswer.set(id, answered)
        }
      }
    },
    asking: () => {
      const asked = answered
      const crossed = (id: Id): boolean => sent.has(id) || (lastAnswer.get(id) ?? 0) > asked
      return (held, answer) => {
        if (!answer.some((item) => crossed(item.id))) return answer
        const ours = new Map(held.map((item) => [item.id, item]))
        return answer.map((item) => (crossed(item.id) ? (ours.get(item.id) ?? item) : item))
      }
    }
  }
}

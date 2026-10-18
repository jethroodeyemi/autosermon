/**
 * Which program and timer frames are news, and the stamp each goes out with.
 *
 * A state that is the same as the one last sent is not news. The services
 * publish on more than a change (a setting being saved is enough), and every
 * frame is stamped as a write made now. To a desk following this one such a
 * frame is the newest write there is, so a desk just switched to Peer, with
 * nothing up, put its empty screens over the slide the other desk had been
 * showing.
 *
 * A program frame also carries how the browser display paints it (its
 * `display`). One that changes only that, a look or a theme edited, is sent
 * for the displays but keeps the stamp of the state it carries: it is not a
 * new write, and a desk following this one, which reads only the state, would
 * otherwise take this desk's older state as newer than its own.
 */
export interface Stamp {
  origin: string
  at: number
}

export class StateFrames {
  /** The last frame sent on each channel, as compared. */
  private readonly sent = new Map<string, string>()
  /** The last state sent on each channel, and the stamp it went with. */
  private readonly stamped = new Map<string, { state: string; stamp: Stamp }>()

  /**
   * The stamp to send this frame with, or null when it is the frame last sent.
   * `fresh` is asked only for a state not sent before.
   */
  stampFor(channel: string, state: unknown, display: unknown, fresh: () => Stamp): Stamp | null {
    const stateBody = JSON.stringify(state) ?? 'null'
    // The display carries the moment it was read, which differs on every call.
    const body =
      display === undefined ? stateBody : `${stateBody}\n${JSON.stringify(display, (key, value) => (key === 'serverNow' ? undefined : value))}`
    if (this.sent.get(channel) === body) return null
    this.sent.set(channel, body)
    const last = this.stamped.get(channel)
    if (last && last.state === stateBody) return last.stamp
    const stamp = fresh()
    this.stamped.set(channel, { state: stateBody, stamp })
    return stamp
  }

  clear(): void {
    this.sent.clear()
    this.stamped.clear()
  }
}

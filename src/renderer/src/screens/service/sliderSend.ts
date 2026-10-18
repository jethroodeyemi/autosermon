/**
 * A slider that acts while it is dragged — the volume of the media layer and
 * of the audio layer — sending what it is set to at most once every so often.
 *
 * Every value used to be sent the moment it changed, and each went out to
 * every screen and phone as a whole new program: a quick drag across the
 * slider redrew every window a hundred times a second while the clip played.
 * The first value of a drag goes at once, so the room hears it move; after
 * that, at most one every `every` ms, always the latest, and whatever is left
 * the moment the slider is let go.
 */
export class SliderSender {
  private pending: number | null = null
  private timer: ReturnType<typeof setTimeout> | null = null
  private sentAt = Number.NEGATIVE_INFINITY
  /** The value sent last; null before the first. */
  sent: number | null = null

  constructor(
    private readonly send: (value: number) => void,
    private readonly every = 50,
    private readonly now: () => number = () => performance.now()
  ) {}

  /** Whether a value is waiting to be sent. */
  get waiting(): boolean {
    return this.pending !== null
  }

  /** The slider moved: sent now if nothing went in the last `every` ms, else when that is up. */
  change(value: number): void {
    this.pending = value
    if (this.timer !== null) return
    const wait = this.sentAt + this.every - this.now()
    if (wait <= 0) this.flush()
    else this.timer = setTimeout(() => this.flush(), wait)
  }

  /** Sends what is waiting, now: the slider let go of. */
  flush(): void {
    if (this.timer !== null) clearTimeout(this.timer)
    this.timer = null
    const value = this.pending
    if (value === null) return
    this.pending = null
    this.sent = value
    this.sentAt = this.now()
    this.send(value)
  }
}

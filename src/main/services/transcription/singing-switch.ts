/**
 * Whether the room is singing, from the voice gate's one-second verdicts.
 *
 * The speech engine reads a sung sentence differently from a spoken one (see
 * nvidia/worker.ts), and the voice separator, when it is on, runs only then.
 */

/** A song is noticed some seconds in; its first lines, which name it, count as sung too. */
export const SINGING_BACKFILL = 10

/**
 * Replayed over two recorded services: on after 8 of the last 10 seconds sound
 * sung, off once 6 or fewer of the last 20 do. That was on for 95% of the
 * singing, 1% of a sermon, and about half of a prayer over a keyboard.
 */
export class SingingSwitch {
  private recent: boolean[] = []
  private on = false

  constructor(
    private readonly startWindow = 10,
    private readonly startCount = 8,
    private readonly stopWindow = 20,
    private readonly stopCount = 6
  ) {}

  /** One verdict; says so when the singing starts or stops. */
  observe(voiced: boolean): 'start' | 'stop' | null {
    this.recent.push(voiced)
    if (this.recent.length > Math.max(this.startWindow, this.stopWindow)) this.recent.shift()
    const sung = (w: number): number => this.recent.slice(-w).filter(Boolean).length
    if (!this.on && sung(this.startWindow) >= this.startCount) {
      this.on = true
      return 'start'
    }
    if (this.on && this.recent.length >= this.stopWindow && sung(this.stopWindow) <= this.stopCount) {
      this.on = false
      return 'stop'
    }
    return null
  }

  get singing(): boolean {
    return this.on
  }
}


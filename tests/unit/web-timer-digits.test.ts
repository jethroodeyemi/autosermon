/**
 * The browser display and the phone remote show the timer's second as the
 * app's screens show it.
 *
 * The computer sends the second its screens show (timer.ts displaySeconds:
 * rounded up while counting down, toward zero past it) and each page counts
 * on from it between frames. The pages rounded what they counted down, so
 * from a moment after each frame they showed a second less than the screens
 * in the room: 0:08 beside 0:09, "-0:01" half a second past zero where the
 * screens still show 0:00, and "-0:02" beside "-0:01". What is pinned here:
 *
 *  - between frames the display page shows the second the screens show, in
 *    its timer bar and in a message's {Timer};
 *  - it turns red past zero when the screens do, not a second before;
 *  - the phone remote writes the same digits.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { displayPage, remotePage } from '../../src/main/services/server/pages'

const T0 = Date.UTC(2026, 11, 20, 10, 0, 0, 0)

/** An element that keeps what the page writes into it and answers every query with nothing. */
const element = (): Record<string, unknown> => {
  const classes = new Set<string>()
  return {
    style: {},
    innerHTML: '',
    textContent: '',
    firstChild: { textContent: '' },
    classes,
    classList: { add: (c: string) => classes.add(c), remove: (c: string) => classes.delete(c), contains: (c: string) => classes.has(c) },
    querySelectorAll: () => [],
    querySelector: () => null,
    setAttribute: () => undefined,
    getAttribute: () => null,
    appendChild: () => undefined,
    insertAdjacentHTML: () => undefined,
    offsetHeight: 0
  }
}

/** The display page's own script, run against a stand-in browser, with a message {Timer} on it. */
const displayRig = () => {
  const html = displayPage({ version: 'test', display: {} })
  const script = html.slice(html.lastIndexOf('<script>') + 8, html.lastIndexOf('</script>'))
  const nodes = new Map<string, Record<string, unknown>>()
  const token = { textContent: '', getAttribute: (name: string) => (name === 'data-tok' ? 'timer' : null) }
  const doc = {
    getElementById: (id: string) => nodes.get(id) ?? nodes.set(id, element()).get(id),
    querySelectorAll: (sel: string) => (sel === '.tok' ? [token] : []),
    addEventListener: () => undefined,
    documentElement: { contains: () => true },
    body: element(),
    hidden: false
  }
  const every: Array<() => void> = []
  const win = {
    innerWidth: 1920,
    innerHeight: 1080,
    addEventListener: () => undefined,
    setTimeout: () => 0,
    clearTimeout: () => undefined,
    setInterval: (fn: () => void) => {
      every.push(fn)
      return every.length
    },
    requestAnimationFrame: () => 0,
    cancelAnimationFrame: () => undefined
  }
  let socket: { onmessage?: (ev: { data: string }) => void } = {}
  function FakeSocket(this: typeof socket): void {
    socket = this
  }
  FakeSocket.prototype.send = () => undefined
  FakeSocket.prototype.close = () => undefined
  new Function('window', 'document', 'location', 'WebSocket', 'navigator', script)(win, doc, { protocol: 'http:', host: 'test' }, FakeSocket, {})
  const send = (ch: string, data: unknown): void => socket.onmessage?.({ data: JSON.stringify({ ch, data }) })
  send('program', { state: { live: true, blackout: false, showTimer: true, content: null, transition: { kind: 'none', duration: 0 } }, display: {} })
  const bar = nodes.get('tbar') as { textContent: string; classes: Set<string> }
  return {
    /** The computer's frame: the second its screens show from now. */
    frame: (remaining: number, running = true): void =>
      send('timer', { state: { remaining, running, hidden: false, allowOverrun: true, mode: 'countdown', duration: 600 } }),
    /** What the bar and the {Timer} say once the page has painted, `ms` after the frame. */
    after: (ms: number): { bar: string; over: boolean; token: string } => {
      vi.setSystemTime(Date.now() + ms)
      for (const fn of every) fn()
      return { bar: bar.textContent, over: bar.classes.has('over'), token: token.textContent }
    }
  }
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(T0)
})
afterEach(() => {
  vi.useRealTimers()
})

describe('the display page between the computer’s frames', () => {
  it('shows the second the screens show while counting down', () => {
    const page = displayRig()
    // The screens show 0:09 from this frame until the next one, a second on.
    page.frame(9)
    expect(page.after(300)).toEqual({ bar: '0:09', over: false, token: '0:09' })
    expect(page.after(600)).toEqual({ bar: '0:09', over: false, token: '0:09' })
    page.frame(8)
    expect(page.after(5)).toEqual({ bar: '0:08', over: false, token: '0:08' })
  })

  it('stays at 0:00 for the second after zero, then counts over with the screens, red when they are', () => {
    const page = displayRig()
    page.frame(0)
    expect(page.after(500)).toEqual({ bar: '0:00', over: false, token: '0:00' })
    page.frame(-1)
    expect(page.after(500)).toEqual({ bar: '-0:01', over: true, token: '-0:01' })
  })

  it('shows a paused timer exactly as sent', () => {
    const page = displayRig()
    page.frame(125, false)
    expect(page.after(700)).toEqual({ bar: '2:05', over: false, token: '2:05' })
  })
})

describe('the phone remote', () => {
  it('writes the second the screens show', () => {
    const html = remotePage({ version: 'test', token: 't', deviceName: 'phone' })
    const script = html.slice(html.lastIndexOf('<script>') + 8, html.lastIndexOf('</script>'))
    const from = script.indexOf('function p2(n)')
    const fmtAt = script.indexOf('function fmt(sec)', from)
    const end = script.indexOf('\n}', fmtAt) + 2
    expect(from).toBeGreaterThanOrEqual(0)
    expect(fmtAt).toBeGreaterThan(from)
    const fmt = new Function(`${script.slice(from, end)}\nreturn fmt`)() as (sec: number) => string
    // 8.7 s left: the screens show 0:09 (they were sent 9 a moment ago).
    expect(fmt(8.7)).toBe('0:09')
    expect(fmt(9)).toBe('0:09')
    expect(fmt(-0.5)).toBe('0:00')
    expect(fmt(-1.5)).toBe('-0:01')
    expect(fmt(3599.5)).toBe('01:00:00')
  })
})

/**
 * Escape closes only the newest menu, dialog, popover or list that is open.
 * See src/renderer/src/components/ui/escape.ts.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { addEscapeLayer, nextEscapeOrder, topEscapeLayer } from '@/components/ui/escape'

let win: EventTarget
let capturing = false

const press = (key: string, prevented = false): Event => {
  const e = new Event('keydown', { cancelable: true })
  Object.defineProperty(e, 'key', { value: key })
  if (prevented) e.preventDefault()
  win.dispatchEvent(e)
  return e
}

/** A layer whose close takes it off the stack, as a closing React layer does. */
const open = (closed: string[], name: string, order = nextEscapeOrder()): (() => void) => {
  const remove = addEscapeLayer({
    order,
    close: () => {
      closed.push(name)
      remove()
    }
  })
  return remove
}

beforeEach(() => {
  win = new EventTarget()
  capturing = false
  vi.stubGlobal('window', win)
  vi.stubGlobal('document', { documentElement: { hasAttribute: () => capturing } })
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('escape layers', () => {
  it('closes the confirm and leaves the window it was asked from open', () => {
    const closed: string[] = []
    const media = open(closed, 'media window')
    open(closed, 'delete confirm')
    press('Escape')
    expect(closed).toEqual(['delete confirm'])
    press('Escape')
    expect(closed).toEqual(['delete confirm', 'media window'])
    expect(topEscapeLayer()).toBeNull()
    media()
  })

  it('goes by when each opened, not by which listened first', () => {
    const closed: string[] = []
    // A list opened in the same pass as its dialog: the list's effect runs first, but it rendered after.
    const dialogOrder = nextEscapeOrder()
    const listOrder = nextEscapeOrder()
    const list = open(closed, 'list', listOrder)
    const dialog = open(closed, 'dialog', dialogOrder)
    press('Escape')
    expect(closed).toEqual(['list'])
    dialog()
    list()
  })

  it('keeps the key from every listener that came after, and from none that came before', () => {
    const closed: string[] = []
    const before: string[] = []
    const after: string[] = []
    win.addEventListener('keydown', () => before.push('heard'), true)
    const menu = open(closed, 'menu')
    win.addEventListener('keydown', () => after.push('heard'), true)
    const e = press('Escape')
    expect(before).toEqual(['heard'])
    expect(closed).toEqual(['menu'])
    expect(after).toEqual([])
    expect(e.defaultPrevented).toBe(true)
    menu()
  })

  it('stops listening once the last layer has closed', () => {
    const closed: string[] = []
    const heard: string[] = []
    const menu = open(closed, 'menu')
    menu()
    win.addEventListener('keydown', () => heard.push('heard'), true)
    const e = press('Escape')
    expect(closed).toEqual([])
    expect(heard).toEqual(['heard'])
    expect(e.defaultPrevented).toBe(false)
  })

  it('leaves other keys, a key already answered, and a Set button waiting for a key alone', () => {
    const closed: string[] = []
    const dialog = open(closed, 'dialog')
    press('Enter')
    press('Escape', true)
    capturing = true
    press('Escape')
    expect(closed).toEqual([])
    capturing = false
    press('Escape')
    expect(closed).toEqual(['dialog'])
    dialog()
  })

  it('takes a closed layer off only once', () => {
    const closed: string[] = []
    const a = open(closed, 'a')
    const b = open(closed, 'b')
    b()
    b()
    expect(topEscapeLayer()?.order).toBeDefined()
    press('Escape')
    expect(closed).toEqual(['a'])
    a()
  })
})

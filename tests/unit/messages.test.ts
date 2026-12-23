/**
 * Messages: fill-ins and dismissal, the pure parts.
 *
 * A message's words carry `{Name}` fill-ins the operator types before showing
 * it, and `{Timer}` / `{Clock}` the screens keep current. These pin how the
 * words are read, filled and dismissed — and that the browser display reads
 * the fill-ins the same way the app does.
 */
import { describe, expect, it } from 'vitest'
import type { Message, MessageTheme, ProgramMessage, Slide } from '../../src/shared/types'
import {
  DISMISS_MAX_SECONDS,
  coerceDismiss,
  coerceProgramMessage,
  dismissAt,
  expiredMessages,
  fieldValue,
  fillMessage,
  formatClock,
  formatTimer,
  isMessageUp,
  liveTokenWidth,
  messageFields,
  messageIsLive,
  messageParts,
  messageTextLayerId,
  programMessageOf,
  sampleMessageThemes,
  sampleMessages,
  timerToken,
  withMessageHidden,
  withMessageShown,
  withTimerRenamed
} from '../../src/shared/messages'
import { defaultTextStyle } from '../../src/shared/defaults'
import { coerceMessage, coerceMessageTheme } from '../../src/main/services/formats'
import { displayPage } from '../../src/main/services/server/pages'

const named = (name: string): string => (name.toLowerCase() === 'new year' ? '1:02:03' : '')
const live = { timer: '4:05', clock: '10:30 AM', named }

describe('reading a message', () => {
  it('splits words, fill-ins and live values in order', () => {
    expect(messageParts('Parent of {Child}, it is {Clock}; {Timer} left')).toEqual([
      { kind: 'text', text: 'Parent of ' },
      { kind: 'field', name: 'Child' },
      { kind: 'text', text: ', it is ' },
      { kind: 'live', token: 'clock' },
      { kind: 'text', text: '; ' },
      { kind: 'live', token: 'timer' },
      { kind: 'text', text: ' left' }
    ])
  })

  it('leaves an ordinary brace alone', () => {
    expect(messageParts('{ } and {a, b} and {}')).toEqual([{ kind: 'text', text: '{ } and {a, b} and {}' }])
  })

  it('lists each fill-in once, whatever its case, and never the live ones', () => {
    expect(messageFields('{Child} {child} {Room} {Timer} {clock}')).toEqual(['Child', 'Room'])
    expect(messageIsLive('{Timer}')).toBe(true)
    expect(messageIsLive('{Child}')).toBe(false)
  })

  it('a named timer is live, and is never asked for as a fill-in', () => {
    expect(messageParts('{Timer: New Year} to go')).toEqual([
      { kind: 'live', token: 'timer', timer: 'New Year' },
      { kind: 'text', text: ' to go' }
    ])
    expect(messageFields('{timer:new year} {Name}')).toEqual(['Name'])
    expect(messageIsLive('{Timer: New Year}')).toBe(true)
    expect(fillMessage('{Timer: New Year} | {TIMER : new year} | {Timer}', {}, live)).toBe('1:02:03 | 1:02:03 | 4:05')
    // One that has been deleted leaves its place empty.
    expect(fillMessage('In {Timer: Gone}', {}, live)).toBe('In ')
    expect(timerToken('New Year')).toBe('{Timer: New Year}')
    expect(timerToken()).toBe('{Timer}')
  })

  it('a renamed timer keeps its place in the words', () => {
    expect(withTimerRenamed('{Timer: Doors} then {timer:doors} not {Timer: Doors 2} or {Timer}', 'Doors', 'Doors open')).toBe(
      '{Timer: Doors open} then {Timer: Doors open} not {Timer: Doors 2} or {Timer}'
    )
  })

  it('fills the typed values and the live ones', () => {
    expect(fillMessage('Parent of {Child}, {Timer} to go', { Child: 'Sam' }, live)).toBe('Parent of Sam, 4:05 to go')
    // Names match whatever their case; a fill-in nobody typed is left empty, not left as a brace.
    expect(fieldValue({ child: 'Ada' }, 'Child')).toBe('Ada')
    expect(fillMessage('Hello {Name}!', {}, live)).toBe('Hello !')
  })
})

describe('live values', () => {
  it('the timer reads the way the screens show it', () => {
    expect(formatTimer(245)).toBe('4:05')
    expect(formatTimer(3723)).toBe('1:02:03')
    expect(formatTimer(-12)).toBe('-0:12')
    expect(formatTimer(Number.NaN)).toBe('0:00')
  })

  it('the clock reads the way this computer writes the time', () => {
    const at = new Date(2026, 8, 27, 10, 5)
    expect(formatClock(at)).toBe(at.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }))
  })

  it('keeps a fixed width until the value outgrows it, so a scrolling loop keeps its length', () => {
    expect(liveTokenWidth('timer', '9:59')).toBe(liveTokenWidth('timer', '10:00'))
    expect(liveTokenWidth('timer', '1:02:03:04')).toBe(10)
    expect(liveTokenWidth('clock', '9:05 AM')).toBe(8)
  })
})

describe('dismissal', () => {
  it('manually, or after whole seconds from one to an hour', () => {
    expect(coerceDismiss('manual')).toBe('manual')
    expect(coerceDismiss(undefined)).toBe('manual')
    expect(coerceDismiss(0)).toBe(1)
    expect(coerceDismiss(29.6)).toBe(30)
    expect(coerceDismiss(1e9)).toBe(DISMISS_MAX_SECONDS)
  })

  it('a message after N seconds comes down N seconds after it went up', () => {
    expect(dismissAt('manual', 1000)).toBeNull()
    expect(dismissAt(30, 1000)).toBe(31_000)
  })

  it('finds the messages whose time is up, and only those', () => {
    const at = (id: string, until: number | null): ProgramMessage => ({
      id,
      name: id,
      text: '',
      values: {},
      slide: slide('s'),
      textLayerId: null,
      at: 0,
      until
    })
    expect(expiredMessages([at('a', 100), at('b', 200), at('c', null)], 150)).toEqual(['a'])
    expect(expiredMessages([at('a', 100), at('b', 200), at('c', null)], 200)).toEqual(['a', 'b'])
  })
})

const slide = (id: string): Slide => ({
  id,
  kind: 'text',
  background: { type: 'none', value: '' },
  transition: { kind: 'fade', duration: 600 },
  layers: [
    {
      id: `${id}-bar`,
      kind: 'shape',
      name: 'Bar',
      rect: { x: 0, y: 0, w: 10, h: 10 },
      rotation: 0,
      opacity: 1,
      visible: true,
      locked: false,
      shape: 'rectangle',
      fill: '#000',
      stroke: null,
      radius: 0
    },
    {
      id: `${id}-words`,
      kind: 'text',
      name: 'Words',
      rect: { x: 0, y: 0, w: 10, h: 10 },
      rotation: 0,
      opacity: 1,
      visible: true,
      locked: false,
      text: 'x',
      style: defaultTextStyle(),
      highlights: [],
      linkedKey: null
    }
  ]
})

describe('the messages layer', () => {
  const message = (over: Partial<Message> = {}): Message => ({
    id: 'm',
    name: 'Nursery',
    text: 'Parent of {Child}',
    themeId: 't',
    dismiss: 30,
    values: {},
    createdAt: 0,
    updatedAt: 0,
    ...over
  })
  const theme: MessageTheme = { id: 't', name: 'T', slide: slide('t'), textLayerId: 'gone', createdAt: 0, updatedAt: 0 }

  it('carries its theme, with the words going into the box it names or else the first text box', () => {
    const entry = programMessageOf(message(), theme, { Child: 'Sam' }, 1000)
    expect(entry).toMatchObject({ id: 'm', at: 1000, until: 31_000, textLayerId: 't-words', values: { Child: 'Sam' } })
    expect(messageTextLayerId(theme.slide, 't-words')).toBe('t-words')
    expect(messageTextLayerId({ ...theme.slide, layers: [] }, 'x')).toBeNull()
  })

  it('stacks in the order they went up; shown again it keeps its place and clock, and counts down afresh', () => {
    let list = withMessageShown([], programMessageOf(message({ id: 'a' }), theme, {}, 1000))
    list = withMessageShown(list, programMessageOf(message({ id: 'b', dismiss: 'manual' }), theme, {}, 1000))
    expect(list.map((m) => [m.id, m.at])).toEqual([
      ['a', 1000],
      ['b', 1001]
    ])
    list = withMessageShown(list, programMessageOf(message({ id: 'a' }), theme, { Child: 'Ada' }, 5000))
    expect(list.map((m) => m.id)).toEqual(['a', 'b'])
    expect(list[0]).toMatchObject({ at: 1000, until: 35_000, values: { Child: 'Ada' } })
    expect(isMessageUp(list, 'b')).toBe(true)
    expect(withMessageHidden(list, 'a').map((m) => m.id)).toEqual(['b'])
  })

  it('a peer entry no screen could paint is refused', () => {
    expect(coerceProgramMessage({ id: 'x', slide: slide('s'), values: { a: 'b', n: 3 } })).toMatchObject({
      id: 'x',
      values: { a: 'b' },
      until: null
    })
    expect(coerceProgramMessage({ id: 'x', slide: 'no' })).toBeNull()
  })
})

describe('stored messages and themes', () => {
  it('the samples: a ticker, a banner, a corner notice and an alert; an announcement, a fill-in and the timer', () => {
    const themes = sampleMessageThemes(1)
    expect(themes.map((t) => t.name)).toEqual(['Bottom ticker', 'Top banner', 'Corner notice', 'Alert'])
    const ticker = themes[0].slide.layers.find((l) => l.id === themes[0].textLayerId)
    expect(ticker?.kind === 'text' && ticker.scroll?.enabled).toBe(true)
    const messages = sampleMessages(1)
    expect(messages.some((m) => messageFields(m.text).includes('Child'))).toBe(true)
    expect(messages.some((m) => m.text.includes('{Timer}'))).toBe(true)
    for (const m of messages) expect(themes.some((t) => t.id === m.themeId)).toBe(true)
    for (const t of themes) expect(coerceMessageTheme(JSON.parse(JSON.stringify(t)))?.slide.layers).toEqual(t.slide.layers)
  })

  it('a message reads back whatever was written, forced into shape', () => {
    expect(coerceMessage({ id: 'm', dismiss: 12.2, values: { a: 'x', b: 2 } })).toMatchObject({
      id: 'm',
      name: 'Untitled message',
      text: '',
      themeId: null,
      dismiss: 12,
      values: { a: 'x' }
    })
    expect(coerceMessage({ dismiss: 'forever' })?.dismiss).toBe('manual')
    expect(coerceMessageTheme({ name: 'x' })).toBeNull()
  })
})

/** A named function declaration from the browser display's script, whole. */
const lift = (source: string, name: string): string => {
  const start = source.indexOf(`function ${name}(`)
  if (start < 0) throw new Error(`the display page has no ${name}`)
  let depth = 0
  for (let i = source.indexOf('{', start); i < source.length; i++) {
    if (source[i] === '{') depth += 1
    else if (source[i] === '}' && --depth === 0) return source.slice(start, i + 1)
  }
  throw new Error(`${name} never closes`)
}

describe('the browser display fills a message the same way', () => {
  const html = displayPage({ version: 'test', display: {} })
  const script = html.slice(html.indexOf('<script>') + 8, html.lastIndexOf('</script>'))
  const tokens = ['TOKRX', 'OWNRX'].map((name) => script.slice(script.indexOf(`var ${name}=`), script.indexOf(';', script.indexOf(`var ${name}=`)) + 1)).join('\n')
  const port = new Function(
    [
      tokens,
      lift(script, 'esc'),
      lift(script, 'p2'),
      lift(script, 'fieldVal'),
      lift(script, 'tfmt'),
      // The live values, fixed for the comparison.
      'function tokenNow(key,name){return key==="clock"?"10:30 AM":name?(name.toLowerCase()==="new year"?"1:02:03":""):"4:05"}',
      lift(script, 'msgBody')
    ].join('\n') + '\nreturn { msgBody: msgBody, tfmt: tfmt }'
  )() as { msgBody: (text: string, values: Record<string, string>, reserve: boolean) => string; tfmt: (s: number) => string }

  it('the same words, the same values', () => {
    const cases: Array<[string, Record<string, string>]> = [
      ['Parent of {Child}, please come', { Child: 'Sam' }],
      ['{Timer} left at {Clock}', {}],
      ['{ } braces {a, b} stay', {}],
      ['Case {CHILD}', { child: 'Ada' }],
      ['{Timer: New Year}, {timer :new year}, {Timer: Gone} and {Timer:}', {}]
    ]
    for (const [text, values] of cases) {
      const painted = port.msgBody(text, values, false).replace(/<[^>]+>/g, '')
      expect(painted).toBe(fillMessage(text, values, live))
    }
  })

  it('the timer the same way', () => {
    for (const s of [0, 59, 245, 3600, 3723, -12]) expect(port.tfmt(s)).toBe(formatTimer(s))
  })

  it('a live value in scrolling text keeps its width', () => {
    expect(port.msgBody('{Timer}', {}, true)).toContain('min-width:6ch')
    expect(port.msgBody('{Timer}', {}, false)).not.toContain('min-width')
  })
})

/**
 * Error reports: what is kept of an error, how errors are counted, and that
 * the switch's description and the payload say the same as each other.
 */
import { describe, expect, it, vi, beforeEach } from 'vitest'

vi.mock('electron', () => ({ app: { isPackaged: false, getVersion: () => '0.0.0' } }))

import {
  ERROR_FIELDS,
  ERROR_REPORT_FIELDS,
  MAX_ENTRIES,
  errorReportDescription,
  scrubMessage,
  scrubStack
} from '../../src/shared/error-report'
import {
  errorReportPayload,
  forgetSent,
  gathered,
  maySendErrors,
  readParts,
  recordError,
  resetErrors,
  whereOf
} from '../../src/main/services/error-report'
import { log } from '../../src/main/log'
import { defaultSettings } from '../../src/shared/defaults'

describe('what is kept of an error message', () => {
  it('keeps the app’s own names and the shape of the failure', () => {
    expect(scrubMessage('ipc: "library:save" failed')).toBe('ipc: "library:save" failed')
    expect(scrubMessage("Cannot read properties of undefined (reading 'title')")).toBe(
      "Cannot read properties of undefined (reading 'title')"
    )
  })

  it('drops paths, quoted titles, addresses, URLs and long numbers', () => {
    expect(scrubMessage('open-file: could not open "C:\\Users\\pastor\\Documents\\Amazing Grace.pro": ENOENT')).toBe(
      'open-file: could not open "…": ENOENT'
    )
    expect(scrubMessage('library: could not write /home/bob/.config/autosermon/items.json')).toBe(
      'library: could not write <path>'
    )
    expect(scrubMessage('could not read C:\\Users\\pastor\\x.json')).toBe('could not read <path>')
    expect(scrubMessage('update: GET https://autosermon.app/updates/latest.yml?key=abc 500')).toBe('update: GET <url> 500')
    expect(scrubMessage('sent to bob@church.org for 123456789')).toBe('sent to <email> for <n>')
    expect(scrubMessage("song 'Hosanna' failed")).toBe("song '…' failed")
  })

  it('drops the name of a file, in quotes or not', () => {
    expect(scrubMessage('ipc: "media:delete" failed Error: “Our flyer 2.JPG” is live. Clear it first.')).toBe(
      'ipc: "media:delete" failed Error: “…” is live. Clear it first.'
    )
    expect(scrubMessage('ipc: "media:delete" failed Error: 1128.mp4 is live. Clear it first.')).toBe(
      'ipc: "media:delete" failed Error: <file> is live. Clear it first.'
    )
    expect(scrubMessage('importer: Easter-2026.pptx has no slides')).toBe('importer: <file> has no slides')
    // Code and the app's own files keep their names.
    expect(scrubMessage('Object.assign is not a function')).toBe('Object.assign is not a function')
    expect(scrubMessage('library: items.json is unreadable')).toBe('library: items.json is unreadable')
  })

  it('keeps one line, and not too much of it', () => {
    expect(scrubMessage('first line\nsecond line')).toBe('first line')
    expect(scrubMessage('x'.repeat(1000)).length).toBeLessThanOrEqual(300)
  })
})

describe('what is kept of a stack', () => {
  it('keeps the app’s own frames as function, file and line, without folders', () => {
    const stack = [
      'Error: x',
      '    at Object.save (C:\\Users\\pastor\\AppData\\Local\\Programs\\autosermon\\resources\\app.asar\\out\\main\\index.js:1234:56)',
      '    at async Promise.all (index 0)',
      '    at C:\\Users\\pastor\\AppData\\Local\\Programs\\autosermon\\resources\\app.asar\\out\\main\\index.js:99:1',
      '    at node:internal/process/task_queues:95:5',
      '    at file:///C:/Users/pastor/app.asar/node_modules/react/index.js:1:1',
      '    at render (file:///C:/Users/pastor/app.asar/out/renderer/assets/index-AbC12.js:9:10)',
      '    at /home/bob/.local/autosermon/resources/app.asar/out/main/index.js:5:6'
    ].join('\n')
    expect(scrubStack(stack).split('\n')).toEqual([
      'Object.save index.js:1234:56',
      '<anonymous> index.js:99:1',
      'render index-AbC12.js:9:10',
      '<anonymous> index.js:5:6'
    ])
  })

  it('never carries a folder name', () => {
    const out = scrubStack('    at f (C:\\Users\\pastor\\secret-church\\out\\main\\index.js:1:2)')
    expect(out).not.toMatch(/pastor|secret|Users/)
  })
})

describe('counting errors', () => {
  beforeEach(() => resetErrors())

  it('counts the same error in the same place once, with how often', () => {
    recordError('main', 'library: could not write /a/b/c.json', '', 1000)
    recordError('main', 'library: could not write /d/e/f.json', '', 2000)
    recordError('operator', 'library: could not write /a/b/c.json', '', 3000)
    const kept = gathered()
    expect(kept).toHaveLength(2)
    expect(kept.find((e) => e.where === 'main')).toMatchObject({ count: 2, firstAt: 1000, lastAt: 2000, message: 'library: could not write <path>' })
  })

  it('hears the logger’s errors, and only its errors', () => {
    log.warn('checkin: the site answered 500')
    log.error('bible: search failed', new Error('index is gone'))
    const kept = gathered()
    expect(kept).toHaveLength(1)
    expect(kept[0]).toMatchObject({ where: 'main', message: 'bible: search failed Error: index is gone', count: 1 })
  })

  it('places an error by its area', () => {
    expect(whereOf('transcription: engine stopped')).toBe('engine')
    expect(whereOf('windows: output 2 gone (crashed)')).toBe('crash')
    expect(whereOf('child process gone (GPU, crashed, exit 1)')).toBe('crash')
    expect(whereOf('library: write failed')).toBe('main')
  })

  it('reads a message that carries its own stack', () => {
    const read = readParts(['uncaughtException: TypeError: x\n    at f (C:\\a\\out\\main\\index.js:1:2)'])
    expect(read.message).toBe('uncaughtException: TypeError: x')
    expect(scrubStack(read.stack)).toBe('f index.js:1:2')
  })

  it('leaves out a window that closed normally', () => {
    recordError('crash', 'windows: output gone (clean-exit)')
    expect(gathered()).toHaveLength(0)
  })

  it('keeps at most 50 kinds, the newest', () => {
    const abc = 'abcdefghijklmnopqrstuvwxyz'
    // Letters, not numbers: errors differing only in a number are the same error.
    for (let i = 0; i < MAX_ENTRIES + 10; i++) recordError('main', `failure kind ${abc[i % 26]}${abc[Math.floor(i / 26)]}`, '', i)
    const kept = gathered()
    expect(kept).toHaveLength(MAX_ENTRIES)
    expect(Math.min(...kept.map((e) => e.lastAt))).toBe(10)
  })

  it('forgets what was sent, and keeps what arrived meanwhile', () => {
    recordError('main', 'a failed', '', 1)
    recordError('main', 'b failed', '', 1)
    const sent = gathered()
    recordError('main', 'a failed', '', 5)
    forgetSent(sent)
    const kept = gathered()
    expect(kept).toHaveLength(1)
    expect(kept[0]).toMatchObject({ message: 'a failed', count: 1 })
  })
})

describe('sending', () => {
  it('sends nothing unless turned on, installed and allowed', () => {
    const off = defaultSettings()
    expect(off.account.errorReports).toBe(false)
    expect(maySendErrors(off, true, {})).toBe(false)
    const on = defaultSettings({ account: { ...off.account, errorReports: true } })
    expect(maySendErrors(on, true, {})).toBe(true)
    expect(maySendErrors(on, false, {})).toBe(false)
    expect(maySendErrors(on, true, { AUTOSERMON_NO_CHECKIN: '1' })).toBe(false)
  })

  it('sends what the description and the privacy notice list, and nothing else', () => {
    resetErrors()
    recordError('main', 'x failed', '', 1)
    const payload = errorReportPayload(defaultSettings(), '1.0.11', gathered())
    expect(Object.keys(payload).sort()).toEqual([...Object.keys(ERROR_REPORT_FIELDS), 'errors'].sort())
    expect(Object.keys(payload.errors[0]).sort()).toEqual(Object.keys(ERROR_FIELDS).sort())
    expect(errorReportDescription()).toBe('After an error: error message, where in the app, version, operating system')
  })
})

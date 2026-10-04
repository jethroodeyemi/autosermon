/**
 * `doc:openDialog` had `properties: ['openFile']` written into it, so the two
 * "Choose folder" buttons in Settings — the ProPresenter workspace and the
 * recorder's output folder — opened a file picker that could not select the
 * thing they were asking for.
 */
import { describe, expect, it, vi } from 'vitest'

// The library module pulls in Electron for its dialogs; the picker's own
// decision about what to ask the OS for needs none of it.
vi.mock('electron', () => ({ app: { getPath: (): string => '' }, dialog: {} }))

import { openDialogRequest } from '../../src/main/services/library'

describe('openDialogRequest', () => {
  it('asks for a folder when a caller says so', () => {
    expect(openDialogRequest({ directory: true })).toEqual({
      properties: ['openDirectory'],
      title: 'Choose a folder',
      directory: true
    })
  })

  it('can take several folders at once', () => {
    expect(openDialogRequest({ directory: true, multi: true }).properties).toEqual([
      'openDirectory',
      'multiSelections'
    ])
  })

  it('leaves every caller that passes a boolean exactly where it was', () => {
    // MediaDock passes true for several files, and TimerScreen and MediaModal
    // pass false for one. The two settings folder pickers pass { directory: true }
    // (spec 123 proves what they ask for).
    expect(openDialogRequest(true).properties).toEqual(['openFile', 'multiSelections'])
    expect(openDialogRequest(false).properties).toEqual(['openFile'])
    expect(openDialogRequest(undefined).properties).toEqual(['openFile'])
    expect(openDialogRequest(false).title).toBe('Choose a file')
  })

  it('asks for a file for anything that did not ask for a folder', () => {
    // The argument crosses the IPC boundary, so it arrives as whatever the
    // renderer sent. Only `directory: true` opens a folder picker.
    for (const ask of [null, 'directory', 0, {}, { directory: 'yes' }, { multi: false }]) {
      expect(openDialogRequest(ask).properties[0], JSON.stringify(ask)).toBe('openFile')
    }
    expect(openDialogRequest({ multi: true }).properties).toEqual(['openFile', 'multiSelections'])
  })
})

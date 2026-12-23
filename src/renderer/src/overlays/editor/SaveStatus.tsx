/** What an editor's header says of saving, beside Done. */
import React from 'react'
import type { Autosave } from './useAutosave'
import e from './editor.module.css'

export const SaveStatus: React.FC<{
  unsaved: boolean
  /** Saved as it is edited, so an unsaved change is about to be; without it a change waits for Save or for leaving. */
  asYouWork: boolean
  autosave: Pick<Autosave, 'failed' | 'saved'>
}> = ({ unsaved, asYouWork, autosave }) => {
  if (unsaved && (!asYouWork || autosave.failed)) return <span className={e.unsaved}>Unsaved changes</span>
  if (unsaved) return <span className={e.saveStatus}>Saving…</span>
  return autosave.saved ? <span className={e.saveStatus}>Saved</span> : null
}

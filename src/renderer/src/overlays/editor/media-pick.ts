/**
 * Where the media window hands a pick while the slide editor is open.
 *
 * The editor works on a copy of the item (or theme), so a picture chosen from
 * it has to land in that copy — as a new layer, as the selected layer's file,
 * or as the slide's background, whichever the editor asked for. The media
 * window used to write a layer into the saved item itself while the editor
 * inserted its own as well: one upload, two pictures, and with unsaved edits
 * in the editor the saved one was overwritten on the next save.
 */
import type { Id, Layer } from '@shared/types'

export interface EditorMediaPick {
  kind: 'image' | 'video'
  name: string
  assetId?: Id
  url?: string
  /** A YouTube or Vimeo player, which can only ever be a layer. */
  embed?: string
  /** The layer the media window built for it: a full-frame picture or a player. */
  layer: Layer
}

/** What the editor did with a pick, so the media window can say so. */
export type PickOutcome = 'added' | 'replaced' | 'background'

type Receiver = (pick: EditorMediaPick) => PickOutcome

let receiver: Receiver | null = null

/** The editor listens while it is open. Returns the way to stop. */
export const receiveEditorMedia = (fn: Receiver): (() => void) => {
  receiver = fn
  return () => {
    if (receiver === fn) receiver = null
  }
}

/** Hands a pick to the open editor: what it did with it, or null when no editor is listening. */
export const sendEditorMedia = (pick: EditorMediaPick): PickOutcome | null => (receiver ? receiver(pick) : null)

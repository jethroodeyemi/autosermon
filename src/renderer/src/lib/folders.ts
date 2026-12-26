/**
 * Library folders as the tree they are.
 *
 * A folder can hold folders ("New folder inside"), but every list of them was
 * drawn from the flat array, so a folder three deep sat beside the top level
 * with nothing to say where it lived. These put each one under its parent,
 * A to Z among its siblings, with how deep it is. They were in the order they
 * were made, so a library grown over a year was in no order at all (12 Oct).
 */
import { shownName } from './shownName'
import type { Folder, Id, ItemKind } from '@shared/types'

export interface FolderRow {
  folder: Folder
  /** 0 for a top-level folder. */
  depth: number
}

/**
 * A to Z as a person reads it: 2 before 10, and a capital no different from
 * its small letter. One collator for every comparison: localeCompare made a
 * new one each time, and sorting a library of thousands of songs makes tens
 * of thousands of comparisons.
 */
const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })
export const byName = (a: string, b: string): number => collator.compare(a, b)

/** Folders depth first, each after its parent, A to Z. A parent that is gone counts as the top level. */
export const folderTree = (folders: Folder[]): FolderRow[] => {
  const known = new Set(folders.map((f) => f.id))
  const children = new Map<Id | null, Folder[]>()
  for (const f of folders) {
    const parent = f.parentId && known.has(f.parentId) ? f.parentId : null
    children.set(parent, [...(children.get(parent) ?? []), f])
  }
  for (const list of children.values()) list.sort((a, b) => byName(a.name, b.name))
  const rows: FolderRow[] = []
  const placed = new Set<Id>()
  const walk = (parent: Id | null, depth: number): void => {
    for (const f of children.get(parent) ?? []) {
      if (placed.has(f.id)) continue
      placed.add(f.id)
      rows.push({ folder: f, depth })
      walk(f.id, depth + 1)
    }
  }
  walk(null, 0)
  // A loop in the parents (the library refuses them, but a file could carry one) still shows.
  for (const f of folders) if (!placed.has(f.id)) rows.push({ folder: f, depth: 0 })
  return rows
}

const NBSP = String.fromCharCode(160)

/** A folder's name indented for a <select>, which has no other way to show depth. */
export const indentedName = (row: FolderRow): string => `${NBSP.repeat(row.depth * 3)}${shownName(row.folder.name)}`

/**
 * The folder each kind of item is filed in when it has none.
 *
 * The same names the library seeds and files by (DEFAULT_FOLDERS in
 * main/services/library.ts), which is where a deleted top-level folder's items go.
 */
export const KIND_FOLDER: Record<ItemKind, string> = {
  song: 'Songs',
  presentation: 'Presentations',
  scripture: 'Scripture',
  media: 'Service assets',
  assets: 'Service assets'
}

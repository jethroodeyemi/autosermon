/**
 * The files Import reads, and how a PowerPoint file comes in.
 *
 * One list for the picker, the dialog that asks what the pick leaves open, and
 * the importer that reads the files.
 */
import { tr } from './i18n'
import type { AutoSermonDocKind } from './types'

/** The app's own documents, which say what they are and where they go. */
export const DOC_EXTENSIONS: Record<AutoSermonDocKind, string> = {
  service: 'assvc',
  item: 'asitem',
  theme: 'astheme',
  template: 'astpl',
  schedule: 'assched',
  layout: 'aslayout',
  bible: 'asbible',
  backup: 'asbak'
}

/** PowerPoint: the current format and its slide-show form, and the old binary ones. */
export const PRESENTATION_EXTENSIONS = ['pptx', 'ppsx', 'ppt', 'pps']

/** Words that become slides: plain text, lyric files, ProPresenter, Word and PDF. */
export const TEXT_EXTENSIONS = ['txt', 'md', 'xml', 'pro', 'pro6', 'pro5', 'pdf', 'docx']

/** Files that describe what they hold themselves: an exported list, a run sheet. */
const DATA_EXTENSIONS = ['json', 'csv']

/** Everything `doc:import` reads besides the app's own documents (main/services/importers.ts). */
export const FOREIGN_EXTENSIONS = [...TEXT_EXTENSIONS, ...DATA_EXTENSIONS, ...PRESENTATION_EXTENSIONS]

export interface FileFilter {
  name: string
  extensions: string[]
}

export const POWERPOINT_FILTERS: FileFilter[] = [{ name: 'PowerPoint', extensions: PRESENTATION_EXTENSIONS }]

/** The picker's list for everything Import reads. */
export const IMPORT_FILTERS: FileFilter[] = [
  { get name() { return tr('All supported files') }, extensions: [...Object.values(DOC_EXTENSIONS), ...FOREIGN_EXTENSIONS] },
  { name: 'AutoSermon', extensions: Object.values(DOC_EXTENSIONS) },
  { get name() { return tr('Text and lyrics') }, extensions: ['txt', 'md', 'xml'] },
  { name: 'ProPresenter', extensions: ['pro', 'pro6', 'pro5'] },
  { get name() { return tr('Word and PDF') }, extensions: ['docx', 'pdf'] },
  { name: 'PowerPoint', extensions: PRESENTATION_EXTENSIONS },
  { get name() { return tr('Data') }, extensions: DATA_EXTENSIONS },
  { get name() { return tr('All files') }, extensions: ['*'] }
]

export const extensionOf = (path: string): string => /\.([^./\\]+)$/.exec(path)?.[1]?.toLowerCase() ?? ''

export const isPowerPointFile = (path: string): boolean => PRESENTATION_EXTENSIONS.includes(extensionOf(path))
export const isTextFile = (path: string): boolean => TEXT_EXTENSIONS.includes(extensionOf(path))

/**
 * How a PowerPoint file comes in.
 *
 * `images`: each slide is a picture PowerPoint drew, exactly as it shows it.
 * `slides`: text, pictures and shapes as layers, to edit here.
 * `text`: the words alone, in the default theme.
 */
export type PowerPointImport = 'images' | 'slides' | 'text'

export const POWERPOINT_IMPORTS: readonly PowerPointImport[] = ['images', 'slides', 'text']

export const isPowerPointImport = (value: unknown): value is PowerPointImport =>
  POWERPOINT_IMPORTS.includes(value as PowerPointImport)

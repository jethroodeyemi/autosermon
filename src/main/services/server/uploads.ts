/**
 * Files sent from a phone's upload page, handed to the media library.
 *
 * The upload route stages each file inside the media folder under the name the
 * phone gave it, hashing the bytes as they are written. The library is given
 * those hashes and asked to take each new file by rename, so a 500 MB video is
 * not read again to hash it and copied again before the phone says "added".
 */
import { rm } from 'node:fs/promises'
import { basename } from 'node:path'
import type { MainEvent } from '../../../shared/types'
import type { ImportOptions, MediaStore } from '../media'

export interface StagedUpload {
  /** Where the upload route left it: in the media folder, under the phone's name for it. */
  path: string
  /** SHA-256 of its bytes, in hex, taken as they were written. */
  sha256: string
}

/*
 * What the library is asked to do with staged files: trust the hashes taken
 * on the way in, and move each new file into place rather than copy it. A
 * store that ignores them reads and copies each file as any import does, and
 * the staging copy is removed below either way.
 */
type UploadImport = ImportOptions & { hashes?: ReadonlyMap<string, string>; move?: boolean }

/** Brings staged uploads into the library and says how many it took. */
export const registerUploads = async (
  store: Pick<MediaStore, 'importPaths' | 'flush'> | null,
  files: StagedUpload[],
  emit: (event: MainEvent) => void
): Promise<number> => {
  if (!store || files.length === 0) return 0
  const options: UploadImport = { hashes: new Map(files.map((file) => [file.path, file.sha256])), move: true }
  const imported = await store.importPaths(
    files.map((file) => file.path),
    options
  )
  await store.flush()
  for (const file of files) {
    // The store names its copy by content hash; anything else is our staging
    // file and would otherwise sit in the media folder unreferenced forever.
    if (imported.some((asset) => asset.file === basename(file.path))) continue
    await rm(file.path, { force: true }).catch(() => undefined)
  }
  // Only media changed. Unnamed, every window would reload the whole library for each file.
  if (imported.length > 0) emit({ type: 'library:changed', collections: ['media'] })
  return imported.length
}

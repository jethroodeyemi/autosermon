/**
 * Files given to the assistant in the drawer.
 *
 * Pictures, videos and audio go into the media library at once, through the
 * same importer as the media window (hashing, dedupe, thumbnails), so the
 * model is told an asset it can place: its id, name, kind, pixel size and
 * length. Documents and presentations are only held — importing one makes
 * items, which the operator has to ask for — and the model is told they are
 * there. The path on disk stays here; the model sees an attachment id.
 */
import { tr } from '../../../../shared/i18n'
import { stat } from 'node:fs/promises'
import { basename, extname } from 'node:path'
import type { AssistantAttachment } from '@shared/types'
import type { ServiceContext } from '../../../context'
import type { ConversationScope, HeldAttachment } from './types'

const KINDS: Record<string, HeldAttachment['kind']> = {}
for (const ext of ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'svg', 'avif', 'heic']) KINDS[ext] = 'image'
for (const ext of ['mp4', 'mov', 'm4v', 'webm', 'mkv', 'avi', 'wmv']) KINDS[ext] = 'video'
for (const ext of ['mp3', 'wav', 'm4a', 'aac', 'ogg', 'flac', 'opus']) KINDS[ext] = 'audio'
for (const ext of ['pptx', 'ppt', 'pps', 'ppsx', 'key', 'pro', 'pro6', 'pro5']) KINDS[ext] = 'presentation'
for (const ext of ['txt', 'md', 'pdf', 'docx', 'doc', 'rtf', 'csv', 'json', 'xml', 'srt', 'lrc', 'chordpro', 'cho', 'asitem', 'assvc', 'astheme', 'astpl', 'assched', 'aslayout', 'asbak', 'asbible', 'osis', 'usfx', 'zefania'])
  KINDS[ext] = 'document'

/** Larger than any slide deck a church sends, and smaller than a film. */
const MAX_BYTES = 2_000_000_000
const MAX_FILES = 12

export const attachmentKind = (path: string): HeldAttachment['kind'] => KINDS[extname(path).slice(1).toLowerCase()] ?? 'other'

/** What the drawer shows, and what the model is told, about one held file. */
export const describeAttachment = (a: HeldAttachment, thumb?: string): AssistantAttachment => ({
  id: a.id,
  name: a.name,
  kind: a.kind,
  ...(a.assetId ? { assetId: a.assetId } : {}),
  ...(a.width ? { width: a.width, height: a.height } : {}),
  ...(a.duration ? { duration: a.duration } : {}),
  ...(thumb ? { thumb } : {})
})

/** One line for the model about an attachment. */
export const attachmentLine = (a: HeldAttachment): string => {
  const size = a.width && a.height ? `, ${a.width}×${a.height} px` : ''
  const length = a.duration ? `, ${Math.round(a.duration)} s` : ''
  if (a.assetId) return `${a.name} (attachment ${a.id}, ${a.kind}${size}${length}; in the media library as assetId ${a.assetId})`
  return `${a.name} (attachment ${a.id}, ${a.kind}; not imported — import_files or import_service_documents bring it in when asked)`
}

/** Takes files into a conversation; a file that cannot be used comes back with the reason. */
export const intakeAttachments = async (ctx: ServiceContext, scope: ConversationScope, paths: unknown): Promise<AssistantAttachment[]> => {
  const list = (Array.isArray(paths) ? paths : []).filter((p): p is string => typeof p === 'string' && p.trim() !== '').slice(0, MAX_FILES)
  const out: AssistantAttachment[] = []
  for (const path of list) {
    const name = basename(path)
    const kind = attachmentKind(path)
    const id = `att-${scope.attachments.length + 1}`
    const refuse = (error: string): void => void out.push({ id: `refused-${out.length + 1}`, name, kind, error })
    if (kind === 'other') {
      refuse(tr('This kind of file cannot be used. Attach a picture, video, audio, a presentation or a document.'))
      continue
    }
    try {
      const info = await stat(path)
      if (!info.isFile()) {
        refuse(tr('That is a folder, not a file.'))
        continue
      }
      if (info.size > MAX_BYTES) {
        refuse(tr('That file is too large.'))
        continue
      }
    } catch {
      refuse(tr('That file could not be read.'))
      continue
    }
    const held: HeldAttachment = { id, name, path, kind }
    /*
     * Only the drawer shows it, as an <img src>, so a data URL and an asset://
     * address serve equally well. A picture for a model comes from the media
     * service's bytes, never from this string.
     */
    let thumb: string | undefined
    if (kind === 'image' || kind === 'video' || kind === 'audio') {
      try {
        const [asset] = await ctx.invoke('media:import', [path])
        if (!asset) {
          refuse(tr('It could not be imported into the media library.'))
          continue
        }
        held.assetId = asset.id
        if (asset.width && asset.height) {
          held.width = asset.width
          held.height = asset.height
        }
        // A video's poster, and a large picture's thumbnail, are made after the import; this waits for them.
        if (kind === 'video' || (kind === 'image' && !asset.thumb)) {
          const [preview] = await ctx.invoke('media:previews', [asset.id]).catch(() => [])
          if (preview?.duration) held.duration = preview.duration
          thumb = preview?.thumb ?? asset.thumb
        } else {
          thumb = asset.thumb
        }
      } catch (err) {
        refuse(tr('It could not be imported: {reason}', { reason: err instanceof Error ? err.message : String(err) }))
        continue
      }
    }
    scope.attachments.push(held)
    out.push(describeAttachment(held, thumb))
  }
  return out
}

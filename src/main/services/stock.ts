/**
 * Stock media, so a church has something to use on its first Sunday.
 *
 * The source is Wikimedia Commons, and it is the only one that fits: it needs
 * no API key, which matters because AutoSermon is a distributed desktop binary
 * and any key shipped inside it is public the moment it ships. Openverse was
 * the obvious alternative and is unusable — it has no video at all (its
 * /v1/video/ endpoint is a 404), its anonymous ceiling is 200 requests a day,
 * and its search backend was returning 504s for forty minutes straight while
 * this was being written. Pexels, Pixabay and Unsplash are all key-gated.
 *
 * Everything runs here rather than in the renderer for two reasons: the
 * renderer's CSP allows no outbound https at all, and thumbnails have to reach
 * it as data URIs for the same reason.
 *
 * Honest about what this is: Commons is an encyclopedia's media library. Its
 * stills are excellent and its motion catalogue is documentary and amateur
 * footage rather than worship loops — see the note the dock shows.
 */
import { tr } from '../../shared/i18n'
import { Buffer } from 'node:buffer'
import { randomUUID } from 'node:crypto'
import { rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as pause } from 'node:timers/promises'
import type { ServiceContext, ServiceModule } from '../context'
import type { StockKind, StockResult } from '../../shared/ipc'
import { log } from '../log'
import { VIDEO_EXTENSIONS } from './media'

const API = 'https://commons.wikimedia.org/w/api.php'

/**
 * Wikimedia asks every client to identify itself, and answers anonymous
 * traffic more generously when it does.
 */
const AGENT = 'AutoSermon/1.0 (church presentation software; https://autosermon.app)'

/** Nothing here should ever hold up a Sunday morning. */
const TIMEOUT_MS = 12_000

/** Thumbnails are shown in a small grid; this is plenty and keeps them light. */
const THUMB_WIDTH = 320

/** A clip longer than this is a documentary, not a background. */
const MAX_VIDEO_SECONDS = 300

interface ImageInfo {
  url?: string
  thumburl?: string
  descriptionurl?: string
  size?: number
  width?: number
  height?: number
  mime?: string
  duration?: number
  user?: string
  extmetadata?: Record<string, { value?: unknown } | undefined>
}

/** extmetadata values arrive as HTML fragments written by other people. */
const plain = (raw: unknown): string =>
  typeof raw === 'string'
    ? raw
        .replace(/<[^>]*>/g, ' ')
        .replace(/&amp;/g, '&')
        .replace(/&quot;/g, '"')
        .replace(/&#0?39;/g, "'")
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&nbsp;/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
    : ''

const meta = (info: ImageInfo, key: string): string => plain(info.extmetadata?.[key]?.value)

const busy = (): string => tr('Wikimedia Commons is busy. Try again in a minute.')

/**
 * How long to wait before asking again, in ms, each time Commons is too busy.
 *
 * A busy Commons refuses searches at random, at once: on 25 Dec 2026 about
 * half of them, in 0.4 s each, whatever was asked, and the next one ran.
 */
const AGAIN_MS = [500, 1000, 2000]

async function getJson(url: string, signal: AbortSignal): Promise<unknown> {
  for (let asked = 0; ; asked++) {
    const res = await fetch(url, { headers: { 'user-agent': AGENT, accept: 'application/json' }, signal })
    if (!res.ok) throw new Error(tr('Could not reach Wikimedia Commons.'))
    const body = (await res.json()) as { error?: { code?: unknown } }
    // MediaWiki refuses with a 200 and the reason inside: a search it was too busy to run read as one that found nothing.
    if (!body?.error) return body
    if (asked >= AGAIN_MS.length || !/too-busy|ratelimited|maxlag/.test(String(body.error.code))) throw new Error(busy())
    await pause(AGAIN_MS[asked], undefined, { signal })
  }
}

/**
 * Fetches a thumbnail as a data URI.
 *
 * The renderer's CSP has no `https:` in img-src, so a remote URL would paint
 * nothing — and loosening the CSP to let the renderer reach the open internet
 * is not a trade worth making for a picture grid.
 */
async function thumbnail(url: string | undefined, signal: AbortSignal): Promise<string | undefined> {
  if (!url) return undefined
  try {
    const res = await fetch(url, { headers: { 'user-agent': AGENT }, signal })
    if (!res.ok) return undefined
    const type = res.headers.get('content-type') ?? 'image/jpeg'
    const bytes = Buffer.from(await res.arrayBuffer())
    // A thumbnail bigger than this is not a thumbnail.
    if (bytes.length > 600_000) return undefined
    return `data:${type};base64,${bytes.toString('base64')}`
  } catch {
    return undefined
  }
}

const titleOf = (page: { title?: string }, info: ImageInfo): string => {
  const name = meta(info, 'ObjectName')
  if (name) return name
  return (page.title ?? '').replace(/^File:/, '').replace(/\.[a-z0-9]+$/i, '').replace(/_/g, ' ')
}

/**
 * One search against Commons.
 *
 * `filetype:` is what separates stills from motion, and the File namespace
 * keeps articles out of the results.
 */
async function search(kind: StockKind, query: string, signal: AbortSignal): Promise<StockResult[]> {
  const terms = query.trim()
  if (!terms) return []
  const params = new URLSearchParams({
    action: 'query',
    format: 'json',
    origin: '*',
    generator: 'search',
    gsrsearch: `filetype:${kind === 'video' ? 'video' : 'bitmap'} ${terms}`,
    gsrnamespace: '6',
    gsrlimit: '40',
    prop: 'imageinfo',
    iiprop: 'url|size|mime|extmetadata|user',
    iiurlwidth: String(THUMB_WIDTH)
  })

  const body = (await getJson(`${API}?${params.toString()}`, signal)) as {
    query?: { pages?: Record<string, { title?: string; imageinfo?: ImageInfo[] }> }
  }
  const pages = Object.values(body.query?.pages ?? {})

  const out: StockResult[] = []
  for (const page of pages) {
    const info = page.imageinfo?.[0]
    if (!info?.url || !page.title) continue
    if (kind === 'video') {
      // A five-minute documentary is not a background.
      if (typeof info.duration === 'number' && info.duration > MAX_VIDEO_SECONDS) continue
    }
    out.push({
      id: page.title,
      title: titleOf(page, info),
      kind,
      width: info.width,
      height: info.height,
      bytes: info.size,
      duration: typeof info.duration === 'number' ? info.duration : undefined,
      author: meta(info, 'Artist') || info.user || '',
      licence: meta(info, 'LicenseShortName') || meta(info, 'UsageTerms'),
      pageUrl: info.descriptionurl ?? '',
      thumb: undefined
    })
  }

  /*
   * Thumbnails after the list, and in parallel: the grid is useless without
   * them, but one slow image must not hold up the other thirty-nine.
   */
  const thumbs = await Promise.all(
    pages.map((p) => thumbnail(p.imageinfo?.[0]?.thumburl, signal).catch(() => undefined))
  )
  pages.forEach((page, i) => {
    const hit = out.find((r) => r.id === page.title)
    if (hit) hit.thumb = thumbs[i]
  })

  return out.filter((r) => r.thumb)
}

/**
 * The URL to actually download for one result.
 *
 * Video originals on Commons run to a gigabyte, so a transcode is used
 * instead — a 308MB original has a 41MB 1080p derivative of the same clip.
 * Stills are small enough to take as they are.
 */
/**
 * The file extension a URL actually names.
 *
 * Taken from the path, not from the whole string. Splitting the URL on "." and
 * keeping the tail picks up anything after the last dot anywhere — and a
 * Commons derivative arrives with tracking parameters, so a clip came back
 * named ".org&utm_campaign=api&utm_content=original" and the importer refused
 * it as "not an image, video or audio file".
 */
/** Video containers the media library stores and Chromium plays: the importer's own list. */
const PLAYABLE = new Set(VIDEO_EXTENSIONS)

const extensionOf = (url: string, fallback: string): string => {
  let pathname = url
  try {
    pathname = new URL(url).pathname
  } catch {
    pathname = url.split('?')[0].split('#')[0]
  }
  const last = pathname.split('/').pop() ?? ''
  const dot = last.lastIndexOf('.')
  const ext = dot > 0 ? last.slice(dot + 1).toLowerCase() : ''
  return /^[a-z0-9]{2,5}$/.test(ext) ? ext : fallback
}

/**
 * Where a download waits for the importer: a name made here, never the
 * Commons title. Commons allows ? * and " in titles, which Windows refuses in
 * a file name, and a long title passes the 255-character limit. The importer
 * stores the file under its hash, and the title is set on the asset after.
 * Unique per call: the shelf or the assistant can save several results in
 * the same millisecond, and each must keep its own bytes.
 */
export const stagingPath = (name: string, now = Date.now()): string => {
  // Not extensionOf: a title is not a URL, and its ? is part of the name.
  const dot = name.lastIndexOf('.')
  const ext = dot > 0 ? name.slice(dot + 1).toLowerCase() : ''
  return join(tmpdir(), `autosermon-stock-${now}-${randomUUID()}.${/^[a-z0-9]{2,5}$/.test(ext) ? ext : 'jpg'}`)
}

async function downloadUrl(result: StockResult, signal: AbortSignal): Promise<{ url: string; name: string }> {
  const base = result.id.replace(/^File:/, '')
  if (result.kind !== 'video') {
    const params = new URLSearchParams({
      action: 'query',
      format: 'json',
      origin: '*',
      titles: result.id,
      prop: 'imageinfo',
      iiprop: 'url|mime'
    })
    const body = (await getJson(`${API}?${params.toString()}`, signal)) as {
      query?: { pages?: Record<string, { imageinfo?: ImageInfo[] }> }
    }
    const info = Object.values(body.query?.pages ?? {})[0]?.imageinfo?.[0]
    if (!info?.url) throw new Error(tr('That file is no longer on Commons.'))
    // The Commons title usually carries the suffix, but not always; the URL
    // it resolved to always does.
    return {
      url: info.url,
      name: /\.[a-z0-9]{2,5}$/i.test(base) ? base : `${base}.${extensionOf(info.url, 'jpg')}`
    }
  }

  const params = new URLSearchParams({
    action: 'query',
    format: 'json',
    origin: '*',
    titles: result.id,
    prop: 'videoinfo',
    viprop: 'derivatives|url'
  })
  const body = (await getJson(`${API}?${params.toString()}`, signal)) as {
    query?: {
      pages?: Record<
        string,
        { videoinfo?: Array<{ url?: string; derivatives?: Array<{ src?: string; width?: number; type?: string }> }> }
      >
    }
  }
  const video = Object.values(body.query?.pages ?? {})[0]?.videoinfo?.[0]
  const derivatives = (video?.derivatives ?? []).filter((d) => d.src)
  /*
   * The largest transcode at or under 1080p that the library will take.
   *
   * Big enough to project, small enough to keep — and in a container this app
   * can store: Commons serves most of its video as Ogg Theora with WebM
   * transcodes beside it, and sorting on size alone happily picked something
   * the media importer then refused, after downloading all of it.
   */
  const usable = derivatives.filter((d) => PLAYABLE.has(extensionOf(d.src ?? '', '')))
  const best = usable
    .filter((d) => (d.width ?? 0) <= 1920)
    .sort((a, b) => (b.width ?? 0) - (a.width ?? 0))[0]
  const original = video?.url && PLAYABLE.has(extensionOf(video.url, '')) ? video.url : undefined
  const url = best?.src ?? original
  if (!url) throw new Error(tr('That clip is not in a supported format.'))
  return { url, name: `${base.replace(/\.[a-z0-9]+$/i, '')}.${extensionOf(url, 'webm')}` }
}

const mod: ServiceModule = {
  name: 'stock',

  async register(context: ServiceContext) {
    context.handle('stock:search', async (kind: StockKind, query: string): Promise<StockResult[]> => {
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), TIMEOUT_MS)
      try {
        return await search(kind, query, controller.signal)
      } catch (err) {
        // Offline on a Sunday is normal, not exceptional: an empty shelf and a
        // clear message beat a stack trace.
        log.info(`stock: search failed — ${err instanceof Error ? err.message : String(err)}`)
        throw new Error(
          err instanceof Error && err.name === 'AbortError'
            ? tr('Wikimedia Commons did not answer in time.')
            : err instanceof Error && err.message === busy()
              ? busy()
              : tr('Could not reach Wikimedia Commons. Check the connection.')
        )
      } finally {
        clearTimeout(timer)
      }
    })

    /**
     * Saves one result into the church's own media library.
     *
     * The bytes are downloaded here and handed to the media service, which
     * copies, hashes and dedupes them exactly as it does for a local file, so
     * a stock image behaves like anything else the moment it lands.
     */
    context.handle('stock:save', async (result: StockResult, folderId: string | null) => {
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), 120_000)
      try {
        const { url, name } = await downloadUrl(result, controller.signal)
        const res = await fetch(url, { headers: { 'user-agent': AGENT }, signal: controller.signal })
        if (!res.ok) throw new Error(tr('Could not download that file from Wikimedia Commons.'))
        const bytes = Buffer.from(await res.arrayBuffer())

        const media = context.services.media
        if (!media) throw new Error(tr('The media library is not ready.'))

        /*
         * Through a temp file and the ordinary importer, so a stock download
         * is hashed, deduped and thumbnailed exactly like a file the operator
         * picked themselves — and behaves like one from the moment it lands.
         */
        const staging = stagingPath(name)
        let asset
        try {
          await writeFile(staging, bytes)
          const [imported] = await media.importPaths([staging])
          if (!imported) throw new Error(tr('That file type is not supported.'))
          asset = imported
        } finally {
          await rm(staging, { force: true }).catch(() => undefined)
        }

        /*
         * The credit travels with the file.
         *
         * Most Commons licences require attribution, and an operator who
         * saved a picture six months ago cannot be expected to remember where
         * it came from — so it is stored on the asset rather than shown once
         * and lost.
         */
        const credit = [result.author, result.licence, tr('via Wikimedia Commons')]
          .map((p) => p.trim())
          .filter(Boolean)
          .join(' · ')
        // The staging file's name means nothing to anyone, so an untitled
        // result is named from its Commons file name instead.
        const fallback = name.replace(/\.[a-z0-9]{2,5}$/i, '') || asset.name
        media.update(asset.id, { name: result.title || fallback, credit, folderId })
        await media.flush()
        context.emit({ type: 'library:changed', collections: ['media'] })
        return { ok: true as const, id: asset.id }
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err)
        return { ok: false as const, error: message }
      } finally {
        clearTimeout(timer)
      }
    })
  }
}

export default mod

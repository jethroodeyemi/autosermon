/**
 * Resolves the newest build for a platform.
 *
 * Nothing has been published yet, so this answers honestly with a 404 and an
 * explanation rather than redirecting to a URL that would 404 anyway — the
 * download buttons then surface a real message instead of a broken file.
 */
import { prisma } from '@/lib/db'
import { platformName } from '@/lib/devices'
import type { DevicePlatform } from '@prisma/client'

export const runtime = 'nodejs'

const PLATFORMS: Record<string, DevicePlatform> = {
  macos: 'MACOS',
  mac: 'MACOS',
  darwin: 'MACOS',
  windows: 'WINDOWS',
  win: 'WINDOWS',
  linux: 'LINUX'
}

export async function GET(req: Request): Promise<Response> {
  const url = new URL(req.url)
  const platform = PLATFORMS[(url.searchParams.get('platform') ?? '').toLowerCase()]
  const channel = url.searchParams.get('channel') ?? 'main'
  // A Mac release is two builds, Apple silicon and Intel: ?arch=arm64 or ?arch=x64 picks one.
  const arch = url.searchParams.get('arch')

  if (!platform) {
    return Response.json(
      { ok: false, error: 'Unknown platform. Use macos, windows or linux.' },
      { status: 400 }
    )
  }

  const release = await prisma.release.findFirst({
    where: { platform, channel, ...(arch ? { arch } : {}) },
    orderBy: { publishedAt: 'desc' }
  })

  if (!release) {
    return Response.json(
      {
        ok: false,
        // The main channel is the only one people download; others are named.
        error: `No ${channel === 'main' ? '' : `${channel} `}${platformName(platform)} build has been published yet.`
      },
      { status: 404 }
    )
  }

  // Object storage is fronted by a signed URL in production; locally the key
  // is served straight from MinIO.
  const base = (process.env.S3_ENDPOINT ?? '').replace(/\/+$/, '')
  const bucket = process.env.S3_BUCKET ?? 'autosermon-releases'
  return Response.redirect(`${base}/${bucket}/${release.fileKey}`, 302)
}

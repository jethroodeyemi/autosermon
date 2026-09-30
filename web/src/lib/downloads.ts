/**
 * Which desktop builds exist, and the buttons that fetch them.
 *
 * The same rules as the public /download page, so the workspace offers
 * exactly the builds and buttons that page does: a platform with no published
 * build gets no link (the release route answers a JSON 404 until one exists),
 * and a Mac release is two builds, one button per chip.
 */
import { prisma } from './db'
import type { Download } from './content'

/** Published platforms (lower-cased), each with the architectures it has. */
export async function publishedBuilds(): Promise<Map<string, Set<string>>> {
  try {
    const releases = await prisma.release.findMany({
      where: { channel: 'main' },
      select: { platform: true, arch: true }
    })
    const live = new Map<string, Set<string>>()
    for (const r of releases) {
      const os = r.platform.toLowerCase()
      live.set(os, (live.get(os) ?? new Set()).add(r.arch))
    }
    return live
  } catch {
    // A database that is down must not take the page down with it; the
    // buttons then behave as they do before any build exists.
    return new Map()
  }
}

/** The buttons for one published platform. */
export function downloadButtons(dl: Download, archs: Set<string>): Array<{ href: string; label: string }> {
  const os = dl.os.toLowerCase()
  const base = `/api/v1/releases/latest?platform=${os}`
  const chips = [
    ...(archs.has('arm64') ? [{ href: `${base}&arch=arm64`, label: 'Download for Apple silicon' }] : []),
    ...(archs.has('x64') ? [{ href: `${base}&arch=x64`, label: 'Download for Intel Mac' }] : [])
  ]
  const own = os === 'macos' && chips.length ? chips : [{ href: base, label: dl.cta }]
  return dl.store ? [...own, { href: dl.store, label: 'Get it from Microsoft Store' }] : own
}

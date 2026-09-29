import type { Metadata } from 'next'
import Link from 'next/link'
import { prisma } from '@/lib/db'
import { APP_VERSION, DOWNLOADS } from '@/lib/content'
import s from '../home.module.css'
import d from './download.module.css'

export const metadata: Metadata = {
  title: 'Download — AutoSermon',
  description: 'AutoSermon for macOS, Windows and Linux. Free on one device, no card required.'
}

export const dynamic = 'force-dynamic'

/** Platforms the release pipeline has actually published a build for, with the architectures of each. */
async function published(): Promise<Map<string, Set<string>>> {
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

/**
 * The buttons for one platform. A Mac release is two builds, one per chip,
 * so it gets one button for each that is published; every other platform
 * gets the one.
 */
const buttons = (os: string, dl: { cta: string }, archs: Set<string>): Array<{ href: string; label: string }> => {
  const base = `/api/v1/releases/latest?platform=${os}`
  const chips = [
    ...(archs.has('arm64') ? [{ href: `${base}&arch=arm64`, label: 'Download for Apple silicon' }] : []),
    ...(archs.has('x64') ? [{ href: `${base}&arch=x64`, label: 'Download for Intel Mac' }] : [])
  ]
  return os === 'macos' && chips.length ? chips : [{ href: base, label: dl.cta }]
}

export default async function DownloadPage(): Promise<React.JSX.Element> {
  /*
   * Ask before offering.
   *
   * Every button used to link straight at /api/v1/releases/latest, which
   * answers 404 with a JSON body until a build is published — so clicking
   * Download navigated the browser to a page reading
   * {"ok":false,"error":"No main build has been published for macos yet."}.
   * The route was being honest; the page was not asking.
   */
  const live = await published()
  const anyLive = live.size > 0

  return (
    <>
      <section className={`page ${d.head}`}>
        <h1 className={d.h1}>Download AutoSermon</h1>
        <p className={s.sectionLede}>
          Version {APP_VERSION}. Free on one device, no card required. The app updates itself from inside.
        </p>
      </section>

      <section className={`page ${d.grid}`}>
        {DOWNLOADS.map((dl) => (
          <article key={dl.os} className={d.card}>
            <h2 className={d.os}>{dl.os}</h2>
            <span className={`mono ${d.meta}`}>{dl.meta}</span>
            <p className={d.req}>{dl.req}</p>
            {dl.firstOpen && live.has(dl.os.toLowerCase()) && <p className={d.firstOpen}>{dl.firstOpen}</p>}
            {live.has(dl.os.toLowerCase()) ? (
              buttons(dl.os.toLowerCase(), dl, live.get(dl.os.toLowerCase())!).map((b, i) => (
                <Link key={b.href} href={b.href} className={dl.primary && i === 0 ? d.ctaOn : d.cta} prefetch={false}>
                  {b.label}
                </Link>
              ))
            ) : (
              <span className={d.ctaPending} aria-disabled="true">
                Not released yet
              </span>
            )}
          </article>
        ))}
      </section>

      {!anyLive && (
        <section className={`page ${d.pending}`}>
          <p>
            No build has been published yet. AutoSermon is in development — the source is here and the
            desktop app is built from it, but there is nothing to hand you until the first release goes
            out. <Link href="/contact">Ask to be told</Link> when it does.
          </p>
        </section>
      )}

      <section className={`page ${d.notes}`}>
        <h2 className={d.h2}>After you install</h2>
        <ol className={d.steps}>
          <li>Open AutoSermon and work through the four-step setup, or skip it.</li>
          <li>
            Sign in if you have an account — the desktop app shows a short code and you approve it here in the
            browser. It never asks for a password.
          </li>
          <li>
            Pick an audio input and an audience display in Settings, then press Start on the Bible tab.
          </li>
        </ol>
        <p className={d.small}>
          Stuck? The <Link href="/docs">quickstart</Link> walks through it in about four minutes.
        </p>
      </section>
    </>
  )
}

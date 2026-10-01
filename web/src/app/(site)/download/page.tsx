import type { Metadata } from 'next'
import Link from 'next/link'
import { DOWNLOADS } from '@/lib/content'
import { downloadButtons, publishedBuilds } from '@/lib/downloads'
import d from './download.module.css'

export const metadata: Metadata = {
  title: 'Download — AutoSermon',
  description: 'Download AutoSermon for macOS, Windows and Linux. Free, with no account needed.'
}

export const dynamic = 'force-dynamic'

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
  const live = await publishedBuilds()
  const anyLive = live.size > 0

  return (
    <>
      <section className={`page ${d.head}`}>
        <h1 className={d.h1}>Download AutoSermon</h1>
      </section>

      <section className={`page ${d.grid}`}>
        {DOWNLOADS.map((dl) => (
          <article key={dl.os} className={d.card}>
            <h2 className={d.os}>{dl.os}</h2>
            <span className={`mono ${d.meta}`}>{dl.meta}</span>
            <p className={d.req}>{dl.req}</p>
            {dl.firstOpen && live.has(dl.os.toLowerCase()) && <p className={d.firstOpen}>{dl.firstOpen}</p>}
            {live.has(dl.os.toLowerCase()) ? (
              downloadButtons(dl, live.get(dl.os.toLowerCase())!).map((b) => (
                <Link key={b.href} href={b.href} className={d.cta} prefetch={false}>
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
            No build has been published yet. <Link href="/contact">Ask to be told</Link> when one is.
          </p>
        </section>
      )}

      <section className={`page ${d.notes}`}>
        <h2 className={d.h2}>After you install</h2>
        <ol className={d.steps}>
          <li>Open AutoSermon and finish setup.</li>
          <li>Press Start in the Live transcription panel and say a reference, such as “John 3:16”.</li>
          <li>For a paid plan, sign in from Settings → Account.</li>
        </ol>
        <p className={d.small}>
          <Link href="/docs?p=quickstart">Read the quickstart</Link>
        </p>
      </section>
    </>
  )
}

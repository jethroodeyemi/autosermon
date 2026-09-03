import type { Metadata } from 'next'
import Link from 'next/link'
import { APP_VERSION, DOWNLOADS } from '@/lib/content'
import s from '../home.module.css'
import d from './download.module.css'

export const metadata: Metadata = {
  title: 'Download — AutoSermon',
  description: 'AutoSermon for macOS, Windows and Linux. Free on one device, no card required.'
}

export default function DownloadPage(): React.JSX.Element {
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
            {/* Builds are published by the release pipeline; until one exists
                this points at the release page rather than a dead file. */}
            <Link
              href={`/api/v1/releases/latest?platform=${dl.os.toLowerCase()}`}
              className={dl.primary ? d.ctaOn : d.cta}
              prefetch={false}
            >
              {dl.cta}
            </Link>
          </article>
        ))}
      </section>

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

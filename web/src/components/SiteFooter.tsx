import Link from 'next/link'
import { APP_VERSION, FOOTER } from '@/lib/content'
import s from './site.module.css'

export function SiteFooter(): React.JSX.Element {
  return (
    <footer className={s.footer}>
      <div className={`page ${s.footerInner}`}>
        <div className={s.footerBrand}>
          <span className={s.brand}>
            <span className={s.mark} aria-hidden>
              <span />
            </span>
            AutoSermon
          </span>
          <p className={s.footerBlurb}>
            Scripture on screen while the sermon is still happening.
          </p>
          <span className={`mono ${s.footerVersion}`}>v{APP_VERSION}</span>
        </div>

        {FOOTER.map((col) => (
          <div key={col.name} className={s.footerCol}>
            <span className={s.footerColName}>{col.name}</span>
            {col.links.map(([label, href]) =>
              href ? (
                <Link key={label} href={href} className={s.footerLink}>
                  {label}
                </Link>
              ) : (
                // Not yet live: shown so the shape of the site is honest, but
                // not linked to a page that would 404.
                <span key={label} className={s.footerSoon} title="Coming soon">
                  {label}
                </span>
              )
            )}
          </div>
        ))}
      </div>
    </footer>
  )
}

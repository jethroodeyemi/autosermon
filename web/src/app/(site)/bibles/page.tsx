import type { Metadata } from 'next'
import Link from 'next/link'
import { BIBLE_SOURCES, IMPORT_FORMATS, OFFICIAL_TRANSLATIONS, PUBLISHERS } from '@/lib/bible-sources'
import b from './bibles.module.css'

export const metadata: Metadata = {
  title: 'Bible sources — AutoSermon',
  description: 'Where to get Bible text for AutoSermon, and how to import it.'
}

/**
 * Bible sources.
 *
 * The desktop's translations window opens this from Get more translations →
 * Find Bible sources. It answers the three questions that tab raises: what the
 * app installs by itself, where free text is, and what to do about the
 * copyrighted translations a church actually reads from.
 */
export default function BiblesPage(): React.JSX.Element {
  return (
    <article className={`page ${b.wrap}`}>
      <h1 className={b.h1}>Bible sources</h1>
      <p className={b.lede}>Where to get Bible text for AutoSermon, and how to import it.</p>

      <section className={b.section}>
        <h2 id="official-translations" className={b.h2}>
          Official translations
        </h2>
        <p className={b.p}>
          These are free to install from Official translations in the translations window. The King James Version
          comes installed.
        </p>
        <ul className={b.names}>
          {OFFICIAL_TRANSLATIONS.map((t) => (
            <li key={t.id} className={b.name}>
              <span className={`mono ${b.id}`}>{t.id}</span>
              {t.name}
            </li>
          ))}
        </ul>
        <p className={b.note}>
          To open the translations window, go to the Bible screen, open the translation picker and choose Get more
          translations.
        </p>
      </section>

      <section className={b.section}>
        <h2 id="free-to-download" className={b.h2}>
          Free to download
        </h2>
        <p className={b.p}>Public-domain and openly licensed text. Check each translation’s licence before you use it.</p>
        <div className={b.sources}>
          {BIBLE_SOURCES.map((source) => (
            <article key={source.name} className={b.source}>
              <div className={b.sourceHead}>
                <h3 className={b.h3}>{source.name}</h3>
                <a className={`mono ${b.site}`} href={source.href}>
                  {source.site} ↗
                </a>
              </div>
              <p className={b.about}>{source.about}</p>
              <dl className={b.facts}>
                <dt>Download</dt>
                <dd>{source.download}</dd>
                <dt>Licence</dt>
                <dd>{source.licence}</dd>
              </dl>
            </article>
          ))}
        </div>
      </section>

      <section className={b.section}>
        <h2 id="importing" className={b.h2}>
          Importing
        </h2>
        <ol className={b.list}>
          <li>Download the file, and unzip it if it is a .zip.</li>
          <li>In the translations window, choose Get more translations, then Import files.</li>
          <li>Pick the file. For USFM, select every book file of the translation together.</li>
        </ol>
        <p className={b.p}>
          A translation is named after its file, or after the name inside an OSIS file. Importing the same name
          again replaces it.
        </p>
        <div className={b.tableWrap}>
          <table className={b.table}>
            <thead>
              <tr>
                <th>Format</th>
                <th>Files</th>
                <th>Notes</th>
              </tr>
            </thead>
            <tbody>
              {IMPORT_FORMATS.map((f) => (
                <tr key={f.name}>
                  <td>{f.name}</td>
                  <td className="mono">{f.extensions.map((e) => `.${e}`).join(' ')}</td>
                  <td>{f.note ?? ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className={b.note}>
          Not importable: ZIP archives, SWORD modules, USFX, USX and Zefania XML, PDF, ePub and Word files. Only the
          66 books of the Protestant canon are read.
        </p>
        <p className={b.p}>
          Examples of each format are in the{' '}
          <Link href="/docs?p=translations#importing-your-own-files">Translations</Link> doc.
        </p>
      </section>

      <section className={b.section}>
        <h2 id="copyrighted-translations" className={b.h2}>
          Copyrighted translations
        </h2>
        <p className={b.p}>
          NIV, NKJV, NLT, ESV, CSB, NASB, The Message, AMP, AMPC and most other modern translations are under
          copyright. Their text cannot be downloaded freely, and copies offered without the publisher’s permission
          are unlicensed.
        </p>
        <ul className={b.list}>
          <li>
            Licensed translations are sold in the translations window, under Official translations, once each
            publisher’s licence is in place.
          </li>
          <li>A church that holds a licence for a translation can import its licensed files with Import files.</li>
          <li>Licences are granted by each publisher’s permissions office.</li>
        </ul>
        <div className={b.tableWrap}>
          <table className={b.table}>
            <thead>
              <tr>
                <th>Translation</th>
                <th>Publisher</th>
              </tr>
            </thead>
            <tbody>
              {PUBLISHERS.map((p) => (
                <tr key={p.translations}>
                  <td>{p.translations}</td>
                  <td>{p.href ? <a href={p.href}>{p.name} ↗</a> : p.name}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className={b.section}>
        <h2 id="third-party-catalogues" className={b.h2}>
          Third-party catalogues
        </h2>
        <p className={b.p}>
          A catalogue lists translations to install from another source, on the Third party tab.{' '}
          <Link href="/bibles/catalogs">How catalogues work</Link>.
        </p>
      </section>
    </article>
  )
}

import type { Metadata } from 'next'
import Link from 'next/link'
import {
  CATALOG_EXAMPLE,
  CATALOG_FIELDS,
  CATALOG_LIST_KEYS,
  CATALOG_MAX_ENTRIES,
  CATALOG_TIMEOUT_SECONDS,
  DOWNLOAD_TIMEOUT_MINUTES,
  FILE_LAYOUTS,
  MIN_INSTALL_VERSES,
  OFFICIAL_TRANSLATIONS
} from '@/lib/bible-sources'
import b from '../bibles.module.css'

export const metadata: Metadata = {
  title: 'Translation catalogues — AutoSermon',
  description: 'The catalogue format AutoSermon reads on the Third party tab, and how to host one.'
}

/**
 * Translation catalogues.
 *
 * The desktop's Third party tab opens this from Find third-party catalogs. The
 * format described here is what parseRemoteCatalog and install() in the
 * desktop's bible/store.ts accept; tests/bible-sources.test.ts holds the two together.
 */
export default function CatalogsPage(): React.JSX.Element {
  return (
    <article className={`page ${b.wrap}`}>
      <h1 className={b.h1}>Translation catalogues</h1>
      <p className={b.lede}>A catalogue is a JSON file that lists translations and where to download each one.</p>

      <section className={b.section}>
        <h2 id="adding-a-catalogue" className={b.h2}>
          Adding a catalogue
        </h2>
        <ol className={b.list}>
          <li>In the translations window, choose Third party.</li>
          <li>Paste the catalogue’s URL into Catalog source URL and press Add source.</li>
          <li>Press Install next to a translation. Once installed, it works offline.</li>
        </ol>
        <p className={b.note}>
          Add catalogues only from sources you trust, and check the licence of each translation before you use it.
        </p>
        <p className={b.p}>
          No third-party catalogues are listed here yet. To make your own, follow the format below. For files to
          import instead, see <Link href="/bibles">Bible sources</Link>.
        </p>
      </section>

      <section className={b.section}>
        <h2 id="catalogue-format" className={b.h2}>
          Catalogue format
        </h2>
        <p className={b.p}>
          A JSON array of translations, or an object holding the array under{' '}
          {CATALOG_LIST_KEYS.map((k, i) => (
            <span key={k}>
              {i > 0 && ' or '}
              <code className="mono">{k}</code>
            </span>
          ))}
          . The first {CATALOG_MAX_ENTRIES} are read.
        </p>
        <div className={b.tableWrap}>
          <table className={b.table}>
            <thead>
              <tr>
                <th>Field</th>
                <th>Required</th>
                <th>Value</th>
              </tr>
            </thead>
            <tbody>
              {CATALOG_FIELDS.map((f) => (
                <tr key={f.name}>
                  <td className="mono">{f.name}</td>
                  <td>{f.required ? 'Yes' : 'No'}</td>
                  <td>
                    {f.rule}
                    <span className={b.alias}>
                      Also read from <span className="mono">{f.aliases.join(', ')}</span>
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className={b.p}>
          An entry missing a required field, or with a link that is not https, is skipped. The IDs in Official
          translations are{' '}
          <span className="mono">{OFFICIAL_TRANSLATIONS.map((t) => t.id).join(', ')}</span>.
        </p>
        <p className={b.label}>Example</p>
        <pre className={b.code}>
          <code>{CATALOG_EXAMPLE}</code>
        </pre>
        <p className={b.p}>This catalogue works as it is: both files are public domain.</p>
      </section>

      <section className={b.section}>
        <h2 id="translation-files" className={b.h2}>
          Translation files
        </h2>
        <p className={b.p}>
          Each <code className="mono">url</code> must point to a JSON file with at least{' '}
          {MIN_INSTALL_VERSES.toLocaleString('en-US')} verses, in one of these layouts. Books are named, such as
          Genesis or 1 John, or numbered 1 to 66.
        </p>
        {FILE_LAYOUTS.map((layout) => (
          <div key={layout.name} className={b.layout}>
            <p className={b.label}>{layout.name}</p>
            <pre className={b.code}>
              <code>{layout.code}</code>
            </pre>
          </div>
        ))}
        <p className={b.note}>
          USFM, OSIS, CSV and text files cannot be installed from a catalogue. Import them with Import files
          instead.
        </p>
      </section>

      <section className={b.section}>
        <h2 id="hosting-a-catalogue" className={b.h2}>
          Hosting a catalogue
        </h2>
        <ul className={b.list}>
          <li>
            Serve the catalogue and the translation files over https from any web server, such as a church website or
            a GitHub repository (use each file’s Raw link).
          </li>
          <li>
            The catalogue has to answer within {CATALOG_TIMEOUT_SECONDS} seconds, and each translation file within{' '}
            {DOWNLOAD_TIMEOUT_MINUTES} minutes.
          </li>
          <li>Changes show the next time someone presses Add source.</li>
        </ul>
      </section>
    </article>
  )
}

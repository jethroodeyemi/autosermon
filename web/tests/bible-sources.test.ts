/**
 * /bibles and /bibles/catalogs describe the desktop's translation code, so they
 * must not drift from it.
 *
 * A church hosting a catalogue builds it from the field table on
 * /bibles/catalogs; if the desktop stops reading a key the page documents,
 * their catalogue silently lists nothing. Like plans.test.ts, this reads the
 * desktop source directly (../src) rather than importing it, so no build step
 * couples the two projects.
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  CATALOG_EXAMPLE,
  CATALOG_FIELDS,
  CATALOG_LIST_KEYS,
  CATALOG_MAX_ENTRIES,
  CATALOG_TIMEOUT_SECONDS,
  DOWNLOAD_TIMEOUT_MINUTES,
  IMPORT_FORMATS,
  MIN_INSTALL_VERSES,
  OFFICIAL_TRANSLATIONS
} from '../src/lib/bible-sources'

const BIBLE = resolve(process.cwd(), '..', 'src', 'main', 'services', 'bible')
/** Line endings differ between checkouts; the markers below assume \n. */
const read = (file: string): string => readFileSync(resolve(BIBLE, file), 'utf8').replace(/\r\n/g, '\n')
const store = read('store.ts')
const kjv = read('kjv.ts')

/** The source between two markers, so a match cannot come from elsewhere in the file. */
function block(source: string, start: string, end: string): string {
  const from = source.indexOf(start)
  expect(from, `"${start}" is no longer in the desktop source`).toBeGreaterThanOrEqual(0)
  const to = source.indexOf(end, from + start.length)
  expect(to, `"${end}" no longer follows "${start}"`).toBeGreaterThan(from)
  return source.slice(from, to)
}

/** A constant from kjv.ts, for the catalogue entry that names KJV_ID and KJV_NAME. */
function kjvConstant(name: string): string {
  const m = new RegExp(`export const ${name} = '([^']*)'`).exec(kjv)
  expect(m, `${name} is no longer a string constant in kjv.ts`).not.toBeNull()
  return m![1]
}

const literal = (quoted: string | undefined, doubled: string | undefined, ident: string | undefined): string =>
  quoted ?? doubled ?? kjvConstant(ident!)

/** A `_`-separated numeric constant from store.ts. */
function storeNumber(name: string): number {
  const m = new RegExp(`const ${name} = ([\\d_]+)`).exec(store)
  expect(m, `${name} is no longer a numeric constant in store.ts`).not.toBeNull()
  return Number(m![1].replace(/_/g, ''))
}

describe('/bibles matches the desktop', () => {
  it('lists exactly the Official translations the app installs', () => {
    const catalog = block(store, 'const BUILT_IN_CATALOG', '\n]')
    const entries = [
      ...catalog.matchAll(/id:\s*(?:'([^']*)'|"([^"]*)"|(\w+))\s*,\s*name:\s*(?:'([^']*)'|"([^"]*)"|(\w+))/g)
    ].map((m) => ({ id: literal(m[1], m[2], m[3]), name: literal(m[4], m[5], m[6]) }))
    expect(entries.length).toBeGreaterThan(0)
    expect(OFFICIAL_TRANSLATIONS).toEqual(entries)
  })

  it('names the file types Import files accepts, and no others', () => {
    const filters = block(store, 'export const IMPORT_FILTERS', '\n]')
    const lists = [...filters.matchAll(/(?:name:\s*'([^']*)'|get name\(\) \{ return tr\('([^']*)'\) \}),\s*extensions:\s*\[([^\]]*)\]/g)].map((m) => ({
      name: m[1] ?? m[2],
      extensions: [...m[3].matchAll(/'([^']*)'/g)].map((e) => e[1])
    }))
    // The first filter is every translation type at once; "All files" is last.
    const all = lists.find((l) => l.name === 'Bible translations')
    expect(all, 'the combined "Bible translations" filter is gone').toBeDefined()
    const documented = IMPORT_FORMATS.flatMap((f) => f.extensions)
    expect([...documented].sort()).toEqual([...all!.extensions].sort())
    for (const format of IMPORT_FORMATS) {
      expect(
        lists.some((l) => [...l.extensions].sort().join() === [...format.extensions].sort().join()),
        `${format.name} is not one of the import dialog's filters`
      ).toBe(true)
    }
  })
})

describe('/bibles/catalogs matches the desktop', () => {
  const parse = block(store, 'private parseRemoteCatalog', 'async catalog(')

  it('documents every key the catalogue reader tries, in its order', () => {
    const chains = [...parse.matchAll(/str\(((?:entry\.\w+\s*(?:\?\?\s*)?)+)/g)].map((m) =>
      m[1].split('??').map((k) => k.trim().replace(/^entry\./, ''))
    )
    expect(chains.length).toBeGreaterThan(0)
    const documented = CATALOG_FIELDS.map((f) => [f.name, ...f.aliases])
    expect(documented).toEqual(chains)
  })

  it('names the keys a list may sit under, and how many entries are read', () => {
    const keys = [...parse.matchAll(/Array\.isArray\(raw\.(\w+)\)/g)].map((m) => m[1])
    expect([...CATALOG_LIST_KEYS]).toEqual(keys)
    expect(parse).toContain(`out.length >= ${CATALOG_MAX_ENTRIES}`)
  })

  it('states the limits the reader enforces', () => {
    const rule = (name: string): string => CATALOG_FIELDS.find((f) => f.name === name)!.rule
    // Required: the reader skips an entry without each of these.
    for (const field of CATALOG_FIELDS) {
      // `if (!name) continue`, `if (!rawUrl) continue`, `if (!id || …) continue`
      const raw = `raw${field.name[0].toUpperCase()}${field.name.slice(1)}`
      const skips = new RegExp(`if \\(!(?:${field.name}|${raw})\\b[^\\n]*?\\) continue`)
      expect(skips.test(parse), `${field.name} is documented as ${field.required ? '' : 'not '}required`).toBe(
        field.required
      )
    }
    expect(parse).toContain(".slice(0, 80)")
    expect(rule('name')).toContain('80')
    expect(parse).toContain(".slice(0, 200)")
    expect(rule('copyright')).toContain('200')
    expect(parse).toContain("url.protocol !== 'https:'")
    expect(rule('url')).toContain('https')
    expect(parse).toMatch(/str\(entry\.language \?\? entry\.lang, 'en'\)/)
    expect(rule('language')).toContain('Defaults to en')
    // IDs are cut to 12 letters and digits by normaliseId.
    expect(block(store, 'export const normaliseId', '\n\n')).toContain('.slice(0, 12)')
    expect(rule('id')).toContain('12')
  })

  it('states the verse minimum and the timeouts', () => {
    expect(storeNumber('MIN_INSTALL_VERSES')).toBe(MIN_INSTALL_VERSES)
    expect(storeNumber('CATALOG_TIMEOUT_MS')).toBe(CATALOG_TIMEOUT_SECONDS * 1000)
    expect(storeNumber('DOWNLOAD_TIMEOUT_MS')).toBe(DOWNLOAD_TIMEOUT_MINUTES * 60_000)
  })

  it('the example is a catalogue the reader would accept whole', () => {
    const example = JSON.parse(CATALOG_EXAMPLE) as { translations: Array<Record<string, string>> }
    const official = new Set(OFFICIAL_TRANSLATIONS.map((t) => t.id))
    expect(example.translations.length).toBeGreaterThan(1)
    for (const entry of example.translations) {
      expect(entry.id).toMatch(/^[A-Z0-9]{1,12}$/)
      expect(official.has(entry.id), `${entry.id} clashes with an Official translation`).toBe(false)
      expect(entry.name.length).toBeGreaterThan(0)
      expect(new URL(entry.url).protocol).toBe('https:')
    }
  })
})

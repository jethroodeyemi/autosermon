/**
 * The country an internet address belongs to.
 *
 * Looked up in DB-IP's free country database (IP to Country Lite, CC BY 4.0,
 * which asks for the credit the privacy notice gives it), read once per server
 * process and kept in memory, about 8 MB. The address is looked up and
 * dropped: nothing here keeps it.
 *
 * Any failure reads as unknown. A check-in without a country is still counted.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Reader, type CountryResponse } from 'mmdb-lib'

/** DB-IP's rows hold only the two-letter code, under its own name. */
type Row = CountryResponse & { country_code?: string }

const DATABASE = join('node_modules', '@ip-location-db', 'dbip-country-mmdb', 'dbip-country.mmdb')

let reader: Reader<Row> | null | undefined

const database = (): Reader<Row> | null => {
  if (reader !== undefined) return reader
  try {
    reader = new Reader<Row>(readFileSync(join(process.cwd(), DATABASE)))
  } catch {
    reader = null
  }
  return reader
}

const IPV4 = /^(?:\d{1,3}\.){3}\d{1,3}$/
const IPV6 = /^[0-9a-f:.]+$/i

/** Two letters, e.g. CA; null for a private, reserved or unreadable address. */
export function countryOfAddress(raw: string): string | null {
  const ip = raw.trim().replace(/^\[|\]$/g, '')
  if (!IPV4.test(ip) && !(ip.includes(':') && IPV6.test(ip))) return null
  try {
    const code = database()?.get(ip)?.country_code?.toUpperCase() ?? ''
    return /^[A-Z]{2}$/.test(code) && code !== 'ZZ' ? code : null
  } catch {
    return null
  }
}

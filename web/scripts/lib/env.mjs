/**
 * Settings for the owner's scripts, read the way scripts/stripe-setup.mjs
 * reads them: web/.env by default, web/.env.production with --prod, and any
 * variable already set in the environment wins over the file (so
 * `DATABASE_URL=... node scripts/x.mjs --prod` works like publish-release.mjs).
 *
 * Values are never printed. `describe` says only which names were found.
 */
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export const WEB = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')
export const REPO = resolve(WEB, '..')

const NL = String.fromCharCode(10)

/** Reads a .env file without a dependency; values may be quoted. */
function parse(file) {
  const out = {}
  if (!existsSync(file)) return out
  for (const line of readFileSync(file, 'utf8').split(NL)) {
    const t = line.trim()
    if (!t || t.startsWith('#')) continue
    const at = t.indexOf('=')
    if (at <= 0) continue
    out[t.slice(0, at).trim()] = t.slice(at + 1).trim().replace(/^["']|["']$/g, '')
  }
  return out
}

export function loadEnv(argv = process.argv) {
  const file = join(WEB, argv.includes('--prod') ? '.env.production' : '.env')
  const fromFile = parse(file)
  const env = { ...fromFile }
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined && value !== '') env[key] = value
  }
  return { env, file, fromFile: existsSync(file) }
}

/** Throws with the names that are missing, and where they were looked for. */
export function requireEnv(loaded, names) {
  const missing = names.filter((n) => !loaded.env[n])
  if (missing.length) {
    throw new Error(
      `${missing.join(', ')} ${missing.length === 1 ? 'is' : 'are'} not set in ${loaded.file} or the environment.`
    )
  }
}

/** A PrismaClient from web/node_modules, on the chosen DATABASE_URL. */
export async function prismaFor(loaded) {
  requireEnv(loaded, ['DATABASE_URL'])
  const { createRequire } = await import('node:module')
  const require = createRequire(join(WEB, 'package.json'))
  const { PrismaClient } = require('@prisma/client')
  return new PrismaClient({ datasources: { db: { url: loaded.env.DATABASE_URL } } })
}

/** The host of the database, for a line that says where the script is writing. No credentials. */
export function databaseHost(loaded) {
  try {
    const url = new URL(loaded.env.DATABASE_URL)
    return `${url.hostname}${url.port ? `:${url.port}` : ''}${url.pathname}`
  } catch {
    return '(unparseable DATABASE_URL)'
  }
}

/** `--name value` from argv, or undefined. A flag given twice keeps the last. */
export function flag(name, argv = process.argv) {
  const at = argv.lastIndexOf(`--${name}`)
  if (at < 0) return undefined
  const value = argv[at + 1]
  if (value === undefined || value.startsWith('--')) throw new Error(`--${name} needs a value.`)
  return value
}

/** Every value after `--name` up to the next flag. */
export function flagList(name, argv = process.argv) {
  const at = argv.indexOf(`--${name}`)
  if (at < 0) return []
  const out = []
  for (let i = at + 1; i < argv.length && !argv[i].startsWith('--'); i++) out.push(argv[i])
  return out
}

export const has = (name, argv = process.argv) => argv.includes(`--${name}`)

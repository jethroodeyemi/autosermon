/**
 * Records a published build in the site's database, so /download offers it and
 * /api/v1/releases/latest sends people to it.
 *
 * The files themselves go to the autosermon-releases bucket under updates/
 * (electron-builder --publish always, or any S3 upload, public-read); this
 * reads what electron-builder wrote beside them — latest.yml, latest-mac.yml
 * or latest-linux.yml — for each file's name, size and sha512, and the
 * release notes it carries, and upserts one Release row per platform and
 * architecture. Run it again for the same version and nothing is duplicated.
 *
 *   DATABASE_URL=... node scripts/publish-release.mjs release/1.0.0 [--channel main] [--dry-run]
 *
 * --dry-run reads the feed and the database and says what it would record,
 * writing nothing: what a trial run of the release workflow does.
 */
import { readdirSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'

const require = createRequire(resolve('web/package.json'))
const { PrismaClient } = require('@prisma/client')

const dir = process.argv[2]
if (!dir) throw new Error('usage: node scripts/publish-release.mjs <release dir> [--channel main] [--dry-run]')
const at = process.argv.indexOf('--channel')
const channel = at > 0 ? process.argv[at + 1] : 'main'
const dryRun = process.argv.includes('--dry-run')

/** The few keys of electron-builder's feed files this needs; they are flat YAML. */
const feed = (text) => {
  const files = []
  let version = ''
  let notes = ''
  let date = ''
  const lines = text.split(/\r?\n/)
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]
    if (line.startsWith('version:')) version = line.slice(8).trim()
    else if (line.startsWith('releaseDate:')) date = line.slice(12).trim().replace(/^'|'$/g, '')
    else if (line.startsWith('  - url:')) files.push({ url: line.slice(8).trim() })
    else if (line.startsWith('    sha512:')) files.at(-1).sha512 = line.slice(11).trim()
    else if (line.startsWith('    size:')) files.at(-1).size = Number(line.slice(9).trim())
    else if (line.startsWith('releaseNotes: |')) {
      const body = []
      while (i + 1 < lines.length && (lines[i + 1].startsWith('  ') || lines[i + 1] === '')) body.push(lines[(i += 1)].slice(2))
      notes = body.join('\n').trim()
    }
  }
  return { version, files, notes, date }
}

/** Which platform and architecture a file is, from its name. */
const kind = (name) => {
  const platform = /\.(dmg|zip)$/i.test(name) ? 'MACOS' : /\.exe$/i.test(name) ? 'WINDOWS' : /\.(AppImage|deb)$/i.test(name) ? 'LINUX' : null
  const arch = /arm64/i.test(name) ? 'arm64' : /x64|x86_64|amd64/i.test(name) ? 'x64' : 'universal'
  return { platform, arch }
}

const prisma = new PrismaClient()
try {
  const feeds = readdirSync(dir).filter((f) => /^latest(-mac|-linux)?\.yml$/.test(f))
  if (!feeds.length) throw new Error(`no latest*.yml in ${dir}`)
  for (const name of feeds) {
    const { version, files, notes, date } = feed(readFileSync(join(dir, name), 'utf8'))
    // A Mac feed can list a file twice; each is recorded once.
    const once = files.filter((file, i) => files.findIndex((f) => f.url === file.url) === i)
    for (const file of once) {
      const { platform, arch } = kind(file.url)
      // The installer, not the zip a mac update is delivered as.
      if (!platform || (platform === 'MACOS' && !file.url.endsWith('.dmg'))) continue
      const row = {
        version,
        platform,
        arch,
        channel,
        fileKey: `updates/${file.url}`,
        fileSize: file.size,
        sha512: file.sha512,
        notes: notes || null,
        publishedAt: date ? new Date(date) : new Date()
      }
      const where = { version_platform_arch_channel: { version, platform, arch, channel } }
      const what = `${platform.toLowerCase()} ${arch} ${version} (${channel}): ${row.fileKey}, ${(file.size / 1048576).toFixed(1)} MB`
      if (dryRun) {
        const there = await prisma.release.findUnique({ where })
        console.log(`would record ${what}${there ? ', over the row already there' : ''}`)
        continue
      }
      await prisma.release.upsert({ where, create: row, update: row })
      console.log(`recorded ${what}`)
    }
  }
} finally {
  await prisma.$disconnect()
}

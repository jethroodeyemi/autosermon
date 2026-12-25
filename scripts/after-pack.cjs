/**
 * Refuses to let a packaged app out holding anything but the app.
 *
 * electron-builder's `files` used to be a list of exclusions, so everything it
 * did not name went into app.asar: the first packaged build was a 12.7 GB
 * archive carrying .cache (a church's recorded services and every analysis
 * run), .secrets (API keys), the website's source, screenshots and test
 * results. `files` is an allowlist now; this is what keeps it one. It runs
 * after every pack (electron-builder.yml `afterPack`) and fails the build
 * rather than the church:
 *
 *   - app.asar holds out/, node_modules/ and package.json at its top, nothing else
 *   - no .env file, .secrets or .cache anywhere in it, or in the resources
 *     copied beside it
 *   - no recording (audio or video) anywhere in either
 *   - the archive stays under MAX_ASAR_MB
 *   - the bundled KJV is beside it (resources/bibles/KJV.json) and is the right
 *     text, whole (kjv-text.cjs): it is git-ignored, so a fresh clone builds
 *     without it unless `npm run bible` ran, and the app would then need the
 *     internet for its first scripture
 *
 * On Linux it first puts the sandbox-checking launcher in front of the program
 * (scripts/linux-launcher.cjs); on a Mac, once the checks pass, it signs the
 * app ad hoc (scripts/mac-adhoc-sign.cjs).
 */
const { existsSync, readFileSync, readdirSync, statSync } = require('node:fs')
const { join, relative, sep } = require('node:path')
const { execFileSync } = require('node:child_process')
const asar = require('@electron/asar')
const { installLauncher } = require('./linux-launcher.cjs')
const { adhocSign } = require('./mac-adhoc-sign.cjs')
const { KJV_SHA256, textHash } = require('./kjv-text.cjs')

/** Whether a file is the KJV the app carries, all of it. */
const isKjv = (file) => {
  try {
    return textHash(JSON.parse(readFileSync(file, 'utf8')).verses) === KJV_SHA256
  } catch {
    return false
  }
}

/** The whole app is a few tens of MB; models and engines are downloaded after install. */
const MAX_ASAR_MB = 300
const TOP_LEVEL = new Set(['out', 'node_modules', 'package.json'])
const SECRET = /(^|\/)(\.env(\.[^/]*)?|\.secrets|\.cache)(\/|$)/i
const RECORDING = /\.(wav|mp3|m4a|flac|ogg|mp4|mov|mkv|webm)$/i
const BIBLE = 'resources/bibles/KJV.json'

const walk = (dir) =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    return entry.isDirectory() ? walk(path) : [path]
  })

/** The App Store's copy is packed under a platform name of its own, "mas". */
const platformOf = (context) => (context.electronPlatformName === 'mas' ? 'darwin' : context.electronPlatformName)

const resourcesDir = (context) =>
  platformOf(context) === 'darwin'
    ? join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`, 'Contents', 'Resources')
    : join(context.appOutDir, 'resources')

/**
 * What the App Store's copy says of itself that the website's does not.
 * electron-builder writes a `mas` package's Info.plist from the `mac` options
 * and leaves the ones under `mas` out. Apple takes an Apple silicon only app
 * from macOS 12 on; the speech engine is built for 14.
 */
const APP_STORE_PLIST = [
  ['-replace', 'LSMinimumSystemVersion', '-string', '14.0'],
  ['-replace', 'ITSAppUsesNonExemptEncryption', '-bool', 'NO'],
  // PowerPoint is not asked for anything from inside the sandbox.
  ['-remove', 'NSAppleEventsUsageDescription']
]

exports.default = async function afterPack(context) {
  if (context.electronPlatformName === 'linux') installLauncher(context)
  if (context.electronPlatformName === 'mas') {
    const plist = join(resourcesDir(context), '..', 'Info.plist')
    for (const args of APP_STORE_PLIST) execFileSync('plutil', [...args, plist], { stdio: 'inherit' })
  }
  const resources = resourcesDir(context)
  const archive = join(resources, 'app.asar')
  if (!existsSync(archive)) throw new Error(`after-pack: no app.asar at ${archive}`)

  const problems = []
  const mb = statSync(archive).size / 1048576
  if (mb > MAX_ASAR_MB) problems.push(`app.asar is ${Math.round(mb)} MB, over ${MAX_ASAR_MB}`)

  const inArchive = asar.listPackage(archive).map((p) => p.split(sep).join('/').replace(/^\/+/, ''))
  for (const top of new Set(inArchive.map((p) => p.split('/')[0]))) {
    if (!TOP_LEVEL.has(top)) problems.push(`app.asar holds /${top}, which is not the app`)
  }
  const beside = walk(resources)
    .filter((file) => file !== archive)
    .map((file) => relative(resources, file).split(sep).join('/'))
  if (!beside.includes(BIBLE)) problems.push(`no bundled Bible at ${BIBLE}: run npm run bible`)
  else if (!isKjv(join(resources, BIBLE))) problems.push(`${BIBLE} is not the text the app carries: run npm run bible`)
  // A native library built for another platform: on a Mac it would be signed and notarized as the Mac's.
  for (const path of beside) {
    const built = /(?:^|\/)prebuilds\/[^/]*?(darwin|linux|win32)[^/]*\//.exec(path)
    if (built && built[1] !== platformOf(context)) problems.push(`${path} is built for ${built[1]}`)
  }
  for (const path of [...inArchive, ...beside]) {
    if (SECRET.test(path)) problems.push(`${path} is secrets or cache`)
    else if (RECORDING.test(path)) problems.push(`${path} is a recording`)
  }

  if (problems.length) {
    const shown = problems.slice(0, 20).map((p) => `  - ${p}`).join('\n')
    const more = problems.length > 20 ? `\n  … and ${problems.length - 20} more` : ''
    throw new Error(`after-pack: this build is not fit to ship:\n${shown}${more}`)
  }
  console.log(`  • after-pack: app.asar ${mb.toFixed(1)} MB, ${inArchive.length} entries, nothing but the app`)
  if (context.electronPlatformName === 'darwin') adhocSign(context)
}

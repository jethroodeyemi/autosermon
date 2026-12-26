/**
 * Submits an uploaded build to the Mac App Store, through App Store Connect's API.
 *
 *   node scripts/app-store-submit.mjs --check              signs in and reads the app
 *   node scripts/app-store-submit.mjs <version> <build>    submits it for review
 *
 * Needs APPLE_API_KEY (the .p8's path), APPLE_API_KEY_ID and APPLE_API_ISSUER,
 * of a key with the App Manager role. The app's first version is made by hand
 * in App Store Connect: its screenshots, price and privacy answers are there.
 * After that a release only adds a version, its notes and the build.
 */
import { createPrivateKey, sign } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { storeReleaseNotes } from './store-release-notes.mjs'

const BUNDLE = 'com.autosermon.app'
const API = 'https://api.appstoreconnect.apple.com/v1'
/** A version still open to changes. */
const OPEN = new Set(['PREPARE_FOR_SUBMISSION', 'DEVELOPER_REJECTED', 'REJECTED', 'METADATA_REJECTED', 'INVALID_BINARY'])
const PROCESSING_MS = 45 * 60_000

const b64 = (v) => Buffer.from(typeof v === 'string' ? v : JSON.stringify(v)).toString('base64url')
/** A fresh token for each call: they last 20 minutes at most, and a build can take longer to process. */
const token = () => {
  const now = Math.floor(Date.now() / 1000)
  const body = `${b64({ alg: 'ES256', kid: process.env.APPLE_API_KEY_ID, typ: 'JWT' })}.${b64({ iss: process.env.APPLE_API_ISSUER, iat: now, exp: now + 600, aud: 'appstoreconnect-v1' })}`
  const key = createPrivateKey(readFileSync(process.env.APPLE_API_KEY, 'utf8'))
  return `${body}.${sign('sha256', Buffer.from(body), { key, dsaEncoding: 'ieee-p1363' }).toString('base64url')}`
}

const call = async (method, path, data) => {
  const res = await fetch(`${API}${path}`, {
    method,
    headers: { Authorization: `Bearer ${token()}`, 'Content-Type': 'application/json' },
    ...(data ? { body: JSON.stringify({ data }) } : {})
  })
  const text = await res.text()
  const body = text ? JSON.parse(text) : {}
  if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${(body.errors ?? []).map((e) => e.detail ?? e.title).join('; ')}`)
  return body.data
}
const to = (type, id) => ({ data: { type, id } })

const [version, build] = process.argv.slice(2)
const [app] = await call('GET', `/apps?filter[bundleId]=${BUNDLE}`)
if (!app) throw new Error(`App Store Connect has no app with the bundle ID ${BUNDLE}`)
console.log(`${app.attributes.name} (${app.id})`)
const versions = await call('GET', `/apps/${app.id}/appStoreVersions?filter[platform]=MAC_OS&limit=20`)
for (const v of versions.slice(0, 3)) console.log(`  ${v.attributes.versionString}: ${v.attributes.appVersionState}`)
if (version === '--check') process.exit(0)
if (!version || !build) throw new Error('which version, and which build?')

// The upload is processed before it can be submitted, usually within half an hour.
const until = Date.now() + PROCESSING_MS
let ready = null
while (!ready) {
  const [found] = await call('GET', `/builds?filter[app]=${app.id}&filter[version]=${build}&filter[preReleaseVersion.version]=${version}`)
  const state = found?.attributes.processingState
  if (state === 'VALID') ready = found
  else if (state === 'INVALID' || state === 'FAILED') throw new Error(`Apple could not process build ${build}: ${state}`)
  else if (Date.now() > until) throw new Error(`build ${build} is still being processed; submit it in App Store Connect`)
  else await new Promise((r) => setTimeout(r, 30_000))
}

let entry = versions.find((v) => OPEN.has(v.attributes.appVersionState))
if (entry) await call('PATCH', `/appStoreVersions/${entry.id}`, { type: 'appStoreVersions', id: entry.id, attributes: { versionString: version } })
else {
  entry = await call('POST', '/appStoreVersions', {
    type: 'appStoreVersions',
    attributes: { platform: 'MAC_OS', versionString: version, releaseType: 'AFTER_APPROVAL' },
    relationships: { app: to('apps', app.id) }
  })
}
await call('PATCH', `/appStoreVersions/${entry.id}/relationships/build`, { type: 'builds', id: ready.id })
// Apple takes no "What's New" on an app's first version.
if (versions.some((v) => v.id !== entry.id)) {
  const whatsNew = storeReleaseNotes(readFileSync('build/release-notes.md', 'utf8'))
  for (const l of await call('GET', `/appStoreVersions/${entry.id}/appStoreVersionLocalizations`)) {
    await call('PATCH', `/appStoreVersionLocalizations/${l.id}`, { type: 'appStoreVersionLocalizations', id: l.id, attributes: { whatsNew } })
  }
}
const review = await call('POST', '/reviewSubmissions', { type: 'reviewSubmissions', attributes: { platform: 'MAC_OS' }, relationships: { app: to('apps', app.id) } })
await call('POST', '/reviewSubmissionItems', {
  type: 'reviewSubmissionItems',
  relationships: { reviewSubmission: to('reviewSubmissions', review.id), appStoreVersion: to('appStoreVersions', entry.id) }
})
await call('PATCH', `/reviewSubmissions/${review.id}`, { type: 'reviewSubmissions', id: review.id, attributes: { submitted: true } })
console.log(`${version} (build ${build}) is waiting for review`)

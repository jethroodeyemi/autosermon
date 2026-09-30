/**
 * AWS Signature Version 4, query-string form: a URL that carries its own
 * short-lived credential, which is how DigitalOcean Spaces (and MinIO, and S3)
 * are reached here.
 *
 * Hand-written rather than an SDK because it is one function and it has to run
 * in two places that share no dependencies: the site's text route, and the
 * owner's upload script (web/scripts/bible-product.mjs bundles this file). It
 * imports nothing but node:crypto for the same reason.
 *
 * Checked against the worked example in AWS's documentation ("Authenticating
 * Requests: Using Query Parameters") in tests/bible-store-unit.test.ts.
 */
import { createHash, createHmac } from 'node:crypto'

export interface PresignInput {
  method: 'GET' | 'HEAD' | 'PUT' | 'DELETE'
  /** The object's full URL, path already percent-encoded (see `objectUrl`). */
  url: string
  region: string
  accessKey: string
  secretKey: string
  /** Seconds the URL stays valid, 1 to 604800. */
  expires: number
  /** For tests; defaults to now. */
  now?: Date
  service?: string
}

const hex = (data: string): string => createHash('sha256').update(data, 'utf8').digest('hex')

const hmac = (key: string | Buffer, data: string): Buffer => createHmac('sha256', key).update(data, 'utf8').digest()

/** RFC 3986 encoding, which is stricter than encodeURIComponent. */
export const uriEncode = (value: string): string =>
  encodeURIComponent(value).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)

/** Path-style object URL: `<endpoint>/<bucket>/<key>`, every segment encoded. */
export const objectUrl = (endpoint: string, bucket: string, key: string): string =>
  `${endpoint.replace(/\/+$/, '')}/${uriEncode(bucket)}/${key.split('/').map(uriEncode).join('/')}`

const amzDate = (at: Date): string => at.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '')

export function presign(input: PresignInput): string {
  const url = new URL(input.url)
  const at = input.now ?? new Date()
  const stamp = amzDate(at)
  const day = stamp.slice(0, 8)
  const service = input.service ?? 's3'
  const scope = `${day}/${input.region}/${service}/aws4_request`
  const expires = Math.max(1, Math.min(604_800, Math.trunc(input.expires)))

  const params: Array<[string, string]> = [
    ['X-Amz-Algorithm', 'AWS4-HMAC-SHA256'],
    ['X-Amz-Credential', `${input.accessKey}/${scope}`],
    ['X-Amz-Date', stamp],
    ['X-Amz-Expires', String(expires)],
    ['X-Amz-SignedHeaders', 'host']
  ]
  const query = params
    .map(([k, v]) => [uriEncode(k), uriEncode(v)] as const)
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
    .map(([k, v]) => `${k}=${v}`)
    .join('&')

  const canonical = [input.method, url.pathname || '/', query, `host:${url.host}`, '', 'host', 'UNSIGNED-PAYLOAD'].join(
    '\n'
  )
  const toSign = ['AWS4-HMAC-SHA256', stamp, scope, hex(canonical)].join('\n')

  const kDate = hmac(`AWS4${input.secretKey}`, day)
  const kRegion = hmac(kDate, input.region)
  const kService = hmac(kRegion, service)
  const kSigning = hmac(kService, 'aws4_request')
  const signature = createHmac('sha256', kSigning).update(toSign, 'utf8').digest('hex')

  return `${url.origin}${url.pathname}?${query}&X-Amz-Signature=${signature}`
}

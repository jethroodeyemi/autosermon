/**
 * Private objects in DigitalOcean Spaces.
 *
 * Releases are public files: /api/v1/releases/latest redirects to
 * `S3_ENDPOINT/S3_BUCKET/<key>` and nothing is signed. Licensed Bible text is
 * the opposite. It is uploaded private (web/scripts/bible-product.mjs checks
 * that an unsigned request is refused) and is only ever read here, by the
 * server, through a URL signed for a minute — the desktop app never sees that
 * URL, only the bytes the text route streams after checking the licence.
 *
 * Configuration, all run-time secrets on the host:
 *   S3_ENDPOINT     https://nyc3.digitaloceanspaces.com
 *   S3_REGION       us-east-1 (what Spaces expects in a signature)
 *   S3_ACCESS_KEY / S3_SECRET_KEY   a key that can read the bucket
 *   BIBLES_BUCKET   optional; defaults to S3_BUCKET
 */
import { objectUrl, presign } from './sigv4'

export interface SpacesConfig {
  endpoint: string
  region: string
  bucket: string
  accessKey: string
  secretKey: string
}

export function spacesConfig(env: Record<string, string | undefined> = process.env): SpacesConfig | null {
  const endpoint = env.S3_ENDPOINT?.trim()
  const accessKey = env.S3_ACCESS_KEY?.trim()
  const secretKey = env.S3_SECRET_KEY?.trim()
  const bucket = (env.BIBLES_BUCKET ?? env.S3_BUCKET)?.trim()
  if (!endpoint || !accessKey || !secretKey || !bucket) return null
  return { endpoint, region: env.S3_REGION?.trim() || 'us-east-1', bucket, accessKey, secretKey }
}

/** Seconds a signed read stays good: long enough to start a transfer, no more. */
const READ_TTL_S = 60

/**
 * Starts reading a private object. Null when storage is not configured or the
 * object cannot be read; the caller answers with its own refusal.
 */
export async function readPrivateObject(key: string): Promise<Response | null> {
  const cfg = spacesConfig()
  if (!cfg) return null
  const url = presign({
    method: 'GET',
    url: objectUrl(cfg.endpoint, cfg.bucket, key),
    region: cfg.region,
    accessKey: cfg.accessKey,
    secretKey: cfg.secretKey,
    expires: READ_TTL_S
  })
  try {
    const res = await fetch(url, { cache: 'no-store' })
    if (!res.ok || !res.body) {
      console.error(`spaces: reading ${key} answered ${res.status}`)
      return null
    }
    return res
  } catch (err) {
    console.error('spaces: read failed', err instanceof Error ? err.message : err)
    return null
  }
}

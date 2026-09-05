/**
 * This app's version.
 *
 * Baked in at build time from package.json, because `app.getVersion()` is only
 * right in a packaged build: run against `out/main/index.js` there is no
 * package.json beside the entry point, so Electron answers with its own
 * version and every surface that quotes it — the LAN pages, backup manifests,
 * the account handshake — quotes Electron instead of AutoSermon.
 */
declare const __APP_VERSION__: string

export const appVersion = (): string => __APP_VERSION__

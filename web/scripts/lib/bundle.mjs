/**
 * Loads TypeScript the scripts share with the site and the app, so a rule is
 * written once: the store's sale rules (web/src/lib/bible-rules.ts), the
 * royalty arithmetic (web/src/lib/royalties.ts), the Spaces signer
 * (web/src/lib/sigv4.ts), the plan tiers as seeded (web/src/lib/plan-seed.ts)
 * and their rules (web/src/lib/plan-rules.ts), and the app's own translation
 * reader (src/main/services/bible/convert.ts).
 *
 * esbuild (in web/node_modules) bundles the named modules into one temporary
 * ES module, which is imported and then deleted.
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { REPO, WEB } from './env.mjs'

export const SOURCES = {
  rules: join(WEB, 'src', 'lib', 'bible-rules.ts'),
  royalties: join(WEB, 'src', 'lib', 'royalties.ts'),
  sigv4: join(WEB, 'src', 'lib', 'sigv4.ts'),
  planSeed: join(WEB, 'src', 'lib', 'plan-seed.ts'),
  planRules: join(WEB, 'src', 'lib', 'plan-rules.ts'),
  convert: join(REPO, 'src', 'main', 'services', 'bible', 'convert.ts')
}

/** `names` are keys of SOURCES; returns every export of those modules, merged. */
export async function loadShared(names) {
  const require = createRequire(join(WEB, 'package.json'))
  const esbuild = require('esbuild')
  const contents = names.map((n) => `export * from ${JSON.stringify(SOURCES[n])}`).join('\n')
  const result = await esbuild.build({
    stdin: { contents, resolveDir: WEB, loader: 'ts', sourcefile: 'shared-entry.ts' },
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node20',
    write: false,
    logLevel: 'error',
    alias: { '@shared': join(REPO, 'src', 'shared') },
    // Nothing loaded here may reach Electron; if it ever does, fail loudly.
    external: ['electron']
  })
  const dir = mkdtempSync(join(tmpdir(), 'autosermon-script-'))
  const file = join(dir, 'shared.mjs')
  try {
    writeFileSync(file, result.outputFiles[0].text)
    return await import(pathToFileURL(file).href)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

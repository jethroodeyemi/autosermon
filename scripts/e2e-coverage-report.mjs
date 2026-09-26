// Turns the V8 coverage an e2e run left in COVERAGE_DIR into a report on src/.
//
// The main process wrote it through NODE_V8_COVERAGE and the renderer through the DevTools
// protocol (see tests/e2e/helpers.ts); both are V8 script coverage of the bundles in out/,
// mapped back onto src through the bundles' source maps (a COVERAGE=1 build emits them).
//
//   node scripts/e2e-coverage-report.mjs <COVERAGE_DIR> [outputDir]
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { CoverageReport } from 'monocart-coverage-reports'

const dir = resolve(process.argv[2] ?? '')
const outputDir = resolve(process.argv[3] ?? join(dir, 'report'))
if (!existsSync(dir)) throw new Error(`no coverage at ${dir}`)

const ours = (url) => url.startsWith('file://') && /\/out\/(main|preload|renderer)\//.test(url.replace(/\\/g, '/'))

const report = new CoverageReport({
  name: 'AutoSermon e2e coverage',
  outputDir,
  reports: ['console-summary', ['v8', { outputFile: 'index.html' }], ['json-summary', { file: 'summary.json' }]],
  // Only the app's own sources, never node_modules or the bundler's glue.
  sourceFilter: (path) => path.replace(/\\/g, '/').includes('src/') && !path.includes('node_modules'),
  /*
   * And every source file, loaded or not, so a module no test ever reached
   * counts as 0% rather than dropping out of the total. The unit tests and
   * type declarations are not the app.
   */
  all: {
    dir: ['./src'],
    filter: (path) => /\.(ts|tsx)$/.test(path) && !/\.d\.ts$/.test(path)
  },
  cleanCache: true
})

let files = 0
let scripts = 0
for (const name of readdirSync(dir).filter((f) => f.startsWith('coverage-') && f.endsWith('.json'))) {
  const data = JSON.parse(readFileSync(join(dir, name), 'utf8'))
  const entries = []
  for (const entry of data.result ?? []) {
    if (!ours(entry.url)) continue
    const file = fileURLToPath(entry.url)
    if (!existsSync(file)) continue
    const mapFile = `${file}.map`
    entries.push({
      ...entry,
      source: readFileSync(file, 'utf8'),
      ...(existsSync(mapFile) ? { sourceMap: JSON.parse(readFileSync(mapFile, 'utf8')) } : {})
    })
  }
  if (!entries.length) continue
  files += 1
  scripts += entries.length
  await report.add(entries)
}
console.log(`${files} coverage files, ${scripts} scripts of the app's own`)
await report.generate()

/**
 * The app's texts, for translating.
 *
 *   npm run locales            what each language is missing, has extra or has wrong
 *   npm run locales -- list    writes .cache/locales/en.json: every text, and where it is said
 *
 * A text is the English given to tr, trx, trn or rich (src/shared/i18n.ts).
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import ts from 'typescript'

const files = (dir) =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? files(`${dir}/${e.name}`) : /\.tsx?$/.test(e.name) && !e.name.endsWith('.d.ts') ? [`${dir}/${e.name}`] : []
  )

/** key → { one?, at: [places] }, and what is not as it should be. */
export const texts = (root = 'src') => {
  const found = {}
  const problems = []
  // Read once as its module loads, a text stays in the language the app opened in.
  const kept = []
  for (const file of files(root)) {
    const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true, file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS)
    const visit = (node, later) => {
      if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && /^(tr|trx|trn|rich)$/.test(node.expression.text) && file !== `${root}/shared/i18n.ts` && file !== `${root}/renderer/src/lib/rich.tsx`) {
        const fn = node.expression.text
        const at = `${file}:${source.getLineAndCharacterOfPosition(node.getStart()).line + 1}`
        const words = node.arguments.slice(0, fn === 'trn' ? 3 : fn === 'trx' ? 2 : 1).filter((a, i) => !(fn === 'trn' && i === 0))
        // A text picked from a table is said where the table is made: \`tr(x)\` alone is fine there only.
        if (!words.every(ts.isStringLiteralLike)) problems.push(`${at} is not plain text: ${node.getText().slice(0, 90)}`)
        else {
          const [a, b] = words.map((w) => w.text)
          const key = fn === 'trx' ? `${b}##${a}` : fn === 'trn' ? b : a
          const entry = (found[key] ??= { at: [] })
          if (fn === 'trn') entry.one = a
          entry.at.push(at)
        }
        if (!later) kept.push(at)
      }
      const inside = later || (ts.isFunctionLike(node) && !ts.isTypeNode(node))
      ts.forEachChild(node, (child) => visit(child, inside))
    }
    visit(source, false)
  }
  return { found, problems, kept }
}

const slots = (text) => (text.match(/\{\w+\}/g) ?? []).sort().join()

/** What is wrong with a language's file. */
export const check = (code, entries, found) => {
  const rules = new Intl.PluralRules(code).resolvedOptions().pluralCategories
  const wrong = []
  const missing = Object.keys(found).filter((k) => !(k in entries))
  for (const [key, entry] of Object.entries(entries)) {
    if (!found[key]) continue
    const english = key.split('##')[0]
    if (found[key].one !== undefined) {
      if (typeof entry !== 'object') wrong.push(`${key}: needs a form for each plural (${rules.join(', ')})`)
      else for (const rule of rules) if (!entry[rule] && rule !== 'many') wrong.push(`${key}: no "${rule}" form`)
    } else if (typeof entry !== 'string') wrong.push(`${key}: is not text`)
    for (const text of typeof entry === 'string' ? [entry] : Object.values(entry)) {
      if (!text.trim()) wrong.push(`${key}: is empty`)
      const has = slots(text)
      if (has !== slots(english) && !(typeof entry === 'object' && [has, `${has},{n}`, `{n},${has}`, '{n}'].includes(slots(english)))) wrong.push(`${key}: has ${has || 'no values'}, not ${slots(english)}`)
    }
  }
  return { missing, extra: Object.keys(entries).filter((k) => !found[k]), wrong }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const { found, problems, kept } = texts()
  if (process.argv[2] === 'list') {
    mkdirSync('.cache/locales', { recursive: true })
    writeFileSync('.cache/locales/en.json', JSON.stringify(found, null, 1))
  }
  console.log(`${Object.keys(found).length} texts`)
  for (const p of problems) console.log(p)
  for (const at of kept) console.log(`${at} is read as the module loads: use a getter or a function`)
  if (existsSync('resources/locales'))
    for (const f of readdirSync('resources/locales')) {
      const { missing, extra, wrong } = check(f.slice(0, -5), JSON.parse(readFileSync(`resources/locales/${f}`, 'utf8')), found)
      console.log(`${f}: ${missing.length} missing, ${extra.length} no longer used, ${wrong.length} wrong`)
      for (const w of wrong.slice(0, 20)) console.log(`  ${w}`)
    }
}

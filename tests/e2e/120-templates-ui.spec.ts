/**
 * Settings → Text import templates, driven like an operator.
 *
 * Nothing drove either the list or the editor, so every control on them was a
 * promise nobody had checked. Each test here uses a control the way a hand
 * would and then reads what it did: the saved template in the store, the
 * file an export wrote, the slides a preview produced, the toast.
 */
import { expect, test, type Locator, type Page } from '@playwright/test'
import { existsSync, readFileSync, rmSync } from 'node:fs'
import { strFromU8, unzipSync } from 'fflate'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { NO_AI_KEYS, invoke, launch, storeState, type Harness } from './helpers'
import { allSaved, refuseSaves } from './saving'
import type { TextTemplate } from '../../src/shared/types'

let h: Harness
let page: Page

test.beforeAll(async () => {
  h = await launch({ env: { ...NO_AI_KEYS, OPENAI_API_KEY: 'spec120-not-a-real-key' } })
  page = h.page
})
test.afterAll(async () => {
  await h?.close()
})

const EXPORT_FILE = join(tmpdir(), 'autosermon-e2e-out', 'template.astpl')

/** Everything inside an exported file, as text: an export is a zip of JSON. */
const exportedText = (): string =>
  Object.values(unzipSync(new Uint8Array(readFileSync(EXPORT_FILE))))
    .map((bytes) => strFromU8(bytes))
    .join(' ')

const templates = (): Promise<TextTemplate[]> => storeState<TextTemplate[]>(page, 'templates')
const byName = async (name: string): Promise<TextTemplate | undefined> => (await templates()).find((t) => t.name === name)

const openList = async (): Promise<void> => {
  await page.evaluate(() =>
    (window as unknown as { __STORE__: { getState: () => { setSettingsPage: (p: string) => void } } }).__STORE__
      .getState()
      .setSettingsPage('templates')
  )
  await expect(page.getByRole('heading', { name: 'Text import templates' })).toBeVisible()
}

/** Back on the list. The editor saves what it has on the way out. */
const backToList = async (): Promise<void> => {
  const back = page.getByRole('button', { name: '← Back' })
  if (await back.isVisible().catch(() => false)) {
    await back.click()
  } else if (!(await page.getByRole('heading', { name: 'Text import templates' }).isVisible().catch(() => false))) {
    await openList()
  }
  await expect(page.getByRole('heading', { name: 'Text import templates' })).toBeVisible()
}

const row = (name: string): Locator =>
  page.locator('[title="Right-click for options"]').filter({ has: page.getByText(name, { exact: true }) })

/** Opens the editor on a template saved under `name`, made from the shipped first one. */
async function openEditorOn(name: string, patch: Partial<TextTemplate> = {}): Promise<TextTemplate> {
  const base = (await templates())[0]
  const saved = await page.evaluate(
    async ([tpl]) => {
      const store = (window as unknown as { __STORE__: { getState: () => { saveTemplate: (t: unknown) => Promise<unknown> } } }).__STORE__
      await store.getState().saveTemplate(tpl)
      return tpl
    },
    [{ ...base, id: `120-${name}`, name, layouts: [1], ...patch }] as const
  )
  await backToList()
  await row(name).getByRole('button', { name: 'Edit', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Edit template' })).toBeVisible()
  return saved as TextTemplate
}

/** The newest toast that says this: an earlier one may still be fading. */
const toast = (text: string | RegExp): Locator => page.locator('[role="status"]', { hasText: text }).last()

/** Back to the list, which saves whatever has not been saved yet. */
const saveEditor = async (): Promise<void> => {
  await page.getByRole('button', { name: '← Back' }).click()
  await expect(page.getByRole('heading', { name: 'Text import templates' })).toBeVisible()
}

test.describe.configure({ mode: 'serial' })

/* ------------------------------------------------------------------ list */

test('+ Add template makes a template and opens it', async () => {
  await openList()
  const before = (await templates()).length
  await page.getByRole('button', { name: '+ Add template' }).first().click()
  await expect(page.getByRole('heading', { name: 'Edit template' })).toBeVisible()
  expect((await templates()).length, 'no template was made').toBe(before + 1)
  expect(await byName('New template')).toBeTruthy()
  await page.getByRole('button', { name: '← Back' }).click()
  await expect(page.getByRole('heading', { name: 'Text import templates' })).toBeVisible()
  // Nothing was changed, so Back did not ask.
  await expect(page.getByRole('button', { name: 'Discard' })).toHaveCount(0)
})

test('Edit opens the editor on that template', async () => {
  await openEditorOn('Row edit')
  await expect(page.getByLabel('Name', { exact: true })).toHaveValue('Row edit')
  await backToList()
})

test('each row names its processing mode', async () => {
  await openEditorOn('Mode label', { processing: 'regex' })
  await backToList()
  await expect(row('Mode label')).toContainText('Regex')
})

test('the right-click menu edits, duplicates, exports and deletes', async () => {
  await openEditorOn('Menu target')
  await backToList()

  // Edit template
  await row('Menu target').click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Edit template' }).click()
  await expect(page.getByLabel('Name', { exact: true })).toHaveValue('Menu target')
  await backToList()

  // Duplicate
  const before = (await templates()).length
  await row('Menu target').click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Duplicate' }).click()
  await expect(row('Menu target copy')).toBeVisible()
  expect((await templates()).length).toBe(before + 1)
  const copy = await byName('Menu target copy')
  const original = await byName('Menu target')
  expect(copy!.id, 'the copy shares the original id').not.toBe(original!.id)
  expect(copy!.processing).toBe(original!.processing)

  // Export
  rmSync(EXPORT_FILE, { force: true })
  await row('Menu target').click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Export' }).click()
  await expect(toast(/Exported template\.astpl/)).toBeVisible()
  // One export, one toast: the page used to add its own beside main's.
  await expect(page.getByRole('status').filter({ hasText: /^Exported/ })).toHaveCount(1)
  expect(existsSync(EXPORT_FILE), 'no file was written').toBe(true)
  await expect.poll(() => existsSync(EXPORT_FILE), { message: "no file was written" }).toBe(true)
  const written = exportedText()
  expect(written).toContain('Menu target')

  // Delete
  await row('Menu target copy').click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Delete' }).click()
  await expect(page.getByRole('dialog', { name: /Delete/ })).toBeVisible()
  await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click()
  await expect(row('Menu target copy')).toHaveCount(0)
  expect(await byName('Menu target copy')).toBeUndefined()
})

test('the × button asks first, and Cancel keeps the template', async () => {
  await openEditorOn('Cross delete')
  await backToList()
  await page.getByRole('button', { name: 'Delete Cross delete' }).click()
  const dialog = page.getByRole('dialog', { name: /Delete/ })
  await expect(dialog).toBeVisible()
  await dialog.getByRole('button', { name: 'Cancel' }).click()
  await expect(dialog).toHaveCount(0)
  expect(await byName('Cross delete'), 'Cancel deleted it').toBeTruthy()

  await page.getByRole('button', { name: 'Delete Cross delete' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click()
  await expect(row('Cross delete')).toHaveCount(0)
  expect(await byName('Cross delete')).toBeUndefined()
})

test('Export selected needs a tick and exports only the ticked templates', async () => {
  await openEditorOn('Pick me')
  await backToList()
  const exportSelected = page.getByRole('button', { name: 'Export selected' })
  await expect(exportSelected).toBeDisabled()

  await page.getByLabel('Select Pick me').check()
  await expect(exportSelected).toBeEnabled()
  rmSync(EXPORT_FILE, { force: true })
  await exportSelected.click()
  await expect(toast(/Exported template\.astpl/).last()).toBeVisible()
  await expect.poll(() => existsSync(EXPORT_FILE), { message: "no file was written" }).toBe(true)
  const written = exportedText()
  expect(written).toContain('Pick me')
  expect(written, 'an unticked template was exported').not.toContain('Menu target')

  await page.getByLabel('Select Pick me').uncheck()
  await expect(exportSelected).toBeDisabled()
})

test('Export all writes every template', async () => {
  const all = await templates()
  rmSync(EXPORT_FILE, { force: true })
  await page.getByRole('button', { name: 'Export all' }).click()
  await expect(toast(/Exported template\.astpl/).last()).toBeVisible()
  await expect.poll(() => existsSync(EXPORT_FILE), { message: "no file was written" }).toBe(true)
  const written = exportedText()
  for (const t of all) expect(written, `${t.name} missing from the export`).toContain(t.name)
})

test('Import brings an exported template back, and a closed picker says nothing', async () => {
  // Closed picker: no file chosen, no error.
  await h.app.evaluate(() => {
    delete process.env.AUTOSERMON_E2E_OPEN_PATHS
  })
  await page.getByRole('button', { name: 'Import', exact: true }).click()
  await page.waitForTimeout(400)
  await expect(page.locator('[role="status"]', { hasText: /Cancelled/ })).toHaveCount(0)

  // Export one, delete it, import the file.
  await page.getByLabel('Select Pick me').check()
  rmSync(EXPORT_FILE, { force: true })
  await page.getByRole('button', { name: 'Export selected' }).click()
  await expect(toast(/Exported template\.astpl/).last()).toBeVisible()
  await page.getByLabel('Select Pick me').uncheck()

  await page.getByRole('button', { name: 'Delete Pick me' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click()
  expect(await byName('Pick me')).toBeUndefined()

  await h.app.evaluate((_, file) => {
    process.env.AUTOSERMON_E2E_OPEN_PATHS = JSON.stringify([file])
  }, EXPORT_FILE)
  await page.getByRole('button', { name: 'Import', exact: true }).click()
  await expect(toast(/Imported 1 template\./)).toBeVisible()
  await expect(row('Pick me')).toBeVisible()
  expect(await byName('Pick me')).toBeTruthy()
  await h.app.evaluate(() => {
    delete process.env.AUTOSERMON_E2E_OPEN_PATHS
  })
})

/* ---------------------------------------------------------------- editor */

test('Name shows in the header and is saved as it is typed, and an empty one is Untitled template', async () => {
  await openEditorOn('Name box')
  await page.getByLabel('Name', { exact: true }).fill('Renamed by hand')
  await expect(page.getByText('· Renamed by hand')).toBeVisible()
  // In the library with the editor still open, and no button for it.
  await expect.poll(() => byName('Renamed by hand'), 'the new name was not saved').toBeTruthy()
  expect(await byName('Name box')).toBeUndefined()
  await expect(allSaved(page)).toBeVisible()
  await expect(page.getByRole('button', { name: 'Save template' })).toHaveCount(0)
  await saveEditor()

  await row('Renamed by hand').getByRole('button', { name: 'Edit', exact: true }).click()
  await page.getByLabel('Name', { exact: true }).fill('   ')
  await saveEditor()
  expect(await byName('Untitled template')).toBeTruthy()
})

test('Back saves what was just typed, and asks nothing', async () => {
  await openEditorOn('Back test')
  await page.getByLabel('Name', { exact: true }).fill('Typed and left')
  await page.getByRole('button', { name: '← Back' }).click()
  await expect(page.getByRole('heading', { name: 'Text import templates' })).toBeVisible()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  expect(await byName('Typed and left'), 'Back lost the edit').toBeTruthy()
  expect(await byName('Back test')).toBeUndefined()
})

test('Back asks before dropping edits that could not be saved; Cancel stays, Discard leaves them unsaved', async () => {
  await openEditorOn('Discard test')
  await refuseSaves(h, true, ['library:saveTemplate'])
  await page.getByLabel('Name', { exact: true }).fill('Changed my mind')
  await expect(page.getByText('Unsaved changes', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: '← Back' }).click()
  const dialog = page.getByRole('dialog', { name: 'Discard changes?' })
  await expect(dialog).toContainText('The changes could not be saved.')
  await dialog.getByRole('button', { name: 'Cancel' }).click()
  await expect(page.getByLabel('Name', { exact: true })).toHaveValue('Changed my mind')

  await page.getByRole('button', { name: '← Back' }).click()
  await dialog.getByRole('button', { name: 'Discard' }).click()
  await expect(page.getByRole('heading', { name: 'Text import templates' })).toBeVisible()
  await refuseSaves(h, false)
  expect(await byName('Discard test'), 'discarding lost the saved template').toBeTruthy()
  expect(await byName('Changed my mind'), 'discarded edits were saved').toBeUndefined()
})

test('Run preview splits the sample by the draft, and makes nothing in the library', async () => {
  await openEditorOn('Preview draft', { processing: 'simple', simpleSplit: 'paragraph' })
  const items = async (): Promise<number> => (await storeState<unknown[]>(page, 'items')).length
  const before = await items()
  await page.getByLabel('Sample text').fill('One\n\nTwo\n\nThree')
  await page.getByRole('button', { name: 'Run preview' }).click()
  await expect(page.getByText('3 slides', { exact: true })).toBeVisible()

  expect(await items(), 'running the preview made a presentation').toBe(before)
  await saveEditor()
})

test('the icon library searches, filters by category, picks, and cancels', async () => {
  const t = await openEditorOn('Icon test')
  expect(t.glyph).toBeUndefined()
  await page.getByTitle('Choose icon').click()
  const library = page.getByRole('dialog', { name: 'Select an icon' })
  await expect(library).toBeVisible()
  const cells = library.locator('button[aria-label]')

  const all = await library.getByRole('button', { name: /^(Document|Cross|Music|Star)$/ }).count()
  expect(all).toBe(4)

  await library.getByPlaceholder('Search icons').fill('cross')
  await expect(library.getByRole('button', { name: 'Cross', exact: true })).toBeVisible()
  await expect(library.getByRole('button', { name: 'Star', exact: true })).toHaveCount(0)
  await library.getByPlaceholder('Search icons').fill('zzzz')
  await expect(library.getByText(/No icons match/)).toBeVisible()
  await library.getByPlaceholder('Search icons').fill('')

  await library.getByRole('button', { name: 'Worship', exact: true }).click()
  await expect(library.getByRole('button', { name: 'Cross', exact: true })).toBeVisible()
  await expect(library.getByRole('button', { name: 'Star', exact: true })).toHaveCount(0)
  await library.getByRole('button', { name: 'All', exact: true }).click()
  expect(await cells.count()).toBeGreaterThan(20)

  // Cancel changes nothing.
  await library.getByRole('button', { name: 'Cancel' }).click()
  await expect(library).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Clear icon' })).toHaveCount(0)

  // Esc closes it too, and picking sets the glyph.
  await page.getByTitle('Choose icon').click()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog', { name: 'Select an icon' })).toHaveCount(0)
  await page.getByTitle('Choose icon').click()
  await page.getByRole('dialog', { name: 'Select an icon' }).getByRole('button', { name: 'Cross', exact: true }).click()
  await expect(page.getByRole('dialog', { name: 'Select an icon' })).toHaveCount(0)
  await expect(page.getByTitle('Choose icon')).toHaveText('✝')
  await saveEditor()
  expect((await byName('Icon test'))!.glyph).toBe('✝')

  // Clear icon falls back to the initials.
  await row('Icon test').getByRole('button', { name: 'Edit', exact: true }).click()
  await page.getByRole('button', { name: 'Clear icon' }).click()
  await expect(page.getByRole('button', { name: 'Clear icon' })).toHaveCount(0)
  await saveEditor()
  expect((await byName('Icon test'))!.glyph).toBeUndefined()
})

test('Initials and colour save, by hex field and by picker', async () => {
  await openEditorOn('Look test', { glyph: undefined })
  await page.getByLabel('Initials').fill('Zq')
  await page.getByTitle('Hex color').fill('#123456')
  await expect(page.getByLabel('Template color')).toHaveValue('#123456')
  await saveEditor()
  let t = (await byName('Look test'))!
  expect(t.initials).toBe('Zq')
  expect(t.color).toBe('#123456')

  await row('Look test').getByRole('button', { name: 'Edit', exact: true }).click()
  await page.getByLabel('Template color').fill('#abcdef')
  await expect(page.getByTitle('Hex color')).toHaveValue('#abcdef')
  await saveEditor()
  t = (await byName('Look test'))!
  expect(t.color).toBe('#abcdef')
  // The list tile shows the new look.
  await expect(row('Look test').locator('span[aria-hidden]')).toHaveText('Zq')
})

test('the Processing radios choose the mode and show only that mode’s fields', async () => {
  await openEditorOn('Mode test', { processing: 'simple' })
  const radio = (name: string): Locator => page.getByRole('radio', { name })
  const splitSelect = page.locator('label', { hasText: 'Simple split' }).locator('select')
  const pattern = page.locator('label', { hasText: 'Split pattern' }).locator('input')
  const transform = page.locator('label', { hasText: 'Transform function' }).locator('textarea')
  const prompt = page.locator('label', { hasText: 'AI prompt' }).locator('textarea')

  await expect(radio('Simple')).toHaveAttribute('aria-checked', 'true')
  await expect(splitSelect).toBeVisible()
  await expect(pattern).toHaveCount(0)

  await radio('Regex').click()
  await expect(radio('Regex')).toHaveAttribute('aria-checked', 'true')
  await expect(pattern).toBeVisible()
  await expect(splitSelect).toHaveCount(0)

  await radio('JavaScript').click()
  await expect(transform).toBeVisible()
  await expect(pattern).toHaveCount(0)

  await radio('AI').click()
  await expect(prompt).toBeVisible()
  await expect(page.locator('label', { hasText: 'AI provider' }).locator('select')).toBeVisible()
  await expect(transform).toHaveCount(0)

  await radio('Regex').click()
  await saveEditor()
  expect((await byName('Mode test'))!.processing).toBe('regex')
})

test('Simple split and Lines per slide decide how the sample splits', async () => {
  await openEditorOn('Simple split', { processing: 'simple', simpleSplit: 'paragraph' })
  const splitSelect = page.locator('label', { hasText: 'Simple split' }).locator('select')
  const sample = page.getByLabel('Sample text')
  const preview = page.getByRole('button', { name: 'Run preview' })
  await sample.fill('a\nb\nc\nd\ne\n\nf')

  await preview.click()
  await expect(page.getByText('2 slides', { exact: true })).toBeVisible()

  await splitSelect.selectOption('line')
  await preview.click()
  await expect(page.getByText('6 slides', { exact: true })).toBeVisible()

  await sample.fill('One. Two. Three.')
  await splitSelect.selectOption('sentence')
  await preview.click()
  await expect(page.getByText('3 slides', { exact: true })).toBeVisible()

  await sample.fill('1\n2\n3\n4\n5')
  await splitSelect.selectOption('everyN')
  const lines = page.getByTitle('Lines per slide')
  await expect(lines).toBeVisible()
  await lines.fill('2')
  await preview.click()
  await expect(page.getByText('3 slides', { exact: true })).toBeVisible()
  await lines.fill('3')
  await preview.click()
  await expect(page.getByText('2 slides', { exact: true })).toBeVisible()

  // The field stays between 1 and 50.
  await lines.fill('500')
  await expect(lines).toHaveValue('50')
  await lines.fill('0')
  await expect(lines).toHaveValue('1')

  await lines.fill('2')
  await saveEditor()
  const t = (await byName('Simple split'))!
  expect(t.simpleSplit).toBe('everyN')
  expect(t.everyN).toBe(2)
})

test('Split pattern splits the sample, and a bad one is not saved', async () => {
  await openEditorOn('Regex editor', { processing: 'regex', regex: '^---$' })
  const pattern = page.locator('label', { hasText: 'Split pattern' }).locator('input')
  await page.getByLabel('Sample text').fill('alpha\n---\nbeta\n---\ngamma')
  await page.getByRole('button', { name: 'Run preview' }).click()
  await expect(page.getByText('3 slides', { exact: true })).toBeVisible()
  await expect(page.getByText('A new slide starts at each match')).toBeVisible()

  await pattern.fill('(unclosed')
  await expect(page.locator('label', { hasText: 'Split pattern' }).getByText(/Invalid regular expression|Unterminated group/)).toBeVisible()
  // It waits until the pattern can be read, and Back asks rather than drop it.
  await expect(page.getByText('Unsaved changes', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: '← Back' }).click()
  const ask = page.getByRole('dialog', { name: 'Discard changes?' })
  await expect(ask).toContainText('The split pattern is not valid, so the changes cannot be saved.')
  await ask.getByRole('button', { name: 'Cancel' }).click()
  await expect(page.getByRole('heading', { name: 'Edit template' })).toBeVisible()
  expect((await byName('Regex editor'))!.regex, 'a broken pattern was saved').toBe('^---$')

  await pattern.fill('^===$')
  await saveEditor()
  expect((await byName('Regex editor'))!.regex).toBe('^===$')
})

test('Transform function runs in the preview and is saved', async () => {
  await openEditorOn('Script editor', { processing: 'javascript', javascript: '(text) => text.split("|")' })
  const transform = page.locator('label', { hasText: 'Transform function' }).locator('textarea')
  await page.getByLabel('Sample text').fill('a|b|c|d')
  await page.getByRole('button', { name: 'Run preview' }).click()
  await expect(page.getByText('4 slides', { exact: true })).toBeVisible()

  await transform.fill('(text) => text.split("|").slice(0, 2)')
  await page.getByRole('button', { name: 'Run preview' }).click()
  await expect(page.getByText('2 slides', { exact: true })).toBeVisible()

  // A script that fails is said so, and the sample still splits.
  await transform.fill('(text) => { throw new Error("nope") }')
  await page.getByLabel('Sample text').fill('one\n\ntwo')
  await page.getByRole('button', { name: 'Run preview' }).click()
  // The textarea's own text also contains "nope", so the error is matched by
  // its class rather than a loose text search that would hit both.
  await expect(page.locator('[class*="fieldError"]', { hasText: 'nope' })).toBeVisible()
  await expect(page.getByText('2 slides', { exact: true })).toBeVisible()

  await transform.fill('(text) => [text]')
  await saveEditor()
  expect((await byName('Script editor'))!.javascript).toBe('(text) => [text]')
})

test('AI prompt is saved', async () => {
  await openEditorOn('Prompt editor', { processing: 'ai', aiPrompt: 'first prompt' })
  const prompt = page.locator('label', { hasText: 'AI prompt' }).locator('textarea')
  await expect(prompt).toHaveValue('first prompt')
  await prompt.fill('Make one slide per sentence')
  await saveEditor()
  expect((await byName('Prompt editor'))!.aiPrompt).toBe('Make one slide per sentence')
})

test('Available layouts toggle, warn when none is left, and are saved', async () => {
  await openEditorOn('Layout editor', { layouts: [1, 2] })
  const pill = (name: string): Locator => page.getByRole('button', { name, exact: true })
  await expect(pill('One')).toHaveAttribute('aria-pressed', 'true')
  await expect(pill('Two')).toHaveAttribute('aria-pressed', 'true')
  await expect(pill('Three')).toHaveAttribute('aria-pressed', 'false')

  await pill('Three').click()
  await expect(pill('Three')).toHaveAttribute('aria-pressed', 'true')
  await pill('One').click()
  await pill('Two').click()
  await pill('Three').click()
  await expect(page.getByText('Pick at least one layout')).toBeVisible()

  await pill('Four').click()
  await pill('Six').click()
  await expect(page.getByText('Pick at least one layout')).toHaveCount(0)
  await saveEditor()
  expect((await byName('Layout editor'))!.layouts).toEqual([4, 6])
})

test('the layouts a template allows decide the boxes in its preview', async () => {
  await openEditorOn('Layout preview', { processing: 'simple', simpleSplit: 'paragraph', layouts: [1] })
  await page.getByLabel('Sample text').fill('one\ntwo\nthree\nfour')
  await page.getByRole('button', { name: 'Run preview' }).click()
  await expect(page.getByText('1 slide', { exact: true })).toBeVisible()
  const boxes = page.locator('[class*="previewSlide"]').first().getByText(/^(one|two|three|four)/)
  const oneBox = await boxes.count()

  await page.getByRole('button', { name: 'Two', exact: true }).click()
  await page.getByRole('button', { name: 'Run preview' }).click()
  await expect(page.getByText('1 slide', { exact: true })).toBeVisible()
  const twoBoxes = await page.locator('[class*="previewSlide"]').first().getByText(/^(one|two|three|four)/).count()
  expect(twoBoxes, 'the second layout changed nothing in the preview').toBeGreaterThan(oneBox)
})

test('AI provider and model: a provider change clears the model, and Retry loads the list', async () => {
  // A provider that cannot be reached at first, then lists two models.
  let listed: string[] | null = null
  let asked = 0
  const provider = createServer((req, res) => {
    if ((req.url ?? '').endsWith('/models')) {
      asked++
      if (listed === null) {
        res.writeHead(500, { 'content-type': 'application/json' })
        res.end('{"error":"down"}')
        return
      }
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ data: listed.map((id) => ({ id })) }))
      return
    }
    res.writeHead(404)
    res.end()
  })
  await new Promise<void>((resolve) => provider.listen(20131, '127.0.0.1', resolve))
  try {
    await invoke(page, 'settings:patch', {
      ai: { defaultProvider: 'openai', providers: { openai: { baseUrl: 'http://127.0.0.1:20131/v1' } } }
    })
    await page.evaluate(() =>
      (window as unknown as { __STORE__: { getState: () => { refreshProviders: () => Promise<void> } } }).__STORE__
        .getState()
        .refreshProviders()
    )

    await openEditorOn('AI settings', { processing: 'ai', aiProvider: 'openai', aiModel: 'stale-model' })
    const providerSelect = page.locator('label', { hasText: 'AI provider' }).locator('select')
    const modelSelect = page.locator('label', { hasText: 'AI model' }).locator('select')

    // AutoSermon Cloud is never pinned from here.
    const providerOptions = await providerSelect.locator('option').allTextContents()
    expect(providerOptions).toContain('Default provider')
    expect(providerOptions).not.toContain('AutoSermon Cloud')

    await expect(page.getByText('Could not load OpenAI models.')).toBeVisible()
    await expect(modelSelect).toBeDisabled()

    // Retry asks the provider again and fills the list.
    listed = ['m-one', 'm-two']
    const before = asked
    await page.getByRole('button', { name: /Retry/ }).click()
    await expect(modelSelect).toBeEnabled()
    expect(asked, 'Retry did not ask the provider').toBeGreaterThan(before)
    expect(await modelSelect.locator('option').allTextContents()).toEqual(['Provider default', 'm-one', 'm-two'])
    await modelSelect.selectOption('m-two')
    await saveEditor()
    let t = (await byName('AI settings'))!
    expect(t.aiProvider).toBe('openai')
    expect(t.aiModel).toBe('m-two')

    // Changing the provider drops a model that belonged to the old one.
    await row('AI settings').getByRole('button', { name: 'Edit', exact: true }).click()
    await providerSelect.selectOption('groq')
    await expect(providerSelect).toHaveValue('groq')
    await expect(modelSelect).toHaveValue('')
    await expect(page.getByText('This template needs an AI provider')).toBeVisible()

    // Default provider follows the operator's choice.
    await providerSelect.selectOption('')
    await saveEditor()
    t = (await byName('AI settings'))!
    expect(t.aiProvider).toBe('')
    expect(t.aiModel).toBe('')
  } finally {
    await new Promise<void>((resolve) => provider.close(() => resolve()))
  }
})

test('Scripture: auto-load, default translation and verse numbers are saved and used by the preview', async () => {
  await openEditorOn('Scripture options', {
    processing: 'simple',
    simpleSplit: 'paragraph',
    scripture: { autoLoad: false, translation: 'KJV', verseNumbers: 'superscript' }
  })
  const section = page.getByRole('button', { name: /Scripture/ })
  await expect(section).toHaveAttribute('aria-expanded', 'false')
  await section.click()
  await expect(section).toHaveAttribute('aria-expanded', 'true')

  const autoLoad = page.getByTitle('Insert verse text for detected references')
  const translation = page.locator('div', { hasText: /^Default translation/ }).locator('select').last()
  await page.getByLabel('Sample text').fill('John 3:16')

  // Off: the reference stays as typed.
  await page.getByRole('button', { name: 'Run preview' }).click()
  await expect(page.getByText('1 slide', { exact: true })).toBeVisible()
  await expect(page.getByText('For God so loved the world')).toHaveCount(0)

  // On: the passage is loaded.
  await autoLoad.click()
  await page.getByRole('button', { name: 'Run preview' }).click()
  await expect(page.getByText(/For God so loved the world/).first()).toBeVisible()

  // Verse numbers: hidden drops them.
  await page.getByRole('tab', { name: 'Hidden' }).click()
  await expect(page.getByRole('tab', { name: 'Hidden' })).toHaveAttribute('aria-selected', 'true')
  await page.getByRole('button', { name: 'Run preview' }).click()
  await expect(page.getByText(/^[¹²³⁴⁵⁶⁷⁸⁹⁰]+For God/)).toHaveCount(0)
  await page.getByRole('tab', { name: 'Inline' }).click()
  await expect(page.getByRole('tab', { name: 'Inline' })).toHaveAttribute('aria-selected', 'true')

  // Translation: the installed ones are offered.
  const options = await translation.locator('option').count()
  expect(options).toBeGreaterThan(0)
  const first = await translation.locator('option').first().getAttribute('value')
  await translation.selectOption(first!)

  await saveEditor()
  const t = (await byName('Scripture options'))!
  expect(t.scripture.autoLoad).toBe(true)
  expect(t.scripture.verseNumbers).toBe('inline')
  expect(t.scripture.translation).toBe(first)
})

test('Run preview says so when a sample makes no slides', async () => {
  await openEditorOn('Empty preview')
  await expect(page.getByText('Run a preview to see the slides')).toBeVisible()
  await page.getByLabel('Sample text').fill('   ')
  await page.getByRole('button', { name: 'Run preview' }).click()
  await expect(page.getByText('No slides from this sample')).toBeVisible()
  await backToList()
})


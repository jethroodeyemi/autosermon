/**
 * Text-import templates, driven rather than read.
 *
 * A template is a promise about how pasted text becomes slides. Every field
 * the editor offers has to be honoured by the importer, or it is a setting
 * that costs the operator time and changes nothing.
 */
import { expect, test } from '@playwright/test'
import { invoke, launch, type Harness } from './helpers'
import type { Slide, TextTemplate } from '../../src/shared/types'

let h: Harness

test.beforeAll(async () => {
  h = await launch()
})
test.afterAll(async () => {
  await h?.close()
})

const templates = async (): Promise<TextTemplate[]> =>
  (await invoke<{ templates: TextTemplate[] }>(h.page, 'library:snapshot')).templates

const importWith = async (text: string, id: string | null): Promise<Slide[]> =>
  (await invoke<{ slides: Slide[] }>(h.page, 'doc:importText', text, id)).slides

const textOf = (slide: Slide): string =>
  slide.layers
    .filter((l) => l.kind === 'text')
    .map((l) => (l.kind === 'text' ? l.text : ''))
    .join('\n')
    .trim()

/** Saves a template built on a shipped one, so every field is present. */
async function withTemplate(patch: Partial<TextTemplate>): Promise<TextTemplate> {
  const base = (await templates())[0]
  expect(base, 'no templates shipped at all').toBeTruthy()
  const next = { ...base, ...patch, id: patch.id ?? `58-${Date.now()}` }
  return invoke<TextTemplate>(h.page, 'library:saveTemplate', next)
}

test('the shipped templates are there and each names its processing mode', async () => {
  const list = await templates()
  expect(list.length, 'a fresh install ships no templates').toBeGreaterThan(0)
  for (const t of list) {
    expect(['simple', 'regex', 'javascript', 'ai'], `${t.name} has an unknown mode`).toContain(t.processing)
  }
})

test('"blank line" splitting makes one slide per paragraph', async () => {
  const t = await withTemplate({ processing: 'simple', simpleSplit: 'blank' })
  const slides = await importWith('First para\nstill first\n\nSecond para\n\nThird', t.id)
  expect(slides.length, 'blank lines did not separate the slides').toBe(3)
  expect(textOf(slides[0])).toContain('First para')
  expect(textOf(slides[1])).toContain('Second para')
  await invoke(h.page, 'library:deleteTemplate', t.id).catch(() => undefined)
})

test('"every N lines" honours the number the operator set', async () => {
  const t = await withTemplate({ processing: 'simple', simpleSplit: 'everyN', everyN: 2 })
  const slides = await importWith('one\ntwo\nthree\nfour\nfive', t.id)
  expect(slides.length, 'two lines per slide over five lines is three slides').toBe(3)
  expect(textOf(slides[0]).split('\n').length).toBe(2)
  await invoke(h.page, 'library:deleteTemplate', t.id).catch(() => undefined)
})

test('a regex template splits on the pattern it was given', async () => {
  const t = await withTemplate({ processing: 'regex', regex: '^---$' })
  const slides = await importWith('alpha\n---\nbeta\n---\ngamma', t.id)
  expect(slides.length, 'the separator was ignored').toBe(3)
  expect(textOf(slides[1])).toContain('beta')
  await invoke(h.page, 'library:deleteTemplate', t.id).catch(() => undefined)
})

test('an unknown template id falls back to a plain split instead of failing', async () => {
  const slides = await importWith('one\n\ntwo', '58-not-a-template')
  expect(slides.length, 'an unknown template should still produce slides').toBeGreaterThan(0)
})

test('"use my default provider" survives being saved', async () => {
  /*
   * '' is the sentinel the shipped templates use and the first option the
   * editor offers. The coercer rewrote it to 'cloud' on every save and on
   * every load, so the option could not be chosen and the shipped templates
   * lost it on second launch.
   */
  const t = await withTemplate({ processing: 'ai', aiProvider: '' })
  expect(t.aiProvider, 'the sentinel was rewritten on save').toBe('')

  const readBack = (await templates()).find((x) => x.id === t.id)
  expect(readBack?.aiProvider, 'the sentinel was rewritten on load').toBe('')
  await invoke(h.page, 'library:deleteTemplate', t.id).catch(() => undefined)
})

test('exporting several templates writes several, not just the first', async () => {
  /*
   * Templates the operator made, not the shipped ones: re-importing a
   * built-in is deliberately skipped so it cannot be duplicated, which would
   * make this measure nothing.
   */
  const mine = [
    await withTemplate({ id: '58-exp-a', name: '58 Export A' }),
    await withTemplate({ id: '58-exp-b', name: '58 Export B' }),
    await withTemplate({ id: '58-exp-c', name: '58 Export C' })
  ]
  const ids = mine.map((t) => t.id)

  const saved = await invoke<{ canceled: boolean; path?: string | null }>(
    h.page,
    'doc:export',
    'template',
    ids
  )
  test.skip(saved.canceled || !saved.path, 'the export dialog was cancelled')

  /*
   * Removed before importing, because the importer deliberately skips an id
   * the library already has — re-importing a template must not duplicate it.
   * Deleting first is what makes this a real round trip.
   */
  for (const id of ids) await invoke(h.page, 'library:deleteTemplate', id)
  await expect
    .poll(async () => (await templates()).filter((t) => ids.includes(t.id)).length, { timeout: 5000 })
    .toBe(0)

  /*
   * Round-tripped rather than read: the document is a zip, and what matters
   * is how many templates come back out. "Export all" wrote only the first
   * one while the toast counted them all.
   */
  const back = await invoke<{ ok: boolean; created: { templates: string[] } }>(
    h.page,
    'doc:import',
    [saved.path!]
  )
  expect(
    (back as unknown as { error?: string }).error ?? '',
    'the file this app just wrote would not import'
  ).toBe('')
  expect(back.ok).toBe(true)
  expect(
    back.created.templates.length,
    `exported ${ids.length} templates and got ${back.created.templates.length} back`
  ).toBe(ids.length)

  for (const id of [...back.created.templates, ...ids]) {
    await invoke(h.page, 'library:deleteTemplate', id).catch(() => undefined)
  }
})

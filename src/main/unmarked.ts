/** Test branch only: what is shown that did not come from the translations, in one file per process. */
import { app, dialog, Menu, type MenuItemConstructorOptions } from 'electron'
import { appendFileSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
const dir = join(tmpdir(), 'unmarked')
mkdirSync(dir, { recursive: true })
const file = join(dir, `${process.pid}-${Date.now()}.txt`)
const seen = new Set<string>()
const told = (where: string, text: unknown): void => {
  const t = String(text ?? '').trim()
  if (!t || t.includes('\u200b') || !/[A-Za-z]{2}/.test(t) || seen.has(t)) return
  seen.add(t)
  appendFileSync(file, `${JSON.stringify([where, t.slice(0, 200)])}\n`)
}
app.on('web-contents-created', (_e, wc) => {
  wc.on('console-message', (event: unknown, _level?: unknown, old?: unknown) => {
    const message = String((event as { message?: string }).message ?? old ?? '')
    if (message.startsWith('UNMARKED:')) try { const [where, text] = JSON.parse(message.slice(9)) as [string, string]; told(where, text) } catch { /* cut short */ }
  })
})
const build = Menu.buildFromTemplate.bind(Menu)
const items = (list: MenuItemConstructorOptions[]): void => list.forEach((i) => { told('menu', i.label); if (Array.isArray(i.submenu)) items(i.submenu) })
Menu.buildFromTemplate = (template) => { items(template as MenuItemConstructorOptions[]); return build(template) }
for (const name of ['showMessageBox', 'showOpenDialog', 'showSaveDialog', 'showErrorBox', 'showMessageBoxSync'] as const) {
  const real = (dialog[name] as (...a: unknown[]) => unknown).bind(dialog)
  ;(dialog as unknown as Record<string, unknown>)[name] = (...args: unknown[]) => {
    for (const a of args) if (typeof a === 'string') told(name, a)
      else if (a && typeof a === 'object' && a.constructor === Object) { const o = a as Record<string, unknown>; for (const k of ['message', 'detail', 'title', 'buttonLabel', 'checkboxLabel']) told(`${name}.${k}`, o[k]); for (const b of (o.buttons as string[]) ?? []) told(`${name}.button`, b); for (const f of (o.filters as Array<{ name: string }>) ?? []) told(`${name}.filter`, f.name) }
    return real(...args)
  }
}

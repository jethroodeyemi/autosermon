/**
 * Settings → Stream and Settings → Network.
 *
 * Each test drives the control the way an operator does (a click, a typed
 * value, a key) and asserts what it does underneath: the setting main holds,
 * what the shell or the clipboard was handed, what the stream service reports.
 * The shared row helpers are in settings-kit.ts.
 */
import { expect, test } from '@playwright/test'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { launch, invoke, type Harness } from './helpers'
import { openPage, setting } from './settings-kit'
import type { StreamSettings } from '../../src/shared/types'

let h: Harness

test.beforeAll(async () => {
  h = await launch()
})

test.afterAll(async () => {
  await h?.close()
})

/* --------------------------------------------------------------- stream */

test.describe('Stream → Automatic switching', () => {
  const streamSetting = <T,>(path: string): Promise<T> => setting<T>(h, `stream.${path}`)
  const tab = (name: string) => h.page.getByRole('tab', { name, exact: true })

  test('Vision → Online can be chosen when a local model server is the only AI provider', async () => {
    const ollama: Server = createServer((req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify(req.url?.startsWith('/api/tags') ? { models: [{ name: 'llava', model: 'llava' }] } : {}))
    })
    await new Promise<void>((resolve) => ollama.listen(0, '127.0.0.1', resolve))
    try {
      await openPage(h, 'stream', 'Automatic switching')
      await expect(tab('Online')).toBeDisabled()

      const url = `http://127.0.0.1:${(ollama.address() as AddressInfo).port}`
      await invoke(h.page, 'settings:patch', { ai: { defaultProvider: 'ollama', providers: { ollama: { baseUrl: url } } } })
      await invoke(h.page, 'ai:providers')
      await h.page.evaluate(() => window.__STORE__.getState().refreshProviders())
      await expect(tab('Online')).toBeEnabled()

      await tab('Online').click()
      await expect.poll(() => streamSetting<StreamSettings['auto']['vision']>('auto.vision')).toBe('online')
      await tab('Offline').click()
      await expect.poll(() => streamSetting<StreamSettings['auto']['vision']>('auto.vision')).toBe('offline')
    } finally {
      await invoke(h.page, 'settings:patch', { ai: { defaultProvider: '', providers: { ollama: { baseUrl: '' } } } })
      await new Promise<void>((resolve) => ollama.close(() => resolve()))
    }
  })
})


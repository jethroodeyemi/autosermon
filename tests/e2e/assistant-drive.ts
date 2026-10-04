/**
 * Driving the assistant from a spec, one action at a time.
 *
 * A request is typed into the drawer; the scripted model answers it by
 * calling `act`; the app's loop checks the arguments, holds what it holds
 * for the card (answered here), runs the action — in the main process or in
 * this window — and sends its answer back to the model. That answer is
 * found again in what the model was sent, but only for the ids an action
 * made: what it did is read back from the app itself by the spec.
 *
 * The operating system is never reached through: what the app hands the
 * browser, the file manager or a file picker is captured where it leaves
 * (`shell`, `dialog` in the main process) and checked, not followed.
 */
import { expect, type Locator } from '@playwright/test'
import { nav, storeState, type Harness } from './helpers'
import { act, type ChatRequest, type FakeModel } from './fake-model'

export interface DrawerMessage {
  role: 'user' | 'assistant'
  text: string
  pending?: boolean
  log?: Array<{ action: string; summary: string; ok: boolean }>
  confirm?: { id: string; items: Array<{ action: string; summary: string }>; answer?: string } | null
}

export interface ExerciseOptions {
  /** For actions that change the screens: the model passes explicit, as for a request that asked for it. */
  explicit?: boolean
  /** The operator's words, for the actions that look in them for a decision. */
  said?: string
  /** How a confirmation card is answered (Confirm unless said). */
  card?: 'confirm' | 'cancel'
  /** How long the request may take: a download, a benchmark. */
  timeout?: number
  /** The action is expected to refuse: its answer is returned rather than failing the test. */
  refuses?: boolean
}

export interface Exercised {
  /** What the model was told; read for ids, never as proof of what was done. */
  result: Record<string, unknown>
  /** What the confirmation card said, when one was raised. */
  card?: string
}

export interface Opened {
  kind: 'url' | 'folder' | 'path'
  target: string
}

export interface Drive {
  drawer: () => Locator
  messages: () => Promise<DrawerMessage[]>
  ask: (text: string, timeout?: number) => Promise<void>
  attach: (paths: string[]) => Promise<string[]>
  newConversation: () => Promise<void>
  exercise: (action: string, args?: Record<string, unknown>, options?: ExerciseOptions) => Promise<Exercised>
  /** What the app has handed the operating system since the capture began. */
  opened: () => Promise<Opened[]>
  /** The next file picker the main process opens answers with this file. */
  answerOpenDialog: (path: string) => Promise<void>
}

/** The answer the model was sent for one of its calls, from every request it has had since. */
export const resultFor = (requests: ChatRequest[], id: string): Record<string, unknown> | null => {
  for (const req of [...requests].reverse()) {
    const found = req.messages.find((m) => m.role === 'tool' && m.tool_call_id === id)
    if (found) return JSON.parse(String(found.content)) as Record<string, unknown>
  }
  return null
}

export async function drive(h: Harness, model: FakeModel): Promise<Drive> {
  const drawer = (): Locator => h.page.locator('aside[aria-label="Assistant"]')
  const messages = (): Promise<DrawerMessage[]> => storeState<DrawerMessage[]>(h.page, 'assistantMessages')

  const openDrawer = async (): Promise<void> => {
    if (!(await storeState<boolean>(h.page, 'assistantOpen'))) await h.page.click(nav.assistant)
    await expect(drawer()).toBeVisible()
  }

  const idle = async (timeout = 60_000): Promise<void> => {
    await h.page.waitForTimeout(150)
    await expect.poll(() => storeState<boolean>(h.page, 'assistantBusy'), { timeout }).toBe(false)
  }

  const ask = async (text: string, timeout = 60_000): Promise<void> => {
    await openDrawer()
    const box = drawer().getByLabel('Message the assistant')
    await expect(box).toBeEnabled({ timeout: 30_000 })
    await box.fill(text)
    await box.press('Enter')
    await idle(timeout)
  }

  const attach = async (paths: string[]): Promise<string[]> => {
    await openDrawer()
    const before = (await storeState<Array<{ id: string }>>(h.page, 'assistantAttachments')).length
    await drawer().locator('input[type="file"]').setInputFiles(paths)
    await expect
      .poll(async () => (await storeState<Array<{ id: string }>>(h.page, 'assistantAttachments')).length, { timeout: 30_000 })
      .toBe(before + paths.length)
    return (await storeState<Array<{ id: string }>>(h.page, 'assistantAttachments')).slice(before).map((a) => a.id)
  }

  const newConversation = async (): Promise<void> => {
    await h.page.evaluate(() => (window as unknown as { __STORE__: { getState: () => { clearAssistant: () => void } } }).__STORE__.getState().clearAssistant())
    model.script.length = 0
  }

  const exercise = async (action: string, args: Record<string, unknown> = {}, options: ExerciseOptions = {}): Promise<Exercised> => {
    const timeout = options.timeout ?? 60_000
    const issued = model.issued.length
    model.script.push({ calls: [act(action, args, options.explicit)] }, { content: 'Done.' })
    await ask(options.said ?? `Please ${action.replace(/_/g, ' ')}.`, timeout)
    let card: string | undefined
    const last = (await messages()).filter((m) => m.role === 'assistant').at(-1)
    if (last?.confirm && !last.confirm.answer) {
      card = last.confirm.items.map((i) => i.summary).join('; ')
      await drawer()
        .getByRole('group', { name: 'Confirm' })
        .last()
        .getByRole('button', { name: options.card === 'cancel' ? 'Cancel' : 'Confirm' })
        .click()
      await idle(timeout)
    }
    model.script.length = 0
    const call = model.issued[issued]
    expect(call?.args.action, `the model did not call ${action}`).toBe(action)
    const result = resultFor(model.requests, call.id)
    if (!result) throw new Error(`${action}: the model was never sent its answer`)
    if (!options.refuses) expect(result, `${action} failed: ${String(result.error ?? '')}`).toMatchObject({ ok: true })
    return { result, card }
  }

  // What leaves for the operating system is captured where it leaves, and goes no further.
  await h.app.evaluate(({ shell }) => {
    const box = globalThis as unknown as { __OPENED__?: Array<{ kind: string; target: string }> }
    box.__OPENED__ = []
    shell.openExternal = async (url: string): Promise<void> => {
      box.__OPENED__!.push({ kind: 'url', target: url })
    }
    shell.showItemInFolder = (target: string): void => {
      box.__OPENED__!.push({ kind: 'folder', target })
    }
    shell.openPath = async (target: string): Promise<string> => {
      box.__OPENED__!.push({ kind: 'path', target })
      return ''
    }
  })

  return {
    drawer,
    messages,
    ask,
    attach,
    newConversation,
    exercise,
    opened: () => h.app.evaluate(() => (globalThis as unknown as { __OPENED__?: Opened[] }).__OPENED__ ?? []),
    // Both ways a picker is answered under test: the system's dialog, and the
    // AUTOSERMON_E2E_OPEN_PATHS answer the app's own pickers read instead of it.
    answerOpenDialog: (path: string) =>
      h.app.evaluate(({ dialog }, file) => {
        dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [file] })) as unknown as typeof dialog.showOpenDialog
        process.env.AUTOSERMON_E2E_OPEN_PATHS = JSON.stringify([file])
      }, path)
  }
}

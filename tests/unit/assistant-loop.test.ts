/**
 * The assistant's loop against a scripted model and the real services.
 *
 * What the loop promises, beyond any one action: deleting waits for the
 * operator's yes on a card and a cancel is told to the model; a change to the
 * screens the operator did not ask for waits too; a secret typed into the
 * drawer never reaches the model or the history; attachments arrive as assets
 * the model can place; the window's calls go out and their answers come back;
 * Stop stops; and the request is never left with tool calls a provider would
 * reject.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { AiCompletionRequest, AiCompletionResponse, AiMessage, AiToolCall, ServiceItem } from '../../src/shared/types'

vi.mock('electron', () => {
  const display = {
    id: 1,
    label: 'Screen',
    bounds: { x: 0, y: 0, width: 1920, height: 1080 },
    workArea: { x: 0, y: 0, width: 1920, height: 1040 },
    size: { width: 1920, height: 1080 },
    scaleFactor: 1,
    internal: true
  }
  class BrowserWindow {
    static getAllWindows(): unknown[] {
      return []
    }
    constructor() {
      throw new Error('no windows in a unit test')
    }
  }
  return {
    app: { getPath: () => tmpdir(), getVersion: () => '0.0.0', isPackaged: false, getName: () => 'AutoSermon' },
    dialog: { showOpenDialog: async () => ({ canceled: true, filePaths: [] }), showSaveDialog: async () => ({ canceled: true }) },
    shell: { showItemInFolder: () => undefined, openExternal: async () => undefined, openPath: async () => '' },
    nativeImage: {
      createFromBuffer: () => ({
        isEmpty: () => false,
        getSize: () => ({ width: 1, height: 1 }),
        resize: () => ({ toJPEG: () => Buffer.from('thumb') }),
        toJPEG: () => Buffer.from('thumb')
      })
    },
    protocol: { registerSchemesAsPrivileged: () => undefined },
    BrowserWindow,
    screen: {
      getAllDisplays: () => [display],
      getPrimaryDisplay: () => display,
      getDisplayNearestPoint: () => display,
      on: () => undefined,
      removeListener: () => undefined
    }
  }
})

const { startApp, pngBytes } = await import('./assistant-harness')
const { askedForScreens, createAssistant, MAX_ROUNDS, META_TOOLS, orderResults, trimHistory } = await import('../../src/main/services/ai/assistant')
const { toolParameters } = await import('../../src/main/services/ai/gemini')
const { redactSecrets } = await import('../../src/main/services/ai/actions/secrets')

type App = Awaited<ReturnType<typeof startApp>>
type Assistant = ReturnType<typeof createAssistant>

let dir = ''
let app: App
let assistant: Assistant
let configured = true
const requests: AiCompletionRequest[] = []
const script: Array<Partial<AiCompletionResponse> | ((req: AiCompletionRequest) => Partial<AiCompletionResponse>)> = []
let callNo = 0

const call = (name: string, args: Record<string, unknown>): AiToolCall => ({ id: `call-${++callNo}`, name, args })
const act = (action: string, args: Record<string, unknown> = {}, explicit?: boolean): AiToolCall =>
  call('act', { action, args, ...(explicit === undefined ? {} : { explicit }) })
const say = (text: string, ...toolCalls: AiToolCall[]): Partial<AiCompletionResponse> => ({ text, toolCalls })

const complete = async (req: AiCompletionRequest): Promise<AiCompletionResponse> => {
  requests.push(JSON.parse(JSON.stringify(req)) as AiCompletionRequest)
  const next = script.shift()
  const made = typeof next === 'function' ? next(req) : next
  return { text: made?.text ?? 'Done.', toolCalls: made?.toolCalls ?? [], model: 'scripted', provider: 'openai' }
}

/** The tool results the model was sent in its last request, by call id. */
const lastResults = (): Record<string, Record<string, unknown>> => {
  const req = requests.at(-1)
  const out: Record<string, Record<string, unknown>> = {}
  for (const m of req?.messages ?? []) if (m.role === 'tool' && m.toolCallId) out[m.toolCallId] = JSON.parse(m.content) as Record<string, unknown>
  return out
}

const items = async (): Promise<ServiceItem[]> => ((await app.call<{ items: ServiceItem[] }>('library:parts', ['items'], null)).items ?? [])
/** What kind of thing is on the screens. */
const onScreens = async (): Promise<string | null> => (await app.call<{ content: { type: string } | null }>('program:state')).content?.type ?? null

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'autosermon-assistant-loop-'))
  app = await startApp(dir)
  assistant = createAssistant({
    ctx: app.ctx,
    complete,
    defaults: () => ({ provider: 'openai', model: 'scripted' }),
    configured: () => configured,
    proofread: async (text) => ({ text, changes: [] })
  })
})

afterAll(async () => {
  assistant?.dispose()
  await app?.close()
  rmSync(dir, { recursive: true, force: true })
})

describe('the confirmation gate', () => {
  it('holds a delete for the operator; Cancel keeps the item and tells the model', async () => {
    const sermon = (await items()).find((i) => i.name === 'Sample Sermon') as ServiceItem
    script.push(say('', act('delete_item', { itemId: sermon.id })))
    const held = await assistant.ask('Delete the Sample Sermon', {}, 'gate')
    expect(held.confirm?.items).toEqual([{ action: 'delete_item', summary: expect.stringMatching(/^Delete “Sample Sermon” \(6 slides\)/), risk: 'destructive' }])
    expect((await items()).some((i) => i.id === sermon.id)).toBe(true)

    script.push(say('Kept it.'))
    const cancelled = await assistant.confirm('gate', held.confirm!.id, false)
    expect(cancelled.text).toBe('Kept it.')
    expect(cancelled.log?.[0]).toMatchObject({ action: 'delete_item', ok: false, summary: expect.stringMatching(/^Cancelled: /) })
    const told = Object.values(lastResults()).at(-1)
    expect(told).toMatchObject({ ok: false, cancelled: true })
    expect((await items()).some((i) => i.id === sermon.id)).toBe(true)
    // The same card cannot be answered twice.
    expect((await assistant.confirm('gate', held.confirm!.id, true)).text).toMatch(/Nothing is waiting/)
  })

  it('runs the delete on Confirm', async () => {
    const sermon = (await items()).find((i) => i.name === 'Sample Sermon') as ServiceItem
    script.push(say('', act('delete_item', { itemId: 'Sample Sermon' })))
    const held = await assistant.ask('Delete the Sample Sermon', {}, 'gate')
    script.push(say('Deleted it.'))
    const done = await assistant.confirm('gate', held.confirm!.id, true)
    expect(done.log?.[0]).toMatchObject({ action: 'delete_item', ok: true, summary: 'Deleted “Sample Sermon” (in Recovery)' })
    expect((await items()).some((i) => i.id === sermon.id)).toBe(false)
    // Undo brings it back from Recovery.
    script.push(say('', act('undo_last')), say('Put it back.'))
    await assistant.ask('Undo that', {}, 'gate')
    expect((await items()).some((i) => i.id === sermon.id)).toBe(true)
  })

  it('asks before changing the screens unless the operator asked for it', async () => {
    await app.call('program:clear')
    script.push(say('', act('show_slide', { itemId: 'Amazing Grace', slide: 0 })))
    const held = await assistant.ask('I love that hymn', {}, 'live')
    expect(held.confirm?.items[0]).toMatchObject({ action: 'show_slide', risk: 'live' })
    expect(await onScreens()).toBeNull()
    script.push(say('Left them as they are.'))
    await assistant.confirm('live', held.confirm!.id, false)
    expect(await onScreens()).toBeNull()

    script.push(say('', act('show_slide', { itemId: 'Amazing Grace', slide: 0 }, true)), say('It is up.'))
    const asked = await assistant.ask('Now the hymn', {}, 'live')
    expect(asked.confirm).toBeUndefined()
    expect(await onScreens()).toBe('slide')
  })

  it('takes the operator’s plain words as asking, when the model forgets explicit', async () => {
    expect(await onScreens()).toBe('slide')
    script.push(say('', act('clear', {})), say('Cleared.'))
    const asked = await assistant.ask('Clear the screens', {}, 'words')
    expect(asked.confirm).toBeUndefined()
    expect(await onScreens()).toBeNull()
    expect(askedForScreens('Show John 3:16')).toBe(true)
    expect(askedForScreens('Put the logo up')).toBe(true)
    expect(askedForScreens('Start a 10 minute countdown')).toBe(true)
    expect(askedForScreens('Show me the props I have')).toBe(false)
    expect(askedForScreens('Make a theme with gold text')).toBe(false)
    // Running a service is asking for the screens: starting it, moving it, handing it back.
    expect(askedForScreens('Run the service now, and jump to the sermon.')).toBe(true)
    expect(askedForScreens('Hand it back to the clock, then stop running the service.')).toBe(true)
    expect(askedForScreens('Make a running order for Sunday')).toBe(false)
    // A verb counts as a whole word starting the request or a clause, not one found inside another.
    for (const making of [
      'Make a slide that shows our church name',
      'Create a theme that displays the title in gold',
      'Make a stage layout with a countdown',
      'Build a playlist for Sunday starting with Amazing Grace',
      'Make a prop for the projector',
      'Make a playlist for Sunday',
      'Add Amazing Grace to the playlist',
      'Put Amazing Grace on the playlist',
      'Put the logo on every slide',
      'How do I clear the screen?'
    ]) {
      expect(askedForScreens(making), making).toBe(false)
    }
    for (const asking of [
      'Can you show John 3:16?',
      'OK, clear it',
      'Make a slide and show it',
      'What is up? Take it down',
      'Please put up the logo',
      'Put on the welcome slide',
      'Put the logo on the screens',
      'Let’s start the service',
      'Countdown from five minutes'
    ]) {
      expect(askedForScreens(asking), asking).toBe(true)
    }
  })

  it('changes a screen’s look without a card, but asks before switching it off unasked', async () => {
    const screen = (await app.call<Array<{ id: string }>>('program:outputs'))[0]
    script.push(say('', act('update_output', { outputId: screen.id, background: '#00b140' })), say('Made it green.'))
    const look = await assistant.ask('Make the main screen green', {}, 'look')
    expect(look.confirm).toBeUndefined()
    script.push(say('', act('update_output', { outputId: screen.id, enabled: false })))
    const cut = await assistant.ask('Tidy up the main screen', {}, 'look')
    expect(cut.confirm?.items[0]).toMatchObject({ action: 'update_output' })
    script.push(say('Left it.'))
    await assistant.confirm('look', cut.confirm!.id, false)
  })

  it('a question in place of an answer cancels the card and leaves history a provider accepts', async () => {
    script.push(say('', act('delete_item', { itemId: 'Amazing Grace' })))
    const held = await assistant.ask('Delete Amazing Grace', {}, 'moved-on')
    expect(held.confirm).toBeTruthy()
    script.push(say('Nothing to do.'))
    await assistant.ask('Never mind, what time is it?', {}, 'moved-on')
    const messages = requests.at(-1)?.messages as AiMessage[]
    const asked = messages.flatMap((m) => m.toolCalls ?? []).map((c) => c.id)
    const answered = messages.filter((m) => m.role === 'tool').map((m) => m.toolCallId)
    expect(asked.every((id) => answered.includes(id))).toBe(true)
    expect((await items()).some((i) => i.name === 'Amazing Grace')).toBe(true)
  })
})

describe('secrets', () => {
  it('takes a key out of the question, opens Settings, and never sends it on', async () => {
    const key = 'sk-proj-abcdefghijklmnop1234567890XYZ'
    script.push(say('I can’t take keys in the chat. I opened Settings › AI providers; paste it there.'))
    const reply = await assistant.ask(`Set my OpenAI key to ${key}`, {}, 'secret')
    expect(reply.redacted).toBe('Set my OpenAI key to ••••')
    expect(reply.actions).toContainEqual({ name: 'open_settings', args: { page: 'ai' } })
    expect(app.settings.ai.providers.openai.hasKey).toBe(false)
    script.push(say('Sure.'))
    await assistant.ask('Thanks. What can you do?', {}, 'secret')
    for (const req of requests) expect(JSON.stringify(req)).not.toContain('abcdefghijklmnop1234567890')
    const user = (requests.at(-2)?.messages ?? []).find((m) => m.role === 'user')
    expect(user?.content).toMatch(/an OpenAI API key was removed and not kept/)
  })

  it('finds keys, PINs and passwords, and leaves ordinary words alone', () => {
    expect(redactSecrets('use AIzaSyA1234567890abcdefghijklmnopqrstu for gemini').found[0]).toMatchObject({ provider: 'gemini', page: 'ai' })
    expect(redactSecrets('set the remote PIN to 4821').found[0]).toMatchObject({ kind: 'pin', page: 'network' })
    expect(redactSecrets('my password is hunter22').text).toBe('my password is [a password was removed and not kept]')
    expect(redactSecrets('Reset my password and change the pin layout').found).toEqual([])
    expect(redactSecrets('Put John 3:16 on the screens').found).toEqual([])
  })

  it('refuses a setting that is a secret, and opens its page itself', async () => {
    script.push(say('', act('set_setting', { path: 'network.remote.pin', value: '1234' })), say('Open Settings › Network to set it.'))
    const reply = await assistant.ask('Make the remote pin 1234 please', {}, 'secret-setting')
    expect(reply.actions).toContainEqual({ name: 'open_settings', args: { page: 'network' } })
    expect(app.settings.network.remote.pin).toBe('')
  })
})

describe('attachments', () => {
  it('imports a picture and tells the model what it can place', async () => {
    const logo = join(dir, 'logo.png')
    writeFileSync(logo, pngBytes('loop-logo', 512, 256))
    const [att] = await assistant.attach('files', [logo])
    expect(att).toMatchObject({ id: 'att-1', kind: 'image', width: 512, height: 256 })
    script.push(say('', act('create_prop', { name: 'Logo', layers: [{ kind: 'image', assetId: 'att-1', position: 'top-right', size: 'small' }] })), say('Made the Logo prop.'))
    const reply = await assistant.ask('Here is the logo, top right, small', { attachments: [att.id] }, 'files')
    const user = (requests.at(-2)?.messages ?? []).filter((m) => m.role === 'user').at(-1)
    expect(user?.content).toContain(`logo.png (attachment att-1, image, 512×256 px; in the media library as assetId ${att.assetId})`)
    expect(reply.log?.[0]).toMatchObject({ action: 'create_prop', ok: true, link: { label: 'Open in editor', target: { kind: 'prop' } } })
    const system = requests.at(-1)?.messages[0].content ?? ''
    expect(system).toContain('logo.png (attachment att-1')
  })
})

describe('the window’s calls', () => {
  it('hands a call to the window and carries on with its answer', async () => {
    script.push(say('', act('set_microphone', { deviceId: 'usb-1' })))
    const leg = await assistant.ask('Use the USB microphone', {}, 'window')
    expect(leg.actions).toEqual([{ id: expect.any(String), name: 'set_microphone', args: { deviceId: 'usb-1' } }])
    script.push(say('It is the USB one now.'))
    const done = await assistant.submitResults('window', [{ id: leg.actions[0].id as string, name: 'set_microphone', ok: true, result: { summary: 'The transcription microphone is now USB Audio' } }])
    expect(done.text).toBe('It is the USB one now.')
    expect(done.log).toEqual([{ action: 'set_microphone', summary: 'The transcription microphone is now USB Audio', ok: true, risk: 'change' }])
  })

  it('reads the microphones from the window, and records a microphone choice for undo', async () => {
    script.push(say('', call('read', { scope: 'devices' })))
    const leg = await assistant.ask('Use the USB microphone', {}, 'devices')
    expect(leg.actions[0]).toMatchObject({ name: 'read:devices' })
    script.push(say('', act('set_microphone', { deviceId: 'usb-1' })))
    const next = await assistant.submitResults('devices', [{ id: leg.actions[0].id as string, name: 'read:devices', ok: true, result: { microphones: [{ id: 'usb-1', label: 'USB Audio' }] } }])
    expect(lastResults()[leg.actions[0].id as string]).toMatchObject({ ok: true, microphones: [{ id: 'usb-1', label: 'USB Audio' }] })
    expect(next.actions[0]).toMatchObject({ name: 'set_microphone', args: { deviceId: 'usb-1' } })
    script.push(say('Done.'))
    await assistant.submitResults('devices', [
      { id: next.actions[0].id as string, name: 'set_microphone', ok: true, result: { summary: 'The transcription microphone is now USB Audio', undo: { path: 'transcription.microphoneId', before: { transcription: { microphoneId: 'default' } } } } }
    ])
    expect(assistant.undo.latest()?.label).toBe('The transcription microphone is now USB Audio')
    // The undo detail stays in the main process; the model sees only the result.
    expect(lastResults()[next.actions[0].id as string]).toEqual({ ok: true, summary: 'The transcription microphone is now USB Audio' })
  })

  it('answers the old tool names, as an operator’s request', async () => {
    await app.call('program:show', { type: 'slide', itemId: (await items())[0].id, slideIndex: 0, slide: (await items())[0].slides[0] })
    script.push(say('', call('clear_output', {})), say('Cleared.'))
    await assistant.ask('clear the screen', {}, 'legacy')
    expect((await app.call<{ content: unknown }>('program:state')).content).toBeNull()
    script.push(say('', call('navigate', { screen: 'timer' })))
    const nav = await assistant.ask('open the timer', {}, 'legacy')
    expect(nav.actions[0]).toMatchObject({ name: 'open_screen', args: { screen: 'timer' } })
  })

  it('stops when told to, and says so', async () => {
    script.push(say('', act('set_microphone', { deviceId: 'usb-1' })))
    const leg = await assistant.ask('use the USB microphone', {}, 'stop')
    assistant.stop('stop')
    const after = await assistant.submitResults('stop', [{ id: leg.actions[0].id as string, name: 'set_microphone', ok: false, error: 'Stopped by the operator.' }])
    expect(after.text).toBe('Stopped.')
  })

  it('a Stop pressed while one of a round’s actions runs keeps the rest of the round from running', async () => {
    await app.call('program:clear')
    script.push(say('', act('create_item', { name: 'Stop first' }), act('create_item', { name: 'Stop second' }), act('show_slide', { itemId: 'Amazing Grace', slide: 0 }, true)))
    const emit = app.ctx.emit
    // The operator presses Stop the moment the first action reports it is done.
    app.ctx.emit = (event) => {
      emit(event)
      if (event.type === 'assistant:stream' && event.id === 'stop-round' && event.step) assistant.stop('stop-round')
    }
    const reply = await assistant.ask('Make two items and put Amazing Grace up', {}, 'stop-round').finally(() => {
      app.ctx.emit = emit
    })
    expect(reply.text).toBe('Stopped.')
    const names = (await items()).map((i) => i.name)
    expect(names).toContain('Stop first')
    expect(names, 'the second action came after the Stop').not.toContain('Stop second')
    expect(await onScreens(), 'nor did the slide go up').toBeNull()

    // Every call of the stopped round is answered, so the next request is one a provider accepts.
    script.push(say('Hello.'))
    await assistant.ask('hello', {}, 'stop-round')
    const messages = requests.at(-1)?.messages as AiMessage[]
    const asked = messages.flatMap((m) => m.toolCalls ?? []).map((c) => c.id)
    const answered = messages.filter((m) => m.role === 'tool').map((m) => m.toolCallId)
    expect(asked.every((id) => answered.includes(id))).toBe(true)
  })
})

describe('what the operator has to decide', () => {
  it('hands the model the questions and their choices, makes nothing, and makes it once answered', async () => {
    const before = (await app.call<{ schedules: unknown[] }>('library:parts', ['schedules'], null)).schedules.length
    const sessions = [
      { name: 'Worship', minutes: 20 },
      { name: 'Sermon', minutes: 40 }
    ]
    script.push(say('', act('create_schedule', { name: 'Asked', sessions })), say('Does it start at a set time, or from when it is started? And should the sermon put up a slide, say Sample Sermon slide 1?'))
    const asked = await assistant.ask('Make a schedule: worship 20, sermon 40', {}, 'decide')
    const result = Object.values(lastResults()).at(-1) as { ok: boolean; needsAnswer: boolean; ask: Array<{ about: string; subject?: string; options: unknown[] }>; instruction: string }
    expect(result).toMatchObject({ ok: false, needsAnswer: true })
    expect(result.ask.map((x) => x.about)).toEqual(['start', 'trigger', 'trigger'])
    expect(JSON.stringify(result.ask[2].options)).toContain('Sample Sermon')
    expect(result.instruction).toMatch(/ONE short question/)
    // Nothing in the log: nothing was done.
    expect(asked.log).toBeUndefined()
    expect((await app.call<{ schedules: unknown[] }>('library:parts', ['schedules'], null)).schedules.length).toBe(before)

    const sermon = (await items()).find((i) => i.name === 'Sample Sermon') as ServiceItem
    script.push(
      say('', act('create_schedule', { name: 'Asked', startsAt: '10:30', sessions: [{ ...sessions[0], trigger: null }, { ...sessions[1], trigger: { itemId: sermon.id, slide: 0 } }] })),
      say('Made it.')
    )
    const done = await assistant.ask('10:30, and yes, its first slide; nothing for worship', {}, 'decide')
    expect(done.log?.[0]).toMatchObject({ action: 'create_schedule', ok: true })
    expect((await app.call<{ schedules: unknown[] }>('library:parts', ['schedules'], null)).schedules.length).toBe(before + 1)
  })
})

describe('decisions the model fills in itself', () => {
  it('are asked about all the same; the operator’s answer then stands, whatever its words', async () => {
    const sessions = [
      { name: 'Prayer', minutes: 5, trigger: null },
      { name: 'Word', minutes: 30, trigger: null }
    ]
    const before = (await app.call<{ schedules: unknown[] }>('library:parts', ['schedules'], null)).schedules.length
    script.push(say('', act('create_schedule', { name: 'Guessed', startsAt: '10:30', sessions })), say('Does it start at a set time, and should either session put a slide up?'))
    await assistant.ask('Make an evening schedule: prayer 5, word 30', {}, 'guessed')
    const result = Object.values(lastResults()).at(-1) as { needsAnswer?: boolean; ask?: Array<{ about: string }> }
    expect(result.needsAnswer).toBe(true)
    expect(result.ask?.map((x) => x.about)).toEqual(['start', 'trigger', 'trigger'])
    expect((await app.call<{ schedules: unknown[] }>('library:parts', ['schedules'], null)).schedules.length).toBe(before)

    // "Yes, like that" speaks of neither, but it answers the question, so it decides.
    script.push(say('', act('create_schedule', { name: 'Guessed', startsAt: '10:30', sessions })), say('Made it.'))
    const done = await assistant.ask('Yes, like that', {}, 'guessed')
    expect(done.log?.[0]).toMatchObject({ action: 'create_schedule', ok: true })
  })
})

describe('making new rather than rewriting', () => {
  const playlists = async (): Promise<Array<{ id: string; name: string; itemIds: string[] }>> =>
    (await app.call<{ playlists: Array<{ id: string; name: string; itemIds: string[] }> }>('library:parts', ['playlists'], null)).playlists ?? []

  it('puts taking entries out of a running order to the operator, naming them, whatever the model meant; Cancel keeps them', async () => {
    const all = await items()
    const grace = all.find((i) => i.name === 'Amazing Grace') as ServiceItem
    const sermon = all.find((i) => i.name === 'Sample Sermon') as ServiceItem
    script.push(say('', act('create_playlist', { name: 'Church order', itemIds: [grace.id, sermon.id] })), say('Made it.'))
    await assistant.ask('Make a running order with Amazing Grace and the sermon', {}, 'rewrite')
    const pl = (await playlists()).find((p) => p.name === 'Church order')!

    // Adding to it runs at once.
    script.push(say('', act('add_to_playlist', { playlistId: pl.id, itemIds: [grace.id] })), say('Added.'))
    const added = await assistant.ask('Add Amazing Grace again at the end', {}, 'rewrite')
    expect(added.confirm).toBeUndefined()
    expect(added.log?.[0]).toMatchObject({ action: 'add_to_playlist', ok: true })

    // Taking entries out waits for the operator, on a card that says which.
    script.push(say('', act('remove_from_playlist', { playlistId: pl.id, itemIds: [sermon.id] })))
    const held = await assistant.ask('Get the running order ready for Sunday', {}, 'rewrite')
    expect(held.text).toBe('')
    expect(held.confirm?.items).toEqual([{ action: 'remove_from_playlist', summary: 'Take “Sample Sermon” out of the running order “Church order” (they stay in the library)', risk: 'destructive' }])
    script.push(say('Left it as it was.'))
    await assistant.confirm('rewrite', held.confirm!.id, false)
    expect((await playlists()).find((p) => p.id === pl.id)?.itemIds).toEqual([grace.id, sermon.id, grace.id])
    expect(Object.values(lastResults()).at(-1)).toMatchObject({ ok: false, cancelled: true })
  })

  it('asks what an import needs before anything else, as a question with the choices', async () => {
    const file = join(dir, 'Notice.txt')
    writeFileSync(file, 'Harvest supper\n\nSaturday at six')
    const [held] = await assistant.attach('imports', [file])
    script.push(say('', act('import_files', { attachmentIds: [held.id] })), say('A new item, in which folder, or into an item you have?'))
    const asked = await assistant.ask('Import this', { attachments: [held.id] }, 'imports')
    const result = Object.values(lastResults()).at(-1) as { ok: boolean; needsAnswer: boolean; ask: Array<{ about: string; options: unknown[] }> }
    expect(result).toMatchObject({ ok: false, needsAnswer: true })
    expect(result.ask[0].about).toBe('where')
    expect(asked.log).toBeUndefined()
  })
})

describe('the facts the model is given', () => {
  it('sends each switch with what it governs: auto live with its kinds, each screen with its look, the screens with what they show', async () => {
    script.push(say('Hi.'))
    await assistant.ask('Turn off auto live for verses', { screen: 'service', autoLive: { on: false, kinds: ['verse'] }, transcription: { state: 'idle', mode: 'local' } }, 'facts')
    const system = (requests.at(-1) as AiCompletionRequest).messages[0].content
    const facts = JSON.parse(system.slice(system.indexOf('{', system.indexOf('The app now')))) as Record<string, Record<string, unknown> | undefined>
    expect(facts.autoLive).toEqual({ on: false, kinds: app.settings.bible.general.autoLiveKinds, confidence: app.settings.bible.general.autoLiveThreshold })
    expect(facts.transcription).toEqual({ state: 'idle', mode: 'local' })
    expect(facts.window?.autoLive).toBeUndefined()
    expect(facts.switches).toMatchObject({ aiNotes: expect.any(Boolean), featuresOff: expect.any(Array) })
    expect(facts.output).toMatchObject({ showing: null, props: expect.any(Array), messages: expect.any(Array), stageMessage: null })
    expect(system).toContain('autoLive.kinds is what goes up by itself')

    // A window that sends the bare switch still has it put with its kinds.
    script.push(say('Hi.'))
    await assistant.ask('hello', { autoLive: true }, 'facts')
    const again = (requests.at(-1) as AiCompletionRequest).messages[0].content
    expect(JSON.parse(again.slice(again.indexOf('{', again.indexOf('The app now')))).autoLive).toMatchObject({ on: true, kinds: expect.any(Array) })
  })

  it('names each audience screen’s theme and the themes its verses and notes are set in, and a stage screen’s layout', async () => {
    await app.call('program:setupScreens')
    script.push(say('Hi.'))
    await assistant.ask('hello', {}, 'facts')
    const system = (requests.at(-1) as AiCompletionRequest).messages[0].content
    const facts = JSON.parse(system.slice(system.indexOf('{', system.indexOf('The app now')))) as { screens: Array<Record<string, unknown>> }
    const live = facts.screens.find((s) => s.name === 'Livestream')
    expect(live).toMatchObject({ role: 'audience', theme: expect.any(String), scriptureTheme: expect.any(String), notesTheme: expect.any(String) })
    expect(facts.screens.find((s) => s.role === 'stage')).toHaveProperty('stageLayout')
  })
})

describe('undo', () => {
  it('takes back everything one request did, not only its last action', async () => {
    const ticker = async (): Promise<{ text: string; speed: number }> => {
      const prop = (await app.call<{ props: Array<{ id: string; slide: { layers: Array<{ id: string; text?: string; scroll?: { speed: number } }> } }> }>('library:parts', ['props'], null)).props.find((p) => p.id === 'prop-announcements')
      const layer = prop?.slide.layers.find((l) => l.id === 'prop-announcements-text')
      return { text: layer?.text ?? '', speed: layer?.scroll?.speed ?? 0 }
    }
    const before = await ticker()
    script.push(
      say('', act('update_layer', { propId: 'prop-announcements', layerId: 'prop-announcements-text', changes: { text: 'Youth night Friday 7pm' } })),
      say('', act('update_layer', { propId: 'prop-announcements', layerId: 'prop-announcements-text', changes: { scroll: { speed: 70 } } })),
      say('Changed the words and slowed it.')
    )
    // Its words being replaced is put to the operator first, saying what goes.
    const card = await assistant.ask('Change the ticker to Youth night Friday 7pm and make it slower', {}, 'undo')
    expect(card.confirm?.items[0]).toMatchObject({ action: 'update_layer', risk: 'destructive', summary: expect.stringContaining(`“${before.text.slice(0, 20)}`) })
    await assistant.confirm('undo', card.confirm?.id ?? '', true)
    expect(await ticker()).toEqual({ text: 'Youth night Friday 7pm', speed: 70 })
    expect(assistant.undo.latest()?.label).toMatch(/\(and 1 more\)$/)
    script.push(say('', act('undo_last')), say('Put it back.'))
    await assistant.ask('Undo that', {}, 'undo')
    expect(await ticker()).toEqual(before)
  })
})

describe('mistakes and limits', () => {
  it('feeds a bad argument back with a hint, and the model corrects it', async () => {
    script.push(say('', act('create_item', { title: 'Oops' })), say('', act('create_item', { name: 'Fixed' })), say('Made it.'))
    const reply = await assistant.ask('make an item', {}, 'mistakes')
    const first = Object.values(lastResults()).find((r) => r.ok === false)
    expect(first).toMatchObject({ error: expect.stringMatching(/"title".*not an argument/), hint: 'describe("create_item") lists its arguments.' })
    expect(reply.log?.map((l) => l.action)).toEqual(['create_item'])
    expect((await items()).some((i) => i.name === 'Fixed')).toBe(true)
  })

  it('names an action that does not exist', async () => {
    script.push(say('', act('make_coffee')), say('I can’t.'))
    await assistant.ask('make coffee', {}, 'mistakes')
    expect(Object.values(lastResults()).at(-1)).toMatchObject({ ok: false, error: expect.stringMatching(/no action "make_coffee"/) })
  })

  it('gives up after its round budget rather than looping', async () => {
    for (let i = 0; i < MAX_ROUNDS + 2; i++) script.push(say('Looking.', call('read', { scope: 'props' })))
    const reply = await assistant.ask('keep reading', {}, 'budget')
    expect(reply.text).toMatch(/more steps than I can take in one go/)
    script.length = 0
  })

  it('answers plainly when no provider is connected', async () => {
    configured = false
    const reply = await assistant.ask('hello', {}, 'none')
    configured = true
    expect(reply.text).toMatch(/No AI provider is set up/)
    expect(reply.actions).toEqual([{ name: 'open_settings', args: { page: 'ai' } }])
  })
})

describe('what the model is sent', () => {
  it('four tools, an index of every action, and the app’s names', async () => {
    script.push(say('Hi.'))
    await assistant.ask('hello', { screen: 'service' }, 'prompt')
    const req = requests.at(-1) as AiCompletionRequest
    expect(req.tools?.map((t) => t.name)).toEqual(['read', 'act', 'describe', 'app_overview'])
    expect(req.maxTokens).toBe(4096)
    const system = req.messages[0].content
    expect(system).toContain('create_prop(name, layers, size?, background?, from?)')
    expect(system).toContain('delete_item(itemId)!')
    expect(system).toContain('clear(layer?)~')
    expect(system).toContain('Announcement ticker')
    expect(system.length).toBeLessThan(40_000)
    // The instructions are marked as the part every round repeats; the app's facts come after them.
    const stable = req.messages[0].stablePrefix ?? 0
    expect(system.slice(0, stable)).toContain('delete_item(itemId)!')
    expect(system.slice(0, stable).trimEnd().endsWith('window is what the operator has open):')).toBe(true)
    expect(system.slice(stable).startsWith('{')).toBe(true)
  })

  it('Gemini gets the free-form arguments as a JSON string, and no empty parameters', () => {
    const actTool = META_TOOLS.find((t) => t.name === 'act')!
    const params = toolParameters(actTool.parameters) as { properties: Record<string, { type: string }> }
    expect(params.properties.args.type).toBe('string')
    expect(params.properties.action.type).toBe('string')
    expect(toolParameters({ type: 'object', properties: {} })).toBeUndefined()
  })

  it('keeps history whole: no orphaned results, results in call order', () => {
    const calls = [
      { id: 'a', name: 'act', args: {} },
      { id: 'b', name: 'read', args: {} }
    ]
    const history: AiMessage[] = [
      { role: 'user', content: 'one' },
      { role: 'assistant', content: '', toolCalls: calls },
      { role: 'tool', toolCallId: 'b', content: '{}' },
      { role: 'tool', toolCallId: 'a', content: '{}' }
    ]
    expect(orderResults(history).slice(2).map((m) => m.toolCallId)).toEqual(['a', 'b'])
    const long: AiMessage[] = []
    for (let i = 0; i < 40; i++) long.push({ role: 'user', content: `q${i}` }, { role: 'assistant', content: `a${i}` })
    const trimmed = trimHistory(long)
    expect(trimmed[0].role).toBe('user')
    expect(trimmed.filter((m) => m.role === 'user')).toHaveLength(30)

    // A reply's thinking goes back only while nothing before it has changed: cut at the front, it is dropped.
    const thought = { provider: 'anthropic' as const, content: [{ type: 'thinking', thinking: '', signature: 's' }] }
    const thinking = long.map((m) => (m.role === 'assistant' ? { ...m, verbatim: thought } : m))
    expect(trimHistory(thinking).some((m) => m.verbatim)).toBe(false)
    const short = thinking.slice(-4)
    expect(trimHistory(short)).toBe(short)
  })
})

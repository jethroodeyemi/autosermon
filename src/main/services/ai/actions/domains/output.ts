/**
 * What the screens show, and the screens themselves: sending a slide, a verse
 * or media out, clearing layers, blackout, output on and off, and each
 * screen's role, look, layers, colour, stage layout and display (Settings ›
 * Outputs and the Program panel).
 */
import { LAYOUT_SUCCESSORS, THEME_SUCCESSORS } from '@shared/defaults'
import { assetBackground } from '@shared/media'
import type { Look, MediaTransport, Output, VerseRef } from '@shared/types'
import { formatRef } from '../../../bible/parser'
import { clone, link, q, remember } from '../helpers'
import * as R from '../resolve'
import { anyObject, bool, id, int, nullable, num, object, oneOf, opt, str } from '../schema'
import { ActionError, type ActionEnv, type ActionSpec } from '../types'

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

/** A reference resolved to verses in an installed translation, or a readable refusal. */
export const versesFor = async (env: ActionEnv, refText: string, translationRef?: unknown): Promise<{ ref: string; translation: string; verses: import('@shared/types').Verse[] }> => {
  const translation = translationRef ? (await R.translation(env, translationRef)).id : env.ctx.settings().bible.defaultTranslation
  const refs: VerseRef[] = await env.ctx.invoke('bible:parseRef', refText)
  const ref = refs[0]
  if (!ref) throw new ActionError(`"${refText}" is not a Bible reference. Give it like "John 3:16" or "Romans 8:1-4".`)
  const verses = await env.ctx.invoke('bible:verses', translation, ref)
  if (!verses.length) throw new ActionError(`${formatRef(ref)} has no text in ${translation}.`)
  return { ref: formatRef(ref), translation, verses }
}

/* ---------------------------------------------------------- screen looks */

/** A look's name as people say it: "the Lower third look" is "lower third". */
const lookKey = (name: string): string =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\b(?:the|look|looks|theme|style)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()

/**
 * The looks that were named after a screen, by that screen: "livestream" is
 * the Lower third theme with the Lower third scripture and notes looks, as
 * the successor maps hand them on.
 */
const SCREEN_LOOKS: Record<string, { theme?: string; scripture?: string; notes?: string }> = (() => {
  const out: Record<string, { theme?: string; scripture?: string; notes?: string }> = {}
  for (const [retired, successor] of Object.entries(THEME_SUCCESSORS)) {
    const key = lookKey(retired.replace(/^theme-/, ''))
    out[key] = { ...out[key], theme: successor }
  }
  for (const [retired, successor] of Object.entries(LAYOUT_SUCCESSORS)) {
    const m = /^layout-(.+)-(scripture|notes)$/.exec(retired)
    if (!m) continue
    const key = lookKey(m[1])
    out[key] = { ...out[key], [m[2]]: successor }
  }
  return out
})()

export interface ScreenLook {
  themeId?: string
  scriptureLayoutId?: string
  notesLayoutId?: string
  /** What each part was set to, by name, and the parts that have no look of that name. */
  named: { theme?: string; scripture?: string; notes?: string }
  unmatched: string[]
}

/**
 * A screen's look by name: the slide theme, the scripture look and the AI
 * notes look that share it, set together — "Lower third" is the Lower third
 * theme, the Lower third scripture look and the Lower third notes look. A part
 * with no look of that name is left as it is, and said so.
 */
export const screenLook = async (env: ActionEnv, name: string): Promise<ScreenLook> => {
  const key = lookKey(name)
  if (!key) throw new ActionError('look must name a look, such as "Lower third" or "Clean".')
  const parts = await env.ctx.invoke('library:parts', ['themes', 'layouts'], null)
  const themes = parts.themes ?? []
  const layouts = parts.layouts ?? []
  const byScreen = SCREEN_LOOKS[key]
  const theme = themes.find((t) => lookKey(t.name) === key) ?? (byScreen?.theme ? themes.find((t) => t.id === byScreen.theme) : undefined)
  const pick = (target: 'scripture' | 'notes') =>
    layouts.find((l) => l.target === target && lookKey(l.name) === key) ?? (byScreen?.[target] ? layouts.find((l) => l.id === byScreen[target]) : undefined)
  const scripture = pick('scripture')
  const notes = pick('notes')
  if (!theme && !scripture && !notes) {
    const known = [...new Set([...themes.map((t) => t.name), ...layouts.map((l) => l.name)])]
    throw new ActionError(`There is no look called ${q(name)}. Looks: ${known.join(', ')}.`)
  }
  return {
    ...(theme ? { themeId: theme.id } : {}),
    ...(scripture ? { scriptureLayoutId: scripture.id } : {}),
    ...(notes ? { notesLayoutId: notes.id } : {}),
    named: { ...(theme ? { theme: theme.name } : {}), ...(scripture ? { scripture: scripture.name } : {}), ...(notes ? { notes: notes.name } : {}) },
    unmatched: [...(theme ? [] : ['slide theme']), ...(scripture ? [] : ['scripture look']), ...(notes ? [] : ['AI notes look'])]
  }
}

const OUTPUT_FIELDS = {
  name: opt(str('Name: Main screen, Stage, Livestream…')),
  look: opt(str('The screen’s look by name ("Lower third", "Clean"…): its slide theme, scripture look and AI notes look of that name, set together.')),
  enabled: opt(bool('On or off (off keeps it set up without lighting it).')),
  role: opt(oneOf(['audience', 'stage'], 'audience paints the program through its theme; stage faces the platform and shows a stage layout.')),
  themeId: opt(nullable(id('Slide theme for this screen; null is As designed (no slide theme: slides appear as they were made, the Slide theme menu’s first choice)'))),
  scriptureLayoutId: opt(nullable(id('Scripture look, or a slide theme to set verses in (its Text and Reference boxes, with its camera and panels); null uses the default'))),
  notesLayoutId: opt(nullable(id('AI notes look, or a slide theme to set notes in (its Text box, and its Title box for the label); null uses the default'))),
  stageLayoutId: opt(nullable(id('Stage layout (stage screens)'))),
  background: opt(nullable(str('The screen’s own colour behind everything; null is black. "Green" for a livestream means its keying green, #00b140, not CSS green.'))),
  showTimer: opt(bool('Show the timer on this screen.')),
  blackout: opt(bool('Cut this screen alone to black.')),
  layers: opt(anyObject('{videoInput, media, slides, props, messages}: which program layers this screen paints (true/false each).')),
  displayId: opt(nullable(int('Monitor id from read scope "displays"; null picks one automatically.'))),
  windowed: opt(bool('A placeholder window rather than a monitor.'))
}

const checkOutputPatch = async (a: Record<string, unknown>, env: ActionEnv, current?: Output): Promise<Partial<Output>> => {
  const patch: Partial<Output> = {}
  if (typeof a.name === 'string' && a.name.trim()) patch.name = a.name.trim()
  for (const key of ['enabled', 'showTimer', 'blackout', 'windowed'] as const) if (typeof a[key] === 'boolean') patch[key] = a[key] as boolean
  if (a.role) patch.role = a.role as Output['role']
  // The look first, so a theme or look named on its own still wins.
  if (typeof a.look === 'string') {
    if ((patch.role ?? current?.role) === 'stage') throw new ActionError(`${q(current?.name ?? 'That screen')} is a stage screen: it shows a stage layout (stageLayoutId), not a look.`)
    const look = await screenLook(env, a.look)
    if (look.themeId) patch.themeId = look.themeId
    if (look.scriptureLayoutId) patch.scriptureLayoutId = look.scriptureLayoutId
    if (look.notesLayoutId) patch.notesLayoutId = look.notesLayoutId
  }
  if (a.themeId !== undefined) patch.themeId = a.themeId ? (await R.theme(env, a.themeId)).id : null
  if (a.scriptureLayoutId !== undefined) {
    const notes = a.scriptureLayoutId ? (await R.layouts(env)).find((l) => l.id === a.scriptureLayoutId && l.target === 'notes') : undefined
    if (notes) throw new ActionError(`${q(notes.name)} is an AI notes look, not a scripture one.`)
    patch.scriptureLayoutId = a.scriptureLayoutId ? (await R.verseLook(env, a.scriptureLayoutId)).id : null
  }
  if (a.notesLayoutId !== undefined) {
    const scripture = a.notesLayoutId ? (await R.layouts(env)).find((l) => l.id === a.notesLayoutId && l.target === 'scripture') : undefined
    if (scripture) throw new ActionError(`${q(scripture.name)} is a scripture look, not an AI notes one.`)
    patch.notesLayoutId = a.notesLayoutId ? (await R.verseLook(env, a.notesLayoutId, 'notes')).id : null
  }
  if (a.stageLayoutId !== undefined) patch.stageLayoutId = a.stageLayoutId ? (await R.stageLayout(env, a.stageLayoutId)).id : null
  if (a.background !== undefined) patch.background = typeof a.background === 'string' && a.background.trim() ? a.background.trim() : null
  if (a.layers !== undefined) {
    if (!isRecord(a.layers)) throw new ActionError('layers must be {videoInput, media, slides, props, messages} with true or false.')
    const bad = Object.keys(a.layers).filter((k) => !['videoInput', 'media', 'slides', 'props', 'messages'].includes(k))
    if (bad.length) throw new ActionError(`layers has ${bad.join(', ')}; the layers are videoInput, media, slides, props, messages.`)
    patch.layers = a.layers as unknown as Output['layers']
  }
  if (a.displayId !== undefined) {
    if (a.displayId === null) patch.displayId = null
    else patch.displayId = (await freeDisplay(env, a.displayId, current?.id ?? null)).id
  }
  return patch
}

/**
 * A monitor a screen may be put on: one that exists and that no other screen
 * already drives — the same choice Settings › Outputs offers.
 *
 * Every connected monitor has a screen of its own, so a screen pointed at a
 * taken one was settled off it again by the program, left on no monitor at
 * all, and the action said it had moved it.
 */
const freeDisplay = async (env: ActionEnv, raw: unknown, self: string | null): Promise<{ id: number; label: string }> => {
  const displays = await env.ctx.invoke('program:displays')
  const d = displays.find((x) => x.id === raw)
  if (!d) throw new ActionError(`There is no display ${String(raw)}. Displays: ${displays.map((x) => `${x.label} (${x.id})`).join(', ')}.`)
  const driver = (await R.outputs(env)).find((o) => o.id !== self && !o.windowed && o.displayId === d.id)
  if (driver) {
    /*
     * Not "move it off first": a monitor left without a screen is given a new
     * one at once, so that only made another screen to move — a model tried
     * it five times over. The monitor's own screen is the one to use.
     */
    throw new ActionError(
      `${d.label} is already the monitor of the screen ${q(driver.name)}, and every monitor keeps a screen of its own. ` +
        `To have a screen there, use ${q(driver.name)} itself: rename it (update_output name) and give it the look it needs. A placeholder stays a window.`
    )
  }
  return d
}

const outputLink = link('Outputs', { kind: 'settings', page: 'display', tab: 'Screens' })

/** A saved look by id or by name, or an error that lists them. */
const savedLook = async (env: ActionEnv, idOrName: unknown): Promise<Look> => {
  const wanted = String(idOrName ?? '').trim()
  const { looks } = await env.ctx.invoke('program:looks')
  const look = looks.find((l) => l.id === wanted) ?? looks.find((l) => l.name.toLowerCase() === wanted.toLowerCase())
  if (!look) throw new ActionError(`There is no saved look ${q(wanted)}. Looks: ${looks.map((l) => l.name).join(', ')}.`)
  return look
}

export const outputActions: ActionSpec[] = [
  {
    name: 'show_slide',
    domain: 'output',
    summary: 'Send a slide of an item to the screens (its slide actions run with it).',
    risk: 'live',
    runs: 'main',
    ipc: ['program:show'],
    store: ['goLiveSlide'],
    args: object({ itemId: id('Item'), slide: opt(int('0-based slide index; 0 when left out.', { minimum: 0 })) }),
    async run(a, env) {
      const item = await R.item(env, a.itemId)
      const index = R.slideIndex(item, a.slide ?? 0)
      await env.ctx.invoke('program:show', { type: 'slide', itemId: item.id, slideIndex: index, slide: item.slides[index] })
      return { summary: `Sent ${q(item.name)} slide ${index + 1} to the screens`, data: { itemId: item.id, slide: index } }
    }
  },
  {
    name: 'next_slide',
    domain: 'output',
    summary: 'Go to the next slide on the screens (into the next item of the open playlist at the end).',
    risk: 'live',
    runs: 'renderer',
    store: ['nextSlide'],
    args: object({})
  },
  {
    name: 'previous_slide',
    domain: 'output',
    summary: 'Go back a slide on the screens.',
    risk: 'live',
    runs: 'renderer',
    store: ['prevSlide'],
    args: object({})
  },
  {
    name: 'show_scripture',
    domain: 'output',
    summary: 'Put a Bible passage on the screens, in an installed translation.',
    risk: 'live',
    runs: 'main',
    ipc: ['bible:parseRef', 'bible:verses', 'program:show'],
    notes: 'A translation that is not installed is refused with the installed ones listed; offer those (or installing one) to the operator.',
    args: object({ ref: str('A reference: "John 3:16", "Romans 8:1-4".'), translation: opt(str('Translation abbreviation (KJV…); the one in use when left out.')) }),
    async run(a, env) {
      const found = await versesFor(env, String(a.ref), a.translation)
      await env.ctx.invoke('program:show', { type: 'scripture', verses: found.verses, ref: found.ref, translation: found.translation })
      return { summary: `Showed ${found.ref} (${found.translation})`, data: { ref: found.ref, translation: found.translation, verses: found.verses.length } }
    }
  },
  {
    name: 'show_media',
    domain: 'output',
    summary: 'Put a picture or video on the media layer, under whatever slide is up.',
    risk: 'live',
    runs: 'main',
    ipc: ['program:showMedia'],
    args: object({ assetId: id('Media file') }),
    async run(a, env) {
      const asset = await R.media(env, a.assetId)
      if (asset.kind === 'audio') throw new ActionError(`"${asset.name}" is audio; only pictures and videos go on the media layer.`)
      await env.ctx.invoke('program:showMedia', assetBackground(asset))
      return { summary: `Put ${q(asset.name)} on the media layer` }
    }
  },
  {
    name: 'media_controls',
    domain: 'output',
    summary: 'Play, pause, restart, seek or skip the video on the media layer, or set its loop, sound and volume, on every screen.',
    risk: 'live',
    runs: 'main',
    ipc: ['program:mediaTransport'],
    notes: 'Only a video on the media layer (read scope "program" says what is up and where it is). seek takes seconds from the start; skip takes seconds to move by (negative is back).',
    args: object({
      action: oneOf(['play', 'pause', 'restart', 'seek', 'skip', 'loop', 'sound', 'volume'], 'What to do.'),
      seconds: opt(num('seek: seconds from the start; skip: seconds to move by, negative to go back.')),
      on: opt(bool('loop: loop it; sound: its sound on the audience screens.')),
      level: opt(num('volume: 0 to 1.', { minimum: 0, maximum: 1 }))
    }),
    async run(a, env) {
      const s = await env.ctx.invoke('program:state')
      if (s.media?.type !== 'video') throw new ActionError('There is no video on the media layer.')
      const action = String(a.action) as MediaTransport['action']
      if ((action === 'seek' || action === 'skip') && typeof a.seconds !== 'number') throw new ActionError(`${action} needs seconds.`)
      if ((action === 'loop' || action === 'sound') && typeof a.on !== 'boolean') throw new ActionError(`${action} needs on: true or false.`)
      if (action === 'volume' && typeof a.level !== 'number') throw new ActionError('volume needs a level from 0 to 1.')
      const command: MediaTransport =
        action === 'seek' || action === 'skip'
          ? { action, seconds: a.seconds as number }
          : action === 'loop' || action === 'sound'
            ? { action, on: a.on as boolean }
            : action === 'volume'
              ? { action, level: a.level as number }
              : { action }
      await env.ctx.invoke('program:mediaTransport', command)
      const said: Record<string, string> = {
        play: 'Playing the video',
        pause: 'Paused the video',
        restart: 'Started the video again',
        seek: `Moved the video to ${a.seconds} s`,
        skip: `Moved the video ${(a.seconds as number) < 0 ? 'back' : 'on'} ${Math.abs(a.seconds as number)} s`,
        loop: a.on ? 'The video loops' : 'The video plays once',
        sound: a.on ? 'The video’s sound is on' : 'The video’s sound is off',
        volume: `Video volume ${Math.round((a.level as number) * 100)}%`
      }
      return { summary: said[action] ?? 'Done' }
    }
  },
  {
    name: 'show_ai_note',
    domain: 'output',
    summary: 'Put an AI note from the notes panel on the screens.',
    risk: 'live',
    runs: 'renderer',
    store: ['goLive'],
    args: object({ noteId: str('Note id from read scope "notes".') })
  },
  {
    name: 'show_detection',
    domain: 'output',
    summary: 'Put a verse the transcript raised (Detected panel) on the screens.',
    risk: 'live',
    runs: 'renderer',
    store: ['goLive'],
    args: object({ detectionId: str('Detection id from read scope "detections".') })
  },
  {
    name: 'clear',
    domain: 'output',
    summary: 'Clear the screens: everything, or one layer (slide, media, props, messages, video input, audio).',
    risk: 'live',
    runs: 'main',
    ipc: ['program:clear', 'program:clearSlide', 'program:clearMedia', 'program:clearProps', 'program:clearMessages', 'program:clearVideoInput', 'program:clearAudio'],
    store: ['clearLive', 'clearSlide', 'clearMedia', 'clearProps', 'clearMessages', 'clearVideoInput', 'clearAudio'],
    args: object({ layer: opt(oneOf(['all', 'slide', 'media', 'props', 'messages', 'video_input', 'audio'], 'What to clear; all when left out.')) }),
    async run(a, env) {
      const layer = (a.layer as string | undefined) ?? 'all'
      const key = (
        {
          all: 'program:clear',
          slide: 'program:clearSlide',
          media: 'program:clearMedia',
          props: 'program:clearProps',
          messages: 'program:clearMessages',
          video_input: 'program:clearVideoInput',
          audio: 'program:clearAudio'
        } as const
      )[layer as 'all']
      await env.ctx.invoke(key)
      return { summary: layer === 'all' ? 'Cleared the screens' : `Cleared the ${layer.replace('_', ' ')} layer` }
    }
  },
  {
    name: 'blackout',
    domain: 'output',
    summary: 'Cut every screen to black (on), or bring them back (off).',
    risk: 'live',
    runs: 'main',
    ipc: ['program:blackout'],
    args: object({ on: bool('true: black; false: back.') }),
    async run(a, env) {
      await env.ctx.invoke('program:blackout', a.on === true)
      return { summary: a.on ? 'Blacked out the screens' : 'Brought the screens back from black' }
    }
  },
  {
    name: 'set_output_live',
    domain: 'output',
    summary: 'Turn the audience screens on (open them) or off — the header’s Audience button. The stage screens are set_stage_live.',
    risk: 'live',
    runs: 'main',
    ipc: ['program:setLive'],
    store: ['setAudience'],
    args: object({ live: bool('true: on; false: off.') }),
    async run(a, env) {
      await env.ctx.invoke('program:setLive', a.live === true)
      const state = await env.ctx.invoke('program:state')
      return { summary: state.live ? 'Turned the audience screens on' : 'Turned the audience screens off', data: { live: state.live } }
    }
  },
  {
    name: 'set_stage_live',
    domain: 'output',
    summary: 'Turn the stage screens (the ones facing the platform) on or off — the header’s Stage button, apart from the audience screens.',
    risk: 'live',
    runs: 'main',
    ipc: ['program:setStageLive'],
    store: ['setStage'],
    args: object({ on: bool('true: on; false: off.') }),
    async run(a, env) {
      await env.ctx.invoke('program:setStageLive', a.on === true)
      const state = await env.ctx.invoke('program:state')
      return { summary: state.stageLive ? 'Turned the stage screens on' : 'Turned the stage screens off', data: { stageLive: state.stageLive } }
    }
  },
  {
    name: 'retranslate_live',
    domain: 'output',
    summary: 'Show the verse on the screens in another installed translation.',
    risk: 'live',
    runs: 'main',
    ipc: ['program:retranslate'],
    args: object({ translation: str('Translation abbreviation.') }),
    async run(a, env) {
      const t = await R.translation(env, a.translation)
      const changed = await env.ctx.invoke('program:retranslate', t.id)
      if (!changed) throw new ActionError('There is no verse on the screens to change, or it is already in that translation.')
      return { summary: `The verse on the screens is now in ${t.id}` }
    }
  },
  {
    name: 'identify_screens',
    domain: 'output',
    summary: 'Show each monitor its number, colour and screen name for a few seconds, to tell which connection is which (Identify in Settings → Outputs).',
    risk: 'live',
    runs: 'main',
    ipc: ['program:identifyScreens'],
    args: object({}),
    async run(_a, env) {
      const shown = await env.ctx.invoke('program:identifyScreens')
      return { summary: shown ? `Showed the number and name on ${shown} monitor${shown === 1 ? '' : 's'}` : 'No monitor to show it on', link: outputLink }
    }
  },
  {
    name: 'setup_screens',
    domain: 'output',
    summary: 'Set up the standard four screens in one go: Stage, Confidence monitor, Livestream (green, lower third) and Audience.',
    risk: 'live',
    runs: 'main',
    ipc: ['program:setupScreens'],
    args: object({}),
    async run(_a, env) {
      for (const o of await R.outputs(env)) remember(env, 'output', o.id, o)
      const before = new Set((await R.outputs(env)).map((o) => o.id))
      const outputs = await env.ctx.invoke('program:setupScreens')
      for (const o of outputs) if (!before.has(o.id)) remember(env, 'output', o.id, null)
      return { summary: 'Set up the Stage, Confidence monitor, Livestream and Audience screens', data: { outputs: outputs.map((o) => ({ id: o.id, name: o.name, role: o.role ?? 'audience' })) }, link: outputLink }
    }
  },
  {
    name: 'add_output',
    domain: 'output',
    summary: 'Add a placeholder screen: a window with no monitor behind it. A monitor’s screen comes with the monitor: to use a monitor, change its own screen (update_output).',
    risk: 'change',
    runs: 'main',
    ipc: ['program:addOutput'],
    notes:
      'Every connected monitor already has a screen of its own (read scope "outputs"); "a screen on my second monitor" is that screen, renamed or restyled with update_output. ' +
      'A placeholder is the only screen made here, as Settings › Outputs makes it, and the only kind that can be removed.',
    args: object({ name: str('Name.') }),
    /*
     * Placeholders only, as Settings makes them. This made "screens" on a
     * monitor too: one pointed at a monitor another screen drives was settled
     * off it onto none, and a screen of that kind can never be removed — so
     * it stayed, with no monitor, and undo could not take it back.
     */
    async run(a, env) {
      const made = await env.ctx.invoke('program:addOutput', String(a.name), null, { windowed: true })
      remember(env, 'output', made.id, null)
      return { summary: `Added the placeholder screen ${q(made.name)}`, data: { outputId: made.id }, link: outputLink }
    }
  },
  {
    name: 'update_output',
    domain: 'output',
    summary: 'Change a screen: name, on/off, role, slide theme, scripture/notes look, stage layout, colour, timer, layers, monitor.',
    // Its look is set-up; switching it off, cutting it to black or moving it to another monitor is the screens changing.
    risk: 'change',
    riskFor: (a) => (a.enabled !== undefined || a.blackout !== undefined || a.displayId !== undefined || a.windowed !== undefined ? 'live' : 'change'),
    runs: 'main',
    ipc: ['program:updateOutput'],
    notes:
      'When the operator speaks of a screen’s look ("use the lower third look"), give look: the slide theme, scripture look and AI notes look of that name are set together. ' +
      'themeId, scriptureLayoutId and notesLayoutId set one part alone. Switching a screen on or off, its blackout, or its monitor change the screens: pass explicit for those. ' +
      'A monitor’s screen made a window leaves the monitor, which gets a new screen at once: to put a named screen on a monitor, rename that monitor’s own screen.',
    args: object({ outputId: id('Screen'), ...OUTPUT_FIELDS }),
    async run(a, env) {
      const before = await R.output(env, a.outputId)
      const patch = await checkOutputPatch(a, env, before)
      if (Object.keys(patch).length === 0) throw new ActionError('Nothing to change: give at least one field.')
      remember(env, 'output', before.id, before)
      const saved = await env.ctx.invoke('program:updateOutput', before.id, patch)
      const look = typeof a.look === 'string' ? await screenLook(env, a.look) : null
      return {
        summary: look ? `Gave the screen ${q(saved.name)} the ${q(Object.values(look.named)[0] ?? String(a.look))} look` : `Updated the screen ${q(saved.name)}`,
        data: {
          output: saved,
          ...(look ? { look: look.named, ...(look.unmatched.length ? { leftAsItWas: look.unmatched } : {}) } : {})
        },
        link: outputLink
      }
    }
  },
  /* --------------------------------------------- saved looks (ProPresenter's Looks) */
  {
    name: 'use_look',
    domain: 'output',
    summary: 'Switch every audience screen to a saved look: its layers and themes.',
    risk: 'live',
    runs: 'main',
    ipc: ['program:applyLook'],
    notes: 'A saved look (read scope "looks") is not the same as update_output’s look, which names a set of themes for one screen.',
    args: object({ lookId: id('Saved look, by id or name') }),
    async run(a, env) {
      const look = await savedLook(env, a.lookId)
      remember(env, 'looks', 'looks', await env.ctx.invoke('program:looks'))
      await env.ctx.invoke('program:applyLook', look.id)
      return { summary: `Switched the screens to the look ${q(look.name)}`, link: outputLink }
    }
  },
  {
    name: 'new_look',
    domain: 'output',
    summary: 'Save the audience screens as they are now as a new look.',
    risk: 'change',
    runs: 'main',
    ipc: ['program:newLook'],
    args: object({ name: str('Name, such as Worship or Sermon') }),
    async run(a, env) {
      remember(env, 'looks', 'looks', await env.ctx.invoke('program:looks'))
      const look = await env.ctx.invoke('program:newLook', String(a.name))
      return { summary: `Saved the screens as the look ${q(look.name)}`, data: { look }, link: outputLink }
    }
  },
  {
    name: 'update_look',
    domain: 'output',
    summary: 'Rename a saved look, or change one screen in it: layers, slide theme, scripture or AI notes look. The live look changes the screens at once.',
    risk: 'change',
    riskFor: (a) => (a.outputId ? 'live' : 'change'),
    runs: 'main',
    ipc: ['program:saveLook'],
    args: object({
      lookId: id('Saved look, by id or name'),
      name: opt(str('New name')),
      outputId: opt(id('Audience screen to change in this look')),
      layers: opt(anyObject('{videoInput, media, slides, props, messages}: true/false each, for that screen.')),
      themeId: opt(nullable(id('Slide theme for that screen in this look; null is As designed (no slide theme: slides appear as they were made, the Slide theme menu’s first choice)'))),
      scriptureLayoutId: opt(nullable(id('Scripture look for that screen, or a slide theme to set verses in; null uses the default'))),
      notesLayoutId: opt(nullable(id('AI notes look for that screen, or a slide theme to set notes in; null uses the default')))
    }),
    async run(a, env) {
      const look = await savedLook(env, a.lookId)
      const next = { ...look, screens: { ...look.screens } }
      if (typeof a.name === 'string' && a.name.trim()) next.name = a.name.trim()
      const touches = ['layers', 'themeId', 'scriptureLayoutId', 'notesLayoutId'].some((k) => a[k] !== undefined)
      if (touches) {
        if (!a.outputId) throw new ActionError('Give outputId: the screen in this look to change.')
        const output = await R.output(env, a.outputId)
        if ((output.role ?? 'audience') === 'stage') throw new ActionError(`${q(output.name)} is a stage screen: it shows a stage layout, and no look sets it.`)
        const screen = next.screens[output.id] ?? {
          layers: { ...output.layers },
          themeId: output.themeId,
          scriptureLayoutId: output.scriptureLayoutId,
          notesLayoutId: output.notesLayoutId
        }
        next.screens[output.id] = {
          layers: a.layers !== undefined ? { ...screen.layers, ...(a.layers as object) } : screen.layers,
          themeId: a.themeId !== undefined ? (a.themeId ? (await R.theme(env, a.themeId)).id : null) : screen.themeId,
          scriptureLayoutId: a.scriptureLayoutId !== undefined ? (a.scriptureLayoutId ? (await R.verseLook(env, a.scriptureLayoutId)).id : null) : screen.scriptureLayoutId,
          notesLayoutId: a.notesLayoutId !== undefined ? (a.notesLayoutId ? (await R.verseLook(env, a.notesLayoutId, 'notes')).id : null) : screen.notesLayoutId
        }
      } else if (next.name === look.name) throw new ActionError('Nothing to change: give a name, or an outputId with what to change on it.')
      remember(env, 'looks', 'looks', await env.ctx.invoke('program:looks'))
      const saved = await env.ctx.invoke('program:saveLook', next)
      return { summary: `Updated the look ${q(saved.name)}`, data: { look: saved }, link: outputLink }
    }
  },
  {
    name: 'remove_look',
    domain: 'output',
    summary: 'Remove a saved look (the screens need one; the live one gives way to the first left).',
    risk: 'destructive',
    runs: 'main',
    ipc: ['program:removeLook'],
    args: object({ lookId: id('Saved look, by id or name') }),
    async describeCall(a, env) {
      return `Remove the look ${q((await savedLook(env, a.lookId)).name)}`
    },
    async run(a, env) {
      const look = await savedLook(env, a.lookId)
      remember(env, 'looks', 'looks', await env.ctx.invoke('program:looks'))
      await env.ctx.invoke('program:removeLook', look.id)
      return { summary: `Removed the look ${q(look.name)}` }
    }
  },
  {
    name: 'remove_output',
    domain: 'output',
    summary: 'Remove a placeholder screen (a connected monitor can only be switched off).',
    risk: 'destructive',
    runs: 'main',
    ipc: ['program:removeOutput'],
    args: object({ outputId: id('Screen') }),
    async describeCall(a, env) {
      return `Remove the screen ${q((await R.output(env, a.outputId)).name)}`
    },
    async run(a, env) {
      const output = await R.output(env, a.outputId)
      const looks = await env.ctx.invoke('program:looks')
      await env.ctx.invoke('program:removeOutput', output.id)
      // The saved looks lose the screen with it. Undo puts the screen back first (the newest change is undone first), then the looks that held it.
      remember(env, 'looks', 'looks', looks)
      remember(env, 'output', output.id, clone(output), true)
      return { summary: `Removed the screen ${q(output.name)}` }
    }
  },
  {
    name: 'set_output_display',
    domain: 'output',
    summary: 'Choose the monitor the main output uses (null: pick automatically).',
    risk: 'live',
    runs: 'main',
    ipc: ['program:setDisplay'],
    store: ['setDisplay'],
    args: object({ displayId: nullable(int('Monitor id from read scope "displays".')) }),
    async run(a, env) {
      if (a.displayId !== null) {
        const displays = await env.ctx.invoke('program:displays')
        if (!displays.some((d) => d.id === a.displayId)) throw new ActionError(`There is no display ${String(a.displayId)}.`)
      }
      remember(env, 'settings', 'display.displayId', { display: { displayId: env.ctx.settings().display.displayId } })
      await env.ctx.invoke('program:setDisplay', (a.displayId as number | null) ?? null)
      return { summary: a.displayId === null ? 'The output picks its monitor itself' : `The output uses display ${String(a.displayId)}` }
    }
  }
]

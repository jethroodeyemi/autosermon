/**
 * What the screens show, and the screens themselves: sending a slide, a verse
 * or media out, clearing layers, output on and off, and each
 * screen's role, look, layers, colour, stage layout and display (Settings ›
 * Outputs and the Program panel).
 */
import { tr, trn } from '../../../../../shared/i18n'
import { shownRef } from '../../../../../shared/book-name'
import { LAYOUT_SUCCESSORS, THEME_SUCCESSORS } from '@shared/defaults'
import { lookScreenOf } from '@shared/looks'
import { plainWords } from '@shared/words'
import { SCREEN_SPLITS, freePart, keptSize, partsOverlap, readTarget, targetText } from '@shared/sizes'
import { assetBackground } from '@shared/media'
import { isAudienceOutput, isLiveOutput } from '@shared/stage'
import { liveScreenSources } from '@shared/switcher'
import type { DisplayInfo, Look, MediaTransport, Output, ScreenTarget, Theme, VerseRef } from '@shared/types'
import { formatRef } from '../../../bible/parser'
import { buildSize } from '../build'
import { clone, link, q, remember } from '../helpers'
import * as R from '../resolve'
import { anyObject, bool, id, int, nullable, num, object, objectOrText, oneOf, opt, str } from '../schema'
import { ActionError, type ActionEnv, type ActionSpec } from '../types'
import { pickSource } from './live'

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

const CLEARED: Record<string, string> = {
  get slide() { return tr('Cleared the slide layer') },
  get media() { return tr('Cleared the media layer') },
  get props() { return tr('Cleared the props layer') },
  get messages() { return tr('Cleared the messages layer') },
  get video_input() { return tr('Cleared the video input layer') },
  get audio() { return tr('Cleared the audio layer') }
}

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
  plainWords(name)
    .join(' ')
    .replace(/\b(?:the|look|looks|theme|style)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()

/**
 * The looks that were named after a screen, by that screen: "livestream" is
 * the Lower third theme with the Lower third scripture and AI notes themes,
 * as the successor maps hand them on.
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
 * A screen's look by name: the theme its slides wear and the themes its
 * verses and AI notes are set in, of that name, set together — "Lower third"
 * is the Lower third theme, and the Lower third themes made for verses and
 * for AI notes (filed in Scripture and AI notes). A part with no theme of
 * that name is left as it is, and said so.
 */
export const screenLook = async (env: ActionEnv, name: string): Promise<ScreenLook> => {
  const key = lookKey(name)
  if (!key) throw new ActionError('look must name a look, such as "Lower third" or "Clean".')
  const [themes, categories] = await Promise.all([R.themes(env), R.themeCategories(env)])
  const byScreen = SCREEN_LOOKS[key]
  const named = (use: 'slides' | 'scripture' | 'notes', fallback?: string): Theme | undefined =>
    themes.find((t) => R.themeUse(t, categories) === use && lookKey(t.name) === key) ?? (fallback ? themes.find((t) => t.id === fallback) : undefined)
  const theme = named('slides', byScreen?.theme)
  const scripture = named('scripture', byScreen?.scripture)
  const notes = named('notes', byScreen?.notes)
  if (!theme && !scripture && !notes) {
    const known = [...new Set(themes.map((t) => t.name))]
    throw new ActionError(`There is no look called ${q(name)}. Looks: ${known.join(', ')}.`)
  }
  return {
    ...(theme ? { themeId: theme.id } : {}),
    ...(scripture ? { scriptureLayoutId: scripture.id } : {}),
    ...(notes ? { notesLayoutId: notes.id } : {}),
    named: { ...(theme ? { theme: theme.name } : {}), ...(scripture ? { scripture: scripture.name } : {}), ...(notes ? { notes: notes.name } : {}) },
    unmatched: [...(theme ? [] : ['theme']), ...(scripture ? [] : ['scripture theme']), ...(notes ? [] : ['AI notes theme'])]
  }
}

const TARGET_FIELD = opt(
  nullable(
    anyObject(
      'Output target: the part of its monitor the screen fills, for a monitor that feeds a video wall or an image splitter: {split: 2x1 | 3x1 | 2x2, part (0-based, left to right, then down)} or {split: custom, rect: {x, y, w, h} in the monitor’s pixels}; null is all of it. Each part can have a screen of its own.'
    )
  )
)
const PLACEHOLDER_SIZE = opt(objectOrText('A placeholder’s size in pixels, {width, height}; 1920×1080 unless set. A monitor’s screen has its monitor’s size, or its part’s.'))

const OUTPUT_FIELDS = {
  name: opt(str('Name: Main screen, Stage, Livestream…')),
  look: opt(str('The screen’s look by name ("Lower third", "Clean"…): its theme and the themes its verses and AI notes are set in, of that name, set together.')),
  enabled: opt(bool('On or off (off keeps it set up without lighting it).')),
  role: opt(oneOf(['audience', 'stage', 'live'], 'audience paints the program through its theme; stage faces the platform and shows a stage layout; live shows the picture of the Live page’s switcher.')),
  source: opt(str('What a live screen shows: program, preview, multiview, clean (the program without keys, on this computer’s switcher) or one of the switcher’s sources; program unless set.')),
  themeId: opt(nullable(id('Theme for this screen’s slides; null is As designed (no theme: slides appear as they were made, the Theme menu’s first choice)'))),
  scriptureLayoutId: opt(nullable(id('Theme verses are set in (set_scripture_theme also chooses its boxes); null uses the default'))),
  notesLayoutId: opt(nullable(id('Theme AI notes are set in (set_notes_theme also chooses its boxes); null uses the default'))),
  stageLayoutId: opt(nullable(id('Stage layout (stage screens)'))),
  background: opt(nullable(str('The screen’s own colour behind everything; null is black. "Green" for a livestream means its keying green, #00b140, not CSS green.'))),
  layers: opt(anyObject('{videoInput, media, slides, props, messages}: which program layers this screen paints (true/false each).')),
  displayId: opt(nullable(int('Monitor id from read scope "displays"; null picks one automatically.'))),
  target: TARGET_FIELD,
  size: PLACEHOLDER_SIZE,
  windowed: opt(bool('A placeholder window rather than a monitor.'))
}

const checkOutputPatch = async (a: Record<string, unknown>, env: ActionEnv, current?: Output): Promise<Partial<Output>> => {
  const patch: Partial<Output> = {}
  if (typeof a.name === 'string' && a.name.trim()) patch.name = a.name.trim()
  for (const key of ['enabled', 'windowed'] as const) if (typeof a[key] === 'boolean') patch[key] = a[key] as boolean
  if (a.role) patch.role = a.role as Output['role']
  // The look first, so a theme or look named on its own still wins.
  if (typeof a.look === 'string') {
    const role = patch.role ?? current?.role
    if (role === 'stage') throw new ActionError(`${q(current?.name ?? 'That screen')} is a stage screen: it shows a stage layout (stageLayoutId), not a look.`)
    if (role === 'live') throw new ActionError(`${q(current?.name ?? 'That screen')} is a live screen: it shows the switcher (source), not a look.`)
    const look = await screenLook(env, a.look)
    if (look.themeId) patch.themeId = look.themeId
    if (look.scriptureLayoutId) patch.scriptureLayoutId = look.scriptureLayoutId
    if (look.notesLayoutId) patch.notesLayoutId = look.notesLayoutId
  }
  if (a.themeId !== undefined) patch.themeId = a.themeId ? (await R.theme(env, a.themeId, 'slides')).id : null
  if (a.scriptureLayoutId !== undefined) patch.scriptureLayoutId = a.scriptureLayoutId ? (await R.verseTheme(env, a.scriptureLayoutId)).id : null
  if (a.notesLayoutId !== undefined) patch.notesLayoutId = a.notesLayoutId ? (await R.verseTheme(env, a.notesLayoutId, 'notes')).id : null
  if (a.stageLayoutId !== undefined) patch.stageLayoutId = a.stageLayoutId ? (await R.stageLayout(env, a.stageLayoutId)).id : null
  if (a.source !== undefined) {
    if (!isLiveOutput({ role: patch.role ?? current?.role })) throw new ActionError(`${q(current?.name ?? 'That screen')} is not a live screen: give role live too.`)
    patch.liveSource = pickSource(a.source, liveScreenSources((await env.ctx.invoke('stream:state')).switcher)).key
  }
  if (a.background !== undefined) patch.background = typeof a.background === 'string' && a.background.trim() ? a.background.trim() : null
  if (a.layers !== undefined) {
    if (!isRecord(a.layers)) throw new ActionError('layers must be {videoInput, media, slides, props, messages} with true or false.')
    const bad = Object.keys(a.layers).filter((k) => !['videoInput', 'media', 'slides', 'props', 'messages'].includes(k))
    if (bad.length) throw new ActionError(`layers has ${bad.join(', ')}; the layers are videoInput, media, slides, props, messages.`)
    patch.layers = a.layers as unknown as Output['layers']
  }
  if (a.displayId !== undefined) {
    if (a.displayId === null) patch.displayId = null
    else patch.displayId = (await freeDisplay(env, a.displayId, current?.id ?? null, a.target)).id
  }
  const windowed = patch.windowed ?? current?.windowed ?? false
  if (a.size !== undefined) {
    if (!windowed) throw new ActionError(`${q(current?.name ?? 'That screen')} has its monitor’s size. Only a placeholder’s size can be set; target gives a screen part of its monitor.`)
    patch.size = keptSize(buildSize(a.size))
  }
  if (a.target !== undefined) {
    if (windowed) throw new ActionError(`${q(current?.name ?? 'That screen')} is a placeholder, with no monitor to fill part of. Give it a size.`)
    const target = targetFrom(a.target)
    // The part itself, on the monitor it is on already: another screen's is not taken.
    if (a.displayId === undefined && typeof current?.displayId === 'number') await freeDisplay(env, current.displayId, current.id, target)
    patch.target = target
  }
  return patch
}

/** The part of a monitor a call names, or a refusal that lists them. */
const targetFrom = (raw: unknown): ScreenTarget | null => {
  if (raw === null) return null
  const target = readTarget(raw)
  if (!target) throw new ActionError(`target must be {split: ${SCREEN_SPLITS.map((s) => s.split).join(' | ')}, part}, {split: custom, rect: {x, y, w, h}}, or null.`)
  return target
}

/**
 * A monitor a screen may be put on: one that exists and that no other screen
 * already drives, or that has the part asked for free — the same choice
 * Settings › Outputs offers.
 *
 * Every connected monitor has a screen of its own, so a screen pointed at a
 * taken one was settled off it again by the program, left on no monitor at
 * all, and the action said it had moved it.
 */
const freeDisplay = async (env: ActionEnv, raw: unknown, self: string | null, target?: unknown): Promise<DisplayInfo> => {
  const displays = await env.ctx.invoke('program:displays')
  const d = displays.find((x) => x.id === raw)
  if (!d) throw new ActionError(`There is no display ${String(raw)}. Displays: ${displays.map((x) => `${x.label} (${x.id})`).join(', ')}.`)
  const there = (await R.outputs(env)).filter((o) => o.id !== self && !o.windowed && o.displayId === d.id)
  const part = target === undefined ? freePart(there.map((o) => o.target), d.size) : targetFrom(target)
  const driver = there.find((o) => partsOverlap(o.target, part, d.size))
  if (driver && (driver.target || part)) {
    throw new ActionError(`${targetText(part)} of ${d.label} is already used by the screen ${q(driver.name)} (${targetText(driver.target)}). Give another part, or change that screen’s target first.`)
  }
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

const outputLink = (): ReturnType<typeof link> => link(tr('Outputs'), { kind: 'settings', page: 'display', tab: 'Screens' })

/** A saved look by id or by name, or an error that lists them. */
export const savedLook = async (env: ActionEnv, idOrName: unknown): Promise<Look> => {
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
      return { summary: tr('Sent {name} slide {n} to the screens', { name: q(item.name), n: index + 1 }), data: { itemId: item.id, slide: index } }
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
      return { summary: tr('Showed {ref} ({translation})', { ref: shownRef(found.ref, found.verses), translation: found.translation }), data: { ref: found.ref, translation: found.translation, verses: found.verses.length } }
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
      return { summary: tr('Put {name} on the media layer', { name: q(asset.name) }) }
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
        play: tr('Playing the video'),
        pause: tr('Paused the video'),
        restart: tr('Started the video again'),
        seek: tr('Moved the video to {seconds} s', { seconds: Number(a.seconds) }),
        skip: (a.seconds as number) < 0 ? tr('Moved the video back {seconds} s', { seconds: Math.abs(a.seconds as number) }) : tr('Moved the video on {seconds} s', { seconds: Number(a.seconds) }),
        loop: a.on ? tr('The video loops') : tr('The video plays once'),
        sound: a.on ? tr('The video’s sound is on') : tr('The video’s sound is off'),
        volume: tr('Video volume {percent}%', { percent: Math.round((a.level as number) * 100) })
      }
      return { summary: said[action] ?? tr('Done') }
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
      return { summary: layer === 'all' ? tr('Cleared the screens') : CLEARED[layer] }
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
      return { summary: state.live ? tr('Turned the audience screens on') : tr('Turned the audience screens off'), data: { live: state.live } }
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
      return { summary: state.stageLive ? tr('Turned the stage screens on') : tr('Turned the stage screens off'), data: { stageLive: state.stageLive } }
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
      return { summary: tr('The verse on the screens is now in {id}', { id: t.id }) }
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
      return { summary: shown ? trn(shown, 'Showed the number and name on {n} monitor', 'Showed the number and name on {n} monitors') : tr('No monitor to show it on'), link: outputLink() }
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
      return { summary: tr('Set up the Stage, Confidence monitor, Livestream and Audience screens'), data: { outputs: outputs.map((o) => ({ id: o.id, name: o.name, role: o.role ?? 'audience' })) }, link: outputLink() }
    }
  },
  {
    name: 'add_output',
    domain: 'output',
    summary: 'Add a placeholder screen, a window with no monitor behind it; or, with displayId, a screen on a free part of a monitor. A monitor’s own screen comes with the monitor: to use a monitor, change that one (update_output).',
    risk: 'change',
    runs: 'main',
    ipc: ['program:addOutput'],
    notes:
      'Every connected monitor already has a screen of its own (read scope "outputs"); "a screen on my second monitor" is that screen, renamed or restyled with update_output. ' +
      'A placeholder is made here, as Settings › Outputs makes it. With displayId, the screens there must use part of the monitor (update_output target, such as {split: 2x1, part: 0}): the new one takes the part named in target, or the first one free.',
    args: object({ name: str('Name.'), size: PLACEHOLDER_SIZE, displayId: opt(int('Monitor to add it to, id from read scope "displays", when the screens there use only part of it.')), target: TARGET_FIELD }),
    /*
     * A placeholder, or a screen on a part of a monitor nobody uses, as
     * Settings makes them. This made "screens" on a taken monitor too: one was
     * settled off it onto none, and a screen of that kind can never be removed
     * — so it stayed, with no monitor, and undo could not take it back.
     */
    async run(a, env) {
      if (a.displayId !== undefined) {
        if (a.size !== undefined) throw new ActionError('A screen on a monitor has the size of its part. size is for a placeholder.')
        const display = await freeDisplay(env, a.displayId, null, a.target)
        const made = await env.ctx.invoke('program:addOutput', String(a.name), display.id, a.target === undefined ? {} : { target: targetFrom(a.target) })
        remember(env, 'output', made.id, null)
        return { summary: tr('Added the screen {name} on {monitor} ({target})', { name: q(made.name), monitor: display.label, target: targetText(made.target) }), data: { outputId: made.id, target: made.target ?? null }, link: outputLink() }
      }
      if (a.target !== undefined) throw new ActionError('target is a part of a monitor: give displayId too.')
      const made = await env.ctx.invoke('program:addOutput', String(a.name), null, { windowed: true, ...(a.size === undefined ? {} : { size: buildSize(a.size) }) })
      remember(env, 'output', made.id, null)
      return { summary: tr('Added the placeholder screen {name}', { name: q(made.name) }), data: { outputId: made.id }, link: outputLink() }
    }
  },
  {
    name: 'update_output',
    domain: 'output',
    summary: 'Change a screen: name, on/off, role, theme, the themes its verses and AI notes are set in, stage layout, what a live screen shows, colour, layers, monitor, the part of the monitor it fills, a placeholder’s size.',
    // Its look is set-up; switching it off or moving it to another monitor is the screens changing.
    risk: 'change',
    riskFor: (a) => (['enabled', 'displayId', 'windowed', 'target', 'size', 'source'].some((k) => a[k] !== undefined) ? 'live' : 'change'),
    runs: 'main',
    ipc: ['program:updateOutput'],
    notes:
      'When the operator speaks of a screen’s look ("use the lower third look"), give look: the theme, scripture theme and AI notes theme of that name are set together. ' +
      'themeId, scriptureLayoutId and notesLayoutId set one part alone (set_scripture_theme and set_notes_theme also choose which text boxes take the words). Switching a screen on or off, or its monitor, changes the screens: pass explicit for those. ' +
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
        summary: look ? tr('Gave the screen {name} the {name2} look', { name: q(saved.name), name2: q(Object.values(look.named)[0] ?? String(a.look)) }) : tr('Updated the screen {name}', { name: q(saved.name) }),
        data: {
          output: saved,
          ...(look ? { look: look.named, ...(look.unmatched.length ? { leftAsItWas: look.unmatched } : {}) } : {})
        },
        link: outputLink()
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
      return { summary: tr('Switched the screens to the look {name}', { name: q(look.name) }), link: outputLink() }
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
      return { summary: tr('Saved the screens as the look {name}', { name: q(look.name) }), data: { look }, link: outputLink() }
    }
  },
  {
    name: 'update_look',
    domain: 'output',
    summary: 'Rename a saved look, or change one screen in it: layers, theme, the themes verses and AI notes are set in. The live look changes the screens at once.',
    risk: 'change',
    riskFor: (a) => (a.outputId ? 'live' : 'change'),
    runs: 'main',
    ipc: ['program:saveLook'],
    args: object({
      lookId: id('Saved look, by id or name'),
      name: opt(str('New name')),
      outputId: opt(id('Audience screen to change in this look')),
      layers: opt(anyObject('{videoInput, media, slides, props, messages}: true/false each, for that screen.')),
      themeId: opt(nullable(id('Theme for that screen’s slides in this look; null is As designed (no theme: slides appear as they were made, the Theme menu’s first choice)'))),
      scriptureLayoutId: opt(nullable(id('Theme verses are set in on that screen (set_scripture_theme with lookId also chooses its boxes); null uses the default'))),
      notesLayoutId: opt(nullable(id('Theme AI notes are set in on that screen (set_notes_theme with lookId also chooses its boxes); null uses the default')))
    }),
    async run(a, env) {
      const look = await savedLook(env, a.lookId)
      const next = { ...look, screens: { ...look.screens } }
      if (typeof a.name === 'string' && a.name.trim()) next.name = a.name.trim()
      const touches = ['layers', 'themeId', 'scriptureLayoutId', 'notesLayoutId'].some((k) => a[k] !== undefined)
      if (touches) {
        if (!a.outputId) throw new ActionError('Give outputId: the screen in this look to change.')
        const output = await R.output(env, a.outputId)
        if (!isAudienceOutput(output)) throw new ActionError(`${q(output.name)} is a ${output.role} screen: no look sets it.`)
        // Which boxes take the verse and the note stay as they are: set_scripture_theme and set_notes_theme change them.
        const screen = next.screens[output.id] ?? lookScreenOf(output)
        next.screens[output.id] = {
          ...screen,
          layers: a.layers !== undefined ? { ...screen.layers, ...(a.layers as object) } : screen.layers,
          themeId: a.themeId !== undefined ? (a.themeId ? (await R.theme(env, a.themeId, 'slides')).id : null) : screen.themeId,
          scriptureLayoutId: a.scriptureLayoutId !== undefined ? (a.scriptureLayoutId ? (await R.verseTheme(env, a.scriptureLayoutId)).id : null) : screen.scriptureLayoutId,
          notesLayoutId: a.notesLayoutId !== undefined ? (a.notesLayoutId ? (await R.verseTheme(env, a.notesLayoutId, 'notes')).id : null) : screen.notesLayoutId
        }
      } else if (next.name === look.name) throw new ActionError('Nothing to change: give a name, or an outputId with what to change on it.')
      remember(env, 'looks', 'looks', await env.ctx.invoke('program:looks'))
      const saved = await env.ctx.invoke('program:saveLook', next)
      return { summary: tr('Updated the look {name}', { name: q(saved.name) }), data: { look: saved }, link: outputLink() }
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
      return tr('Remove the look {name}', { name: q((await savedLook(env, a.lookId)).name) })
    },
    async run(a, env) {
      const look = await savedLook(env, a.lookId)
      remember(env, 'looks', 'looks', await env.ctx.invoke('program:looks'))
      await env.ctx.invoke('program:removeLook', look.id)
      return { summary: tr('Removed the look {name}', { name: q(look.name) }) }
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
      return tr('Remove the screen {name}', { name: q((await R.output(env, a.outputId)).name) })
    },
    async run(a, env) {
      const output = await R.output(env, a.outputId)
      const looks = await env.ctx.invoke('program:looks')
      await env.ctx.invoke('program:removeOutput', output.id)
      // The saved looks lose the screen with it. Undo puts the screen back first (the newest change is undone first), then the looks that held it.
      remember(env, 'looks', 'looks', looks)
      remember(env, 'output', output.id, clone(output), true)
      return { summary: tr('Removed the screen {name}', { name: q(output.name) }) }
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
      return { summary: a.displayId === null ? tr('The output picks its monitor itself') : tr('The output uses display {displayId}', { displayId: String(a.displayId) }) }
    }
  }
]

/**
 * Running a slide's actions as it goes live, and a macro's when it is run.
 *
 * The program service decides when (only for a slide that is sent live, never
 * for a repaint or a sync peer's mirror) and in which phase; this file does
 * each action through the same calls the desk's own buttons make — Clear all,
 * the media dock, the Props and Messages panes, the timers' transport, the
 * stage controls, the Audio tab, the Stream page and the Recorder.
 * Everything it reaches arrives as `ActionTargets`, so the order and the
 * skipping can be tested without a program behind them.
 *
 * A Macro action is the macro's own actions, in place (expandMacros), so a
 * slide that runs a macro with a Clear all in it still keeps the slide up.
 *
 * An action whose target has gone — a deleted prop, message, picture, session,
 * macro, input or stage screen — is skipped and logged, never shouted about
 * mid-service.
 */
import type { Background, Id, Macro, MediaAsset, Message, MessageTheme, Prop, SlideAction } from '../../shared/types'
import { coerceSlideActions, expandMacros, runsBefore } from '../../shared/slide-actions'
import { assetBackground } from '../../shared/media'

type SwitcherAction = Extract<SlideAction, { kind: 'switcher' }>

/** What a Switcher action asks of the Stream page's switcher: the action without its id and kind. */
export type SwitcherCall = SwitcherAction extends infer A ? (A extends SwitcherAction ? Omit<A, 'id' | 'kind'> : never) : never

export interface ActionTargets {
  /* The program's layers. */
  clearAll: () => void
  clearSlide: () => void
  clearMedia: () => void
  clearProps: () => void
  clearMessages: () => void
  clearVideoInput: () => void
  clearAudio: () => void
  showMedia: (media: Background) => void
  showProp: (prop: Prop) => void
  hideProp: (id: Id) => void
  showMessage: (message: Message, theme: MessageTheme, values: Record<string, string>) => void
  hideMessage: (id: Id) => void
  setStageMessage: (text: string | null) => void
  setStageLayout: (outputId: Id | null, layoutId: Id) => void

  /* What the actions name, looked up now rather than when they were made. */
  asset: (id: Id) => MediaAsset | undefined
  prop: (id: Id) => Prop | undefined
  message: (id: Id) => Message | undefined
  messageTheme: (message: Message) => MessageTheme | undefined
  /** Whether a screen is still in the output list. */
  output: (id: Id) => boolean
  /** Whether a stage layout is still in the library; absent when the library cannot say. */
  stageLayout?: (id: Id) => boolean
  /** Puts every audience screen in a saved look; false when the look has gone. Absent where there are no looks. */
  applyLook?: (id: Id) => boolean
  timer?: {
    start: () => void
    pause: () => void
    reset: () => void
    next: (options?: { screens?: boolean }) => void
    startSession: (id: Id, timing?: { began?: number }, options?: { screens?: boolean }) => void
    hasSession: (id: Id) => boolean
  }
  /** The timers, for a Timer action that names one. */
  timers?: { has: (id: Id) => boolean; start: (id: Id) => void; pause: (id: Id) => void; reset: (id: Id) => void }
  /** A macro by id, for a Macro action; absent where there are none. */
  macro?: (id: Id) => Macro | undefined
  /** Whether a video input is still in Settings → Inputs, and putting one up. */
  videoInput?: (id: Id) => boolean
  showVideoInput?: (id: Id) => void
  /** Plays an audio file from the media library from the start. */
  playAudio?: (asset: MediaAsset) => void
  /** The stream or a recording, started or stopped; how it went is the Stream page's and the Recorder's to show. */
  capture?: (target: 'stream' | 'recording', op: 'start' | 'stop') => void
  /** The Stream page's switcher; false when it cannot (no such source, no ATEM). */
  switcher?: (call: SwitcherCall) => boolean

  log: (message: string) => void
}

/** Which actions a pass runs: the clears that come before the slide, or everything after it. */
export type ActionPhase = 'before' | 'after'

const describe = (err: unknown): string => (err instanceof Error ? err.message : String(err))

/** Runs one action; false when it was skipped because what it names has gone. */
const runOne = (action: SlideAction, t: ActionTargets): boolean => {
  const skip = (why: string): false => {
    t.log(`slide action skipped: ${why}`)
    return false
  }
  switch (action.kind) {
    case 'clear':
      if (action.target === 'all') t.clearAll()
      else if (action.target === 'slide') t.clearSlide()
      else if (action.target === 'media') t.clearMedia()
      else if (action.target === 'props') t.clearProps()
      else if (action.target === 'videoInput') t.clearVideoInput()
      else if (action.target === 'audio') t.clearAudio()
      else t.clearMessages()
      return true

    case 'media': {
      const asset = t.asset(action.assetId)
      if (!asset) return skip(`media ${action.assetId} is no longer in the library`)
      // An audio file has nothing to paint, and the media layer is a picture.
      if (asset.kind !== 'image' && asset.kind !== 'video') return skip(`${asset.name} is not a picture or a video`)
      t.showMedia(assetBackground(asset))
      return true
    }

    case 'prop': {
      // Hiding needs nothing from the library: a prop deleted while it was up still comes down.
      if (!action.show) {
        t.hideProp(action.propId)
        return true
      }
      const prop = t.prop(action.propId)
      if (!prop) return skip(`prop ${action.propId} is no longer in the library`)
      t.showProp(prop)
      return true
    }

    case 'message': {
      if (!action.show) {
        t.hideMessage(action.messageId)
        return true
      }
      const message = t.message(action.messageId)
      if (!message) return skip(`message ${action.messageId} is no longer in the library`)
      const theme = t.messageTheme(message)
      if (!theme) return skip(`there is no message theme to show “${message.name}” in`)
      // With what was typed into it last time, as the Messages pane shows it.
      t.showMessage(message, theme, { ...message.values })
      return true
    }

    case 'timer': {
      if (action.timerId) {
        if (action.op === 'next' || !t.timers?.has(action.timerId)) return skip(`timer ${action.timerId} is no longer in the library`)
        t.timers[action.op](action.timerId)
        return true
      }
      const timer = t.timer
      if (!timer) return skip('the timer is not running yet')
      if (action.op === 'start' && action.sessionId) {
        if (!timer.hasSession(action.sessionId)) return skip(`session ${action.sessionId} is not in the loaded schedule`)
        timer.startSession(action.sessionId, {}, { screens: false })
      } else if (action.op === 'start') timer.start()
      else if (action.op === 'pause') timer.pause()
      else if (action.op === 'reset') timer.reset()
      else timer.next({ screens: false })
      return true
    }

    case 'stage-layout':
      if (action.outputId && !t.output(action.outputId)) return skip(`screen ${action.outputId} is no longer set up`)
      if (t.stageLayout && !t.stageLayout(action.layoutId)) return skip(`stage layout ${action.layoutId} is no longer in the library`)
      t.setStageLayout(action.outputId, action.layoutId)
      return true

    case 'stage-message':
      t.setStageMessage(action.text)
      return true

    case 'look':
      if (!t.applyLook) return skip('there are no looks to switch to')
      return t.applyLook(action.lookId) || skip(`look ${action.lookId} is no longer saved`)

    case 'video-input':
      if (!t.showVideoInput || !t.videoInput?.(action.inputId)) return skip(`video input ${action.inputId} is no longer in Settings → Inputs`)
      t.showVideoInput(action.inputId)
      return true

    case 'audio': {
      const asset = t.asset(action.assetId)
      if (!asset) return skip(`audio ${action.assetId} is no longer in the library`)
      if (asset.kind !== 'audio') return skip(`${asset.name} is not an audio file`)
      if (!t.playAudio) return skip('there is no audio layer here')
      t.playAudio(asset)
      return true
    }

    case 'capture':
      if (!t.capture) return skip('there is nothing to capture with here')
      t.capture(action.target, action.op)
      return true

    case 'switcher': {
      if (!t.switcher) return skip('there is no switcher here')
      const call: SwitcherCall =
        action.op === 'cut' ? { op: 'cut', source: action.source } : action.op === 'macro' ? { op: 'macro', index: action.index } : { op: 'black', on: action.on }
      const what = action.op === 'cut' ? `cut to ${action.source}` : action.op === 'macro' ? `run ATEM macro ${action.index + 1}` : 'fade to black'
      return t.switcher(call) || skip(`the switcher cannot ${what} now`)
    }

    case 'macro':
      // Expanded before anything runs (expandMacros); one left here is a macro that has gone.
      return skip(`macro ${action.macroId} could not be run`)
  }
}

/**
 * Runs one phase of a slide's actions, in the order the slide lists them.
 *
 * Reads them first, so what a renderer or the LAN sent cannot run anything a
 * file on disk could not hold. One that fails is logged and the rest still
 * run: a missing theme must not cost the slide its other actions. Returns how
 * many ran.
 */
export const runSlideActions = (phase: ActionPhase, raw: unknown, targets: ActionTargets): number => {
  let ran = 0
  const actions = expandMacros(coerceSlideActions(raw), targets.macro, (why) => targets.log(`slide action skipped: ${why}`))
  for (const action of actions) {
    if (runsBefore(action) !== (phase === 'before')) continue
    try {
      if (runOne(action, targets)) ran += 1
    } catch (err) {
      targets.log(`slide action ${action.kind} failed: ${describe(err)}`)
    }
  }
  return ran
}

/**
 * Runs a macro: every action, in its order, macros within it included, and
 * returns how many ran. There is no slide to keep up, so a Clear all runs
 * where the macro lists it. One that fails is logged and the rest still run.
 */
export const runMacro = (macro: Pick<Macro, 'id' | 'name' | 'actions'>, targets: ActionTargets): number => {
  let ran = 0
  const actions = expandMacros(coerceSlideActions(macro.actions), targets.macro, (why) => targets.log(`macro “${macro.name}”: ${why}`), new Set([macro.id]))
  for (const action of actions) {
    try {
      if (runOne(action, targets)) ran += 1
    } catch (err) {
      targets.log(`macro “${macro.name}”: ${action.kind} failed: ${describe(err)}`)
    }
  }
  return ran
}

/**
 * Running a slide's actions as it goes live.
 *
 * The program service decides when (only for a slide that is sent live, never
 * for a repaint or a sync peer's mirror) and in which phase; this file does
 * each action through the same calls the desk's own buttons make — Clear all,
 * the media dock, the Props and Messages panes, the Timer's transport and the
 * stage controls. Everything it reaches arrives as `ActionTargets`, so the
 * order and the skipping can be tested without a program behind them.
 *
 * An action whose target has gone — a deleted prop, message, picture, session
 * or stage screen — is skipped and logged, never shouted about mid-service.
 */
import type { Background, Id, MediaAsset, Message, MessageTheme, Prop, SlideAction } from '../../shared/types'
import { coerceSlideActions, runsBefore } from '../../shared/slide-actions'
import { assetBackground } from '../../shared/media'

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
  for (const action of coerceSlideActions(raw)) {
    if (runsBefore(action) !== (phase === 'before')) continue
    try {
      if (runOne(action, targets)) ran += 1
    } catch (err) {
      targets.log(`slide action ${action.kind} failed: ${describe(err)}`)
    }
  }
  return ran
}

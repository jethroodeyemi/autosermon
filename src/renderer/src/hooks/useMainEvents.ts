import { useEffect } from 'react'
import { leaveRequested } from '@/hooks/useUnsavedWork'
import { syncMacLights } from '@/lib/macLights'
import { useStore } from '@/store'
import type { EditCommand } from '@shared/chrome'
import { runEdit } from '@/lib/edit'
import { dialogOpen, isTypingTarget } from '@/lib/typing'
import { useToast } from '@/components/ui'
import { pickMimeType, stopTakes } from '@/screens/recorder/useMediaCapture'

/** Bridges main-process pushes into the store, and toasts into the UI. */
export function useMainEvents(): void {
  const handleEvent = useStore((s) => s.handleEvent)
  const setOverlay = useStore((s) => s.setOverlay)
  const { push } = useToast()

  useEffect(() => {
    return window.autosermon.on((event) => {
      if (event.type === 'toast') {
        push(event.level, event.message)
        return
      }
      // A macro's or a slide's Capture action: the recorder's encoder is this window's, as the Record key's is.
      if (event.type === 'recorder:command') {
        const rec = useStore.getState().recorder
        const busy = (['video', 'audio'] as const).filter((k) => rec[k].state !== 'idle')
        if (event.op === 'stop') {
          if (busy.length) void stopTakes([...busy])
        } else if (!busy.length) {
          void window.autosermon['recorder:start']('both', { video: pickMimeType('video'), audio: pickMimeType('audio') }).catch((err: unknown) =>
            push('warn', `Could not start recording. ${err instanceof Error ? err.message : String(err)}`)
          )
        }
        return
      }
      if (event.type === 'menu:action') {
        const s = useStore.getState()
        /*
         * The menu bar's commands (main/menu.ts). They were sent under these
         * names while this switch only knew the short ones, so every item in
         * the Windows and Linux menu bar did nothing.
         */
        const display = /^output:display:(none|-?\d+)$/.exec(event.action)
        if (display) {
          void window.autosermon['program:setDisplay'](display[1] === 'none' ? null : Number(display[1]))
          return
        }
        const edit = /^edit:(undo|redo|cut|copy|paste|delete|selectAll)$/.exec(event.action)
        if (edit) {
          runEdit(edit[1] as EditCommand)
          return
        }
        switch (event.action) {
          case 'slide:search': setOverlay({ searchOpen: true }); break
          case 'help:shortcuts': setOverlay({ shortcutsOpen: true }); break
          case 'output:clear': void s.clearLive(); break
          case 'output:on': void s.setAudience(true); break
          // The key, not the menu: Ctrl+Enter in a text box or a dialog is that box's or dialog's.
          case 'output:on:key':
            if (!isTypingTarget(document.activeElement) && !dialogOpen()) void s.setAudience(true)
            break
          case 'output:off': void s.setAudience(false); break
          case 'stage:on': void s.setStage(true); break
          case 'stage:off': void s.setStage(false); break
          case 'output:layouts': setOverlay({ layoutOpen: true }); break
          case 'settings:open': s.setSettingsPage('account'); break
          case 'help:about': s.setSettingsPage('version'); break
          case 'looks:edit': s.setSettingsPage('display'); break
          case 'window:fullscreen-changed': void syncMacLights(); break
          // Closing the window, or Exit, while an editor holds unsaved edits: it asks first.
          case 'window:closeRequested': leaveRequested(false); break
          case 'app:quitRequested': leaveRequested(true); break
          case 'app:checkUpdates':
            s.setSettingsPage('version')
            void window.autosermon['app:checkUpdates']()
            break
          case 'playlist:new':
          case 'item:new':
            s.setScreen('service')
            setOverlay({ menuRequest: event.action })
            break
          case 'doc:import': void window.autosermon['doc:import'](); break
          case 'doc:restore': void window.autosermon['doc:restore'](); break
          case 'doc:backup': void window.autosermon['doc:backup'](); break
          case 'doc:export': {
            // The playlist that is open, as a service; else the item that is.
            const target: ['service' | 'item', string] | null = s.activePlaylistId
              ? ['service', s.activePlaylistId]
              : s.activeItemId
                ? ['item', s.activeItemId]
                : null
            if (!target) {
              push('info', 'Open a playlist or an item to export it.')
              break
            }
            void window.autosermon['doc:export'](target[0], [target[1]])
            break
          }
          case 'help:logs':
            void window.autosermon['app:info']().then((info) => {
              const logs = info.paths.logs
              if (logs) void window.autosermon['app:openPath'](logs)
            })
            break
          default: break
        }
        return
      }
      handleEvent(event)
    })
  }, [handleEvent, push, setOverlay])

  // The recorder as this page finds it, a take still running after a reload included, and why one ended if the reload ended it.
  useEffect(() => {
    void window.autosermon['recorder:status']()
      .then((status) => {
        handleEvent({ type: 'recorder:status', status })
        if (status.notice) push('warn', status.notice)
      })
      .catch(() => undefined)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
}

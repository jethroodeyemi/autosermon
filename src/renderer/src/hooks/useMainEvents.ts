import { useEffect } from 'react'
import { syncMacLights } from '@/lib/macLights'
import { useStore } from '@/store'
import type { EditCommand } from '@shared/chrome'
import { runEdit } from '@/lib/edit'
import { dialogOpen, isTypingTarget } from '@/lib/typing'
import { useToast } from '@/components/ui'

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
          case 'search':
          case 'slide:search': setOverlay({ searchOpen: true }); break
          case 'assistant': setOverlay({ assistantOpen: !s.assistantOpen }); break
          case 'shortcuts':
          case 'help:shortcuts': setOverlay({ shortcutsOpen: true }); break
          case 'quickImport': setOverlay({ quickImportOpen: true }); break
          case 'clearOutput':
          case 'output:clear': void s.clearLive(); break
          case 'goLive':
          case 'output:on': void s.setAudience(true); break
          // The key, not the menu: Ctrl+Enter in a text box or a dialog is that box's or dialog's.
          case 'output:on:key':
            if (!isTypingTarget(document.activeElement) && !dialogOpen()) void s.setAudience(true)
            break
          case 'output:off': void s.setAudience(false); break
          case 'blackout':
          case 'output:blackout': void window.autosermon['program:blackout'](!s.program.blackout); break
          case 'output:layouts': setOverlay({ layoutOpen: true }); break
          case 'settings':
          case 'settings:open': s.setSettingsPage('account'); break
          case 'help:about': s.setSettingsPage('version'); break
          case 'looks:edit': s.setSettingsPage('display'); break
          case 'window:fullscreen-changed': void syncMacLights(); break
          case 'app:checkUpdates':
            s.setSettingsPage('version')
            void window.autosermon['app:checkUpdates']()
            break
          case 'onboarding': setOverlay({ onboardingOpen: true }); break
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
}

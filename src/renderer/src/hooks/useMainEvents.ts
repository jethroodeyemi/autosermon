import { useEffect } from 'react'
import { useStore } from '@/store'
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
        switch (event.action) {
          case 'search': setOverlay({ searchOpen: true }); break
          case 'assistant': setOverlay({ assistantOpen: !s.assistantOpen }); break
          case 'shortcuts': setOverlay({ shortcutsOpen: true }); break
          case 'quickImport': setOverlay({ quickImportOpen: true }); break
          case 'clearOutput': void s.clearLive(); break
          case 'goLive': void s.setAudience(true); break
          case 'blackout': void window.autosermon['program:blackout'](!s.program.blackout); break
          case 'settings': s.setSettingsPage('account'); break
          case 'onboarding': setOverlay({ onboardingOpen: true }); break
          default: break
        }
        return
      }
      handleEvent(event)
    })
  }, [handleEvent, push, setOverlay])
}

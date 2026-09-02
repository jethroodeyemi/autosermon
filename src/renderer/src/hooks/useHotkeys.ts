import { useEffect } from 'react'
import { useStore } from '@/store'

/** True when the user is typing, so shortcuts must not steal the keystroke. */
const isTypingTarget = (t: EventTarget | null): boolean => {
  const el = t as HTMLElement | null
  if (!el) return false
  const tag = el.tagName
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable
}

/** Normalises a KeyboardEvent into the "Shift+T" / "Mod+K" form used in settings. */
const describe = (e: KeyboardEvent): string => {
  const parts: string[] = []
  if (e.metaKey || e.ctrlKey) parts.push('Mod')
  if (e.shiftKey) parts.push('Shift')
  if (e.altKey) parts.push('Alt')
  const key = e.key === ' ' ? 'Space' : e.key.length === 1 ? e.key.toUpperCase() : e.key
  parts.push(key)
  return parts.join('+')
}

/**
 * Global keyboard shortcuts. Bindings come from settings so the Hotkeys page can
 * genuinely rebind them, and each can be disabled individually.
 */
export function useHotkeys(): void {
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      const s = useStore.getState()
      const hk = s.settings?.hotkeys
      const combo = describe(e)
      const typing = isTypingTarget(e.target)

      const matches = (name: string): boolean => {
        const b = hk?.[name]
        return !!b?.enabled && b.key.toLowerCase() === combo.toLowerCase()
      }

      // Escape always closes the topmost overlay, even while typing.
      if (e.key === 'Escape') {
        if (s.searchOpen || s.editorOpen || s.layoutOpen || s.mediaModal || s.translationsModal ||
            s.quickImportOpen || s.transcriptHistoryOpen || s.compareOpen || s.shortcutsOpen) {
          e.preventDefault()
          s.closeOverlays()
          return
        }
        if (s.assistantOpen) {
          e.preventDefault()
          s.setOverlay({ assistantOpen: false })
          return
        }
      }

      // Command palette works from anywhere, including inside inputs.
      if (matches('slideSearch')) {
        e.preventDefault()
        s.setOverlay({ searchOpen: !s.searchOpen })
        return
      }

      if (matches('openSettings')) {
        e.preventDefault()
        s.setSettingsPage('account')
        return
      }

      if (typing) return

      if (matches('openAssistant')) {
        e.preventDefault()
        s.setOverlay({ assistantOpen: !s.assistantOpen })
      } else if (matches('toggleTranscription')) {
        e.preventDefault()
        void s.toggleTranscription()
      } else if (matches('toggleRecording')) {
        e.preventDefault()
        const running = s.recorder.video.state === 'recording' || s.recorder.audio.state === 'recording'
        void window.autosermon[running ? 'recorder:stop' : 'recorder:start']('both')
      } else if (matches('clearOutput')) {
        e.preventDefault()
        void s.clearLive()
      } else if (matches('blackout')) {
        e.preventDefault()
        void window.autosermon['program:blackout'](!s.program.blackout)
      } else if (matches('stageGoNext')) {
        e.preventDefault()
        void window.autosermon['timer:next']()
      } else if (matches('toggleStageTimer')) {
        e.preventDefault()
        void window.autosermon[s.timer.running ? 'timer:pause' : 'timer:start']()
      } else if (matches('quickImport')) {
        e.preventDefault()
        s.setOverlay({ quickImportOpen: true })
      } else if (matches('quickTimer')) {
        e.preventDefault()
        s.setScreen('timer')
      } else if (matches('toggleAutoTrigger')) {
        e.preventDefault()
        s.setAutoLive(!s.autoLive)
      } else if (matches('nextSlide') || e.key === 'ArrowRight' || e.key === 'PageDown') {
        // Advancing the deck is the single most-used key during a service.
        if (s.screen === 'service' || s.screen === 'verses') {
          e.preventDefault()
          void s.nextSlide()
        }
      } else if (matches('prevSlide') || e.key === 'ArrowLeft' || e.key === 'PageUp') {
        if (s.screen === 'service' || s.screen === 'verses') {
          e.preventDefault()
          void s.prevSlide()
        }
      } else if (s.settings?.songs.hotkeysEnabled) {
        // Song-section hotkeys jump to the first slide of a named group.
        const group = s.settings.songs.groups.find(
          (g) => g.enabled && g.key.length === 1 && g.key.toUpperCase() === e.key.toUpperCase()
        )
        if (group && s.screen === 'service') {
          const item = s.items.find((i) => i.id === s.activeItemId)
          if (!item) return
          if (s.settings.songs.onlyWhenLyricDeck && !item.slides.some((sl) => sl.group)) return
          const idx = item.slides.findIndex((sl) => sl.group === group.name)
          if (idx >= 0) {
            e.preventDefault()
            void s.goLiveSlide(item.id, idx)
          }
        }
      }
    }

    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
}

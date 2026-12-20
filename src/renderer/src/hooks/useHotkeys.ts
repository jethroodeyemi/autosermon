import { useEffect } from 'react'
import { useStore } from '@/store'
import { chordFromEvent, sameChord } from '@/lib/chord'
import { sectionTarget } from '@/lib/sections'
import { dialogOpen, fieldKeepsKey, inModalDialog, isTypingTarget } from '@/lib/typing'
import { pickMimeType, stopTakes } from '@/screens/recorder/useMediaCapture'

/**
 * Global keyboard shortcuts. Bindings come from settings so the Hotkeys page can
 * genuinely rebind them, and each can be disabled individually.
 */
export function useHotkeys(): void {
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      /*
       * A key something has already answered is not ours: the product tour takes
       * →, ← and Enter to move between its steps, and a key it used must not
       * move the live deck as well. (The editors and dialogs that keep a key to
       * themselves stop it before it gets here.)
       */
      if (e.defaultPrevented) return
      const s = useStore.getState()
      const hk = s.settings?.hotkeys
      const combo = chordFromEvent(e)

      const matches = (name: string): boolean => {
        const b = hk?.[name]
        return !!b?.enabled && sameChord(b.key, combo)
      }

      // Escape always closes the topmost overlay, even while typing.
      if (e.key === 'Escape') {
        if (s.searchOpen || s.editorOpen || s.mediaModal || s.translationsModal ||
            s.quickImportOpen || s.quickTimerOpen || s.backupOpen || s.transcriptHistoryOpen || s.compareOpen || s.shortcutsOpen) {
          e.preventDefault()
          s.closeOverlays(true)
          return
        }
        if (s.assistantOpen) {
          e.preventDefault()
          s.setOverlay({ assistantOpen: false })
          return
        }
        /*
         * Out of the box being typed in, so the shortcuts that are letters
         * (Shift+V, A, or Shift+C set by a church) work again: in it they type the letter (13 Dec).
         */
        if (isTypingTarget(e.target) && !inModalDialog(e.target)) {
          ;(e.target as HTMLElement).blur()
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

      /*
       * A box being typed in keeps the keys that type, Shift+letters among them; a
       * function key, or Ctrl/⌘ with a key that edits nothing, is still a
       * shortcut there. A slider, a switch or a list keeps only the keys it
       * works with (fieldKeepsKey).
       */
      if (fieldKeepsKey(e)) return

      /*
       * The keys that move the deck are not for a control inside a dialog: Space
       * on its focused button presses the button, and the arrows are the
       * dialog's, not the live slide's. That holds while one is open even when
       * the key landed outside it, as when its field has just lost the focus.
       */
      const inDialog = inModalDialog(e.target) || dialogOpen()

      /*
       * "?" opens the shortcut sheet, as the account menu has always said it
       * does. Nothing handled it, so the key shown did nothing; the real one
       * was the Help menu's Ctrl+/. Checked on the character, so it works on
       * every layout, and never while typing or with Ctrl, Alt or Cmd held.
       */
      if (e.key === '?' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault()
        s.setOverlay({ shortcutsOpen: !s.shortcutsOpen })
        return
      }

      if (matches('openAssistant')) {
        e.preventDefault()
        s.setOverlay({ assistantOpen: !s.assistantOpen })
      } else if (matches('toggleTranscription')) {
        e.preventDefault()
        void s.toggleTranscription()
      } else if (matches('toggleRecording')) {
        e.preventDefault()
        const running = s.recorder.video.state === 'recording' || s.recorder.audio.state === 'recording'
        if (running) {
          void stopTakes((['video', 'audio'] as const).filter((k) => s.recorder[k].state !== 'idle'))
        } else {
          /*
           * Name the container the encoder will produce.
           *
           * The main process reserves the file the moment a take starts, and
           * the extension has to be right the first time — the status line
           * and the "Saved …" toast both read that path. Only the renderer
           * knows what its encoder settled on, so a start from anywhere has
           * to say.
           */
          void window.autosermon['recorder:start']('both', {
            video: pickMimeType('video'),
            audio: pickMimeType('audio')
          })
        }
      } else if (matches('clearOutput')) {
        e.preventDefault()
        void s.clearLive()
      } else if (matches('clearSlideLayer')) {
        e.preventDefault()
        void s.clearSlide()
      } else if (matches('clearMediaLayer')) {
        e.preventDefault()
        void s.clearMedia()
      } else if (matches('clearPropsLayer')) {
        e.preventDefault()
        void s.clearProps()
      } else if (matches('clearMessagesLayer')) {
        e.preventDefault()
        void s.clearMessages()
      } else if (matches('clearVideoInputLayer')) {
        e.preventDefault()
        void s.clearVideoInput()
      } else if (matches('clearAudioLayer')) {
        e.preventDefault()
        void s.clearAudio()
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
        // A countdown from any screen, without leaving the slide that is up (QuickTimerModal).
        e.preventDefault()
        s.setOverlay({ quickTimerOpen: true })
      } else if (matches('toggleAutoTrigger')) {
        e.preventDefault()
        s.setAutoLive(!s.autoLive)
      } else if (s.screen === 'verses' && !inDialog && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
        // The chapter browser's selection, wherever the focus is on the Bible screen.
        if (s.verseTab === 'bible' && s.chapterVerses.length > 0) {
          e.preventDefault()
          s.moveVerse(e.key === 'ArrowDown' ? 1 : -1)
        }
      } else if (matches('nextSlide') || e.key === 'ArrowRight' || e.key === 'PageDown') {
        // Advancing the deck is the single most-used key during a service; on the Bible screen it is the verses'.
        if (!inDialog && s.screen === 'service') {
          e.preventDefault()
          void s.nextSlide()
        } else if (!inDialog && s.screen === 'verses') {
          e.preventDefault()
          void s.stepVerse(1)
        }
      } else if (matches('prevSlide') || e.key === 'ArrowLeft' || e.key === 'PageUp') {
        if (!inDialog && s.screen === 'service') {
          e.preventDefault()
          void s.prevSlide()
        } else if (!inDialog && s.screen === 'verses') {
          e.preventDefault()
          void s.stepVerse(-1)
        }
      } else if (s.screen === 'service' && !inDialog) {
        // Song-section hotkeys jump to the first slide of a named group.
        const item = s.items.find((i) => i.id === s.activeItemId)
        const idx = sectionTarget(s.settings?.songs, item, e)
        if (item && idx !== null) {
          e.preventDefault()
          void s.goLiveSlide(item.id, idx)
        }
      }
    }

    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
}

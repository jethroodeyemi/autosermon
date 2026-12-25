/**
 * The "Add as slide" destination prompt.
 *
 * Every caller — the Bible tab, the Detected rail, a transcript line — puts
 * the finished slides in the store and lets this ask where they go, so there
 * is one dialog and one answer rather than three quiet guesses.
 */
import { tr, trn } from '@shared/i18n'
import React from 'react'
import { useStore } from '@/store'
import { useToast } from '@/components/ui'
import { DestinationDialog } from './DestinationDialog'

export const AddSlideDialog: React.FC = () => {
  const request = useStore((st) => st.addSlideTo)
  const setOverlay = useStore((st) => st.setOverlay)
  const fileSlides = useStore((st) => st.fileSlides)
  const setActiveItem = useStore((st) => st.setActiveItem)
  const { push } = useToast()

  return (
    <DestinationDialog
      open={request !== null}
      title={tr('Add as slide')}
      what={request?.label ?? tr('Slide')}
      pickItem
      kind={request?.kind}
      confirmLabel={tr('Add slide')}
      onConfirm={(destination) => {
        if (!request) return
        void (async () => {
          try {
            const item = await fileSlides(destination, request.slides, request.kind)
            setActiveItem(item.id)
            const n = request.slides.length
            push('success', trn(n, 'Slide added to “{name}”.', '{n} slides added to “{name}”.', { name: item.name }))
          } catch (err) {
            push('error', tr('Could not add the slide. {reason}', { reason: err instanceof Error ? err.message : '' }).trim())
          }
        })()
      }}
      onClose={() => setOverlay({ addSlideTo: null })}
    />
  )
}

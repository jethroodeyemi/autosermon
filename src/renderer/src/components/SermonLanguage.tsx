/**
 * The language the sermon is in: what transcription listens for, and what
 * the speech model and the default translation follow. The same list in
 * setup, on the transcript before it starts, and in the window that asks when
 * the app has been put in another language.
 */
import { appLanguage, tr } from '@shared/i18n'
import { SERVICE_LANGUAGES, sermonLanguage } from '@shared/languages'
import React, { useState } from 'react'
import { useStore } from '@/store'
import { Button, Modal, Select } from '@/components/ui'

export const useSermonLanguage = (): [string, (language: string) => Promise<void>] => {
  const language = useStore((st) => (st.settings ? sermonLanguage(st.settings) : appLanguage()))
  const patchSettings = useStore((st) => st.patchSettings)
  return [language, (next) => patchSettings({ transcription: { language: next, askLanguage: false } })]
}

export const SermonLanguageSelect: React.FC<{ className?: string }> = ({ className }) => {
  const [language, choose] = useSermonLanguage()
  return (
    <Select
      className={className}
      value={language}
      options={[...SERVICE_LANGUAGES]}
      title={tr('Sermon language')}
      aria-label={tr('Sermon language')}
      onChange={(e) => void choose(e.target.value)}
    />
  )
}

/** Asked once, as the app is put in a language the sermons are not in. */
export const SermonLanguageModal: React.FC = () => {
  // One window at a time: setup asks for it itself, and an update's notes are read first.
  const open = useStore((st) => st.settings?.transcription.askLanguage === true && !st.onboardingOpen && !st.updateOpen)
  const [now, choose] = useSermonLanguage()
  // The app's own to begin with. The page tree, and this with it, is made anew as that changes.
  const [language, setLanguage] = useState<string>(appLanguage)
  return (
    <Modal
      open={open}
      onClose={() => void choose(now)}
      width={360}
      title={tr('Sermon language')}
      footer={
        <Button variant="primary" onClick={() => void choose(language)}>
          {tr('Done')}
        </Button>
      }
    >
      <Select
        size="md"
        autoFocus
        value={language}
        options={[...SERVICE_LANGUAGES]}
        aria-label={tr('Sermon language')}
        onChange={(e) => setLanguage(e.target.value)}
        style={{ width: '100%' }}
      />
    </Modal>
  )
}

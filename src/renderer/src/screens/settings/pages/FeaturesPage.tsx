/**
 * Features.
 *
 * Turning a workspace off hides its tab in the header; the app already shows a
 * way back from a disabled screen, so nothing gets stranded.
 */
import React from 'react'
import { useStore } from '@/store'
import { Card } from '@/components/ui'
import { NoteRow, PageBusy, PageHead, Stack, SwitchRow, useSettings } from '../SettingsScreen'

export const FeaturesPage: React.FC = () => {
  const settings = useSettings()
  const patchSettings = useStore((s) => s.patchSettings)
  if (!settings) return <PageBusy />
  const f = settings.features
  const enabled = [f.slides, f.timer, f.bible, f.recorder].filter(Boolean).length

  return (
    <>
      <PageHead id="features" />
      <Stack>
        <Card title="Workspaces">
          <SwitchRow
            label="Slides"
            desc="Main slide management and presentation control"
            checked={f.slides}
            onChange={(slides) => void patchSettings({ features: { slides } })}
          />
          <SwitchRow
            label="Timer"
            desc="Stage assist countdown timer and schedule management"
            checked={f.timer}
            onChange={(timer) => void patchSettings({ features: { timer } })}
          />
          <SwitchRow
            label="Bible"
            desc="AI-powered Bible verse detection and display"
            checked={f.bible}
            onChange={(bible) => void patchSettings({ features: { bible } })}
          />
          <SwitchRow
            label="Recorder"
            desc="Video and audio recording for services"
            checked={f.recorder}
            onChange={(recorder) => void patchSettings({ features: { recorder } })}
          />
          {enabled === 0 && (
            <NoteRow tone="warn">
              Every workspace is off. The header keeps only Settings and the assistant until you turn one back on.
            </NoteRow>
          )}
        </Card>
      </Stack>
    </>
  )
}

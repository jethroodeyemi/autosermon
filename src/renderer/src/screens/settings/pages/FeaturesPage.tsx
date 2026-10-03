/**
 * Features.
 *
 * Turning a workspace off hides its tab in the header; the app already shows a
 * way back from a disabled screen, so nothing gets stranded.
 */
import React from 'react'
import { useStore } from '@/store'
import { Card } from '@/components/ui'
import { PageBusy, PageHead, Stack, SwitchRow, useSettings } from '../SettingsScreen'

export const FeaturesPage: React.FC = () => {
  const settings = useSettings()
  const patchSettings = useStore((s) => s.patchSettings)
  if (!settings) return <PageBusy />
  const f = settings.features

  return (
    <>
      <PageHead id="features" />
      <Stack>
        <Card title="Workspaces">
          <SwitchRow
            label="Presentation"
            checked={f.slides}
            onChange={(slides) => void patchSettings({ features: { slides } })}
          />
          <SwitchRow
            label="Timer"
            checked={f.timer}
            onChange={(timer) => void patchSettings({ features: { timer } })}
          />
          <SwitchRow
            label="Bible"
            checked={f.bible}
            onChange={(bible) => void patchSettings({ features: { bible } })}
          />
          <SwitchRow
            label="Recorder"
            checked={f.recorder}
            onChange={(recorder) => void patchSettings({ features: { recorder } })}
          />
          <SwitchRow
            label="Stream"
            checked={f.stream}
            onChange={(stream) => void patchSettings({ features: { stream } })}
          />
        </Card>
      </Stack>
    </>
  )
}

/**
 * The Size control of a presentation, a theme, a prop, a stage layout or a
 * placeholder: the screens' own sizes, the common ones, and any other typed,
 * as ProPresenter's Size menu has them (shared/sizes.ts).
 */
import { tr } from '@shared/i18n'
import React, { useState } from 'react'
import type { Output, SlideCanvas } from '@shared/types'
import { COMMON_SIZES, readSize, sameSize, SIDE_MAX, SIDE_MIN, sizeOf, sizeText } from '@shared/sizes'
import { Button, Input, type MenuItemSpec, Modal, Select, type SelectProps } from '@/components/ui'
import { useStore } from '@/store'

const CUSTOM = 'custom'
const SCREEN = 'screen:'
const keyOf = (size: SlideCanvas): string => `${size.width}x${size.height}`

const isCommon = (size: SlideCanvas): boolean => COMMON_SIZES.some((c) => sameSize(c, size))

/** "Main screen: 1920 × 1080". */
const screenLabel = (output: Output): string => `${output.name}: ${sizeText(sizeOf(output))}`

/** Width and height, typed. */
export const SizeDialog: React.FC<{
  open: boolean
  value: SlideCanvas
  onSubmit: (size: SlideCanvas) => void
  onClose: () => void
}> = ({ open, value, onSubmit, onClose }) => (open ? <SizeFields value={value} onSubmit={onSubmit} onClose={onClose} /> : null)

const SizeFields: React.FC<{ value: SlideCanvas; onSubmit: (size: SlideCanvas) => void; onClose: () => void }> = ({
  value,
  onSubmit,
  onClose
}) => {
  const [width, setWidth] = useState(String(value.width))
  const [height, setHeight] = useState(String(value.height))
  const size = readSize({ width: parseFloat(width), height: parseFloat(height) })
  const done = (): void => {
    if (!size) return
    onSubmit(size)
    onClose()
  }
  const field = (label: string, text: string, set: (v: string) => void, first: boolean): React.ReactNode => (
    <label style={{ display: 'flex', flexDirection: 'column', gap: 6, flex: 1, fontSize: 12, color: 'var(--fg-muted)' }}>
      {label}
      <Input
        size="md"
        mono
        type="number"
        min={SIDE_MIN}
        max={SIDE_MAX}
        autoFocus={first}
        value={text}
        onFocus={(e) => e.currentTarget.select()}
        onChange={(e) => set(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') done()
        }}
      />
    </label>
  )
  return (
    <Modal
      open
      onClose={onClose}
      title={tr('Custom size')}
      width={360}
      zIndex={95}
      footer={
        <>
          <Button onClick={onClose}>{tr('Cancel')}</Button>
          <Button variant="primary" disabled={!size} onClick={done}>
            {tr('OK')}
          </Button>
        </>
      }
    >
      <div style={{ display: 'flex', gap: 12 }}>
        {field(tr('Width'), width, setWidth, true)}
        {field(tr('Height'), height, setHeight, false)}
      </div>
    </Modal>
  )
}

export const SizeSelect: React.FC<
  Omit<SelectProps, 'value' | 'onChange' | 'options' | 'children'> & {
    value: SlideCanvas
    onChange: (size: SlideCanvas) => void
    /** Offer the screens' own sizes too. */
    screens?: boolean
  }
> = ({ value, onChange, screens = false, ...rest }) => {
  const outputs = useStore((st) => st.program.outputs)
  const [typing, setTyping] = useState(false)
  const pick = (size: SlideCanvas | null | undefined): void => {
    if (size && !sameSize(size, value)) onChange(size)
  }
  return (
    <>
      <Select
        {...rest}
        value={keyOf(value)}
        onChange={(e) => {
          const chosen = e.target.value
          if (chosen === CUSTOM) setTyping(true)
          else if (chosen.startsWith(SCREEN)) pick(sizeOf(outputs.find((o) => o.id === chosen.slice(SCREEN.length))))
          else pick(COMMON_SIZES.find((c) => keyOf(c) === chosen))
        }}
      >
        {!isCommon(value) && <option value={keyOf(value)}>{sizeText(value)}</option>}
        {screens && outputs.length > 0 && (
          <optgroup label={tr('Screens')}>
            {outputs.map((o) => (
              <option key={o.id} value={`${SCREEN}${o.id}`}>
                {screenLabel(o)}
              </option>
            ))}
          </optgroup>
        )}
        <optgroup label={tr('Common sizes')}>
          {COMMON_SIZES.map((c) => (
            <option key={keyOf(c)} value={keyOf(c)}>
              {sizeText(c)}
            </option>
          ))}
        </optgroup>
        <option value={CUSTOM}>{tr('Custom…')}</option>
      </Select>
      <SizeDialog open={typing} value={value} onSubmit={pick} onClose={() => setTyping(false)} />
    </>
  )
}

/** The same choices as a menu: a presentation's Size, in the library. */
export const sizeMenuItems = (
  /** Null when it is for several of different sizes. */
  value: SlideCanvas | null,
  outputs: readonly Output[],
  pick: (size: SlideCanvas) => void,
  custom: () => void
): MenuItemSpec[] => [
  ...(outputs.length > 0
    ? [
        { header: true, label: tr('Screens') },
        ...outputs.map((o): MenuItemSpec => ({ label: screenLabel(o), onSelect: () => pick(sizeOf(o)) }))
      ]
    : []),
  { header: true, label: tr('Common sizes') },
  ...COMMON_SIZES.map((c): MenuItemSpec => ({ label: sizeText(c), checked: value !== null && sameSize(c, value), onSelect: () => pick(c) })),
  { sep: true },
  { label: tr('Custom…'), right: value && !isCommon(value) ? sizeText(value) : undefined, checked: value !== null && !isCommon(value), onSelect: custom }
]

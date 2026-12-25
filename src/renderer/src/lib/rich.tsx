import React from 'react'
import { tr } from '@shared/i18n'

/** A sentence with elements in it: `rich('Press {key} to go live', { key: <Kbd>Enter</Kbd> })`. */
export const rich = (text: string, parts: Record<string, React.ReactNode>): React.ReactNode =>
  tr(text)
    .split(/(\{\w+\})/)
    .map((piece, i) => {
      const name = /^\{(\w+)\}$/.exec(piece)?.[1]
      return <React.Fragment key={i}>{name && name in parts ? parts[name] : piece}</React.Fragment>
    })

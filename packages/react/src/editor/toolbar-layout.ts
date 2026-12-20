import { useState } from 'react'

export type ToolbarLayout = 'ribbon' | 'floating' | 'hidden'

const STORAGE_KEY = 'scribo.editor.toolbar-layout'
const LAYOUTS: readonly ToolbarLayout[] = ['ribbon', 'floating', 'hidden']

function isLayout(value: unknown): value is ToolbarLayout {
  return LAYOUTS.some((layout) => layout === value)
}

function readLayout(): ToolbarLayout {
  try {
    const stored = window.localStorage.getItem(STORAGE_KEY)
    return isLayout(stored) ? stored : 'ribbon'
  } catch {
    return 'ribbon'
  }
}

function writeLayout(layout: ToolbarLayout) {
  try {
    window.localStorage.setItem(STORAGE_KEY, layout)
  } catch {
    return
  }
}

export function useToolbarLayout() {
  const [layout, setLayout] = useState<ToolbarLayout>(readLayout)
  const change = (next: ToolbarLayout) => {
    setLayout(next)
    writeLayout(next)
  }
  return [layout, change] as const
}

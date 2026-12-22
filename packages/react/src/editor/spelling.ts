import { useState } from 'react'

const STORAGE_KEY = 'scribo.editor.spelling'

function readSpelling() {
  try {
    return window.localStorage.getItem(STORAGE_KEY) !== 'off'
  } catch {
    return true
  }
}

/** Whether the browser should check spelling. On unless turned off. */
export function useSpelling() {
  const [on, setOn] = useState(readSpelling)
  const change = (next: boolean) => {
    setOn(next)
    try {
      window.localStorage.setItem(STORAGE_KEY, next ? 'on' : 'off')
    } catch {
      // It still applies until the page is closed.
    }
  }
  return [on, change] as const
}

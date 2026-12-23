import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { JSDOM } from 'jsdom'
import {
  Popover,
  PopoverPopup,
  PopoverPortal,
  PopoverPositioner,
  PopoverTrigger,
} from './primitives'

const actEnvironment = globalThis as typeof globalThis & {
  IS_REACT_ACT_ENVIRONMENT?: boolean
}

let dom: JSDOM
let root: Root
let host: HTMLElement

beforeEach(() => {
  dom = new JSDOM(
    '<!doctype html><html><body><div id="root"></div><button id="outside">outside</button></body></html>',
    { url: 'http://localhost/', pretendToBeVisual: true },
  )
  const win = dom.window
  actEnvironment.IS_REACT_ACT_ENVIRONMENT = true
  Object.assign(globalThis, {
    window: win,
    document: win.document,
    navigator: win.navigator,
    Node: win.Node,
    Element: win.Element,
    HTMLElement: win.HTMLElement,
    HTMLButtonElement: win.HTMLButtonElement,
    Event: win.Event,
    KeyboardEvent: win.KeyboardEvent,
    MouseEvent: win.MouseEvent,
    getComputedStyle: win.getComputedStyle.bind(win),
    requestAnimationFrame: win.requestAnimationFrame.bind(win),
    cancelAnimationFrame: win.cancelAnimationFrame.bind(win),
  })
  host = win.document.getElementById('root') as HTMLElement
  root = createRoot(host)
})

afterEach(() => {
  act(() => root.unmount())
  dom.window.close()
})

function fixture() {
  return (
    <div id="host" style={{ transform: 'translateZ(0)', overflow: 'hidden' }}>
      <Popover defaultOpen>
        <PopoverTrigger>More commands</PopoverTrigger>
        <PopoverPortal>
          <PopoverPositioner side="bottom" align="end">
            <PopoverPopup aria-label="More commands">
              <button type="button">Bold</button>
            </PopoverPopup>
          </PopoverPositioner>
        </PopoverPortal>
      </Popover>
    </div>
  )
}

describe('PopoverPortal', () => {
  it('portals the popover into a scoped wrapper on document.body', () => {
    act(() => root.render(fixture()))
    const popup = document.querySelector('.scribo-popover')
    const wrapper = popup?.closest('[data-scribo-theme]')
    expect(wrapper !== null).toBe(true)
    expect(wrapper?.parentElement === document.body).toBe(true)
    expect(wrapper?.hasAttribute('data-scribo-editor')).toBe(false)
    const transformedHost = document.getElementById('host')
    expect(transformedHost?.contains(popup ?? null)).toBe(false)
  })
})

describe('Popover dismissal', () => {
  it('returns focus to the trigger when Escape closes it', () => {
    act(() => root.render(fixture()))
    const trigger = document.querySelector(
      'button[aria-haspopup="dialog"]',
    ) as HTMLButtonElement
    const command = document.querySelector(
      '.scribo-popover button',
    ) as HTMLButtonElement
    act(() => command.focus())
    expect(document.activeElement === command).toBe(true)

    act(() => {
      document.dispatchEvent(
        new dom.window.KeyboardEvent('keydown', {
          key: 'Escape',
          bubbles: true,
          cancelable: true,
        }),
      )
    })

    expect(document.querySelector('.scribo-popover') === null).toBe(true)
    expect(document.activeElement === trigger).toBe(true)
  })

  it('does not take focus when an outside press closes it', () => {
    act(() => root.render(fixture()))
    const outside = document.getElementById('outside') as HTMLButtonElement
    act(() => outside.focus())
    act(() => {
      outside.dispatchEvent(
        new dom.window.MouseEvent('pointerdown', { bubbles: true }),
      )
    })
    expect(document.querySelector('.scribo-popover') === null).toBe(true)
    expect(document.activeElement === outside).toBe(true)
  })
})

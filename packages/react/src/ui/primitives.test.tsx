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
  it('renders inline with popover=manual when showPopover is unavailable', () => {
    act(() => root.render(fixture()))
    const popup = document.querySelector('.scribo-popover')
    const positioner = popup?.closest('[popover]')
    expect(positioner?.getAttribute('popover')).toBe('manual')
    const transformedHost = document.getElementById('host')
    expect(transformedHost?.contains(positioner ?? null)).toBe(true)
  })

  it('shows and hides the positioner in the top layer when showPopover is available', () => {
    const win = dom.window
    const shown = new WeakSet<Element>()
    const originalMatches = win.Element.prototype.matches
    win.Element.prototype.matches = function (selector: string) {
      if (selector === ':popover-open') return shown.has(this)
      return originalMatches.call(this, selector)
    }
    const htmlProto = win.HTMLElement.prototype as unknown as Record<
      string,
      unknown
    >
    const originalShow = htmlProto.showPopover
    const originalHide = htmlProto.hidePopover
    htmlProto.showPopover = function (this: HTMLElement) {
      shown.add(this)
    }
    htmlProto.hidePopover = function (this: HTMLElement) {
      shown.delete(this)
    }
    try {
      act(() => root.render(fixture()))
      const positioner =
        document.querySelector<HTMLElement>('[popover="manual"]')
      if (!positioner) throw new Error('missing popover positioner')
      expect(shown.has(positioner)).toBe(true)
      act(() => root.render(<div />))
      expect(shown.has(positioner)).toBe(false)
    } finally {
      win.Element.prototype.matches = originalMatches
      if (originalShow === undefined) delete htmlProto.showPopover
      else htmlProto.showPopover = originalShow
      if (originalHide === undefined) delete htmlProto.hidePopover
      else htmlProto.hidePopover = originalHide
    }
  })
})

describe('Popover dismissal', () => {
  it('closes on Escape before an enclosing dialog handler and returns focus to the trigger', () => {
    let enclosingHandled = 0
    const onEnclosingEscape = (event: Event) => {
      if ((event as KeyboardEvent).key === 'Escape') enclosingHandled += 1
    }
    document.addEventListener('keydown', onEnclosingEscape)
    try {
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
        command.dispatchEvent(
          new dom.window.KeyboardEvent('keydown', {
            key: 'Escape',
            bubbles: true,
            cancelable: true,
          }),
        )
      })

      expect(document.querySelector('.scribo-popover') === null).toBe(true)
      expect(document.activeElement === trigger).toBe(true)
      expect(enclosingHandled).toBe(0)
    } finally {
      document.removeEventListener('keydown', onEnclosingEscape)
    }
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

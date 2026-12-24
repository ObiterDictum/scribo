import { StrictMode, act, useState } from 'react'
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

function labelledPopover(label: string) {
  return (
    <Popover defaultOpen>
      <PopoverTrigger>{`${label} trigger`}</PopoverTrigger>
      <PopoverPortal>
        <PopoverPositioner side="bottom" align="end">
          <PopoverPopup aria-label={`${label} popup`}>
            <button type="button">{`${label} command`}</button>
          </PopoverPopup>
        </PopoverPositioner>
      </PopoverPortal>
    </Popover>
  )
}

function TogglePopover() {
  return (
    <Popover>
      <PopoverTrigger>Toggle commands</PopoverTrigger>
      <PopoverPortal>
        <PopoverPositioner side="bottom" align="end">
          <PopoverPopup aria-label="Toggle popup">
            <button type="button">Toggle command</button>
          </PopoverPopup>
        </PopoverPositioner>
      </PopoverPortal>
    </Popover>
  )
}

function NestedPopovers() {
  const [childOpen, setChildOpen] = useState(false)
  return (
    <div id="nested-host">
      <Popover defaultOpen>
        <PopoverTrigger>More commands</PopoverTrigger>
        <PopoverPortal>
          <PopoverPositioner side="bottom" align="end">
            <PopoverPopup aria-label="More commands">
              <button type="button" onClick={() => setChildOpen(true)}>
                More formatting
              </button>
              <button type="button">Bold</button>
            </PopoverPopup>
          </PopoverPositioner>
        </PopoverPortal>
      </Popover>
      <Popover open={childOpen} onOpenChange={(next) => setChildOpen(next)}>
        <PopoverPortal>
          <PopoverPositioner side="bottom" align="end">
            <PopoverPopup aria-label="More formatting">
              <button type="button">Font</button>
            </PopoverPopup>
          </PopoverPositioner>
        </PopoverPortal>
      </Popover>
    </div>
  )
}

function buttonByText(text: string): HTMLButtonElement {
  const button = [...document.querySelectorAll('button')].find(
    (item) => item.textContent?.trim() === text,
  )
  if (!(button instanceof dom.window.HTMLButtonElement)) {
    throw new Error(`missing button: ${text}`)
  }
  return button
}

function pressPointer(target: Element) {
  act(() => {
    target.dispatchEvent(
      new dom.window.MouseEvent('pointerdown', {
        bubbles: true,
        cancelable: true,
      }),
    )
  })
}

function click(target: Element) {
  act(() => {
    target.dispatchEvent(
      new dom.window.MouseEvent('click', { bubbles: true, cancelable: true }),
    )
  })
}

function pressEscape(
  target: EventTarget,
  init: KeyboardEventInit = {},
): boolean {
  const event = new dom.window.KeyboardEvent('keydown', {
    key: 'Escape',
    bubbles: true,
    cancelable: true,
    ...init,
  })
  act(() => target.dispatchEvent(event))
  return event.defaultPrevented
}

function openNestedChild() {
  act(() => root.render(<NestedPopovers />))
  const moreFormatting = buttonByText('More formatting')
  pressPointer(moreFormatting)
  click(moreFormatting)
  expect(
    document.querySelector('.scribo-popover[aria-label="More formatting"]') !==
      null,
  ).toBe(true)
  return moreFormatting
}

function mockTopLayer(win: JSDOM['window'], throwWhenDisconnected = false) {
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
    if (throwWhenDisconnected && !this.isConnected) {
      throw new Error('InvalidStateError')
    }
    shown.add(this)
  }
  htmlProto.hidePopover = function (this: HTMLElement) {
    shown.delete(this)
  }
  return {
    shown,
    restore() {
      win.Element.prototype.matches = originalMatches
      if (originalShow === undefined) delete htmlProto.showPopover
      else htmlProto.showPopover = originalShow
      if (originalHide === undefined) delete htmlProto.hidePopover
      else htmlProto.hidePopover = originalHide
    },
  }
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
    const mock = mockTopLayer(dom.window)
    try {
      act(() => root.render(fixture()))
      const positioner =
        document.querySelector<HTMLElement>('[popover="manual"]')
      if (!positioner) throw new Error('missing popover positioner')
      expect(mock.shown.has(positioner)).toBe(true)
      act(() => root.render(<div />))
      expect(mock.shown.has(positioner)).toBe(false)
    } finally {
      mock.restore()
    }
  })

  it('does not throw when opened while the host is detached', () => {
    const mock = mockTopLayer(dom.window, true)
    const detached = document.createElement('div')
    const detachedRoot = createRoot(detached)
    try {
      act(() => detachedRoot.render(fixture()))
      expect(detached.querySelector('.scribo-popover') !== null).toBe(true)
    } finally {
      act(() => detachedRoot.unmount())
      mock.restore()
    }
  })
})

describe('Popover dismissal', () => {
  it('closes on Escape before a document capture listener registered earlier', () => {
    let enclosingHandled = 0
    const onEnclosingEscape = (event: Event) => {
      if ((event as KeyboardEvent).key === 'Escape') enclosingHandled += 1
    }
    document.addEventListener('keydown', onEnclosingEscape, true)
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

      pressEscape(command)

      expect(document.querySelector('.scribo-popover') === null).toBe(true)
      expect(document.activeElement === trigger).toBe(true)
      expect(enclosingHandled).toBe(0)
    } finally {
      document.removeEventListener('keydown', onEnclosingEscape, true)
    }
  })

  it('leaves Escape alone when no popup is open', () => {
    const seen: boolean[] = []
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') seen.push(event.defaultPrevented)
    }
    document.addEventListener('keydown', onKey)
    try {
      act(() => root.render(<div />))
      const outside = document.getElementById('outside') as HTMLButtonElement
      const prevented = pressEscape(outside)
      expect(prevented).toBe(false)
      expect(seen).toEqual([false])
    } finally {
      document.removeEventListener('keydown', onKey)
    }
  })

  it('closes only the top nested popup and returns focus to its opener', () => {
    const moreFormatting = openNestedChild()
    const font = buttonByText('Font')
    act(() => font.focus())
    pressEscape(font)
    expect(
      document.querySelector(
        '.scribo-popover[aria-label="More formatting"]',
      ) === null,
    ).toBe(true)
    expect(
      document.querySelector('.scribo-popover[aria-label="More commands"]') !==
        null,
    ).toBe(true)
    expect(document.activeElement === moreFormatting).toBe(true)

    pressEscape(moreFormatting)
    expect(document.querySelector('.scribo-popover') === null).toBe(true)
    const trigger = document.querySelector(
      'button[aria-haspopup="dialog"]',
    ) as HTMLButtonElement
    expect(document.activeElement === trigger).toBe(true)
  })

  it('returns focus to the keyboard opener, not a button pressed earlier', () => {
    act(() => root.render(<NestedPopovers />))
    pressPointer(buttonByText('Bold'))
    const moreFormatting = buttonByText('More formatting')
    act(() => moreFormatting.focus())
    click(moreFormatting)
    const font = buttonByText('Font')
    act(() => font.focus())
    pressEscape(font)
    expect(document.activeElement === moreFormatting).toBe(true)
  })

  it('counts a click inside a child popup as inside its parent', () => {
    openNestedChild()
    pressPointer(buttonByText('Font'))
    expect(
      document.querySelector(
        '.scribo-popover[aria-label="More formatting"]',
      ) !== null,
    ).toBe(true)
    expect(
      document.querySelector('.scribo-popover[aria-label="More commands"]') !==
        null,
    ).toBe(true)
  })

  it('closes every open popup on an outside press', () => {
    openNestedChild()
    pressPointer(document.getElementById('outside') as HTMLButtonElement)
    expect(document.querySelector('.scribo-popover') === null).toBe(true)
  })

  it('closes child popups when their parent closes', () => {
    openNestedChild()
    const trigger = document.querySelector(
      'button[aria-haspopup="dialog"]',
    ) as HTMLButtonElement
    click(trigger)
    expect(document.querySelector('.scribo-popover') === null).toBe(true)
  })

  it('ignores Escape while text composition is active', () => {
    act(() => root.render(fixture()))
    const command = document.querySelector(
      '.scribo-popover button',
    ) as HTMLButtonElement
    act(() => command.focus())
    let propagated = 0
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') propagated += 1
    }
    document.addEventListener('keydown', onKey)
    try {
      const prevented = pressEscape(command, { isComposing: true })
      expect(prevented).toBe(false)
      expect(propagated).toBe(1)
      expect(document.querySelector('.scribo-popover') !== null).toBe(true)
      expect(document.activeElement === command).toBe(true)
    } finally {
      document.removeEventListener('keydown', onKey)
    }
  })

  it('does not take focus when an outside press closes it', () => {
    act(() => root.render(fixture()))
    const outside = document.getElementById('outside') as HTMLButtonElement
    act(() => outside.focus())
    pressPointer(outside)
    expect(document.querySelector('.scribo-popover') === null).toBe(true)
    expect(document.activeElement === outside).toBe(true)
  })
})

describe('Popover stack lifetime', () => {
  it('keeps two editors on one page in one stack', () => {
    act(() =>
      root.render(
        <div>
          {labelledPopover('First')}
          {labelledPopover('Second')}
        </div>,
      ),
    )
    const secondCommand = buttonByText('Second command')
    act(() => secondCommand.focus())
    pressEscape(secondCommand)
    expect(
      document.querySelector('.scribo-popover[aria-label="Second popup"]') ===
        null,
    ).toBe(true)
    expect(
      document.querySelector('.scribo-popover[aria-label="First popup"]') !==
        null,
    ).toBe(true)
    expect(document.activeElement === buttonByText('Second trigger')).toBe(true)

    const firstCommand = buttonByText('First command')
    act(() => firstCommand.focus())
    pressEscape(firstCommand)
    expect(document.querySelector('.scribo-popover') === null).toBe(true)
    expect(document.activeElement === buttonByText('First trigger')).toBe(true)
  })

  it('keeps a popup open when an unrelated one is removed', () => {
    const view = (first: boolean) => (
      <div>
        {first ? <div key="first">{labelledPopover('First')}</div> : null}
        <div key="second">{labelledPopover('Second')}</div>
      </div>
    )
    act(() => root.render(view(true)))
    expect(document.querySelectorAll('.scribo-popover').length).toBe(2)
    act(() => root.render(view(false)))
    expect(document.querySelectorAll('.scribo-popover').length).toBe(1)
  })

  it('survives Strict Mode and quick open and close', () => {
    act(() =>
      root.render(
        <StrictMode>
          <TogglePopover />
        </StrictMode>,
      ),
    )
    const trigger = buttonByText('Toggle commands')
    pressPointer(trigger)
    click(trigger)
    expect(document.querySelector('.scribo-popover') !== null).toBe(true)
    pressPointer(trigger)
    click(trigger)
    expect(document.querySelector('.scribo-popover') === null).toBe(true)

    const seen: boolean[] = []
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') seen.push(event.defaultPrevented)
    }
    document.addEventListener('keydown', onKey)
    try {
      expect(pressEscape(trigger)).toBe(false)
      expect(seen).toEqual([false])
    } finally {
      document.removeEventListener('keydown', onKey)
    }
  })

  it('cleans up the stack when unmounted while open', () => {
    act(() => root.render(fixture()))
    act(() => root.render(<div />))
    const seen: boolean[] = []
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') seen.push(event.defaultPrevented)
    }
    document.addEventListener('keydown', onKey)
    try {
      const outside = document.getElementById('outside') as HTMLButtonElement
      expect(pressEscape(outside)).toBe(false)
      expect(seen).toEqual([false])
    } finally {
      document.removeEventListener('keydown', onKey)
    }
  })
})

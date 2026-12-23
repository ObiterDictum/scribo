import { describe, expect, it } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import {
  Popover,
  PopoverPopup,
  PopoverPortal,
  PopoverPositioner,
  PopoverTrigger,
} from './primitives'

describe('Popover server rendering', () => {
  it('renders inline content with a manual popover without touching document', () => {
    const html = renderToStaticMarkup(
      <div>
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
      </div>,
    )
    expect(html).toContain('popover="manual"')
    expect(html).toContain('aria-label="More commands"')
    expect(html).toContain('Bold')
  })
})

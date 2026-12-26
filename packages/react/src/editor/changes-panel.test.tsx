import { expect, it } from 'bun:test'
import type { ReviewItem } from '@scribo/core'
import { renderToStaticMarkup } from 'react-dom/server'

import { ChangesPanel } from './changes-panel'
import type { ChangeReview } from './use-change-review'

const item = (id: string, more: Partial<ReviewItem>): ReviewItem => ({
  id,
  changeIds: [id],
  kind: 'deleted',
  text: '',
  undecidable: false,
  ...more,
})

const panel = (more: Partial<ChangeReview>) =>
  renderToStaticMarkup(
    <ChangesPanel
      review={
        {
          items: [],
          left: [],
          active: undefined,
          unavailable: undefined,
          select: () => {},
          decide: () => {},
          ...more,
        } as Partial<ChangeReview> as ChangeReview
      }
    />,
  )
const buttons = (html: string) =>
  [...html.matchAll(/scribo-link-button"[^>]*>([^<]*)</gu)].map(
    (match) => match[1],
  )

it('says there are none only when nothing is left', () => {
  expect(panel({})).toContain('There are no tracked changes.')
  const html = panel({
    left: [{ reason: 'table-cell', author: 'Bob', count: 2 }],
  })
  expect(html).not.toContain('There are no tracked changes.')
  expect(html).toContain('Bob changed')
  expect(html).toContain('Table cells (2 changes)')
  expect(html).toContain('This can only be decided in Word.')
  expect(buttons(html)).toEqual([])
})

it('offers only the decision that can be made', () => {
  const html = panel({ items: [item('a', { refuses: 'accept' })] })
  expect(buttons(html)).toEqual(['Reject all', 'Reject'])
  expect(html).toContain('This can only be accepted in Word.')
})

it('names a table row rather than calling it a paragraph break', () => {
  const html = panel({
    items: [
      item('a', { subject: 'table-row', subjectText: 'Rent' }),
      item('b', { kind: 'added', subject: 'table-row' }),
      item('c', {}),
    ],
  })
  const words = [...html.matchAll(/scribo-change-words">([^<]*)</gu)].map(
    (match) => match[1],
  )
  expect(words).toEqual([
    'A table row: Rent',
    'A table row',
    'A paragraph break',
  ])
})

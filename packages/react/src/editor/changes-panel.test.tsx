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

it('names a table row rather than calling it a paragraph break', () => {
  const review = {
    items: [
      item('a', { subject: 'table-row', subjectText: 'Rent' }),
      item('b', { kind: 'added', subject: 'table-row' }),
      item('c', {}),
    ],
    active: undefined,
    unavailable: undefined,
    select: () => {},
    decide: () => {},
  } as Partial<ChangeReview> as ChangeReview
  const words = [
    ...renderToStaticMarkup(<ChangesPanel review={review} />).matchAll(
      /scribo-change-words">([^<]*)</gu,
    ),
  ].map((match) => match[1])
  expect(words).toEqual([
    'A table row: Rent',
    'A table row',
    'A paragraph break',
  ])
})

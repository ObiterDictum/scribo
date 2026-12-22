import { describe, expect, it } from 'bun:test'
import type { CitationSource, DocumentModelWire } from '@scribo/contracts'
import { createBlankDocx } from '@scribo/ooxml'

import { tableEntries } from './citation-tables'
import { documentCitations, tabledCitations } from './document-citations'
import { emptyFormatDrafts } from './document-format-types'
import {
  citationChange,
  citationInsertion,
  citationTableInsertion,
  footnoteRemoval,
  stageInsertion,
  type Insertion,
} from './document-insertions'
import { documentStory, paragraphPlainText } from './document-model-text'
import { documentNotes } from './document-page-notes'
import { emptyEditorState } from './document-word-edits'
import { editWorkingCopy, openWorkingCopy } from './document-working-copy'

let ids = 0
const newId = () => `new-${String((ids += 1))}`

const source = (
  id: string,
  type: CitationSource['type'],
  title: string,
  more: Partial<CitationSource> = {},
): CitationSource => ({ id, type, title, ...more })

const listed = (
  table: 'cases' | 'legislation' | 'bibliography',
  sources: CitationSource[],
) =>
  tableEntries(sources, table).map((entry) =>
    entry.runs.map((run) => (run.italic ? `*${run.text}*` : run.text)).join(''),
  )

describe('what a table says', () => {
  it('lists cases by their first word that matters, not in italics', () => {
    expect(
      listed('cases', [
        source('w', 'case', 'White v Jones', {
          report: '[1995] 2 AC 207',
          court: 'HL',
        }),
        source('b', 'book', 'Criminal Law'),
        source('f', 'case', 'Re Farquar’s Estate', {
          neutral: '[2008] EWHC 1 (Ch)',
        }),
        source('a', 'case', 'AB v South West Water', {
          report: '[1993] 2 WLR 507',
          short: 'Water case',
        }),
      ]),
    ).toEqual([
      'AB v South West Water [1993] 2 WLR 507',
      'Farquar’s Estate, Re [2008] EWHC 1 (Ch)',
      'White v Jones [1995] 2 AC 207 (HL)',
    ])
  })

  it('lists Acts, then instruments', () => {
    expect(
      listed('legislation', [
        source('r', 'instrument', 'Working Time Regulations 1998', {
          number: '1998/1833',
        }),
        source('t', 'legislation', 'Theft Act 1968', { short: 'TA 1968' }),
        source('e', 'legislation', 'Equality Act 2010'),
      ]),
    ).toEqual([
      'Equality Act 2010',
      'Theft Act 1968',
      'Working Time Regulations 1998, SI 1998/1833',
    ])
  })

  it('lists works by surname, as in the guide', () => {
    const oup = { publisher: 'OUP' }
    const hart = ['HLA Hart']
    const both = ['HLA Hart', 'Tony Honoré']
    expect(
      listed('bibliography', [
        source('4', 'book', 'Causation in the Law', {
          authors: both,
          year: '1959',
          ...oup,
        }),
        source('3', 'book', 'Punishment and Responsibility', {
          authors: hart,
          year: '1968',
          ...oup,
        }),
        source('2', 'article', 'Varieties of Responsibility', {
          authors: hart,
          year: '1967',
          volume: '83',
          container: 'LQR',
          page: '346',
        }),
        source('1', 'book', 'Law, Liberty and Morality', {
          authors: hart,
          year: '1963',
          ...oup,
        }),
        source('0', 'book', 'Risk Regulation', {
          authors: ['Elizabeth Fisher'],
          publisher: 'Hart Publishing',
          year: '2007',
        }),
        source('l', 'report', 'Reforming Bribery', {
          authors: ['Law Commission'],
          number: 'Law Com No 313',
          year: '2008',
        }),
        source('u', 'website', 'Unsigned Page', { url: 'https://example.com' }),
      ]),
    ).toEqual([
      '—— ‘Unsigned Page’ <https://example.com>',
      'Fisher E, *Risk Regulation* (Hart Publishing 2007)',
      'Hart HLA, *Law, Liberty and Morality* (OUP 1963)',
      '—— ‘Varieties of Responsibility’ (1967) 83 LQR 346',
      '—— *Punishment and Responsibility* (OUP 1968)',
      '—— and Honoré T, *Causation in the Law* (OUP 1959)',
      'Law Commission, *Reforming Bribery* (Law Com No 313, 2008)',
    ])
  })
})

describe('a table in a document', () => {
  const WHITE = source('w', 'case', 'White v Jones', {
    report: '[1995] 2 AC 207',
  })
  const CORR = source('c', 'case', 'Corr v IBC Vehicles Ltd', {
    neutral: '[2008] UKHL 13',
  })
  const ACT = source('t', 'legislation', 'Theft Act 1968')

  async function open() {
    const opened = await openWorkingCopy(await createBlankDocx())
    const copies = new Map([[opened.model, opened]])
    const stage = async (
      from: DocumentModelWire,
      operations: Parameters<typeof editWorkingCopy>[1],
    ) => {
      const copy = copies.get(from)
      if (!copy) throw new Error('That document was never opened.')
      const next = await editWorkingCopy(copy, operations)
      copies.set(next.model, next)
      return next.model
    }
    const page = {
      model: opened.model,
      async insert(insertion: Insertion, paragraphId?: string) {
        const at = paragraphId ?? documentStory(page.model)?.paragraphs[0]?.id
        const staged = await stageInsertion(
          {
            model: page.model,
            state: emptyEditorState(),
            format: emptyFormatDrafts,
          },
          { paragraphId: at ?? '', offset: 0 },
          insertion,
          stage,
        )
        page.model = staged.model
      },
      cite: (cited: CitationSource) =>
        page.insert(
          citationInsertion(
            { id: newId(), style: 'oscola-5', source: cited },
            'footnote',
          ),
        ),
      text: () =>
        (documentStory(page.model)?.paragraphs ?? []).map((item) =>
          paragraphPlainText(item),
        ),
    }
    return page
  }

  it('takes in what is cited, before and after it is added', async () => {
    const page = await open()
    await page.cite(WHITE)
    await page.insert(citationTableInsertion('legislation', 'oscola-5', newId))
    await page.insert(citationTableInsertion('cases', 'oscola-5', newId))
    expect(page.text()).toEqual([
      '',
      'Table of cases',
      'White v Jones [1995] 2 AC 207',
      'Table of legislation',
    ])
    await page.cite(ACT)
    await page.cite(CORR)
    await page.cite(CORR)
    expect(page.text()).toEqual([
      '',
      'Table of cases',
      'Corr v IBC Vehicles Ltd [2008] UKHL 13',
      'White v Jones [1995] 2 AC 207',
      'Table of legislation',
      'Theft Act 1968',
    ])
    // A line of a table is not a citation, so it does not count as the first.
    expect(documentCitations(page.model)).toHaveLength(4)
    expect(tabledCitations(page.model)).toHaveLength(5)
  })

  it('goes below a table the caret is in', async () => {
    const page = await open()
    await page.cite(WHITE)
    await page.cite(CORR)
    await page.insert(citationTableInsertion('cases', 'oscola-5', newId))
    const heading = documentStory(page.model)?.paragraphs[1]?.id
    await page.insert(
      citationTableInsertion('legislation', 'oscola-5', newId),
      heading,
    )
    expect(page.text().slice(1)).toEqual([
      'Table of cases',
      'Corr v IBC Vehicles Ltd [2008] UKHL 13',
      'White v Jones [1995] 2 AC 207',
      'Table of legislation',
    ])
  })

  it('follows a change to a source, and drops what is not cited', async () => {
    const page = await open()
    await page.cite(WHITE)
    await page.cite(CORR)
    await page.insert(citationTableInsertion('cases', 'oscola-5', newId))
    await page.insert(
      citationChange(({ citation }) =>
        citation.source.id === 'c'
          ? {
              ...citation,
              source: { ...CORR, title: 'Zorr v IBC Vehicles Ltd' },
            }
          : citation,
      ),
    )
    expect(page.text().slice(1)).toEqual([
      'Table of cases',
      'White v Jones [1995] 2 AC 207',
      'Zorr v IBC Vehicles Ltd [2008] UKHL 13',
    ])
    const note = documentNotes(page.model).find((item) =>
      item.paragraphs.some((paragraph) =>
        paragraphPlainText(paragraph).includes('White'),
      ),
    )
    await page.insert(footnoteRemoval(), note?.paragraphs[0]?.id)
    expect(page.text().slice(1)).toEqual([
      'Table of cases',
      'Zorr v IBC Vehicles Ltd [2008] UKHL 13',
    ])
  })
})

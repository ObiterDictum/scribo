import { describe, expect, it } from 'bun:test'
import type {
  CitationSource,
  DocumentCitation,
  DocumentEditOperation,
  DocumentModelWire,
} from '@scribo/contracts'
import { createBlankDocx, parseDocx } from '@scribo/ooxml'

import {
  citationAt,
  citationInsertOffset,
  citationUpdates,
  citedSources,
  documentCitations,
  formatCitation,
  knownSource,
} from './document-citations'
import { documentNotes } from './document-page-notes'
import {
  applyEditBatch,
  editWorkingCopy,
  openWorkingCopy,
  type WorkingCopy,
} from './document-working-copy'

const CORR: CitationSource = {
  id: 'corr',
  type: 'case',
  title: 'Corr v IBC Vehicles Ltd',
  neutral: '[2008] UKHL 13',
  report: '[2008] 1 AC 884',
}
const STEVENS: CitationSource = {
  id: 'stevens',
  type: 'book',
  title: 'Torts and Rights',
  authors: ['Robert Stevens'],
  publisher: 'OUP',
  year: '2007',
}

let nextId = 0
function insertion(
  paragraphId: string,
  offset: number,
  source: CitationSource,
  more: Partial<DocumentCitation> = {},
  placement: 'footnote' | 'text' = 'footnote',
): DocumentEditOperation {
  nextId += 1
  const citation: DocumentCitation = {
    id: `cite-${String(nextId)}`,
    style: 'oscola-5',
    source,
    shown: '-',
    ...more,
  }
  const runs = formatCitation(citation)
  return {
    type: 'insert_citation',
    paragraphId,
    offset,
    placement,
    citation: { ...citation, shown: runs.map((run) => run.text).join('') },
    runs,
  }
}

async function draft(...texts: string[]) {
  const blank = await openWorkingCopy(await createBlankDocx())
  const id = body(blank.model)[0]?.id ?? ''
  return editWorkingCopy(
    blank,
    texts.map((text) => ({
      type: 'insert_paragraph_before',
      paragraphId: id,
      text,
    })),
  )
}

function body(model: DocumentModelWire) {
  return (
    model.stories.find((story) => story.kind === 'document')?.paragraphs ?? []
  )
}

/** Inserts a citation and brings the rest into line, as the editor does. */
async function cite(copy: WorkingCopy, operation: DocumentEditOperation) {
  const inserted = await editWorkingCopy(copy, [operation])
  return editWorkingCopy(inserted, citationUpdates(inserted.model))
}

const noteTexts = (model: DocumentModelWire) =>
  documentNotes(model).map((note) =>
    note.paragraphs
      .map((paragraph) => paragraph.runs.map((run) => run.text).join(''))
      .join('')
      .trim(),
  )

describe('document citations', () => {
  it('keeps a citation and its parts in the saved file', async () => {
    const copy = await draft('Employers owe a duty.')
    const id = body(copy.model)[0]?.id ?? ''
    const cited = await cite(
      copy,
      insertion(id, 21, CORR, { pinpoint: '12 & "x" <y>' }),
    )
    expect(noteTexts(cited.model)).toEqual([
      'Corr v IBC Vehicles Ltd [2008] UKHL 13, [2008] 1 AC 884 [12] & "x" <y>.',
    ])
    const [placed] = documentCitations(cited.model)
    expect(placed).toMatchObject({ note: 1, citation: { source: CORR } })
    const italic = documentNotes(cited.model)[0]?.paragraphs[0]?.runs.find(
      (run) => run.preservedXmlFragments.join('').includes('<w:i/>'),
    )
    expect(italic?.text).toBe(CORR.title)
  })

  it('renumbers and reorders when an earlier citation is added', async () => {
    const copy = await draft('First point.', 'Second point.', 'Third point.')
    const [first, second, third] = body(copy.model).map(({ id }) => id)
    let cited = await cite(copy, insertion(second ?? '', 13, CORR))
    cited = await cite(
      cited,
      insertion(third ?? '', 12, CORR, { pinpoint: '9' }),
    )
    expect(noteTexts(cited.model)[1]).toBe('Corr (n 1) [9].')

    cited = await cite(cited, insertion(first ?? '', 12, STEVENS))
    expect(noteTexts(cited.model)).toEqual([
      'Robert Stevens, Torts and Rights (OUP 2007).',
      'Corr v IBC Vehicles Ltd [2008] UKHL 13, [2008] 1 AC 884.',
      'Corr (n 2) [9].',
    ])

    // Citing it before its first mention moves the full citation there.
    cited = await cite(cited, insertion(first ?? '', 5, CORR))
    expect(noteTexts(cited.model)).toEqual([
      'Corr v IBC Vehicles Ltd [2008] UKHL 13, [2008] 1 AC 884.',
      'Robert Stevens, Torts and Rights (OUP 2007).',
      'Corr (n 1).',
      'Corr (n 1) [9].',
    ])
    expect(citationUpdates(cited.model)).toEqual([])
  })

  it('replays the batches to the same document', async () => {
    const copy = await draft('One.', 'Two.')
    const ids = body(copy.model).map(({ id }) => id)
    let cited = await cite(copy, insertion(ids[1] ?? '', 4, CORR))
    cited = await cite(cited, insertion(ids[0] ?? '', 4, CORR))
    let bytes: Uint8Array = await createBlankDocx()
    for (const batch of cited.batches)
      bytes = await applyEditBatch(bytes, batch)
    expect((await parseDocx(bytes)).model).toEqual(cited.model)
  })

  it('keeps words typed round a citation and leaves rewritten ones alone', async () => {
    const copy = await draft('One.', 'Two.')
    const ids = body(copy.model).map(({ id }) => id)
    let cited = await cite(copy, insertion(ids[1] ?? '', 4, CORR))
    cited = await cite(cited, insertion(ids[1] ?? '', 4, CORR))
    const later = documentNotes(cited.model)[1]?.paragraphs[0]
    const tail = later?.runs.find((run) => run.text.includes('(n 1)'))
    const typed = (text: string) =>
      editWorkingCopy(cited, [
        { type: 'replace_run_text', runId: tail?.id ?? '', text },
      ])

    const extended = await typed(' (n 1) (emphasis added)')
    const renumbered = await cite(extended, insertion(ids[0] ?? '', 4, STEVENS))
    expect(noteTexts(renumbered.model)[2]).toBe('Corr (n 2) (emphasis added).')

    const rewritten = await typed(', cited above')
    const left = await cite(rewritten, insertion(ids[0] ?? '', 4, STEVENS))
    expect(noteTexts(left.model)[2]).toBe('Corr, cited above.')
  })

  it('switches style and edits a source everywhere it is cited', async () => {
    const copy = await draft('One.', 'Two.')
    const ids = body(copy.model).map(({ id }) => id)
    let cited = await cite(copy, insertion(ids[0] ?? '', 4, STEVENS))
    cited = await cite(
      cited,
      insertion(ids[1] ?? '', 4, STEVENS, { pinpoint: '110' }),
    )
    const fourth = await editWorkingCopy(
      cited,
      citationUpdates(cited.model, ({ citation }) => ({
        ...citation,
        style: 'oscola-4',
      })),
    )
    expect(noteTexts(fourth.model)[1]).toBe('ibid 110.')

    const source = { ...STEVENS, authors: ['Robert Stephens'] }
    const edited = await editWorkingCopy(
      cited,
      citationUpdates(cited.model, ({ citation }) => ({ ...citation, source })),
    )
    expect(noteTexts(edited.model)).toEqual([
      'Robert Stephens, Torts and Rights (OUP 2007).',
      'Stephens (n 1) 110.',
    ])
    expect(citedSources(edited.model)).toEqual([source])
  })

  it('cites in the text, beside a citation that is already there', async () => {
    const copy = await draft('See and.')
    const id = body(copy.model)[0]?.id ?? ''
    const cited = await cite(copy, insertion(id, 4, STEVENS, {}, 'text'))
    const text = () =>
      body(cited.model)[0]
        ?.runs.map((run) => run.text)
        .join('')
    expect(text()).toBe('See Robert Stevens, Torts and Rights (OUP 2007)and.')
    expect(citationAt(cited.model, id, 10)?.citation.source).toEqual(STEVENS)
    expect(citationAt(cited.model, id, 1)).toBeUndefined()
    const beside = citationInsertOffset(cited.model, id, 4)
    expect(beside).toBe(
      4 + 'Robert Stevens, Torts and Rights (OUP 2007)'.length,
    )
    const both = await cite(cited, insertion(id, beside, STEVENS, {}, 'text'))
    expect(
      body(both.model)[0]
        ?.runs.map((run) => run.text)
        .join(''),
    ).toBe('See Robert Stevens, Torts and Rights (OUP 2007)Stevensand.')
  })

  it('recognises a source that is typed in again', async () => {
    const copy = await draft('One.')
    const cited = await cite(
      copy,
      insertion(body(copy.model)[0]?.id ?? '', 4, CORR),
    )
    expect(
      knownSource(cited.model, {
        ...CORR,
        id: 'new',
        title: 'corr v IBC vehicles ltd',
      }),
    ).toEqual(CORR)
    expect(knownSource(cited.model, STEVENS)).toBeUndefined()
  })
})

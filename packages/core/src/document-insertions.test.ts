import { describe, expect, it } from 'bun:test'
import type { CitationSource, DocumentModelWire } from '@scribo/contracts'
import { createBlankDocx, parseDocx } from '@scribo/ooxml'

import { readPastedCitations } from './citation-paste'
import { readCitationsForText } from './citation-placement'
import { citationAt, documentCitations } from './document-citations'
import { emptyFormatDrafts } from './document-format-types'
import {
  citationInsertion,
  footnotedCitationInsertion,
  footnoteInsertion,
  footnoteReference,
  footnoteRemoval,
  hasPageNumbers,
  linkAt,
  linkInsertion,
  linkRemoval,
  pageBreakInsertion,
  paragraphSplit,
  pageNumberInsertion,
  pastedCitationInsertion,
  sectionBreakInsertion,
  stageInsertion,
  tableChange,
  tableInsertion,
  type Insertion,
  type InsertionPlace,
} from './document-insertions'
import {
  documentStory,
  effectiveParagraph,
  paragraphPlainText,
} from './document-model-text'
import { documentNotes } from './document-page-notes'
import { applyWordEdit, emptyEditorState } from './document-word-edits'
import { editWorkingCopy, openWorkingCopy } from './document-working-copy'

let ids = 0
const newId = () => `new-${String((ids += 1))}`

/** Someone typing and inserting, with nothing saved in between. */
async function writer() {
  const opened = await openWorkingCopy(await createBlankDocx())
  const copies = new Map([[opened.model, opened]])
  const stage = async (
    model: DocumentModelWire,
    operations: Parameters<typeof editWorkingCopy>[1],
  ) => {
    const copy = copies.get(model)
    if (!copy) throw new Error('That document was never opened.')
    const next = await editWorkingCopy(copy, operations)
    copies.set(next.model, next)
    return next.model
  }
  let model = opened.model
  let state = emptyEditorState()
  let caret: InsertionPlace = {
    paragraphId: documentStory(model)?.paragraphs[0]?.id ?? '',
    offset: 0,
  }
  const edit = (
    change: { type: 'split' } | { type: 'replace'; insert: string },
  ) => {
    const { paragraphId, offset } = caret
    const result = applyWordEdit(
      model,
      state,
      change.type === 'split'
        ? { type: 'split', paragraphId, offset }
        : { ...change, paragraphId, offset, from: offset, to: offset },
      newId(),
    )
    if (!result) throw new Error('The edit was refused.')
    state = result.state
    caret = result.caret
  }
  return {
    get model() {
      return model
    },
    get caret() {
      return caret
    },
    set caret(next: InsertionPlace) {
      caret = next
    },
    type: (insert: string) => edit({ type: 'replace', insert }),
    enter: () => edit({ type: 'split' }),
    async insert(insertion: Insertion) {
      const staged = await stageInsertion(
        { model, state, format: emptyFormatDrafts },
        caret,
        insertion,
        stage,
      )
      model = staged.model
      state = emptyEditorState()
      caret = staged.caret
    },
    first: () => documentStory(model)?.paragraphs[0]?.id ?? '',
    text: () =>
      (documentStory(model)?.paragraphs ?? []).map((paragraph) =>
        paragraphPlainText(paragraph),
      ),
  }
}

const CORR: CitationSource = {
  id: 'corr',
  type: 'case',
  title: 'Corr v IBC Vehicles Ltd',
  neutral: '[2008] UKHL 13',
}

describe('inserting into text that is not saved', () => {
  it('finds a citation from its footnote number in the text', async () => {
    const doc = await writer()
    doc.type('A duty is owed')
    await doc.insert(
      citationInsertion(
        { id: 'one', style: 'oscola-5', source: CORR },
        'footnote',
      ),
    )
    const at = (offset: number) =>
      citationAt(doc.model, doc.first(), offset)?.citation.source.id
    expect(at(14)).toBe('corr')
    expect(at(3)).toBeUndefined()
  })

  it('counts words typed after a note number once', async () => {
    const doc = await writer()
    doc.type('A duty')
    await doc.insert(footnoteInsertion())
    const paragraph = documentStory(doc.model)?.paragraphs[0]
    const note = paragraph?.runs.at(-1)
    if (!paragraph || !note) throw new Error('There is no note.')
    const drafts = { [note.id]: ' is owed' }
    const once = effectiveParagraph(paragraph, drafts)
    expect(paragraphPlainText(once)).toBe('A duty is owed')
    expect(paragraphPlainText(effectiveParagraph(once, drafts))).toBe(
      'A duty is owed',
    )
  })

  it('puts a table under a paragraph typed a moment ago', async () => {
    const page = await writer()
    page.type('Fees')
    page.enter()
    page.type('The fees are:')
    await page.insert(tableInsertion(2, 2))
    expect(page.text()).toEqual(['Fees', 'The fees are:', '', '', '', '', ''])
    page.type('Stage')
    await page.insert(
      tableChange({
        type: 'insert_table_row',
        position: 'after',
        paragraphId: '',
      }),
    )
    expect(page.text()).toEqual([
      'Fees',
      'The fees are:',
      'Stage',
      ...Array.from({ length: 6 }, () => ''),
    ])
  })

  it('starts a new page and carries on typing there', async () => {
    const page = await writer()
    page.type('First page')
    await page.insert(pageBreakInsertion(newId))
    page.type('Second page')
    await page.insert(footnoteInsertion())
    expect(page.text()).toEqual(['First page', 'Second page'])
  })

  it('starts a new section between two halves of a paragraph', async () => {
    const page = await writer()
    page.type('Terms Schedule')
    page.caret = { ...page.caret, offset: 6 }
    await page.insert(sectionBreakInsertion(newId))
    const paragraphs = documentStory(page.model)?.paragraphs ?? []
    expect(page.text()).toEqual(['Terms ', 'Schedule'])
    expect(paragraphs[0]?.preservedXmlFragments.join('')).toContain('w:sectPr')
    expect(page.caret).toEqual({ paragraphId: paragraphs[1]?.id, offset: 0 })
  })

  it('types the words of a link, and takes the link off again', async () => {
    const page = await writer()
    page.type('See ')
    await page.insert(linkInsertion('https://example.com/', 'the guidance'))
    const { model, caret } = page
    const at = () =>
      linkAt(
        { model: page.model, state: emptyEditorState() },
        caret.paragraphId,
        caret.offset,
      )
    expect(page.text()).toEqual(['See the guidance'])
    expect(model.relationships.some((item) => item.targetMode)).toBe(true)
    const link = at()
    expect(link).toEqual({ from: 4, to: 16, target: 'https://example.com/' })
    if (link) await page.insert(linkRemoval(link))
    expect(at()).toBeUndefined()
    expect(page.text()).toEqual(['See the guidance'])
  })

  it('opens a new footnote and can take it out again', async () => {
    const page = await writer()
    page.type('The duty is personal.')
    await page.insert(footnoteInsertion())
    const [note] = documentNotes(page.model)
    expect(page.caret).toEqual({
      paragraphId: note?.paragraphs[0]?.id,
      offset: 1,
    })
    expect(footnoteReference(page.model, page.caret.paragraphId)?.offset).toBe(
      21,
    )
    page.type('But see below.')
    await page.insert(footnoteRemoval())
    expect(documentNotes(page.model)).toHaveLength(0)
    expect(page.caret.offset).toBe(21)
    expect(page.text()).toEqual(['The duty is personal.'])
  })

  it('carries on after a footnote, not before it', async () => {
    const page = await writer()
    page.type('First.')
    const end = page.caret
    await page.insert(footnoteInsertion())
    page.caret = { ...end, paragraphId: page.first() }
    page.type(' Sec')
    page.type('ond.')
    await page.insert(tableInsertion(1, 1))
    expect(page.text()[0]).toBe('First. Second.')
    const [note] = documentNotes(page.model)
    expect(
      footnoteReference(page.model, note?.paragraphs[0]?.id ?? '')?.offset,
    ).toBe(6)
  })

  it('moves a footnote down with the sentence it belongs to', async () => {
    const page = await writer()
    page.type('First. Second.')
    await page.insert(footnoteInsertion())
    page.caret = { paragraphId: page.first(), offset: 7 }
    await page.insert(paragraphSplit())
    expect(page.text()).toEqual(['First. ', 'Second.'])
    const [note] = documentNotes(page.model)
    expect(
      footnoteReference(page.model, note?.paragraphs[0]?.id ?? ''),
    ).toMatchObject({ paragraphId: page.caret.paragraphId, offset: 7 })
  })

  it('leaves a footnote where it is when a line goes in above', async () => {
    const page = await writer()
    page.type('First.')
    await page.insert(footnoteInsertion())
    page.caret = { paragraphId: page.first(), offset: 0 }
    page.enter()
    page.type('So: ')
    await page.insert(tableInsertion(1, 1))
    expect(page.text().slice(0, 2)).toEqual(['', 'So: First.'])
    const [note] = documentNotes(page.model)
    expect(
      footnoteReference(page.model, note?.paragraphs[0]?.id ?? '')?.offset,
    ).toBe(10)
  })

  it('numbers the pages of a document without a footer', async () => {
    const page = await writer()
    expect(hasPageNumbers(page.model)).toBe(false)
    await page.insert(pageNumberInsertion())
    expect(hasPageNumbers(page.model)).toBe(true)
  })

  it('renumbers citations when a footnote goes in above them', async () => {
    const page = await writer()
    page.type('One.')
    const top = page.caret
    page.enter()
    page.type('Two.')
    const cite = (id: string) =>
      citationInsertion({ id, style: 'oscola-5', source: CORR }, 'footnote')
    await page.insert(cite('a'))
    await page.insert(cite('b'))
    expect(documentCitations(page.model).map((item) => item.text)).toEqual([
      'Corr v IBC Vehicles Ltd [2008] UKHL 13',
      'Corr (n 1)',
    ])
    page.caret = {
      paragraphId: documentStory(page.model)?.paragraphs[0]?.id ?? '',
      offset: top.offset,
    }
    await page.insert(footnoteInsertion())
    expect(documentCitations(page.model)[1]?.text).toBe('Corr (n 2)')
  })
})

describe('a citation pasted into the document', () => {
  type Page = Awaited<ReturnType<typeof writer>>
  const paste = async (page: Page, text: string) => {
    const parts = readPastedCitations(text, 'note')
    if (!parts) throw new Error('That is not a citation.')
    const from = page.caret.offset
    page.type(text)
    page.caret = { ...page.caret, from }
    await page.insert(pastedCitationInsertion(parts, 'oscola-5', newId))
  }
  const notes = (page: Page) =>
    documentNotes(page.model).map((note) =>
      note.paragraphs.map((item) => paragraphPlainText(item)).join('/'),
    )

  it('is styled in its footnote, and shortened when cited again', async () => {
    const page = await writer()
    page.type('A duty is owed')
    const text = page.caret
    await page.insert(footnoteInsertion())
    await paste(
      page,
      'Corr v. IBC Vehicles Ltd [2008] UKHL 13; [2008] 1 A.C. 884',
    )
    expect(notes(page)).toEqual([
      ' Corr v IBC Vehicles Ltd [2008] UKHL 13, [2008] 1 AC 884.',
    ])
    // Before the full stop, where a paragraph number would be typed.
    expect(page.caret.offset).toBe((notes(page)[0] ?? '').length - 1)
    page.caret = text
    page.type(' and breached')
    await page.insert(footnoteInsertion())
    await paste(page, 'Corr v IBC Vehicles [2008] UKHL 13 at [20]')
    expect(notes(page)[1]).toBe(' Corr (n 1) [20].')
    expect(documentCitations(page.model)).toHaveLength(2)
  })

  it('keeps several citations and the words around them in order', async () => {
    const page = await writer()
    page.type('On duty: ')
    await paste(
      page,
      'see White v Jones [1995] 2 A.C. 207; Human Rights Act 1998 s.6; and others.',
    )
    expect(page.text()).toEqual([
      'On duty: see White v Jones [1995] 2 AC 207; Human Rights Act 1998, s 6; and others.',
    ])
    expect(page.caret.offset).toBe((page.text()[0] ?? '').length)
  })

  it('goes in the middle of a footnote', async () => {
    const page = await writer()
    page.type('A duty')
    await page.insert(footnoteInsertion())
    await paste(page, 'Corr v IBC Vehicles Ltd [2008] UKHL 13')
    page.type('; see also ')
    await paste(page, 'White v Jones [1995] 2 A.C. 207.')
    expect(notes(page)).toEqual([
      ' Corr v IBC Vehicles Ltd [2008] UKHL 13; see also White v Jones [1995] 2 AC 207.',
    ])
  })
})

describe('a citation written in the text', () => {
  /** Types `before|citation|after` and lets the citation become a footnote. */
  const write = async (
    page: Awaited<ReturnType<typeof writer>>,
    line: string,
  ) => {
    const [before = '', cited = '', after = ''] = line.split('|')
    page.type(before + cited + after)
    const start = page.caret.offset - (cited + after).length
    const parts = readCitationsForText(cited, before)
    if (!parts) throw new Error('That is not a citation.')
    page.caret = {
      ...page.caret,
      from: start,
      offset: start + cited.length,
    }
    await page.insert(footnotedCitationInsertion(parts, 'oscola-5', newId))
  }
  const result = (page: Awaited<ReturnType<typeof writer>>) => {
    const [paragraph] = documentStory(page.model)?.paragraphs ?? []
    const text = (paragraph?.runs ?? [])
      .map((run) => {
        const xml = run.preservedXmlFragments.join('')
        if (xml.includes('w:footnoteReference')) return '^'
        return xml.includes('<w:i/>') ? `*${run.text}*` : run.text
      })
      .join('')
    const notes = documentNotes(page.model).map((note) =>
      note.paragraphs
        .map((item) => paragraphPlainText(item))
        .join('/')
        .trim(),
    )
    return [text, ...notes]
  }

  const CASES: [string, string, string][] = [
    [
      'A duty is owed. |Donoghue v Stevenson [1932] A.C. 562.|',
      'A duty is owed.^',
      'Donoghue v Stevenson [1932] AC 562.',
    ],
    [
      'A duty is owed |Donoghue v Stevenson [1932] AC 562 (HL).| It is.',
      'A duty is owed.^ It is.',
      'Donoghue v Stevenson [1932] AC 562 (HL).',
    ],
    [
      'A duty is owed.|Donoghue v Stevenson [1932] AC 562|',
      'A duty is owed.^',
      'Donoghue v Stevenson [1932] AC 562.',
    ],
    [
      'In |Donoghue v Stevenson [1932] AC 562|, the House held',
      'In *Donoghue v Stevenson*,^ the House held',
      '[1932] AC 562.',
    ],
    [
      '|Corr v IBC Vehicles Ltd [2008] UKHL 13 at [20]| shows this.',
      '*Corr v IBC Vehicles Ltd*^ shows this.',
      '[2008] UKHL 13 [20].',
    ],
    [
      'Everyone has rights.|Human Rights Act 1998 s.6(1)|',
      'Everyone has rights.^',
      'Human Rights Act 1998, s 6(1).',
    ],
    [
      'As shown in |Jonathan Herring, Criminal Law (14th edn, OUP 2024) 45| and elsewhere',
      'As shown in *Criminal Law*^ and elsewhere',
      'Jonathan Herring, Criminal Law (14th edn, OUP 2024) 45.',
    ],
    [
      'This is settled |see White v Jones [1995] 2 AC 207; Corr v IBC Vehicles Ltd [2008] UKHL 13|, or so it seems',
      'This is settled,^ or so it seems',
      'See White v Jones [1995] 2 AC 207; Corr v IBC Vehicles Ltd [2008] UKHL 13.',
    ],
  ]
  for (const [line, text, note] of CASES) {
    it(line, async () => {
      const page = await writer()
      await write(page, line)
      expect(result(page)).toEqual([text, note])
    })
  }

  it('is shortened the second time, whichever way it was written', async () => {
    const page = await writer()
    await write(page, 'A duty is owed.|Corr v IBC Vehicles Ltd [2008] UKHL 13|')
    page.enter()
    await write(page, 'In |Corr v IBC Vehicles Ltd [2008] UKHL 13 [20]| it was')
    expect(result(page).slice(1)).toEqual([
      'Corr v IBC Vehicles Ltd [2008] UKHL 13.',
      '(n 1) [20].',
    ])
  })

  it('stays as it is where a list of sources would be', () => {
    for (const [cited, before] of [
      ['Human Rights Act 1998', 'under the '],
      ['section 6 of the Human Rights Act 1998', ''],
      [
        'Young, A. L. (2009). In defence of due deference. The Modern Law Review, 72(4), 554-580.',
        '',
      ],
    ] as const) {
      expect(readCitationsForText(cited, before)).toBeUndefined()
    }
  })
})

it('leaves no table row without an id, as Word would renumber the document', async () => {
  const opened = await openWorkingCopy(await createBlankDocx())
  const paragraphId = documentStory(opened.model)?.paragraphs[0]?.id ?? ''
  const { bytes } = await editWorkingCopy(opened, [
    { type: 'insert_table', paragraphId, rows: 2, columns: 1 },
  ])
  const { sourceParts } = await parseDocx(bytes)
  const xml = sourceParts.get('word/document.xml')?.overlay?.source ?? ''
  expect(xml.match(/<w:tr w14:paraId="[0-7][0-9A-F]{7}"/gu)).toHaveLength(2)
})

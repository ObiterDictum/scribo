import { describe, expect, it } from 'bun:test'
import type { DocumentModelWire } from '@scribo/contracts'
import {
  applyDocumentEdits,
  applyTrackedChangeDecisions,
  createBlankDocx,
  createLineageRecorder,
  parseDocx,
  serialiseDocx,
} from '@scribo/ooxml'
import {
  collectEditOperations,
  flowParagraphIds,
  insertPlainText,
  isDraftDirty,
  LAST_PARAGRAPH_MESSAGE,
  paragraphDeletionRefusal,
  removeInsert,
  runPropertiesFromFragments,
} from './document-edits'
import { documentStory } from './document-model-text'
import {
  applyReplaceRange,
  applySplitParagraph,
  emptyEditorState,
} from './document-word-edits'
import { emptyFormatDrafts } from './document-format-types'

const TRACKING = { author: 'Lex', date: '2026-09-27T12:00:00.000Z' }

const model: DocumentModelWire = {
  version: 1,
  stories: [
    {
      partName: 'word/document.xml',
      kind: 'document',
      paragraphs: [
        {
          id: 'p1',
          runs: [{ id: 'r1', text: 'Hello', preservedXmlFragments: [] }],
          preservedXmlFragments: [],
        },
      ],
      preservedXmlFragments: [],
      fields: [],
      unanchoredFieldParagraphIds: [],
    },
  ],
  styles: [],
  numbering: [],
  relationships: [],
  preservedXmlFragments: [],
  changes: [],
  comments: [],
  trackRevisions: false,
  markings: {
    documentKind: null,
    draft: false,
    privileged: false,
    withoutPrejudice: false,
  },
}

function blankParagraphModel(styleId?: string): DocumentModelWire {
  return {
    ...model,
    stories: [
      {
        partName: 'word/document.xml',
        kind: 'document',
        paragraphs: [
          {
            id: 'p1',
            ...(styleId ? { styleId } : {}),
            runs: [],
            preservedXmlFragments: [],
          },
        ],
        preservedXmlFragments: [],
        fields: [],
        unanchoredFieldParagraphIds: [],
      },
    ],
  }
}

describe('collectEditOperations', () => {
  it('emits replace then insert, and skips run edits on deleted paragraphs', () => {
    expect(
      collectEditOperations(
        model,
        { r1: 'Hello world' },
        [{ clientId: 'local_1', afterParagraphId: 'p1', text: 'Next' }],
        [],
      ),
    ).toEqual([
      { type: 'replace_run_text', runId: 'r1', text: 'Hello world' },
      {
        type: 'insert_paragraph_after',
        paragraphId: 'p1',
        intentId: 'local_1',
        text: 'Next',
      },
    ])
    expect(
      collectEditOperations(model, { r1: 'Hello world' }, [], ['p1']),
    ).toEqual([{ type: 'delete_paragraph', paragraphId: 'p1' }])
  })

  it('skips unchanged run text and does not treat identical drafts as dirty', () => {
    expect(collectEditOperations(model, { r1: 'Hello' }, [], [])).toEqual([])
    expect(isDraftDirty(model, { r1: 'Hello' }, [], [])).toBe(false)
    expect(isDraftDirty(model, { r1: 'Hello world' }, [], [])).toBe(true)
  })

  it('flattens joined extra runs onto the last original run for save', () => {
    expect(
      collectEditOperations(model, {}, [], [], {
        p1: [{ id: 'r2', text: 'World', preservedXmlFragments: [] }],
      }),
    ).toEqual([{ type: 'replace_run_text', runId: 'r1', text: 'HelloWorld' }])
  })

  it('emits insert then delete for text typed into a zero-run paragraph', () => {
    const blank = blankParagraphModel()
    const typed = applyReplaceRange(
      blank,
      emptyEditorState(),
      'p1',
      0,
      0,
      'Typed line',
    )
    if (!typed) throw new Error('expected replace')
    expect(
      isDraftDirty(
        blank,
        typed.state.drafts,
        typed.state.inserts,
        typed.state.deletedParagraphIds,
        typed.state.extraRuns,
      ),
    ).toBe(true)
    expect(
      collectEditOperations(
        blank,
        typed.state.drafts,
        typed.state.inserts,
        typed.state.deletedParagraphIds,
        typed.state.extraRuns,
      ),
    ).toEqual([
      {
        type: 'insert_paragraph_after',
        paragraphId: 'p1',
        text: 'Typed line',
      },
      { type: 'delete_paragraph', paragraphId: 'p1' },
    ])
  })

  it('carries the blank paragraph style onto the replacement insert', () => {
    const blank = blankParagraphModel('Heading1')
    expect(
      collectEditOperations(blank, {}, [], [], {
        p1: [{ id: 'p1-r0', text: 'Typed', preservedXmlFragments: [] }],
      }),
    ).toEqual([
      {
        type: 'insert_paragraph_after',
        paragraphId: 'p1',
        text: 'Typed',
        styleId: 'Heading1',
      },
      { type: 'delete_paragraph', paragraphId: 'p1' },
    ])
  })

  it('re-anchors a chain of inserts onto the nearest model paragraph', () => {
    expect(
      collectEditOperations(
        model,
        {},
        [
          { clientId: 'I1', afterParagraphId: 'p1', text: 'First' },
          { clientId: 'I2', afterParagraphId: 'I1', text: 'Second' },
        ],
        [],
      ),
    ).toEqual([
      {
        type: 'insert_paragraph_after',
        paragraphId: 'p1',
        intentId: 'I1',
        text: 'First',
      },
      {
        type: 'insert_paragraph_after',
        paragraphId: 'p1',
        intentId: 'I2',
        text: 'Second',
      },
    ])
  })

  it('saves a double-split through applyDocumentEdits in visual order', async () => {
    const document = await parseDocx(await createBlankDocx())
    const paragraph = documentStory(document.model)?.paragraphs[0]
    if (!paragraph) throw new Error('expected a body paragraph')
    const typed = applyReplaceRange(
      document.model,
      emptyEditorState(),
      paragraph.id,
      0,
      0,
      'Hello',
    )
    if (!typed) throw new Error('expected type')
    const firstSplit = applySplitParagraph(
      document.model,
      typed.state,
      { paragraphId: paragraph.id, offset: 5 },
      'I1',
    )
    if (!firstSplit) throw new Error('expected first split')
    const firstLine = applyReplaceRange(
      document.model,
      firstSplit.state,
      'I1',
      0,
      0,
      'First',
    )
    if (!firstLine) throw new Error('expected first insert text')
    const secondSplit = applySplitParagraph(
      document.model,
      firstLine.state,
      { paragraphId: 'I1', offset: 5 },
      'I2',
    )
    if (!secondSplit) throw new Error('expected second split')
    const secondLine = applyReplaceRange(
      document.model,
      secondSplit.state,
      'I2',
      0,
      0,
      'Second',
    )
    if (!secondLine) throw new Error('expected second insert text')
    const operations = collectEditOperations(
      document.model,
      secondLine.state.drafts,
      secondLine.state.inserts,
      secondLine.state.deletedParagraphIds,
      secondLine.state.extraRuns,
    )
    expect(operations).toEqual([
      { type: 'replace_run_text', runId: paragraph.runs[0]?.id, text: 'Hello' },
      {
        type: 'insert_paragraph_after',
        paragraphId: paragraph.id,
        intentId: 'I1',
        runs: [{ text: 'First' }],
      },
      {
        type: 'insert_paragraph_after',
        paragraphId: paragraph.id,
        intentId: 'I2',
        runs: [{ text: 'Second' }],
      },
    ])
    applyDocumentEdits(document, operations)
    const saved = await parseDocx(await serialiseDocx(document))
    expect(
      documentStory(saved.model)?.paragraphs.map((item) =>
        item.runs.map((run) => run.text).join(''),
      ),
    ).toEqual(['Hello', 'First', 'Second'])
  })

  it('keeps a tracked emphasis bold across a same-batch text replacement', async () => {
    const document = await parseDocx(await createBlankDocx())
    const paragraph = documentStory(document.model)?.paragraphs[0]
    if (!paragraph) throw new Error('expected a body paragraph')
    applyDocumentEdits(document, [
      {
        type: 'insert_paragraph_after',
        paragraphId: paragraph.id,
        intentId: 'seed',
        text: 'one two three',
      },
    ])
    const seeded = await parseDocx(await serialiseDocx(document))
    const run = documentStory(seeded.model)
      ?.paragraphs.map((item) => item.runs)
      .flat()
      .find((item) => item.text === 'one two three')
    if (!run) throw new Error('expected the seeded run')
    const operations = collectEditOperations(
      seeded.model,
      { [run.id]: 'one four three' },
      [],
      [],
      {},
      { ...emptyFormatDrafts, emphasis: [{ runId: run.id, bold: true }] },
    )
    expect(operations).toEqual([
      { type: 'replace_run_text', runId: run.id, text: 'one four three' },
      { type: 'set_run_emphasis', runId: run.id, bold: true },
    ])
    const recorder = createLineageRecorder(seeded.model)
    applyDocumentEdits(seeded, operations, TRACKING, recorder)
    const saved = await parseDocx(await serialiseDocx(seeded))
    applyTrackedChangeDecisions(
      saved,
      saved.model.changes.map((change) => change.id),
      'accept',
    )
    const accepted = await parseDocx(await serialiseDocx(saved))
    const runs = documentStory(accepted.model)
      ?.paragraphs.map((item) => item.runs)
      .flat()
      .filter((item) => item.text.length > 0)
    expect(runs?.map((item) => item.text).join('')).toBe('one four three')
    for (const item of runs ?? []) {
      expect(item.preservedXmlFragments.join('')).toContain('<w:b')
    }
    expect(accepted.model.changes).toHaveLength(0)
  })

  it('keeps later inserts after a zero-run replacement, then deletes the blank', () => {
    const blank = blankParagraphModel()
    expect(
      collectEditOperations(
        blank,
        {},
        [{ clientId: 'local_1', afterParagraphId: 'p1', text: 'Next' }],
        [],
        {
          p1: [{ id: 'p1-r0', text: 'Typed', preservedXmlFragments: [] }],
        },
      ),
    ).toEqual([
      {
        type: 'insert_paragraph_after',
        paragraphId: 'p1',
        text: 'Typed',
      },
      {
        type: 'insert_paragraph_after',
        paragraphId: 'p1',
        intentId: 'local_1',
        text: 'Next',
      },
      { type: 'delete_paragraph', paragraphId: 'p1' },
    ])
  })

  it('emits insert runs with style and emphasis instead of flattening them', () => {
    expect(
      collectEditOperations(
        model,
        {},
        [
          {
            clientId: 'local_1',
            afterParagraphId: 'p1',
            text: 'Plain bold',
            runs: [
              { id: 'local_1-r0', text: 'Plain ', preservedXmlFragments: [] },
              {
                id: 'local_1-r1',
                text: 'bold',
                styleId: 'Heading1Char',
                preservedXmlFragments: ['<w:rPr><w:b/></w:rPr>'],
              },
            ],
          },
        ],
        [],
      ),
    ).toEqual([
      {
        type: 'insert_paragraph_after',
        paragraphId: 'p1',
        intentId: 'local_1',
        runs: [
          { text: 'Plain ' },
          { text: 'bold', styleId: 'Heading1Char', bold: true },
        ],
      },
    ])
  })

  it('reads run properties from a non-w prefix and keeps a stored bold-only fragment', () => {
    expect(
      collectEditOperations(
        model,
        {},
        [
          {
            clientId: 'local_ns',
            afterParagraphId: 'p1',
            text: 'Formatted',
            runs: [
              {
                id: 'local_ns-r0',
                text: 'Formatted',
                preservedXmlFragments: [
                  '<ns:rPr><ns:b/><ns:i ns:val="0"/><ns:color ns:val="C00000"/><ns:sz ns:val="28"/><ns:rFonts ns:ascii="Times New Roman"/><ns:strike/><ns:smallCaps/><ns:vertAlign ns:val="superscript"/><ns:highlight ns:val="yellow"/></ns:rPr>',
                ],
              },
            ],
          },
        ],
        [],
      ),
    ).toEqual([
      {
        type: 'insert_paragraph_after',
        paragraphId: 'p1',
        intentId: 'local_ns',
        runs: [
          {
            text: 'Formatted',
            bold: true,
            italic: false,
            fontFamily: 'Times New Roman',
            fontSize: 28,
            colour: 'C00000',
            strikethrough: true,
            smallCaps: true,
            vertAlign: 'superscript',
            highlight: 'yellow',
          },
        ],
      },
    ])
    expect(
      collectEditOperations(
        model,
        {},
        [
          {
            clientId: 'local_legacy',
            afterParagraphId: 'p1',
            text: 'bold',
            runs: [
              {
                id: 'local_legacy-r0',
                text: 'bold',
                preservedXmlFragments: ['<w:rPr><w:b/></w:rPr>'],
              },
            ],
          },
        ],
        [],
      ),
    ).toEqual([
      {
        type: 'insert_paragraph_after',
        paragraphId: 'p1',
        intentId: 'local_legacy',
        runs: [{ text: 'bold', bold: true }],
      },
    ])
  })
})

describe('paragraph split order', () => {
  const three: DocumentModelWire = {
    ...model,
    stories: [
      {
        partName: 'word/document.xml',
        kind: 'document',
        paragraphs: [
          {
            id: 'p1',
            runs: [
              { id: 'r1', text: 'Before after', preservedXmlFragments: [] },
            ],
            preservedXmlFragments: [],
          },
          {
            id: 'p2',
            runs: [{ id: 'r2', text: 'Second', preservedXmlFragments: [] }],
            preservedXmlFragments: [],
          },
          {
            id: 'p3',
            runs: [{ id: 'r3', text: 'Third', preservedXmlFragments: [] }],
            preservedXmlFragments: [],
          },
        ],
        preservedXmlFragments: [],
        fields: [],
        unanchoredFieldParagraphIds: [],
      },
    ],
  }

  function splitAt(offset: number, newId = 'ins1') {
    const result = applySplitParagraph(
      three,
      emptyEditorState(),
      { paragraphId: 'p1', offset },
      newId,
    )
    if (!result) throw new Error('expected split')
    return result
  }

  it('keeps trailing text in place when splitting a paragraph at a mid offset', () => {
    const { state } = splitAt(7)
    expect(state.drafts.r1).toBe('Before ')
    expect(state.inserts).toEqual([
      {
        clientId: 'ins1',
        afterParagraphId: 'p1',
        text: 'after',
        runs: [{ id: 'ins1-r0', text: 'after', preservedXmlFragments: [] }],
      },
    ])
    expect(
      flowParagraphIds(three, state.inserts, state.deletedParagraphIds),
    ).toEqual(['p1', 'ins1', 'p2', 'p3'])
    expect(
      collectEditOperations(
        three,
        state.drafts,
        state.inserts,
        state.deletedParagraphIds,
        state.extraRuns,
      ),
    ).toEqual([
      { type: 'replace_run_text', runId: 'r1', text: 'Before ' },
      {
        type: 'insert_paragraph_after',
        paragraphId: 'p1',
        intentId: 'ins1',
        runs: [{ text: 'after' }],
      },
    ])
  })

  it('does not send trailing text below later inserts after a mid-paragraph split', () => {
    const prior = applySplitParagraph(
      three,
      emptyEditorState(),
      { paragraphId: 'p1', offset: 12 },
      'I1',
    )
    if (!prior) throw new Error('expected first split')
    const typed = applyReplaceRange(
      three,
      prior.state,
      'I1',
      0,
      0,
      'Later insert',
    )
    if (!typed) throw new Error('expected insert text')
    const nested = applySplitParagraph(
      three,
      typed.state,
      { paragraphId: 'I1', offset: 12 },
      'I2',
    )
    if (!nested) throw new Error('expected nested split')
    const split = applySplitParagraph(
      three,
      nested.state,
      { paragraphId: 'p1', offset: 7 },
      'ins1',
    )
    if (!split) throw new Error('expected mid split')
    expect(
      flowParagraphIds(
        three,
        split.state.inserts,
        split.state.deletedParagraphIds,
      ),
    ).toEqual(['p1', 'ins1', 'I1', 'I2', 'p2', 'p3'])
    expect(split.state.drafts.r1).toBe('Before ')
    expect(
      split.state.inserts.find((item) => item.clientId === 'ins1')?.text,
    ).toBe('after')
  })

  it('splits at offset 0 and at end of paragraph without moving later body text', () => {
    const atStart = splitAt(0, 'ins-start')
    expect(atStart.state.drafts.r1).toBe('')
    expect(flowParagraphIds(three, atStart.state.inserts, [])).toEqual([
      'p1',
      'ins-start',
      'p2',
      'p3',
    ])
    const atEnd = splitAt(12, 'ins-end')
    expect(atEnd.state.drafts.r1).toBe('Before after')
    expect(atEnd.state.inserts[0]?.text).toBe('')
    expect(flowParagraphIds(three, atEnd.state.inserts, [])).toEqual([
      'p1',
      'ins-end',
      'p2',
      'p3',
    ])
  })
})

describe('insertPlainText', () => {
  it('uses the typed text when split runs are still empty', () => {
    expect(
      insertPlainText({
        clientId: 'ins1',
        afterParagraphId: 'p1',
        text: 'Signed',
        runs: [{ id: 'ins1-r0', text: '', preservedXmlFragments: [] }],
      }),
    ).toBe('Signed')
  })
})

describe('removeInsert', () => {
  it('reparents later inserts and selects the previous paragraph', () => {
    expect(
      removeInsert(
        [
          { clientId: 'a', afterParagraphId: 'p1', text: '' },
          { clientId: 'b', afterParagraphId: 'a', text: '' },
          { clientId: 'c', afterParagraphId: 'b', text: '' },
        ],
        'b',
      ),
    ).toEqual({
      inserts: [
        { clientId: 'a', afterParagraphId: 'p1', text: '' },
        { clientId: 'c', afterParagraphId: 'a', text: '' },
      ],
      selectId: 'a',
    })
  })
})

describe('runPropertiesFromFragments', () => {
  it('reads every off spelling of a flag as off', () => {
    for (const value of ['0', 'false', 'off']) {
      expect(
        runPropertiesFromFragments([
          `<w:rPr><w:strike w:val="${value}"/></w:rPr>`,
        ]).strikethrough,
      ).toBe(false)
    }
  })

  it('matches case variants to the contract options paint uses', () => {
    expect(
      runPropertiesFromFragments([
        '<w:rPr><w:highlight w:val="DARKBLUE"/><w:vertAlign w:val="SUPERSCRIPT"/></w:rPr>',
      ]),
    ).toMatchObject({ highlight: 'darkBlue', vertAlign: 'superscript' })
  })

  it('ignores properties that exist only inside a tracked rPrChange', () => {
    expect(
      runPropertiesFromFragments([
        '<w:rPr><w:rPrChange w:id="1" w:author="A" w:date="2026-01-01T00:00:00Z"><w:rPr><w:strike/><w:highlight w:val="yellow"/><w:vertAlign w:val="superscript"/></w:rPr></w:rPrChange></w:rPr>',
      ]),
    ).toMatchObject({
      strikethrough: null,
      highlight: null,
      vertAlign: null,
    })
  })

  it('keeps current properties after a self-closing tracked change', () => {
    expect(
      runPropertiesFromFragments([
        '<w:rPr><w:rPrChange w:id="1"/><w:b/><w:rPrChange w:id="2"><w:rPr><w:i/></w:rPr></w:rPrChange></w:rPr>',
      ]),
    ).toMatchObject({ bold: true, italic: null, strikethrough: null })
  })

  it('pairs a nested tracked change with its own close', () => {
    expect(
      runPropertiesFromFragments([
        '<w:rPr><w:rPrChange w:id="1"><w:rPr><w:b/><w:rPrChange w:id="2"><w:rPr><w:i/></w:rPr></w:rPrChange><w:strike/></w:rPr></w:rPrChange><w:u w:val="single"/></w:rPr>',
      ]),
    ).toMatchObject({
      bold: null,
      underline: true,
      strikethrough: null,
    })
  })

  it('reads attributes across a > inside a change attribute', () => {
    expect(
      runPropertiesFromFragments([
        '<w:rPr><w:rPrChange w:id="1" w:author="a>b"><w:rPr><w:strike/></w:rPr></w:rPrChange><w:b w:note="a>b" w:val="0"/></w:rPr>',
      ]),
    ).toMatchObject({ bold: false, strikethrough: null })
  })

  it('does not read an attribute whose name only ends in val', () => {
    for (const attrs of ['w:interval="0"', 'x:val="0"']) {
      expect(
        runPropertiesFromFragments([`<w:rPr><w:strike ${attrs}/></w:rPr>`])
          .strikethrough,
      ).toBe(true)
    }
    expect(
      runPropertiesFromFragments(['<w:rPr><w:strike w:val="off"/></w:rPr>'])
        .strikethrough,
    ).toBe(false)
  })

  it('does not leak history out of an unclosed tracked change', () => {
    expect(
      runPropertiesFromFragments([
        '<w:rPr><w:b/><w:rPrChange w:id="1"><w:rPr><w:strike/></w:rPr>',
      ]),
    ).toMatchObject({ bold: true, strikethrough: null })
  })
})

describe('paragraphDeletionRefusal', () => {
  function twoParagraphs(): DocumentModelWire {
    return {
      ...model,
      stories: [
        {
          partName: 'word/document.xml',
          kind: 'document',
          paragraphs: [
            {
              id: 'p1',
              runs: [{ id: 'r1', text: 'Hello', preservedXmlFragments: [] }],
              preservedXmlFragments: [],
            },
            {
              id: 'p2',
              runs: [{ id: 'r2', text: 'World', preservedXmlFragments: [] }],
              preservedXmlFragments: [],
            },
          ],
          preservedXmlFragments: [],
          fields: [],
          unanchoredFieldParagraphIds: [],
        },
      ],
    }
  }

  const insertP1 = {
    clientId: 'insert-1',
    afterParagraphId: 'p1',
    text: 'Pending',
  }

  it('refuses deleting the only stored paragraph', () => {
    expect(paragraphDeletionRefusal(model, [], [], 'p1')).toBe('last-paragraph')
    expect(LAST_PARAGRAPH_MESSAGE).toBe(
      'A document must contain at least one paragraph.',
    )
  })

  it('permits one deletion from a two-paragraph document', () => {
    expect(paragraphDeletionRefusal(twoParagraphs(), [], [], 'p1')).toBeNull()
    expect(paragraphDeletionRefusal(twoParagraphs(), [], [], 'p2')).toBeNull()
  })

  it('refuses the second deletion after a first valid deletion', () => {
    expect(paragraphDeletionRefusal(twoParagraphs(), [], ['p1'], 'p2')).toBe(
      'last-paragraph',
    )
  })

  it('counts a pending inserted paragraph as effective', () => {
    expect(paragraphDeletionRefusal(model, [insertP1], [], 'p1')).toBeNull()
  })

  it('does not count a paragraph already pending deletion', () => {
    expect(paragraphDeletionRefusal(twoParagraphs(), [], ['p1'], 'p2')).toBe(
      'last-paragraph',
    )
  })

  it('permits deleting a pending insert when a stored paragraph survives', () => {
    expect(
      paragraphDeletionRefusal(twoParagraphs(), [insertP1], [], 'insert-1'),
    ).toBeNull()
  })

  it('refuses deleting the last effective pending insert', () => {
    expect(
      paragraphDeletionRefusal(model, [insertP1], ['p1'], 'insert-1'),
    ).toBe('last-paragraph')
  })

  it('treats an absent or already-deleted paragraph as a no-op', () => {
    expect(paragraphDeletionRefusal(model, [], [], 'absent')).toBeNull()
    expect(
      paragraphDeletionRefusal(twoParagraphs(), [], ['p1'], 'p1'),
    ).toBeNull()
  })
})

import { describe, expect, it } from 'bun:test'
import {
  createSyntheticDocx,
  parseDocx,
  serialiseDocx,
  applyTrackedChangeDecisions,
} from '@scribo/ooxml'
import type { DocumentModelWire } from '@scribo/contracts'
import {
  applyEditBatch,
  applyWordEdit,
  buildPendingRedlines,
  collectEditOperations,
  editableParagraph,
  effectiveParagraph,
  emptyDraftState,
  emptyEditorState,
  emptyFormatDrafts,
  inlineChanges,
  inlineSlice,
  joinIntoPrevious,
  paragraphPartName,
  pendingParagraphChanges,
  rebaseDraft,
  withTypingPoints,
  type EditorState,
  type WordEdit,
} from './index'

const by = (author: string) => ({ author, date: '2026-01-01T00:00:00.000Z' })
type Open = { bytes: Uint8Array; model: DocumentModelWire; state: EditorState }

async function open(...lines: string[]): Promise<Open> {
  const bytes = await createSyntheticDocx(lines.map((text) => ({ text })))
  const { model } = await parseDocx(await applyEditBatch(bytes, []))
  return {
    bytes: await applyEditBatch(bytes, []),
    model,
    state: emptyEditorState(),
  }
}

const idAt = ({ model }: Open, index: number) =>
  model.stories.find(({ kind }) => kind === 'document')?.paragraphs[index]
    ?.id ?? ''

/** The words of a paragraph as they are on screen, and where they come from. */
function shown({ model, state }: Open, id: string) {
  const painted = withTypingPoints(model, state.drafts)
  const paragraph = editableParagraph(painted, id)
  if (!paragraph) throw new Error('no paragraph')
  const part = paragraphPartName(painted, paragraph)
  const redlines = buildPendingRedlines(model, {
    ...emptyDraftState(),
    ...state,
    format: emptyFormatDrafts,
  })
  const projection = inlineChanges(
    effectiveParagraph(paragraph, state.drafts, state.extraRuns[id]),
    painted.changes,
    part,
    pendingParagraphChanges(redlines, id, part),
  )
  return {
    projection,
    slice: inlineSlice(projection, 0, projection.text.length),
  }
}

/** How the words before a place on screen read with every change accepted. */
function reads(document: Open, id: string, to?: number) {
  const { projection } = shown(document, id)
  const gone = projection.spans.filter(({ deleted }) => deleted)
  return projection.text
    .slice(0, to)
    .split('')
    .filter((_, at) => !gone.some((span) => at >= span.from && at < span.to))
    .join('')
}

function typeAt(document: Open, id: string, at: number, text: string) {
  const { slice } = shown(document, id)
  const next = slice.text.slice(0, at) + text + slice.text.slice(at)
  const edit = slice.edit(next, at + text.length)
  const from = edit.caret - text.length
  const result = applyWordEdit(
    document.model,
    document.state,
    {
      type: 'replace',
      paragraphId: id,
      offset: from,
      from,
      to: from,
      insert: text,
      point: edit.point,
    },
    'new',
  )
  if (!result) throw new Error('not typed')
  return { ...document, state: result.state }
}

const typeAtEnd = (document: Open, index: number, text: string) => {
  const id = idAt(document, index)
  return typeAt(document, id, shown(document, id).slice.text.length, text)
}

async function save(document: Open, author = 'Ann'): Promise<Open> {
  const { bytes, model, state } = document
  const operations = collectEditOperations(
    model,
    state.drafts,
    state.inserts,
    state.deletedParagraphIds,
    state.extraRuns,
  )
  const saved = await applyEditBatch(bytes, { tracked: by(author), operations })
  return {
    bytes: saved,
    model: (await parseDocx(saved)).model,
    state: emptyEditorState(),
  }
}

async function decided({ bytes }: Open, decision: 'accept' | 'reject') {
  const document = await parseDocx(bytes)
  applyTrackedChangeDecisions(
    document,
    document.model.changes.map(({ id }) => id),
    decision,
  )
  const { model } = await parseDocx(await serialiseDocx(document))
  return model.stories[0]?.paragraphs.map(({ runs }) =>
    runs.map(({ text }) => text).join(''),
  )
}

const edit = (document: Open, change: WordEdit) => {
  const result = applyWordEdit(document.model, document.state, change, 'new')
  return result && { ...document, state: result.state }
}

describe('typing beside words already recorded as a change', () => {
  it('keeps each save’s words after the last, by whoever typed them', async () => {
    let document = await open('Hello')
    document = await save(typeAtEnd(document, 0, ' abc'))
    document = await save(typeAtEnd(document, 0, ' one'), 'Ben')
    document = await save(typeAtEnd(document, 0, ' two'))
    expect(shown(document, idAt(document, 0)).slice.text).toBe(
      'Hello abc one two',
    )
    expect(
      document.model.changes.map(({ author, text }) => [author, text]),
    ).toEqual([
      ['Ann', ' abc'],
      ['Ben', ' one'],
      ['Ann', ' two'],
    ])
    expect(await decided(document, 'accept')).toEqual(['Hello abc one two'])
    expect(await decided(document, 'reject')).toEqual(['Hello'])
  })

  it.each(['', 'New'])(
    'types in a new paragraph saved as “%s”',
    async (text) => {
      let document = await open('Hello', 'End')
      const id = idAt(document, 0)
      document.state.inserts.push({ clientId: 'n', afterParagraphId: id, text })
      document = await save(document)
      document = await save(typeAtEnd(document, 1, ' words'))
      expect(await decided(document, 'accept')).toEqual([
        'Hello',
        `${text} words`,
        'End',
      ])
      expect(await decided(document, 'reject')).toEqual(['Hello', 'End'])
    },
  )

  it('starts a paragraph after a new one, but not in the middle of it', async () => {
    let document = await open('Hello')
    const id = idAt(document, 0)
    document.state.inserts.push({
      clientId: 'n',
      afterParagraphId: id,
      text: 'New',
    })
    document = await save(document)
    const paragraphId = idAt(document, 1)
    const { slice } = shown(document, paragraphId)
    const split = { type: 'split', paragraphId, offset: 0 } as const
    expect(
      edit(document, { ...split, point: slice.pointAt(1) }),
    ).toBeUndefined()
    const after = edit(document, { ...split, point: slice.pointAt(3) })
    expect(after?.state.inserts).toEqual([
      { clientId: 'new', afterParagraphId: paragraphId, text: '' },
    ])
  })

  it('joins a paragraph on after the recorded words', async () => {
    let document = await open('Hello', 'World')
    document = await save(typeAtEnd(document, 0, ' abc '))
    const joined = joinIntoPrevious(
      document.model,
      document.state,
      idAt(document, 1),
    )
    if (!joined) throw new Error('not joined')
    document = await save({ ...document, state: joined.state })
    expect((await decided(document, 'accept'))?.join('')).toBe(
      'Hello abc World',
    )
    expect((await decided(document, 'reject'))?.join('')).toBe('HelloWorld')
  })

  it('saves nothing for words typed and taken out again', async () => {
    let document = await open('Hello')
    document = await save(typeAtEnd(document, 0, ' abc'))
    const typed = typeAtEnd(document, 0, 'x')
    const back = edit(typed, {
      type: 'deleteBackward',
      paragraphId: idAt(document, 0),
      offset: 6,
    })
    if (!back) throw new Error('not deleted')
    expect(
      collectEditOperations(back.model, back.state.drafts, [], []),
    ).toEqual([])
    expect(shown(typeAtEnd(back, 0, 'y'), idAt(document, 0)).slice.text).toBe(
      'Hello abcy',
    )
  })

  it('keeps what is on screen, wherever it is typed, over several saves', async () => {
    let seed = 11
    const random = (below: number) => {
      seed = (seed * 1103515245 + 12345) % 2147483648
      return Math.floor((seed / 2147483648) * below)
    }
    let made = 0
    for (let round = 0; round < 12; round += 1) {
      let document = await open('Hello there', '')
      const screen = ['Hello there', '']
      const type = () => {
        const index = random(2)
        const id = idAt(document, index)
        const text = screen[index] ?? ''
        const place = random(shown(document, id).slice.text.length + 1)
        const at = reads(document, id, place).length
        const word = `<${String((made += 1))}>`
        document = typeAt(document, id, place, word)
        screen[index] = text.slice(0, at) + word + text.slice(at)
        expect(reads(document, id)).toBe(screen[index] ?? '')
      }
      for (let saves = 0; saves < 3; saves += 1) {
        for (let step = 0; step < 4; step += 1) type()
        const sent = document
        const saved = await save(sent, saves % 2 ? 'Ann' : 'Ben')
        type()
        const nothing = { format: emptyFormatDrafts }
        const draft = rebaseDraft(
          sent.model,
          { ...nothing, editor: sent.state },
          { ...nothing, editor: document.state },
          saved.model,
        )
        if (!draft) throw new Error('not carried over')
        document = { ...saved, state: draft.editor }
        for (const index of [0, 1])
          expect(reads(document, idAt(document, index))).toBe(
            screen[index] ?? '',
          )
      }
      document = await save(document)
      expect(await decided(document, 'accept')).toEqual(screen)
      expect(await decided(document, 'reject')).toEqual(['Hello there', ''])
    }
  }, 30_000)
})

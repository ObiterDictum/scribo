import { describe, expect, it } from 'bun:test'
import JSZip from 'jszip'

import { buildOoxmlFixture } from '../fixtures/builder'
import { applyWhole } from './decision-safeguard'
import { OoxmlError, type OoxmlDocument } from './model'
import { applyDocumentEdits } from './model-edits'
import { requireEditablePart } from './model-edit-overlay'
import { parseDocx } from './parse'
import { setOverlayReplacement } from './parts/overlay'
import { serialiseDocx } from './serialise'
import { applyTrackedChangeDecisions } from './tracked-change-decisions'

const PART = 'word/document.xml'
const ROW = '<w:tr><w:tc><w:p><w:r><w:t>A</w:t></w:r></w:p></w:tc></w:tr>'
const MARKED =
  '<w:p><w:pPr><w:rPr><w:del w:id="1"/></w:rPr></w:pPr><w:r><w:t>One</w:t></w:r></w:p>'
const BODY = `${MARKED}<w:p><w:pPr><w:pStyle w:val="Quote"/></w:pPr><w:r><w:t>Two</w:t></w:r></w:p><w:tbl><w:tblPr/>${ROW}</w:tbl><w:p/>`

async function open() {
  const zip = await JSZip.loadAsync(
    await buildOoxmlFixture('full-fidelity-with-w14-ids'),
  )
  zip.file(
    PART,
    `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${BODY}</w:body></w:document>`,
  )
  return parseDocx(await zip.generateAsync({ type: 'uint8array' }))
}

async function saved(document: OoxmlDocument) {
  const zip = await JSZip.loadAsync(await serialiseDocx(document))
  return zip.file(PART)?.async('string')
}

function cut(document: OoxmlDocument, piece: string) {
  const part = requireEditablePart(document, PART)
  const start = part.overlay.source.indexOf(piece)
  expect(start).toBeGreaterThan(0)
  setOverlayReplacement(part.overlay, 'test', {
    start,
    end: start + piece.length,
    value: '',
  })
  part.dirty = true
}

describe('a decision that can’t be applied whole', () => {
  it('puts back everything it had begun to change', async () => {
    const document = await open()
    const before = await saved(document)
    const story = document.model.stories.find(
      ({ partName }) => partName === PART,
    )
    const [change] = document.trackedChanges.values()
    const part = requireEditablePart(document, PART)
    const paragraphs = [...(story?.paragraphs ?? [])]
    if (!change || !story) throw new Error('The document has no change.')
    expect(() =>
      applyWhole(document, () => {
        cut(document, 'One')
        story.paragraphs.splice(0, 1)
        change.absorbed = 'accept'
        change.relocated = true
        change.rowRemoved = true
        throw new OoxmlError('invalid-tracked-change-decision')
      }),
    ).toThrow(OoxmlError)
    expect(part.overlay.replacements.size).toBe(0)
    expect(part.dirty).toBe(false)
    expect(story.paragraphs).toEqual(paragraphs)
    expect(change).toMatchObject({
      absorbed: undefined,
      relocated: undefined,
      rowRemoved: undefined,
    })
    expect(await saved(document)).toBe(before)
  })

  it('keeps earlier edits when a join is refused part of the way through', async () => {
    const document = await open()
    const next = document.model.stories[0]?.paragraphs[1]
    applyDocumentEdits(document, [
      {
        type: 'set_paragraph_style',
        paragraphId: next?.id ?? '',
        styleId: null,
      },
    ])
    const before = await saved(document)
    expect(() =>
      applyTrackedChangeDecisions(
        document,
        document.model.changes.map(({ id }) => id),
        'accept',
      ),
    ).toThrow(OoxmlError)
    expect(await saved(document)).toBe(before)
    expect(before).toContain('<w:del w:id="1"/>')
  })

  it.each([
    ['a table with no rows', ROW],
    ['a row with no cells', ROW.slice(6, -7)],
    ['a cell with no paragraph', ROW.slice(12, -14)],
  ])('refuses one that would leave %s', async (_name, piece) => {
    const document = await open()
    const before = await saved(document)
    expect(() => applyWhole(document, () => cut(document, piece))).toThrow(
      OoxmlError,
    )
    expect(await saved(document)).toBe(before)
  })

  it('returns the result when the document is still whole', async () => {
    const document = await open()
    expect(
      applyWhole(document, () => {
        cut(document, 'One')
        return 'done'
      }),
    ).toBe('done')
    expect(await saved(document)).not.toContain('One')
  })
})

import { describe, expect, it } from 'bun:test'
import JSZip from 'jszip'

import {
  applyDocumentEdits,
  compareOoxmlPackages,
  compareXmlSemantics,
  parseDocx,
  serialiseDocx,
  type ComparableOoxmlPackage,
  type OoxmlDocument,
} from '../src/index'
import {
  buildConformanceCorpusFixture,
  computeSha256Hex,
  FIXED_IDENTITIES,
  FIXED_TIMESTAMP,
} from './corpus-builder'
import {
  conformanceCorpusManifest,
  type ConformanceCorpusProfileId,
} from './corpus-manifest'

const decoder = new TextDecoder()

const expectedProfileIds: readonly ConformanceCorpusProfileId[] = [
  'numbered-clauses-defined-terms',
  'mixed-styles-direct-formatting',
  'preexisting-tracked-changes',
  'comments-and-replies',
  'sections-notes-headers-footers',
  'tables-fields-bundle',
]

type TypedEdit = {
  readonly from: string
  readonly to: string
}

const typedEdits: Record<ConformanceCorpusProfileId, TypedEdit> = {
  'numbered-clauses-defined-terms': {
    from: 'In this Agreement, the following definitions apply.',
    to: 'In this Agreement, the following definitions apply as amended.',
  },
  'mixed-styles-direct-formatting': {
    from: 'Northbridge Holdings Ltd',
    to: 'Northbridge Holdings Ltd (revised)',
  },
  'preexisting-tracked-changes': {
    from: 'Northbridge Holdings Ltd retains the right to audit Alderney Partners LLP on reasonable notice.',
    to: 'Northbridge Holdings Ltd retains the right to audit Alderney Partners LLP on reasonable prior notice.',
  },
  'comments-and-replies': {
    from: 'Signed for and on behalf of Northbridge Holdings Ltd.',
    to: 'Signed for and on behalf of Northbridge Holdings Ltd (conformed).',
  },
  'sections-notes-headers-footers': {
    from: 'Alderney Partners LLP signs as witness.',
    to: 'Alderney Partners LLP signs as witness in the third section.',
  },
  'tables-fields-bundle': {
    from: 'All defined terms have the meanings given in this synthetic template.',
    to: 'All defined terms have the meanings given in this synthetic template as revised.',
  },
}

const fixturePromises = new Map<
  ConformanceCorpusProfileId,
  Promise<Uint8Array>
>()

function fixtureBytes(id: ConformanceCorpusProfileId) {
  let pending = fixturePromises.get(id)
  if (!pending) {
    pending = buildConformanceCorpusFixture(id)
    fixturePromises.set(id, pending)
  }
  return pending
}

describe('conformance corpus manifest', () => {
  it('lists six distinct synthetic profiles with fixed provenance and hashes', () => {
    expect(conformanceCorpusManifest.map(({ id }) => id)).toEqual([
      ...expectedProfileIds,
    ])
    expect(new Set(conformanceCorpusManifest.map(({ id }) => id)).size).toBe(6)
    for (const entry of conformanceCorpusManifest) {
      expect(entry.title.length).toBeGreaterThan(0)
      expect(entry.profile.length).toBeGreaterThan(0)
      expect(entry.description.length).toBeGreaterThan(0)
      expect(entry.features.length).toBeGreaterThan(0)
      expect(entry.expectedBehavior.length).toBeGreaterThan(0)
      expect(entry.sha256).toMatch(/^[0-9a-f]{64}$/u)
      expect(entry.provenance.author).toBe(FIXED_IDENTITIES.provenanceAuthor)
      expect(entry.provenance.externalSources).toEqual([])
      expect(entry.provenance.note.toLowerCase()).toContain('synthetic')
      expect(entry.provenance.note).toContain('fixed fictional')
    }
  })
})

for (const profile of conformanceCorpusManifest) {
  describe(profile.id, () => {
    it('matches its manifest sha256 exactly', async () => {
      const bytes = await fixtureBytes(profile.id)
      expect(computeSha256Hex(bytes)).toBe(profile.sha256)
      const rebuilt = await buildConformanceCorpusFixture(profile.id)
      expect(computeSha256Hex(rebuilt)).toBe(profile.sha256)
    })

    it('round-trips an untouched save with zero part drift', async () => {
      const input = await fixtureBytes(profile.id)
      const document = await parseDocx(input)
      expect(
        [...document.sourceParts.values()].every((part) => !part.dirty),
      ).toBe(true)

      const output = await serialiseDocx(document)
      const inputParts = await readZipParts(input)
      const outputParts = await readZipParts(output)
      expect([...outputParts.keys()].sort()).toEqual(
        [...inputParts.keys()].sort(),
      )
      for (const [partName, bytes] of inputParts) {
        expect(sameBytes(outputParts.get(partName), bytes), partName).toBe(true)
      }

      const comparable = comparablePackage(document, inputParts)
      expect(
        compareOoxmlPackages(
          comparable,
          comparablePackage(document, outputParts),
        ),
      ).toEqual({ equivalent: true })
      expect(
        compareXmlSemantics(
          requiredText(inputParts, 'word/document.xml'),
          requiredText(outputParts, 'word/document.xml'),
        ),
      ).toEqual({ equivalent: true })
    })

    it('applies a typed edit while keeping untouched parts byte-identical', async () => {
      const edit = typedEdits[profile.id]
      const input = await fixtureBytes(profile.id)
      const document = await parseDocx(input)
      const before = captureCounts(document)
      const run = findMainRunWithText(document, edit.from)
      expect(run).toBeDefined()
      if (!run) return

      applyDocumentEdits(document, [
        { type: 'replace_run_text', runId: run.id, text: edit.to },
      ])
      expect(
        [...document.sourceParts.values()]
          .filter(({ dirty }) => dirty)
          .map(({ name }) => name),
      ).toEqual(['word/document.xml'])

      const output = await serialiseDocx(document)
      const inputParts = await readZipParts(input)
      const outputParts = await readZipParts(output)
      expect([...outputParts.keys()].sort()).toEqual(
        [...inputParts.keys()].sort(),
      )
      for (const [partName, bytes] of inputParts) {
        if (partName === 'word/document.xml') continue
        expect(sameBytes(outputParts.get(partName), bytes), partName).toBe(true)
      }

      const originalXml = requiredText(inputParts, 'word/document.xml')
      const editedXml = requiredText(outputParts, 'word/document.xml')
      expect(editedXml).not.toBe(originalXml)
      const expectedXml = originalXml.replace(edit.from, edit.to)
      expect(expectedXml).not.toBe(originalXml)
      expect(
        compareOoxmlPackages(
          new Map([['word/document.xml', { kind: 'xml', xml: expectedXml }]]),
          new Map([['word/document.xml', { kind: 'xml', xml: editedXml }]]),
        ),
      ).toEqual({ equivalent: true })
      expect(
        sameBytes(
          outputParts.get('word/document.xml'),
          requiredBytes(inputParts, 'word/document.xml'),
        ),
      ).toBe(false)

      const reparsed = await parseDocx(output)
      expect(captureCounts(reparsed)).toEqual(before)
      const main = mainStory(reparsed)
      expect(
        main?.paragraphs
          .flatMap((paragraph) => paragraph.runs.map((paraRun) => paraRun.text))
          .join(''),
      ).toContain(edit.to)
      expect(reparsed.sourceParts.get('word/document.xml')?.kind).toBe('xml')
    })

    it('keeps the profile-specific legal features intact on re-parse', async () => {
      const bytes = await fixtureBytes(profile.id)
      const document = await parseDocx(bytes)
      const xml = await partText(bytes, 'word/document.xml')
      const reparsed = await parseDocx(await serialiseDocx(document))
      expect(captureCounts(reparsed)).toEqual(captureCounts(document))

      switch (profile.id) {
        case 'numbered-clauses-defined-terms': {
          expect(
            document.model.styles.some(({ styleId }) => styleId === 'Heading1'),
          ).toBe(true)
          const numbering = document.model.numbering.find(
            ({ numberingId }) => numberingId === '1',
          )
          expect(numbering?.levels?.map(({ lvlText }) => lvlText)).toEqual([
            '%1.',
            '%1.%2',
            '%1.%2(%3)',
          ])
          const main = mainStory(document)
          expect(
            main?.fields.some(({ instruction }) => instruction.includes('REF')),
          ).toBe(true)
          expect(xml).toContain(
            '<w:bookmarkStart w:id="1" w:name="Northbridge"/>',
          )
          expect(
            main?.paragraphs.filter(({ styleId }) => styleId === 'Heading1')
              .length,
          ).toBeGreaterThanOrEqual(2)
          break
        }
        case 'mixed-styles-direct-formatting': {
          expect(
            document.model.styles.some(({ styleId }) => styleId === 'Quote'),
          ).toBe(true)
          for (const token of [
            '<w:b/>',
            '<w:i/>',
            '<w:u w:val="single"/>',
            '<w:color w:val="1F4E79"/>',
            '<w:sz w:val="28"/>',
            '<w:tabs>',
            '<w:tab/>',
          ]) {
            expect(xml).toContain(token)
          }
          const styleIds = new Set(
            mainStory(document)?.paragraphs.map(({ styleId }) => styleId),
          )
          expect(styleIds.has('Heading1')).toBe(true)
          expect(styleIds.has('Heading2')).toBe(true)
          expect(styleIds.has('Quote')).toBe(true)
          expect(styleIds.has('BodyText')).toBe(true)
          break
        }
        case 'preexisting-tracked-changes': {
          const changes =
            document.sourceParts.get('word/document.xml')?.trackedChanges ?? []
          expect(changes.map(({ wire }) => wire.elementName)).toEqual([
            'ins',
            'del',
            'moveFrom',
            'moveTo',
            'pPrChange',
            'rPrChange',
          ])
          expect(new Set(changes.map(({ wire }) => wire.author))).toEqual(
            new Set([
              FIXED_IDENTITIES.firstReviewer,
              FIXED_IDENTITIES.secondReviewer,
            ]),
          )
          expect(
            changes.every(({ wire }) => wire.date === '2026-08-10T00:00:00Z'),
          ).toBe(true)
          expect(document.model.trackRevisions).toBe(true)
          break
        }
        case 'comments-and-replies': {
          expect(document.model.comments).toHaveLength(5)
          expect(
            document.model.comments.filter(({ parentId }) => parentId !== null),
          ).toHaveLength(2)
          expect(document.model.comments.some(({ resolved }) => resolved)).toBe(
            true,
          )
          expect(
            document.model.comments.filter(({ anchor }) => anchor !== null),
          ).toHaveLength(3)
          expect(
            document.model.comments.some(
              ({ anchor }) => anchor?.endParagraphId !== undefined,
            ),
          ).toBe(true)
          expect(
            document.model.stories.some(({ kind }) => kind === 'comments'),
          ).toBe(true)
          break
        }
        case 'sections-notes-headers-footers': {
          const kinds = document.model.stories.map(({ kind }) => kind)
          expect(kinds.filter((kind) => kind === 'header')).toHaveLength(2)
          expect(kinds.filter((kind) => kind === 'footer')).toHaveLength(2)
          expect(kinds).toContain('footnotes')
          expect(kinds).toContain('endnotes')
          const footnotes = document.model.stories.find(
            ({ kind }) => kind === 'footnotes',
          )
          expect(footnotes?.footnoteEntries).toHaveLength(2)
          expect(xml.match(/<w:sectPr>/gu)).toHaveLength(3)
          expect(xml).toContain('<w:br w:type="page"/>')
          break
        }
        case 'tables-fields-bundle': {
          const main = mainStory(document)
          expect(
            main?.fields.some(({ instruction }) => instruction.includes('TOC')),
          ).toBe(true)
          expect(
            main?.fields.some(({ instruction }) => instruction.includes('TOA')),
          ).toBe(true)
          expect(
            main?.fields.some(({ instruction }) => instruction.includes('TA ')),
          ).toBe(true)
          expect(xml).toContain('<w:tblHeader/>')
          expect(xml).toContain('<w:gridSpan w:val="2"/>')
          expect(xml).toContain('<w:vMerge w:val="restart"/>')
          expect(xml).toContain('<w:hyperlink r:id="rId6"')
          const mainRun = main?.paragraphs
            .flatMap((paragraph) => paragraph.runs)
            .find(
              ({ hyperlinkTarget }) =>
                hyperlinkTarget === 'https://example.invalid/northbridge',
            )
          expect(mainRun).toBeDefined()
          const partNames = [...document.sourceParts.keys()]
          expect(partNames).toContain('word/media/image1.png')
          expect(partNames).toContain('word/theme/theme1.xml')
          expect(partNames).toContain('customXml/item1.xml')
          break
        }
      }
    })
  })
}

it('uses fixed fictional identities and timestamps in generated XML', async () => {
  const numberedXml = await partText(
    await fixtureBytes('numbered-clauses-defined-terms'),
    'word/document.xml',
  )
  expect(numberedXml).toContain(FIXED_IDENTITIES.client)
  expect(numberedXml).toContain(FIXED_IDENTITIES.adviser)
  const trackedXml = await partText(
    await fixtureBytes('preexisting-tracked-changes'),
    'word/document.xml',
  )
  expect(trackedXml).toContain(FIXED_IDENTITIES.firstReviewer)
  expect(trackedXml).toContain(FIXED_IDENTITIES.secondReviewer)
  expect(trackedXml).toContain(
    `w:date="${FIXED_TIMESTAMP.replace('.000Z', 'Z')}"`,
  )
})

function mainStory(document: OoxmlDocument) {
  return document.model.stories.find(({ kind }) => kind === 'document')
}

function findMainRunWithText(document: OoxmlDocument, text: string) {
  const runs = mainStory(document)?.paragraphs.flatMap((paragraph) =>
    paragraph.runs.filter((run) => run.text === text),
  )
  expect(runs).toHaveLength(1)
  return runs?.[0]
}

function captureCounts(document: OoxmlDocument) {
  return {
    storyKinds: document.model.stories.map(({ kind }) => kind).sort(),
    partNames: [...document.sourceParts.keys()].sort(),
    styleIds: document.model.styles.map(({ styleId }) => styleId).sort(),
    numberingIds: document.model.numbering
      .map(({ numberingId }) => numberingId)
      .sort(),
    relationshipCount: document.model.relationships.length,
    changeCount: document.model.changes.length,
    trackedChangeCount:
      document.sourceParts.get('word/document.xml')?.trackedChanges.length ?? 0,
    commentCount: document.model.comments.length,
    footnoteEntryCount:
      document.model.stories.find(({ kind }) => kind === 'footnotes')
        ?.footnoteEntries?.length ?? 0,
    mainParagraphCount: mainStory(document)?.paragraphs.length ?? 0,
  }
}

async function readZipParts(bytes: Uint8Array) {
  const zip = await JSZip.loadAsync(bytes)
  return new Map(
    await Promise.all(
      Object.values(zip.files)
        .filter((entry) => !entry.dir)
        .map(
          async (entry) =>
            [entry.name, await entry.async('uint8array')] as const,
        ),
    ),
  )
}

function comparablePackage(
  document: OoxmlDocument,
  parts: ReadonlyMap<string, Uint8Array>,
): ComparableOoxmlPackage {
  return new Map(
    [...parts].map(([name, bytes]) => [
      name,
      document.sourceParts.get(name)?.kind === 'xml'
        ? { kind: 'xml', xml: decoder.decode(bytes) }
        : { kind: 'binary', bytes },
    ]),
  )
}

function requiredBytes(parts: ReadonlyMap<string, Uint8Array>, name: string) {
  const bytes = parts.get(name)
  if (!bytes) throw new Error('Fixture part is missing')
  return bytes
}

function requiredText(parts: ReadonlyMap<string, Uint8Array>, name: string) {
  return decoder.decode(requiredBytes(parts, name))
}

async function partText(bytes: Uint8Array, name: string) {
  return requiredText(await readZipParts(bytes), name)
}

function sameBytes(actual: Uint8Array | undefined, expected: Uint8Array) {
  return (
    actual?.length === expected.length &&
    expected.every((value, index) => actual[index] === value)
  )
}

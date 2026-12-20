import { describe, expect, it } from 'bun:test'

import { createInMemoryDocumentPersistenceAdapter } from '@scribo/core'
import {
  applyDocumentEdits,
  parseDocx,
  serialiseDocx,
  type OoxmlDocument,
} from '@scribo/ooxml'

import { buildConformanceCorpusFixture } from '../../ooxml/conformance/corpus-builder'
import {
  conformanceCorpusManifest,
  type ConformanceCorpusProfileId,
} from '../../ooxml/conformance/corpus-manifest'
import { sha256Hex } from './chain'
import { createHistoryTracker } from './tracker'

const AUTHOR = 'A. Smith'
const TRACKED_DATE = '2026-01-15T10:00:00.000Z'

type CorpusEdit = {
  readonly from: string
  readonly to: string
}

const corpusEdits: Record<ConformanceCorpusProfileId, CorpusEdit> = {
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

function mainStory(document: OoxmlDocument) {
  return document.model.stories.find((story) => story.kind === 'document')
}

function sameBytes(left: Uint8Array, right: Uint8Array): boolean {
  return (
    left.byteLength === right.byteLength &&
    left.every((value, index) => value === right[index])
  )
}

function sequentialNow() {
  let tick = 0
  return () => `2026-08-10T00:00:0${tick++}.000Z`
}

for (const profile of conformanceCorpusManifest) {
  describe(`conformance corpus ${profile.id}`, () => {
    it('verifies v1 integrity, compares v1 to itself as equal, detects a tracked edit with blame, and restores v1 as v3', async () => {
      const fixtureBytes = await buildConformanceCorpusFixture(profile.id)
      const documentId = `doc-${profile.id}`
      const adapter = createInMemoryDocumentPersistenceAdapter({
        now: sequentialNow(),
      })
      const tracker = createHistoryTracker(adapter)

      const v1 = await tracker.saveVersion({
        documentId,
        baseVersionId: null,
        bytes: fixtureBytes,
        reason: 'Conformance v1',
        authorId: 'author-1',
        authorName: 'Alex Example',
      })
      expect(v1.versionId).toBe('ver_1')
      expect(v1.parentVersionId).toBeNull()
      expect(v1.contentHash).toBe(profile.sha256)

      const loadedV1 = await tracker.loadVerifiedVersion(
        documentId,
        v1.versionId,
      )
      expect(loadedV1.meta).toEqual(v1)
      expect(sameBytes(loadedV1.bytes, fixtureBytes)).toBe(true)
      expect(await sha256Hex(loadedV1.bytes)).toBe(profile.sha256)

      const selfComparison = await tracker.compareVersions(
        documentId,
        v1.versionId,
        v1.versionId,
      )
      expect(selfComparison.equal).toBe(true)
      expect(selfComparison.summary.added).toBe(0)
      expect(selfComparison.summary.removed).toBe(0)
      expect(selfComparison.summary.modified).toBe(0)
      expect(selfComparison.summary.reformatted).toBe(0)
      expect(selfComparison.summary.unchanged).toBe(
        selfComparison.summary.totalParagraphs,
      )
      expect(
        selfComparison.paragraphs.every((item) => item.kind === 'unchanged'),
      ).toBe(true)
      expect(
        selfComparison.tables.every((item) => item.kind === 'unchanged'),
      ).toBe(true)
      expect(selfComparison.refusals).toEqual([])

      const edit = corpusEdits[profile.id]
      const document = await parseDocx(fixtureBytes)
      const run = mainStory(document)
        ?.paragraphs.flatMap((paragraph) => paragraph.runs)
        .find((candidate) => candidate.text === edit.from)
      expect(run).toBeDefined()
      if (!run) return

      applyDocumentEdits(
        document,
        [{ type: 'replace_run_text', runId: run.id, text: edit.to }],
        { author: AUTHOR, date: TRACKED_DATE },
      )
      const v2Bytes = await serialiseDocx(document)
      const v2 = await tracker.saveVersion({
        documentId,
        baseVersionId: v1.versionId,
        bytes: v2Bytes,
        reason: 'Conformance v2 tracked edit',
        authorId: 'author-2',
        authorName: 'Jordan Example',
      })
      expect(v2.versionId).toBe('ver_2')
      expect(v2.parentVersionId).toBe(v1.versionId)

      const comparison = await tracker.compareVersions(
        documentId,
        v1.versionId,
        v2.versionId,
      )
      expect(comparison.equal).toBe(false)
      expect(comparison.refusals).toEqual([])
      const introduced = comparison.attributedChanges.filter(
        (change) => change.introducedInTarget,
      )
      expect(introduced.length).toBeGreaterThan(0)
      expect(
        introduced.some(
          (change) =>
            change.kind === 'insert' &&
            change.author === AUTHOR &&
            edit.to.includes(change.text),
        ),
      ).toBe(true)
      for (const change of introduced) {
        expect(change.author).toBe(AUTHOR)
        expect(change.date).toBe(TRACKED_DATE)
        expect(change.ooxmlId).toBeDefined()
      }

      const blame = await tracker.blameVersion(documentId, v2.versionId)
      expect(blame.latestVersionId).toBe(v2.versionId)
      const trackedParagraphs = blame.paragraphs.filter(
        (paragraph) =>
          paragraph.changeSource === 'tracked_change' &&
          paragraph.author === AUTHOR,
      )
      expect(trackedParagraphs.length).toBeGreaterThan(0)
      for (const paragraph of trackedParagraphs) {
        expect(paragraph.resolved).toBe(true)
        expect(paragraph.date).toBe(TRACKED_DATE)
        expect(paragraph.ooxmlId).toBeDefined()
        expect(paragraph.refusal).toBeUndefined()
      }

      const restored = await tracker.restoreVersion({
        documentId,
        targetVersionId: v1.versionId,
        reason: 'Restore conformance v1',
        authorId: 'author-3',
        authorName: 'Alex Example',
        expectedBaseVersionId: v2.versionId,
      })
      expect(restored.meta.versionId).toBe('ver_3')
      expect(restored.meta.parentVersionId).toBe(v2.versionId)
      expect(restored.meta.contentHash).toBe(v1.contentHash)
      expect(restored.previousLatestVersionId).toBe(v2.versionId)
      expect(restored.restoredFromVersionId).toBe(v1.versionId)

      const history = await tracker.listHistory(documentId)
      expect(history.isValid).toBe(true)
      expect(history.rootVersionId).toBe(v1.versionId)
      expect(history.latestVersionId).toBe('ver_3')
      expect(history.versions.map((version) => version.versionId)).toEqual([
        'ver_1',
        'ver_2',
        'ver_3',
      ])
      expect(history.versions[1]?.parentVersionId).toBe('ver_1')
      expect(history.versions[2]?.parentVersionId).toBe('ver_2')
      expect(history.versions[2]?.contentHash).toBe(v1.contentHash)

      const restoredSnapshot = await tracker.loadVerifiedVersion(
        documentId,
        'ver_3',
      )
      expect(restoredSnapshot.meta.contentHash).toBe(v1.contentHash)
      expect(sameBytes(restoredSnapshot.bytes, fixtureBytes)).toBe(true)

      const restoredComparison = await tracker.compareVersions(
        documentId,
        v1.versionId,
        restored.meta.versionId,
      )
      expect(restoredComparison.equal).toBe(true)
      expect(restoredComparison.summary.added).toBe(0)
      expect(restoredComparison.summary.removed).toBe(0)
      expect(restoredComparison.summary.modified).toBe(0)
      expect(restoredComparison.summary.reformatted).toBe(0)
      expect(restoredComparison.refusals).toEqual([])
    })
  })
}

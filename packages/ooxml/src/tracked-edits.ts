import {
  isValidXmlText,
  type DocumentEditRun,
  type DocumentModelWire,
} from '@scribo/contracts'

import {
  OoxmlError,
  type OoxmlDocument,
  type ParagraphAnchor,
  type TextRunAnchor,
} from './model'
import { requireEditablePart } from './model-edit-overlay'
import { insertParagraphAfter } from './model-paragraph-edits'
import {
  patchParagraphFormatXml,
  patchRunEmphasisXml,
  type ParagraphFormat,
  type RunEmphasis,
} from './model-property-edits'
import {
  patchParagraphNumberingXml,
  resolveParagraphNumbering,
  type ParagraphNumbering,
} from './numbering-edits'
import {
  escapeXmlAttribute,
  setOverlayReplacement,
  type XmlOverlay,
} from './parts/overlay'
import {
  recordDeletedParagraph,
  type LineageRecorder,
} from './document-lineage'
import { granularRunEdit } from './tracked-edit-granular'
import {
  paragraphLook,
  paragraphMarkReplacement,
  withParagraphLook,
  withParagraphMark,
} from './paragraph-mark'
import { paragraphsJoinedTo } from './paragraph-join-look'
import { canGoWhole, followingParagraph } from './paragraph-mark-joins'
import {
  setTrackedProperties,
  setTrackedStyleProperties,
} from './tracked-edit-properties'
import {
  appendPropertyChange,
  foldRprIntoRun,
  renameTextElements,
  replaceRunText,
  stripPropertyChange,
  wordPrefix,
} from './tracked-edit-xml'

export type TrackedEditContext = {
  author: string
  date: string
}

export type TrackedChangeCreated = {
  elementName: 'ins' | 'del' | 'rPrChange' | 'pPrChange'
  ooxmlId: string
}

export function createTrackedEditWriter(
  document: OoxmlDocument,
  context: TrackedEditContext,
) {
  if (
    context.author.length === 0 ||
    !isValidXmlText(context.author) ||
    !isValidXmlText(context.date) ||
    !isCanonicalIsoTimestamp(context.date)
  ) {
    throw new OoxmlError('invalid-document-edit')
  }
  let nextChangeId = allocateFirstChangeId(document)
  let created: TrackedChangeCreated[] = []
  let consumed: string[] = []
  const insertedAfter = new Map<
    ParagraphAnchor,
    { key: string; mark: string; operationIndex?: number }[]
  >()
  const attributes = (
    prefix: string,
    elementName: TrackedChangeCreated['elementName'],
  ) => {
    const id = String(nextChangeId)
    nextChangeId += 1
    created.push({ elementName, ooxmlId: id })
    return `${prefix}:id="${id}" ${prefix}:author="${escapeXmlAttribute(context.author)}" ${prefix}:date="${escapeXmlAttribute(context.date)}"`
  }

  return {
    replaceRunText(anchor: TextRunAnchor, text: string) {
      const part = requireEditablePart(document, anchor.partName)
      const source = part.overlay.source
      const prefix = wordPrefix(source, anchor.runRange, 'r')
      const trackedProperties = part.overlay.replacements.get(
        `${anchor.wire.id}:tracked-properties`,
      )
      const edit = granularRunEdit(
        source,
        anchor,
        text,
        prefix,
        trackedProperties !== undefined,
      )
      if (edit.kind === 'noop') return
      if (edit.kind === 'pieces') {
        let value = edit.prefixRun ?? ''
        if (edit.deletedRun) {
          value += `<${prefix}:del ${attributes(prefix, 'del')}>${edit.deletedRun}</${prefix}:del>`
        }
        if (edit.insertedRun) {
          value += `<${prefix}:ins ${attributes(prefix, 'ins')}>${edit.insertedRun}</${prefix}:ins>`
        }
        value += edit.suffixRun ?? ''
        setOverlayReplacement(part.overlay, `${anchor.wire.id}:tracked-text`, {
          start: anchor.runRange.start,
          end: anchor.runRange.end,
          value,
        })
        anchor.wire.text = text
        part.dirty = true
        return
      }
      const oldRun = renameTextElements(
        source.slice(anchor.runRange.start, anchor.runRange.end),
        anchor,
        'delText',
      )
      let newRun = replaceRunText(source, anchor, text)
      if (trackedProperties) {
        part.overlay.replacements.delete(`${anchor.wire.id}:tracked-properties`)
        const markerId = trackedProperties.value.match(
          new RegExp(`${prefix}:id="(\\d+)"`, 'u'),
        )?.[1]
        newRun = foldRprIntoRun(
          newRun,
          stripPropertyChange(trackedProperties.value, prefix, 'rPr'),
          prefix,
          'rPr',
        )
        if (markerId !== undefined) consumed.push(markerId)
      }
      setOverlayReplacement(part.overlay, `${anchor.wire.id}:tracked-text`, {
        start: anchor.runRange.start,
        end: anchor.runRange.end,
        value: `<${prefix}:del ${attributes(prefix, 'del')}>${oldRun}</${prefix}:del><${prefix}:ins ${attributes(prefix, 'ins')}>${newRun}</${prefix}:ins>`,
      })
      anchor.wire.text = text
      part.dirty = true
    },

    insertParagraphAfter(
      story: DocumentModelWire['stories'][number],
      anchor: ParagraphAnchor,
      runs: readonly DocumentEditRun[],
      styleId: string | null | undefined,
      offset: number,
      paragraphFormat?: ParagraphFormat,
      lineage?: {
        recorder: LineageRecorder
        operationIndex: number
        intentId?: string
      },
      position?: 'after' | 'before',
    ) {
      const part = requireEditablePart(document, anchor.partName)
      const prefix = wordPrefix(part.overlay.source, anchor.paragraphRange, 'p')
      const mark = `<${prefix}:ins ${attributes(prefix, 'ins')}/>`
      const { id } = insertParagraphAfter(
        document,
        story,
        anchor,
        runs,
        styleId,
        offset,
        {
          prefix,
          wrapRun: (run) =>
            `<${prefix}:ins ${attributes(prefix, 'ins')}>${run}</${prefix}:ins>`,
          paragraphFormat,
          mark,
          ...(position ? { position } : {}),
        },
        lineage,
      )
      if (position === 'before') return
      insertedAfter.set(anchor, [
        ...(insertedAfter.get(anchor) ?? []),
        {
          key: `${id}:insert`,
          mark,
          ...(lineage ? { operationIndex: lineage.operationIndex } : {}),
        },
      ])
    },

    /** Records that the mark at the end of a paragraph was added. */
    insertedMark(anchor: ParagraphAnchor) {
      const { source } = requireEditablePart(document, anchor.partName).overlay
      const prefix = wordPrefix(source, anchor.paragraphRange, 'p')
      return `<${prefix}:ins ${attributes(prefix, 'ins')}/>`
    },

    /** Records that the mark at the end of a paragraph was deleted. */
    markParagraphDeleted(anchor: ParagraphAnchor) {
      const part = requireEditablePart(document, anchor.partName)
      const { overlay } = part
      const deleted = [...document.trackedChanges.values()].some(
        ({ partName, joinParagraphRange }) =>
          partName === anchor.partName &&
          joinParagraphRange?.start === anchor.paragraphRange.start,
      )
      if (deleted) return
      const prefix = wordPrefix(overlay.source, anchor.paragraphRange, 'p')
      markParagraph(
        overlay,
        anchor,
        prefix,
        `<${prefix}:del ${attributes(prefix, 'del')}/>`,
      )
      // As in Word, what is joined on takes the look of the words before it.
      const joined = paragraphsJoinedTo(document, anchor)
      for (const paragraph of joined?.paragraphs ?? []) {
        const range = paragraph.paragraphPropertiesRange
        const at = paragraph.paragraphRange.startTagEnd
        const properties = range
          ? overlay.source.slice(range.start, range.end)
          : `<${prefix}:pPr/>`
        const look = paragraphLook(properties, prefix)
        if (!joined || look === joined.look) continue
        const changed = withParagraphLook(properties, prefix, joined.look)
        setOverlayReplacement(
          overlay,
          `${paragraph.wire.id}:tracked-properties`,
          {
            start: range?.start ?? at,
            end: range?.end ?? at,
            // A record of an earlier look is the one to go back to.
            value: changed.includes(`<${prefix}:pPrChange`)
              ? changed
              : appendPropertyChange(
                  changed,
                  prefix,
                  'pPr',
                  attributes(prefix, 'pPrChange'),
                  `<${prefix}:pPr>${look}</${prefix}:pPr>`,
                ),
          },
        )
      }
      part.dirty = true
    },

    /**
     * Taking back a new paragraph takes out its mark, which joins it to the
     * paragraph after. With nothing after it, what was added is really the mark
     * before it, as when Enter is pressed at the end of a document.
     */
    finishInsertions(recordAt: (operationIndex: number) => void) {
      for (const [anchor, inserted] of insertedAfter) {
        const { overlay } = requireEditablePart(document, anchor.partName)
        const { source } = overlay
        const last = inserted.at(-1)
        const written = last && overlay.replacements.get(last.key)
        if (!last || !written || followingParagraph(source, anchor)) continue
        const prefix = wordPrefix(source, anchor.paragraphRange, 'p')
        const range = anchor.paragraphPropertiesRange
        const properties = range ? source.slice(range.start, range.end) : ''
        if (properties.includes(`<${prefix}:sectPr`)) continue
        const before = paragraphLook(properties, prefix)
        const own = `<${prefix}:rPr>${last.mark}</${prefix}:rPr>`
        const added = written.value.slice(
          written.value.indexOf(`<${prefix}:pPr`),
          written.value.indexOf(own),
        )
        const change =
          paragraphLook(`${added}</${prefix}:pPr>`, prefix) === before
            ? ''
            : `<${prefix}:pPrChange ${attributes(prefix, 'pPrChange')}><${prefix}:pPr>${before}</${prefix}:pPr></${prefix}:pPrChange>`
        overlay.replacements.set(last.key, {
          ...written,
          value: written.value.replace(own, () => change),
        })
        markParagraph(overlay, anchor, prefix, last.mark)
        if (last.operationIndex !== undefined) recordAt(last.operationIndex)
      }
      insertedAfter.clear()
    },

    deleteParagraph(
      anchor: ParagraphAnchor,
      lineage?: { recorder: LineageRecorder; operationIndex: number },
    ) {
      const part = requireEditablePart(document, anchor.partName)
      const source = part.overlay.source
      if (anchor.runs.length === 0) {
        const story = document.model.stories.find(
          (item) => item.kind === 'document',
        )
        if (!story) throw new OoxmlError('model-node-not-editable')
        const prefix = wordPrefix(source, anchor.paragraphRange, 'p')
        setOverlayReplacement(
          part.overlay,
          `${anchor.wire.id}:tracked-delete`,
          paragraphMarkReplacement(
            source,
            anchor,
            prefix,
            `<${prefix}:del ${attributes(prefix, 'del')}/>`,
          ),
        )
        story.paragraphs.splice(story.paragraphs.indexOf(anchor.wire), 1)
        part.dirty = true
        if (lineage) {
          recordDeletedParagraph(
            lineage.recorder,
            anchor.wire,
            lineage.operationIndex,
          )
        }
        return
      }
      for (const run of anchor.runs) {
        const prefix = wordPrefix(source, run.runRange, 'r')
        const deletedRun = renameTextElements(
          source.slice(run.runRange.start, run.runRange.end),
          run,
          'delText',
        )
        setOverlayReplacement(part.overlay, `${run.wire.id}:tracked-delete`, {
          start: run.runRange.start,
          end: run.runRange.end,
          value: `<${prefix}:del ${attributes(prefix, 'del')}>${deletedRun}</${prefix}:del>`,
        })
      }
      // As in Word, the last paragraph of the text or a cell has to stay.
      if (canGoWhole(source, anchor)) {
        const prefix = wordPrefix(source, anchor.paragraphRange, 'p')
        markParagraph(
          part.overlay,
          anchor,
          prefix,
          `<${prefix}:del ${attributes(prefix, 'del')}/>`,
        )
      }
      part.dirty = true
    },

    setRunStyle(anchor: TextRunAnchor, styleId: string | null) {
      const part = requireEditablePart(document, anchor.partName)
      const prefix = wordPrefix(part.overlay.source, anchor.runRange, 'r')
      setTrackedStyleProperties(document, {
        id: anchor.wire.id,
        partName: anchor.partName,
        nodeRange: anchor.runRange,
        propertiesRange: anchor.runPropertiesRange,
        propertiesName: 'rPr',
        styleName: 'rStyle',
        prefix,
        styleId,
        attributes: () => attributes(prefix, 'rPrChange'),
        wire: anchor.wire,
      })
    },

    setParagraphStyle(anchor: ParagraphAnchor, styleId: string | null) {
      const part = requireEditablePart(document, anchor.partName)
      const prefix = wordPrefix(part.overlay.source, anchor.paragraphRange, 'p')
      setTrackedStyleProperties(document, {
        id: anchor.wire.id,
        partName: anchor.partName,
        nodeRange: anchor.paragraphRange,
        propertiesRange: anchor.paragraphPropertiesRange,
        propertiesName: 'pPr',
        styleName: 'pStyle',
        prefix,
        styleId,
        attributes: () => attributes(prefix, 'pPrChange'),
        wire: anchor.wire,
      })
    },

    setRunEmphasis(anchor: TextRunAnchor, emphasis: RunEmphasis) {
      const part = requireEditablePart(document, anchor.partName)
      const prefix = wordPrefix(part.overlay.source, anchor.runRange, 'r')
      setTrackedProperties(document, {
        id: anchor.wire.id,
        partName: anchor.partName,
        nodeRange: anchor.runRange,
        propertiesRange: anchor.runPropertiesRange,
        propertiesName: 'rPr',
        prefix,
        attributes: () => attributes(prefix, 'rPrChange'),
        patch: (current) => patchRunEmphasisXml(current, emphasis),
      })
    },

    setParagraphNumbering(
      anchor: ParagraphAnchor,
      numbering: ParagraphNumbering,
    ) {
      const part = requireEditablePart(document, anchor.partName)
      const prefix = wordPrefix(part.overlay.source, anchor.paragraphRange, 'p')
      const resolved = resolveParagraphNumbering(document, numbering)
      setTrackedProperties(document, {
        id: anchor.wire.id,
        partName: anchor.partName,
        nodeRange: anchor.paragraphRange,
        propertiesRange: anchor.paragraphPropertiesRange,
        propertiesName: 'pPr',
        prefix,
        attributes: () => attributes(prefix, 'pPrChange'),
        patch: (current) => patchParagraphNumberingXml(current, resolved),
      })
    },

    setParagraphFormat(anchor: ParagraphAnchor, format: ParagraphFormat) {
      const part = requireEditablePart(document, anchor.partName)
      const prefix = wordPrefix(part.overlay.source, anchor.paragraphRange, 'p')
      setTrackedProperties(document, {
        id: anchor.wire.id,
        partName: anchor.partName,
        nodeRange: anchor.paragraphRange,
        propertiesRange: anchor.paragraphPropertiesRange,
        propertiesName: 'pPr',
        prefix,
        attributes: () => attributes(prefix, 'pPrChange'),
        patch: (current) => patchParagraphFormatXml(current, format),
      })
    },

    changeAttributes(prefix: string) {
      return attributes(prefix, 'rPrChange')
    },

    takeChanges() {
      const next = created
      created = []
      return next
    },

    takeConsumedChanges() {
      const next = consumed
      consumed = []
      return next
    },
  }
}

/** The paragraph's properties may already have been changed by another edit. */
function markParagraph(
  overlay: XmlOverlay,
  anchor: ParagraphAnchor,
  prefix: string,
  change: string,
) {
  const { id } = anchor.wire
  for (const key of [`${id}:tracked-properties`, `${id}:tracked-delete`]) {
    const pending = overlay.replacements.get(key)
    if (!pending) continue
    const start = pending.value.indexOf(`<${prefix}:pPr`)
    const end = pending.value.lastIndexOf(`</${prefix}:pPr>`)
    if (start === -1 || end === -1) continue
    const after = end + `</${prefix}:pPr>`.length
    overlay.replacements.set(key, {
      ...pending,
      value: `${pending.value.slice(0, start)}${withParagraphMark(
        pending.value.slice(start, after),
        prefix,
        change,
      )}${pending.value.slice(after)}`,
    })
    return
  }
  setOverlayReplacement(
    overlay,
    `${id}:tracked-mark`,
    paragraphMarkReplacement(overlay.source, anchor, prefix, change),
  )
}

function isCanonicalIsoTimestamp(value: string) {
  const timestamp = Date.parse(value)
  return !Number.isNaN(timestamp) && new Date(timestamp).toISOString() === value
}

function allocateFirstChangeId(document: OoxmlDocument) {
  let next = 0
  for (const { wire } of document.trackedChanges.values()) {
    const id = wire.ooxmlId
    if (id === undefined || !/^\d+$/u.test(id)) continue
    const value = Number(id)
    if (!Number.isSafeInteger(value)) continue
    if (value >= next) next = value + 1
  }
  return next
}

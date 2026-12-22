import { useEffect, useRef, useState, type ReactNode } from 'react'
import type {
  DocumentCitationStyle,
  DocumentModelWire,
} from '@scribo/contracts'
import {
  blockText,
  citationAt,
  citationChange,
  citationInsertion,
  definedTermInsertion,
  documentCitations,
  documentCitationStyle,
  documentStory,
  editingStoryOfFlowId,
  effectiveParagraph,
  footnoteInsertion,
  footnoteReference,
  footnoteRemoval,
  hasPageNumbers,
  isTableOfContentsHeading,
  linkAt,
  linkInsertion,
  linkRemoval,
  modelWithPendingParagraphs,
  pageBreakInsertion,
  pageNumberInsertion,
  paragraphPlainText,
  paragraphSplit,
  pastedCitationInsertion,
  pictureInsertion,
  readImageInsert,
  readPastedCitations,
  sectionBreakInsertion,
  stageInsertion,
  storyTableCellIds,
  tableChange,
  tableInsertion,
  tableOfAuthoritiesInsertion,
  tableOfContentsHeadingsBlock,
  tableOfContentsInsertion,
  type EditorCaret,
  type EditorState,
  type FormatDrafts,
  type Insertion,
  type InsertionPlace,
  type PastedPart,
  type PlacedCitation,
} from '@scribo/core'
import { OoxmlError, tableOfAuthoritiesCitations } from '@scribo/ooxml'

import { useLatestCallback } from '../use-latest-callback'
import type { EditorWorkingCopy } from '../use-working-copy'
import { CitationDialog, type CitationEntry } from './citation-dialog'
import { refocusCaret } from './document-actions'
import { LinkDialog, TableDialog } from './insert-dialogs'
import type {
  DocumentCitationsToolbar,
  DocumentStructureToolbar,
} from './ribbon-types'

type InsertContext = {
  model: DocumentModelWire
  /** The model as painted, with formatting that is not saved. */
  painted: DocumentModelWire
  editorState: EditorState
  formatDrafts: FormatDrafts
  workingCopy: EditorWorkingCopy | undefined
  readOnly: boolean
  trackChanges: boolean
  place: InsertionPlace | null
  /** The words selected, when they are all in one paragraph. */
  selectedText: string
  selectionSpansParagraphs: boolean
  newId: () => string
  onStaged: (model: DocumentModelWire, caret: EditorCaret) => void
  onNotice: (message: string) => void
}

type OpenDialog =
  | { kind: 'table' }
  | { kind: 'link' }
  | { kind: 'citation'; editing?: PlacedCitation; inNote: boolean }

/** Words just pasted that can be set out as citations. */
export type PastedCitations = {
  parts: readonly PastedPart[]
  text: string
  paragraphId: string
  from: number
  to: number
}

const ATTEMPTS = 5

const REFUSED = 'That can’t go here. Nothing was changed.'

function failureMessage(error: unknown) {
  return error instanceof OoxmlError ? REFUSED : 'That didn’t work. Try again.'
}

export function useEditorInsertions(context: InsertContext): {
  structure: DocumentStructureToolbar
  breakUnavailable: string | undefined
  onPageBreak: () => void
  onSectionBreak: () => void
  openTable: () => void
  openLink: () => void
  citations: DocumentCitationsToolbar
  splitParagraph: (at: EditorCaret) => void
  /** Reads a paste as citations, when it is one and could go here. */
  readPaste: (data: string) => PastedCitations | undefined
  /** Styles a paste once it is in the document as plain words. */
  stylePaste: (pasted: PastedCitations) => void
  dialogs: ReactNode
} {
  const { model, painted, editorState, workingCopy, place, trackChanges } =
    context
  const [dialog, setDialog] = useState<OpenDialog | null>(null)
  const [preferredStyle, setPreferredStyle] =
    useState<DocumentCitationStyle>('oscola-5')
  const pictureInput = useRef<HTMLInputElement | null>(null)
  const [pasted, setPasted] = useState<PastedCitations | null>(null)
  const explained = useRef(false)
  const running = useRef(false)
  const latest = useRef(context)
  latest.current = context

  const run = useLatestCallback(
    async (
      insertion: Insertion,
      at?: InsertionPlace,
      /** For a change nobody asked for by name, which gives up quietly. */
      stillApplies?: (now: InsertContext) => boolean,
    ) => {
      if (running.current) return false
      running.current = true
      try {
        for (let attempt = 0; attempt < ATTEMPTS; attempt += 1) {
          const start = latest.current
          const place = at ?? start.place
          if (!start.workingCopy || !place) return false
          if (stillApplies && !stillApplies(start)) return false
          const staged = await stageInsertion(
            {
              model: start.model,
              state: start.editorState,
              format: start.formatDrafts,
            },
            place,
            insertion,
            start.workingCopy.stage,
          )
          const now = latest.current
          if (now.readOnly) break
          // Someone still typing: take in what they added and work it out again.
          if (
            now.model !== start.model ||
            now.editorState !== start.editorState ||
            now.formatDrafts !== start.formatDrafts
          )
            continue
          // What was typed while this was worked out went after `at`.
          const typed =
            at && now.place?.paragraphId === at.paragraphId
              ? Math.max(0, now.place.offset - at.offset)
              : 0
          now.onStaged(staged.model, {
            ...staged.caret,
            offset: staged.caret.offset + typed,
          })
          requestAnimationFrame(refocusCaret)
          return true
        }
        if (!stillApplies) {
          latest.current.onNotice(
            latest.current.readOnly
              ? 'The document was being saved. Try that again.'
              : 'Pause typing for a moment, then try again.',
          )
        }
      } catch (error) {
        if (!stillApplies) latest.current.onNotice(failureMessage(error))
      } finally {
        running.current = false
      }
      return false
    },
  )
  const insert = (insertion: Insertion) => () => void run(insertion)

  const closeDialog = () => {
    setDialog(null)
    requestAnimationFrame(refocusCaret)
  }

  const paragraphId = place?.paragraphId
  const story = paragraphId
    ? editingStoryOfFlowId(model, editorState.inserts, paragraphId)
    : undefined
  const inNote = story?.kind === 'footnotes'
  const inBody = !story || story.kind === 'document'
  const inTable = Boolean(
    paragraphId && storyTableCellIds(documentStory(model)).has(paragraphId),
  )

  const base = context.readOnly
    ? 'This document can’t be edited.'
    : !workingCopy
      ? 'Inserting is not available here.'
      : trackChanges
        ? 'Turn off Track changes first. Insertions can’t be tracked yet.'
        : !place
          ? 'Place the cursor in the document first.'
          : model.changes.some((change) => change.paragraphId === paragraphId)
            ? 'This paragraph has tracked changes that need a decision first.'
            : undefined
  const body =
    base ?? (inBody ? undefined : 'Place the cursor in the main text first.')
  const outsideTable = (what: string) =>
    body ?? (inTable ? `${what} can’t go inside a table.` : undefined)

  const withPending = () =>
    modelWithPendingParagraphs(
      painted,
      editorState.inserts,
      editorState.deletedParagraphIds,
    )
  const headingsBlock = () => {
    const headings = (documentStory(withPending())?.paragraphs ?? []).filter(
      (paragraph) => isTableOfContentsHeading(paragraph, model.styles),
    )
    return headings.length === 0
      ? 'A table of contents lists the headings. Give some paragraphs a heading style first.'
      : tableOfContentsHeadingsBlock(headings, model.changes)
  }
  const authoritiesBlock = () =>
    tableOfAuthoritiesCitations(
      documentStory(withPending())?.paragraphs ?? [],
      (paragraph) => paragraphPlainText(paragraph, editorState.drafts),
    ).entries.length === 0
      ? 'A table of authorities lists neutral citations in the main text. There are none yet.'
      : undefined

  const link =
    place &&
    linkAt({ model, state: editorState }, place.paragraphId, place.offset)
  const note = !place
    ? undefined
    : inNote
      ? footnoteReference(model, place.paragraphId)
      : undefined

  const hereModel = () => {
    if (!paragraphId || documentCitations(model).length === 0) return model
    const extra = editorState.extraRuns[paragraphId] ?? []
    return {
      ...model,
      stories: model.stories.map((item) =>
        item === story
          ? {
              ...item,
              paragraphs: item.paragraphs.map((paragraph) =>
                paragraph.id === paragraphId
                  ? effectiveParagraph(paragraph, editorState.drafts, extra)
                  : paragraph,
              ),
            }
          : item,
      ),
    }
  }
  const cited =
    place && !base
      ? citationAt(hereModel(), place.paragraphId, place.offset)
      : undefined
  const style = documentCitationStyle(model) ?? preferredStyle

  const readPaste = (data: string): PastedCitations | undefined => {
    if (base || !place || !(inBody || inNote)) return undefined
    if (context.selectionSpansParagraphs) return undefined
    const { from = place.offset, offset: to } = place
    const parts = readPastedCitations(data, inNote ? 'note' : 'text')
    if (!parts) return undefined
    const insideAnother = documentCitations(hereModel()).some(
      (item) =>
        item.paragraphId === place.paragraphId &&
        item.from < to &&
        from < item.to,
    )
    if (insideAnother) return undefined
    // Words copied with the space before them still need it.
    const space = from > 0 && /^[^\S\r\n]/u.test(data) ? ' ' : ''
    return {
      parts: [space, ...parts],
      text: space + data.replace(/\s+/gu, ' ').trim(),
      paragraphId: place.paragraphId,
      from,
      to,
    }
  }

  const stylePasted = useLatestCallback(
    async ({ parts, text, paragraphId: id, from }: PastedCitations) => {
      const to = from + text.length
      const styled = await run(
        pastedCitationInsertion(parts, style, context.newId),
        { paragraphId: id, from, offset: to },
        (now) =>
          blockText(now.model, now.editorState, id).slice(from, to) === text,
      )
      if (!styled || explained.current) return
      explained.current = true
      context.onNotice('Styled as OSCOLA. Undo to keep it as you pasted it.')
    },
  )
  // The paste has to be in the document before it can be styled.
  useEffect(() => {
    if (pasted) void stylePasted(pasted)
  }, [pasted, stylePasted])

  const submitCitation = (entry: CitationEntry) => {
    const editing = dialog?.kind === 'citation' ? dialog.editing : undefined
    setDialog(null)
    if (!editing) {
      const { placement, ...citation } = entry
      void run(
        citationInsertion(
          { id: context.newId(), style, ...citation },
          placement,
        ),
      )
      return
    }
    void run(
      citationChange((placed) => {
        const own = placed.citation.id === editing.citation.id
        if (!own && placed.citation.source.id !== entry.source.id) {
          return placed.citation
        }
        return {
          ...placed.citation,
          source: entry.source,
          ...(own ? { pinpoint: entry.pinpoint, named: entry.named } : {}),
        }
      }),
    )
  }

  const structure: DocumentStructureToolbar = {
    crossReferenceTargets: [],
    ...(inNote ? { editingStoryKind: 'footnotes' as const } : {}),
    caretInTable: inTable,
    tableStructureUnavailable: base,
    onTableStructure: (operation) => void run(tableChange(operation)),
    tableUnavailable: outsideTable('A table'),
    onInsertTable: (rows, columns) => void run(tableInsertion(rows, columns)),
    pictureUnavailable: body,
    onInsertPicture: () => pictureInput.current?.click(),
    linkUnavailable:
      body ??
      (context.selectionSpansParagraphs
        ? 'Select words in one paragraph to link them.'
        : undefined),
    onInsertLink: () => ({ inserted: true }),
    ...(link && !body ? { onRemoveLink: insert(linkRemoval(link)) } : {}),
    definedTermUnavailable:
      body ??
      (place?.from === undefined
        ? 'Select the words that define the term.'
        : undefined),
    onMarkDefinedTerm: () => {
      const term = context.selectedText.trim()
      void run(definedTermInsertion()).then((marked) => {
        if (marked) context.onNotice(`Marked “${term}” as a defined term.`)
      })
    },
    pageNumberUnavailable:
      base ??
      (hasPageNumbers(model) ? 'The pages are numbered already.' : undefined),
    onInsertPageNumber: insert(pageNumberInsertion()),
    footnoteUnavailable: body,
    onInsertFootnote: insert(footnoteInsertion()),
    ...(note && !base ? { onDeleteFootnote: insert(footnoteRemoval()) } : {}),
    tableOfContentsUnavailable: outsideTable('A table of contents'),
    onInsertTableOfContents: () => {
      const block = headingsBlock()
      if (block) context.onNotice(block)
      else void run(tableOfContentsInsertion())
    },
    tableOfAuthoritiesUnavailable: outsideTable('A table of authorities'),
    onInsertTableOfAuthorities: () => {
      const block = authoritiesBlock()
      if (block) context.onNotice(block)
      else void run(tableOfAuthoritiesInsertion())
    },
    onUpdateTableOfAuthorities: () => undefined,
    onInsertCrossReference: () => ({
      inserted: false,
      reason: 'Not available here.',
    }),
    onOpenStory: () => undefined,
    onCloseStory: () => undefined,
  }

  const choosePicture = async (file: File) => {
    const image = await readImageInsert(file)
    if ('error' in image) context.onNotice(image.error)
    else await run(pictureInsertion(image, context.newId))
  }

  return {
    structure,
    breakUnavailable: outsideTable('A break'),
    onPageBreak: insert(pageBreakInsertion(context.newId)),
    onSectionBreak: insert(sectionBreakInsertion(context.newId)),
    openTable: () => setDialog({ kind: 'table' }),
    openLink: () => setDialog({ kind: 'link' }),
    citations: {
      unavailable:
        base ??
        (inBody || inNote
          ? undefined
          : 'Place the cursor in the main text or a footnote first.'),
      onAdd: () => setDialog({ kind: 'citation', inNote }),
      ...(cited
        ? {
            onEdit: () =>
              setDialog({ kind: 'citation', editing: cited, inNote }),
          }
        : {}),
      style,
      onStyle: (next) => {
        setPreferredStyle(next)
        if (documentCitations(model).length === 0) return
        void run(
          citationChange(({ citation }) => ({ ...citation, style: next })),
        )
      },
    },
    splitParagraph: (at) => void run(paragraphSplit(), at),
    readPaste,
    stylePaste: setPasted,
    dialogs: (
      <>
        <input
          ref={pictureInput}
          type="file"
          accept="image/png,image/jpeg,image/gif,image/bmp"
          aria-label="Picture"
          hidden
          onChange={(event) => {
            const file = event.target.files?.[0]
            event.target.value = ''
            if (file) void choosePicture(file)
          }}
        />
        {dialog?.kind === 'table' ? (
          <TableDialog
            onClose={closeDialog}
            onInsert={(rows, columns) => {
              setDialog(null)
              void run(tableInsertion(rows, columns))
            }}
          />
        ) : null}
        {dialog?.kind === 'link' ? (
          <LinkDialog
            selectedText={context.selectedText}
            onClose={closeDialog}
            onInsert={(target, text) => {
              setDialog(null)
              void run(linkInsertion(target, text))
            }}
          />
        ) : null}
        {dialog?.kind === 'citation' ? (
          <CitationDialog
            model={model}
            style={style}
            editing={dialog.editing?.citation}
            inNote={dialog.inNote}
            newSourceId={context.newId}
            onClose={closeDialog}
            onSubmit={submitCitation}
          />
        ) : null}
      </>
    ),
  }
}

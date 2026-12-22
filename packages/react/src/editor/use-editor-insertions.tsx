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
  citationTableInsertion,
  CITATION_TABLES,
  definedTermInsertion,
  documentCitations,
  documentCitationStyle,
  documentStory,
  editingStoryOfFlowId,
  effectiveParagraph,
  footnotedCitationInsertion,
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
  nextParagraphJoin,
  paragraphJoin,
  paragraphSplit,
  pastedCitationInsertion,
  pictureInsertion,
  readCitationsForText,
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
  tablesIn,
  type EditorCaret,
  type EditorState,
  type FormatDrafts,
  type Insertion,
  type InsertionPlace,
  type PastedPart,
  typedCitation,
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
  author: string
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
  inNote: boolean
}

/** What has been typed without a break, which may end a citation. */
type Typing = {
  paragraphId: string
  from: number
  to: number
  /** The paragraph was left with Enter. */
  finished: boolean
}

/** How long to wait, so a citation does not change while it is written. */
const PAUSE_MS = 600
const MOST_WAITING = 20

const ATTEMPTS = 5

const REFUSED = 'That can’t go here. Nothing was changed.'

const JOIN_RECORDED =
  'The break between these paragraphs is marked as deleted. They join when that change is accepted.'

function failureMessage(error: unknown) {
  return error instanceof OoxmlError ? REFUSED : 'That didn’t work. Try again.'
}

/** Where the caret goes after a change that ended at `at`. */
function caretAfter(
  caret: EditorCaret,
  at: InsertionPlace | undefined,
  now: InsertionPlace | null,
): EditorCaret {
  if (!at || !now) return caret
  if (now.offset <= (at.from ?? at.offset) && now.offset < at.offset)
    return { ...caret, offset: now.offset }
  // What was typed while the change was worked out went after it.
  return {
    ...caret,
    offset: caret.offset + Math.max(0, now.offset - at.offset),
  }
}

export function useEditorInsertions(context: InsertContext): {
  structure: DocumentStructureToolbar
  breakUnavailable: string | undefined
  onPageBreak: () => void
  onSectionBreak: () => void
  openTable: () => void
  openLink: () => void
  citations: DocumentCitationsToolbar
  /** These can be recorded as tracked changes. */
  splitParagraph: (at: EditorCaret) => void
  joinParagraph: (paragraphId: string) => void
  /** Joins the paragraph after the caret's to it. Says whether it did. */
  joinNext: (at: EditorCaret) => Promise<boolean>
  /** Reads a paste as citations, when it is one and could go here. */
  readPaste: (data: string) => PastedCitations | undefined
  /** Styles a paste once it is in the document as plain words. */
  stylePaste: (pasted: PastedCitations) => void
  /** Notes what was typed, or that something else happened. */
  onTyped: (typed: Typing | null) => void
  dialogs: ReactNode
} {
  const { model, painted, editorState, workingCopy, place, trackChanges } =
    context
  const [dialog, setDialog] = useState<OpenDialog | null>(null)
  const [preferredStyle, setPreferredStyle] =
    useState<DocumentCitationStyle>('oscola-5')
  const pictureInput = useRef<HTMLInputElement | null>(null)
  const [pasted, setPasted] = useState<PastedCitations | null>(null)
  const [automatic, setAutomatic] = useState(true)
  const typing = useRef<Typing[]>([])
  const pause = useRef<ReturnType<typeof setTimeout>>(undefined)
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
      recordable = false,
    ) => {
      if (running.current) return false
      running.current = true
      try {
        for (let attempt = 0; attempt < ATTEMPTS; attempt += 1) {
          const start = latest.current
          const place = at ?? start.place
          if (!start.workingCopy || !place) return false
          if (stillApplies && !stillApplies(start)) return false
          const working = start.place
          const away = working && working.paragraphId !== place.paragraphId
          const others = typing.current.filter(
            (item) => item.paragraphId !== place.paragraphId,
          )
          const staged = await stageInsertion(
            {
              model: start.model,
              state: start.editorState,
              format: start.formatDrafts,
            },
            place,
            insertion,
            start.workingCopy.stage,
            [
              ...(away ? [working] : []),
              ...others.map((item) => ({ ...item, offset: item.to })),
            ],
            recordable && start.trackChanges
              ? { author: start.author, date: new Date().toISOString() }
              : undefined,
          )
          const now = latest.current
          if (now.readOnly) break
          // Someone still typing: take in what they added and work it out again.
          if (
            now.model !== start.model ||
            now.editorState !== start.editorState ||
            now.formatDrafts !== start.formatDrafts ||
            now.place?.paragraphId !== start.place?.paragraphId
          )
            continue
          const kept = away ? staged.elsewhere.shift() : undefined
          typing.current = others.flatMap((item, index) => {
            const paragraphId = staged.elsewhere[index]?.paragraphId
            return paragraphId ? [{ ...item, paragraphId }] : []
          })
          now.onStaged(
            staged.model,
            kept
              ? { ...kept, offset: now.place?.offset ?? kept.offset }
              : caretAfter(staged.caret, at, now.place),
          )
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

  const touchesCitation = (id: string, from: number, to: number) =>
    documentCitations(id === paragraphId ? hereModel() : model).some(
      (item) => item.paragraphId === id && item.from < to && from < item.to,
    )

  const readPaste = (data: string): PastedCitations | undefined => {
    if (!automatic || base || !place || !(inBody || inNote)) return undefined
    if (context.selectionSpansParagraphs) return undefined
    const { from = place.offset, offset: to } = place
    const before = blockText(model, editorState, place.paragraphId)
      // What is selected is about to be replaced.
      .slice(0, from)
    const parts = inNote
      ? readPastedCitations(data, 'note')
      : readCitationsForText(data, before)
    if (!parts) return undefined
    if (touchesCitation(place.paragraphId, from, to)) return undefined
    // Words copied with the space before them still need it.
    const space = from > 0 && /^[^\S\r\n]/u.test(data) ? ' ' : ''
    return {
      parts: [space, ...parts],
      text: space + data.replace(/\s+/gu, ' ').trim(),
      paragraphId: place.paragraphId,
      from,
      to,
      inNote,
    }
  }

  const stylePasted = useLatestCallback(
    async ({
      parts,
      text,
      paragraphId: id,
      from,
      inNote: noted,
    }: PastedCitations) => {
      const to = from + text.length
      const styled = await run(
        noted
          ? pastedCitationInsertion(parts, style, context.newId)
          : footnotedCitationInsertion(parts, style, context.newId),
        { paragraphId: id, from, offset: to },
        (now) =>
          blockText(now.model, now.editorState, id).slice(from, to) === text,
      )
      if (styled && !explained.current) {
        explained.current = true
        context.onNotice('Styled as OSCOLA. Undo to keep it as it was.')
      }
      return styled
    },
  )
  const onTyped = useLatestCallback((typed: Typing | null) => {
    clearTimeout(pause.current)
    if (!typed) {
      typing.current = []
      return
    }
    const last = typing.current.at(-1)
    const goesOn =
      last?.paragraphId === typed.paragraphId && last.to === typed.from
    typing.current = [
      ...typing.current
        .filter((item) => item.paragraphId !== typed.paragraphId)
        .slice(-MOST_WAITING),
      goesOn ? { ...typed, from: last.from } : typed,
    ]
    waitForPause()
  })
  const waitForPause = () => {
    clearTimeout(pause.current)
    if (automatic) pause.current = setTimeout(styleTyped, PAUSE_MS)
  }
  const styleTyped = useLatestCallback(async () => {
    // With words selected or a dialog open, something else is going on.
    if (!automatic || base || place?.from !== undefined || dialog) return
    for (const typed of typing.current) {
      const { paragraphId: id, from: typedFrom, to: caret } = typed
      const kind = editingStoryOfFlowId(model, editorState.inserts, id)?.kind
      if (kind !== 'footnotes' && kind !== 'document') continue
      const inNoteThere = kind === 'footnotes'
      const text = blockText(model, editorState, id)
      const found = typedCitation(text, {
        typedFrom,
        caret,
        finished: typed.finished || id !== paragraphId,
        inNote: inNoteThere,
      })
      if (!found || touchesCitation(id, found.from, found.to)) continue
      const styled = await stylePasted({
        ...found,
        text: text.slice(found.from, found.to),
        paragraphId: id,
        inNote: inNoteThere,
      })
      if (styled && typing.current.length > 0) waitForPause()
      return
    }
  })
  useEffect(() => () => clearTimeout(pause.current), [])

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
      automatic,
      onAutomaticOff: () => setAutomatic(false),
      tables: CITATION_TABLES.map(({ value, label }) => ({
        value,
        label,
        unavailable:
          outsideTable('This') ??
          (tablesIn(model).includes(value)
            ? 'The document has one, which keeps itself up to date.'
            : undefined),
        onInsert: insert(citationTableInsertion(value, style, context.newId)),
      })),
      onStyle: (next) => {
        setAutomatic(true)
        setPreferredStyle(next)
        if (documentCitations(model).length === 0) return
        void run(
          citationChange(({ citation }) => ({ ...citation, style: next })),
        )
      },
    },
    splitParagraph: (at) => void run(paragraphSplit(), at, undefined, true),
    joinParagraph: (paragraphId) =>
      void run(
        paragraphJoin(),
        { paragraphId, offset: 0 },
        undefined,
        true,
      ).then((joined) => {
        if (joined && trackChanges) context.onNotice(JOIN_RECORDED)
      }),
    joinNext: (at) => {
      const { model: typedInto, editorState: typed } = context
      return run(
        nextParagraphJoin(),
        at,
        // Words typed since would be recorded, and the caret lose its place.
        trackChanges
          ? (now) => now.model === typedInto && now.editorState === typed
          : undefined,
        true,
      )
    },
    readPaste,
    stylePaste: setPasted,
    onTyped,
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

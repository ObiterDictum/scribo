import type { DocumentModelWire, DocumentTextRunWire } from '@scribo/contracts'
import {
  editableParagraph,
  runsText,
  typedAfterRunId,
} from './document-model-text'
import { omitKey, replaceRunRange } from './document-run-range'
import { withTypingPoints } from './document-typing-points'
import type { EditorState } from './document-word-edits'

export function appendRuns(
  state: EditorState,
  paragraphId: string,
  moving: DocumentTextRunWire[],
): EditorState {
  if (moving.length === 0) return state
  const insert = state.inserts.find((item) => item.clientId === paragraphId)
  if (insert) {
    const current =
      insert.runs && insert.runs.length > 0
        ? insert.runs
        : [
            {
              id: insert.clientId,
              text: insert.text,
              preservedXmlFragments: [],
            },
          ]
    const runs = [...current, ...moving]
    return {
      ...state,
      inserts: state.inserts.map((item) =>
        item.clientId === paragraphId
          ? { ...item, runs, text: runsText(runs) }
          : item,
      ),
    }
  }
  return {
    ...state,
    extraRuns: {
      ...state.extraRuns,
      [paragraphId]: [...(state.extraRuns[paragraphId] ?? []), ...moving],
    },
  }
}

export function writeRange(
  model: DocumentModelWire,
  state: EditorState,
  paragraphId: string,
  runs: DocumentTextRunWire[],
  from: number,
  to: number,
  insert: string,
): EditorState {
  return writeRuns(
    model,
    state,
    paragraphId,
    replaceRunRange(runs, from, to, insert),
  )
}

export function writeRuns(
  model: DocumentModelWire,
  state: EditorState,
  paragraphId: string,
  runs: DocumentTextRunWire[],
): EditorState {
  const insert = state.inserts.find((item) => item.clientId === paragraphId)
  if (insert) {
    return {
      ...state,
      inserts: state.inserts.map((item) =>
        item.clientId === paragraphId
          ? { ...item, runs, text: runsText(runs) }
          : item,
      ),
    }
  }
  const originalIds = new Set(
    editableParagraph(
      withTypingPoints(model, state.drafts),
      paragraphId,
    )?.runs.map((run) => run.id) ?? [],
  )
  const drafts = { ...state.drafts }
  for (const id of originalIds) {
    drafts[id] =
      runs.find((run) => typedAfterRunId(run.id) === id)?.text ??
      runs.find((run) => run.id === id)?.text ??
      ''
  }
  const extra = runs.filter(
    (run) => !originalIds.has(typedAfterRunId(run.id) ?? run.id),
  )
  return {
    ...state,
    drafts,
    extraRuns:
      extra.length > 0
        ? { ...state.extraRuns, [paragraphId]: extra }
        : omitKey(state.extraRuns, paragraphId),
  }
}

# Integrating Scribo in a host application

This guide shows how a TypeScript host application (such as `obiter` or any
other app) consumes Scribo. Scribo is a headless OOXML engine plus a small set
of pure client helpers and React hooks; it never calls HTTP APIs, reads auth
tokens, or writes to a database. Everything product-specific stays in the host.

See [`extraction-boundary.md`](extraction-boundary.md) for the full ownership
boundary.

## 1. Pinning Scribo

Scribo is not published to a registry yet (pre-1.0), so a host pins a specific
commit.

### Option A — git submodule (recommended for a separate repo)

```sh
git submodule add <scribo-repo-url> vendor/scribo
git -C vendor/scribo checkout <pinned-commit>
```

Add a CI sync check that fails when the submodule commit is not the pinned one,
for example:

```yaml
# .github/workflows/ci.yml (host repo)
- name: Verify Scribo pin
  run: |
    git submodule update --init --recursive
    test "$(git -C vendor/scribo rev-parse HEAD)" = "$(cat .scribo-commit)"
```

Commit the pinned SHA in `.scribo-commit` so a pin bump is an explicit, reviewed
change.

### Option B — workspace package

If the host is a monorepo (Bun/pnpm workspaces), add Scribo's packages as
workspace dependencies pointing at the pinned checkout:

```json
{
  "dependencies": {
    "@scribo/contracts": "workspace:*",
    "@scribo/ooxml": "workspace:*",
    "@scribo/core": "workspace:*",
    "@scribo/react": "workspace:*"
  }
}
```

Whichever option you choose, run `bun install --frozen-lockfile` (or your
package manager's equivalent) in CI and run `bun run check && bun run test` in
the Scribo checkout before bumping the pin.

## 2. Package overview

| Package             | Purpose                                                                                                     | Runtime dependencies                                               | Runtime requirements                                                                   |
| ------------------- | ----------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ | -------------------------------------------------------------------------------------- |
| `@scribo/contracts` | Zod schemas and wire types: document model, typed edit operations, lineage, comments, markings, changes     | `zod`                                                              | Any JS runtime (browser, Node, Bun, workers). Zero DOM or Node APIs.                   |
| `@scribo/ooxml`     | `.docx` parse/serialise, OOXML document model, edit engine, equivalence checker, share-safe export          | `@scribo/contracts`, `fast-xml-parser`, `jszip`                    | Any JS runtime with `Uint8Array` and ZIP inflate/deflate; no DOM required.             |
| `@scribo/core`      | Pure client helpers: draft store, history grouping, baseline lineage, save plan, persistence seam           | `@scribo/contracts`, `@scribo/ooxml`, `zod`                        | Any JS runtime; one table-XML helper uses browser `DOMParser` when available.          |
| `@scribo/react`     | React hooks and editor UI: `ScriboEditor`, document pages, ruler, ribbon, formatting panel, command palette | `@scribo/contracts`, `@scribo/core`, `@scribo/ooxml`, peer `react` | React 19+. Hooks run without DOM; `ScriboEditor` and its editor UI need a browser DOM. |

All packages are ESM (`"type": "module"`) and `sideEffects: false`. Import from
the package root only (`@scribo/ooxml`, `@scribo/core`, …); internal file paths
are not part of the public API.

## 3. Re-exporting `@scribo/contracts`

To avoid a flag day in a host that already imports document contract modules
from its own contracts package, depend on `@scribo/contracts` and re-export it
verbatim:

```ts
// packages/contracts/src/scribo.ts (host repo)
export * from '@scribo/contracts'
```

```ts
// packages/contracts/src/index.ts (host repo)
export * from './scribo'
export * from './matter' // product-only modules stay in the host
export * from './auth'
```

Rules:

- Scribo owns the document model, edit-operation, lineage, comment, marking,
  tracked-change and revision-planning contracts. Do not fork or duplicate
  those schemas in the host.
- Product-only contracts (matters, entitlements, audit, playbooks, etc.) stay
  in the host package and may import from `@scribo/contracts`.
- Breaking changes to `@scribo/contracts` follow semver and ship with a
  compatibility note when the pin is bumped.

### Tracked changes a host lists itself

`model.changes` lists the changes Scribo has ids for. Two optional lists beside
it say more:

- `changeSubjects` names the changes that are not to words or to a paragraph
  mark. A `table-row` entry is a whole row, with its words in `text`; accepting
  a deleted row, or rejecting an added one, removes the row and everything in
  it, including the text of a merged cell that starts there. `rowChangeIds`
  lists the other changes in the row, which go with it.
- `undecidableChanges` lists what Scribo can't decide, with a `reason`. An entry
  without a `changeId` is not in `model.changes` at all: tracked cells, table
  and section formatting, older numbering records and custom XML. An entry with
  a `decision` refuses only that decision; the other one works.

**Check both lists before saying that every change was decided.** A document can
have no `changes` left and still have `undecidableChanges`. The reverse is true
as well: a move with a missing side, or formatting whose earlier state can't be
read, is in `changes` with `undecidable` set and is not repeated in
`undecidableChanges`. The document still has changes if either has entries:

```ts
const left =
  model.changes.length > 0 || (model.undecidableChanges ?? []).length > 0
```

When deciding on everything, leave out the ids whose entry refuses that
decision, and those in `changes` whose `undecidable` is
`missing-property-snapshot`: one of either refuses the whole batch.
`decidableChanges(model, decision)` from `@scribo/core` does this. It keeps
`unsupported-move` ids, because `applyEditBatch` and `applyChangeDecision` decide
those as an ordinary deletion and addition. `changesLeftForWord(model)` groups
what has no id, to show to the reader.

Entries in `model.changes` are unchanged. A reader built before these lists
ignores them, and shows a row with no words as it did before.

Accepting only a deleted paragraph break joins the paragraph to the next one, as
Word does. Changes to its words that weren't chosen stay, still undecided. A
recorded change to the look of the first paragraph goes with its break.

When the next thing is a table and all the paragraph holds is pending deletions,
they move into the table's first cell, as in Word.

If that cell's row is itself a pending addition or deletion, the break is refused
until the row is decided: removing the row later would take the words with it,
though nobody agreed to delete them. Deciding on both at once works. The error's
`reason` is then `undecided-table-row`.

The same goes for a pending mark on the break of the paragraph they would join,
because that break may have nothing to join itself once words are in front of it.
The `reason` is `undecided-cell-move` when the mark is part of a move, and
`undecided-cell-break` when it is an addition or deletion.

A first cell that was itself added, deleted or merged as a tracked change refuses
the break too (`table-cell`). Scribo can't decide that change, so decide on the
deletions in the paragraph instead.

Word may treat all of these differently. `undecidableChanges` lists none of them
beforehand.

Rejecting only an added break joins the paragraph to the next one too, and the
joined paragraph takes the look and the marks of the break that is left. An
empty paragraph after a heading therefore leaves the heading's words in the empty
paragraph's style, as in Word. A mark on the rejected break, such as someone
else's deletion of it, goes with it, and so does a recorded change to the first
paragraph's look. Their ids are in the engine's returned `changeIds`.

A deletion inside someone else's addition is not in `model.changes` until the
addition is accepted. Accepting some changes can therefore bring others to
light. `stageDecision` returns those as `undecidedIds`: the changes in the new
model that were neither there before nor left out of the decision, and any
chosen break that had to wait. For an Accept All button, pass
`everything: true`. It then decides on what it brings to light as well, as Word
does, and still leaves alone any change that wasn't chosen. A host that uses
`applyEditBatch` can get the same list from
`leftUndecided(before, after, changeIds)` and decide on it again.

A chosen break waits only when what is left of its paragraph is a deletion from
inside an addition, or formatting whose earlier state can't be read, and there
is nothing it can join: at the end of a cell or of the document, or before a table
row that is still undecided, for example. Its id
stays in `model.changes` and is not in the returned `changeIds`. With any other
undecided change in the paragraph, the decision is refused.

A decision that can't be applied whole throws `invalid-tracked-change-decision`
and leaves the document as it was. These are refused:

- Accepting a deleted paragraph break when the paragraph still has text and no
  paragraph directly after it to join (`no-next-paragraph`): before a table, at
  the end of a cell, or at the end of the document. Rejecting an added break is
  refused in the same places unless the paragraph is empty without it, when the
  paragraph goes. Pending deletions before a table move instead, as above.
- Either of those where the next paragraph is on the other side of a content
  control's edge (`content-control-boundary`). Word joins these and keeps the
  control round the second paragraph's words.
- Either of those on a paragraph that itself ends a section (`section-break`).
  A break before such a paragraph is joined, and the section break stays.
- Taking out part of an equation (`equation`). Keeping it works.
- A row holding one side of an undecided move, until the move is decided or both
  are decided together. A move that can't be decided at all doesn't hold up a
  row that would have removed that side of it anyway.

Known limits:

- Deciding only half of a row move that can't be decided as a move can leave
  empty `moveFromRangeStart` and `moveFromRangeEnd` markers in the file. They
  hold no words.
- A deleted break with nothing to join can sometimes be accepted only together
  with something else: the rows of the table after it, or every deletion
  in its own paragraph. Accepting it alone is refused, but `undecidableChanges`
  doesn't say so beforehand.
- A moved paragraph that is the last one in a cell, or right before a table, can't
  be decided once words that are staying have been joined onto both its old and
  its new place. With only one side joined, one of the two decisions still works.
  Accept All or Reject All is refused whole when it includes a move like that.
  Undo the join, or decide on the move before the break in front of it.
- Added words and an added break by the same author are one item in the review
  panel. If the break can't be rejected, because kept words are in front of it at
  the end of a cell, the panel doesn't reject the words alone either.
- The order of separate decisions can matter. `@scribo/core` takes out a paragraph
  once a decision leaves nothing in it, so accepting changes one at a time can
  join two paragraphs that another order keeps apart. No words are lost.

At most 500 ids can be decided at once. `stageDecision` splits up longer lists.
A host that splits them itself should not send a removed row's `rowChangeIds`
separately, because they are gone once the row is. It should also keep a
paragraph's changes together, and paragraphs that a decision joins, or the
result can differ from deciding on everything at once.

## 4. Implementing `DocumentPersistenceAdapter`

Scribo operates on immutable `.docx` snapshots. History is **append-only**:
saving or restoring never mutates or deletes an earlier version, and every
later save names the head version it was prepared against so stale writers are
rejected.

The seam is `DocumentPersistenceAdapter` from `@scribo/core`:

```ts
export interface DocumentPersistenceAdapter {
  loadVersion(
    documentId: string,
    versionId?: string,
  ): Promise<DocumentVersionSnapshot>
  saveVersion(input: SaveDocumentVersionInput): Promise<DocumentVersionMeta>
  listVersions(documentId: string): Promise<readonly DocumentVersionMeta[]>
  restoreVersion(
    input: RestoreDocumentVersionInput,
  ): Promise<DocumentVersionMeta>
}
```

A host adapter maps these four calls onto its HTTP/DB layer. The skeleton below
is illustrative; adapt the endpoints and DTO names to your backend:

```ts
import {
  DocumentPersistenceError,
  type DocumentPersistenceAdapter,
  type DocumentVersionMeta,
  type DocumentVersionSnapshot,
  type RestoreDocumentVersionInput,
  type SaveDocumentVersionInput,
} from '@scribo/core'

interface VersionDto {
  versionId: string
  parentVersionId: string | null
  contentHash: string
  authorId: string
  authorName: string
  createdAt: string
  reason: string | null
}

function toMeta(dto: VersionDto): DocumentVersionMeta {
  return {
    versionId: dto.versionId,
    parentVersionId: dto.parentVersionId,
    contentHash: dto.contentHash,
    authorId: dto.authorId,
    authorName: dto.authorName,
    createdAt: dto.createdAt,
    reason: dto.reason,
  }
}

async function readErrorCode(response: Response): Promise<string | null> {
  if (!response.headers.get('content-type')?.includes('application/json')) {
    return null
  }
  const body = (await response.json().catch(() => null)) as {
    code?: unknown
  } | null
  return typeof body?.code === 'string' ? body.code : null
}

function toPersistenceError(response: Response, fallback: string) {
  return readErrorCode(response).then((code) => {
    switch (code) {
      case 'document_not_found':
      case 'version_not_found':
      case 'stale_base_version':
        return new DocumentPersistenceError(code, fallback)
      default:
        return new Error(fallback)
    }
  })
}

export function createHttpDocumentPersistenceAdapter(options: {
  baseUrl: string
  /** The host injects auth (cookie session, bearer token, etc.). */
  headers?: () => Promise<Record<string, string>> | Record<string, string>
}): DocumentPersistenceAdapter {
  async function request(path: string, init?: RequestInit) {
    const headers = {
      ...(await options.headers?.()),
      ...(init?.body ? { 'content-type': 'application/octet-stream' } : {}),
    }
    return fetch(`${options.baseUrl}${path}`, { ...init, headers })
  }

  return {
    async loadVersion(documentId, versionId) {
      const path =
        versionId === undefined
          ? `/documents/${encodeURIComponent(documentId)}/versions/head`
          : `/documents/${encodeURIComponent(documentId)}/versions/${encodeURIComponent(versionId)}`
      const response = await request(path)
      if (!response.ok) {
        throw await toPersistenceError(response, 'Could not load the version.')
      }
      const meta = toMeta((await response.json()) as VersionDto)
      const bytesResponse = await request(`${path}/content`)
      if (!bytesResponse.ok) {
        throw await toPersistenceError(
          bytesResponse,
          'Could not load the version bytes.',
        )
      }
      const snapshot: DocumentVersionSnapshot = {
        meta,
        bytes: new Uint8Array(await bytesResponse.arrayBuffer()),
      }
      return snapshot
    },

    async saveVersion(input: SaveDocumentVersionInput) {
      // The server MUST reject the write when baseVersionId is not the
      // current head; never overwrite or delete an existing version row.
      const response = await request(
        `/documents/${encodeURIComponent(input.documentId)}/versions`,
        {
          method: 'POST',
          headers: {
            'x-base-version-id': input.baseVersionId ?? '',
            'x-save-reason': input.reason ?? '',
            ...(input.authorId ? { 'x-author-id': input.authorId } : {}),
          },
          body: input.bytes,
        },
      )
      if (response.status === 409) {
        throw new DocumentPersistenceError(
          'stale_base_version',
          'The document changed on the server. Reload before saving.',
        )
      }
      if (!response.ok) {
        throw await toPersistenceError(response, 'Could not save the version.')
      }
      return toMeta((await response.json()) as VersionDto)
    },

    async listVersions(documentId) {
      const response = await request(
        `/documents/${encodeURIComponent(documentId)}/versions`,
      )
      if (!response.ok) {
        throw await toPersistenceError(
          response,
          'Could not list the document history.',
        )
      }
      const dtos = (await response.json()) as VersionDto[]
      // Return oldest-first so the history list matches the adapter contract.
      return dtos.map(toMeta)
    },

    async restoreVersion(input: RestoreDocumentVersionInput) {
      // Restore appends a new head version that copies the target's bytes and
      // contentHash; it never rewrites or removes history.
      const response = await request(
        `/documents/${encodeURIComponent(input.documentId)}/versions/${encodeURIComponent(input.targetVersionId)}/restore`,
        {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            ...(input.authorId ? { 'x-author-id': input.authorId } : {}),
          },
          body: JSON.stringify({ reason: input.reason }),
        },
      )
      if (!response.ok) {
        throw await toPersistenceError(
          response,
          'Could not restore the version.',
        )
      }
      return toMeta((await response.json()) as VersionDto)
    },
  }
}
```

Backend requirements for this seam:

- **Immutable, append-only rows.** Each save inserts a new version row with
  `parent_version_id = head`; restore inserts a new row with
  `parent_version_id = head` and the target's bytes and `content_hash`.
- **Optimistic concurrency.** Reject a save whose `baseVersionId` is not the
  current head with HTTP 409 and `{ "code": "stale_base_version" }`, mapped to
  `DocumentPersistenceError('stale_base_version')`. Map missing documents and
  versions to `document_not_found` / `version_not_found`.
- **Server-side hashing.** Compute `content_hash` (SHA-256 hex of the bytes)
  on write; clients may also use `createInMemoryDocumentPersistenceAdapter()`
  for local tests and offline work.
- **Author identity from auth.** Derive `authorId` / `authorName` from the
  session server-side; treat client-supplied headers as advisory only.

## 5. Wiring the React hooks

### Stylesheet

Load the stylesheet once (`import '@scribo/react/editor.css'`). It is safe inside a host page:
every rule sits in `@scope ([data-scribo-editor], [data-scribo-theme])`, so
it styles only the `ScriboEditor` subtree. Outside that scope it defines only
the namespaced `--scribo-*` custom properties, the `scribo-*` keyframes and
print rules that apply while an editor is on the page. A host surface that
wants the same look (a side panel built from Scribo primitives, say) opts in
with a `data-scribo-theme` attribute.

While a document is open in the editor, printing the page prints only the
document, as Word does. When the page contains an editor with a document desk
(`[data-scribo-editor] [data-document-desk]`), the print rules hide the rest of
the host page and lay the desk out on its own, so a host cannot print its other
content while a document is open in the editor.

**Show changes** in the Review tab shows or hides tracked changes, unsaved ones
included. While they are hidden, the page reads and prints as if every change
had been accepted, and the document can't be edited. Nothing in it changes:
`onApplyOperations` is not called, and the working copy's batches stay as they
were. `useWorkingCopy` supplies what this needs; a host with its own
`workingCopy` has to provide `clean`, or the button is off.

### Typing during a save

Leave `ScriboEditor` mounted and editable while a save is under way. Keep the
draft that was sent, and when the saved model arrives pass it as `model` with
what is still unsaved as `replacementDraft`:

```tsx
const carried = rebaseDraft(model, sentDraft, latestDraft, savedModel)

<ScriboEditor model={savedModel} replacementDraft={carried} />
```

`rebaseDraft` returns `undefined` when it can't be certain where part of the
draft belongs, which happens most after a save that records tracked changes.
Keep showing the old model with the whole draft then, and let the person decide.

### Hooks

`@scribo/react` exposes headless state; the host renders the UI. The example
below shows the three pieces working together: `useDocumentPersistence` for
server history, `useWorkspaceDraftHistory` for local undo/redo, and
`tabSaveState` for the tab's save chrome.

```tsx
import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  collectEditOperations,
  emptyDraftState,
  type DraftState,
} from '@scribo/core'
import {
  applyDocumentEdits,
  parseDocx,
  serialiseDocx,
  type OoxmlDocument,
} from '@scribo/ooxml'
import {
  tabSaveState,
  useDocumentPersistence,
  useWorkspaceDraftHistory,
  type SaveStatus,
} from '@scribo/react'
import { createHttpDocumentPersistenceAdapter } from './persistence-adapter'

export function useScriboWorkspace(documentId: string) {
  const adapter = useMemo(
    () => createHttpDocumentPersistenceAdapter({ baseUrl: '/api' }),
    [],
  )
  const persistence = useDocumentPersistence({ adapter, documentId })
  const history = useWorkspaceDraftHistory()
  const [document, setDocument] = useState<OoxmlDocument | null>(null)
  const [draft, setDraft] = useState<DraftState>(() => emptyDraftState())
  const [status, setStatus] = useState<SaveStatus>('saved')

  // Load the head version when the tab opens and parse it with @scribo/ooxml.
  useEffect(() => {
    let cancelled = false
    void persistence.reload().then(async (snapshot) => {
      if (cancelled || !snapshot) return
      setDocument(await parseDocx(snapshot.bytes))
      setDraft(emptyDraftState())
      history.clear()
      setStatus('saved')
    })
    return () => {
      cancelled = true
    }
    // `reload` and `clear` are stable for a given adapter + documentId.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [documentId, adapter])

  // Record the previous draft on local undo history before replacing it.
  const applyDraft = useCallback(
    (next: DraftState, typing?: { paragraphId: string; inserted: string }) => {
      history.record(
        draft,
        typing ? { kind: 'typing', ...typing } : { kind: 'structural' },
      )
      setDraft(next)
      setStatus('unsaved')
    },
    [draft, history],
  )

  const undo = useCallback(() => {
    const previous = history.stepBack(draft)
    if (!previous) return
    setDraft(previous)
    setStatus('unsaved')
  }, [draft, history])

  const redo = useCallback(() => {
    const next = history.stepForward(draft)
    if (!next) return
    setDraft(next)
    setStatus('unsaved')
  }, [draft, history])

  const save = useCallback(
    async (reason: string | null) => {
      const head = persistence.current
      if (!document || !head) return
      setStatus('saving')
      // Rebuild the .docx from the saved head bytes plus the pending draft.
      const working = await parseDocx(head.bytes)
      applyDocumentEdits(
        working,
        collectEditOperations(
          working.model,
          draft.drafts,
          draft.inserts,
          draft.deletedParagraphIds,
          draft.extraRuns,
          draft.format,
          draft.breaks,
          draft.structures,
        ),
      )
      const bytes = await serialiseDocx(working)
      const meta = await persistence.save({
        baseVersionId: head.meta.versionId,
        bytes,
        reason,
      })
      if (!meta) {
        // `persistence.error.code` becomes 'stale_base_version' when someone
        // else saved first; the host decides whether to reload or retry.
        setStatus('failed')
        return
      }
      setDocument(await parseDocx(bytes))
      setDraft(emptyDraftState())
      history.clear()
      setStatus('saved')
    },
    [document, draft, history, persistence],
  )

  const saveState = tabSaveState({
    status,
    versionLabel: persistence.current?.meta.versionId ?? 'the saved version',
    offline: typeof navigator !== 'undefined' && !navigator.onLine,
    remoteChange: persistence.error?.code === 'stale_base_version',
  })

  return {
    persistence, // { status, versions, current, error, load, reload, save, restore }
    history, // { record, clear, translate, discardRedo, stepBack, stepForward, canUndo, canRedo }
    document,
    draft,
    applyDraft,
    undo,
    redo,
    save,
    saveState, // { label, detail, indicator, status } for the tab UI
  }
}
```

Notes:

- `useDocumentPersistence` wraps `DocumentPersistenceAdapter` with
  sequence-guarded loads/saves and normalises failures into
  `persistence.error.code` (`document_not_found`, `version_not_found`,
  `stale_base_version`, or `unknown`). It exposes `save`, `restore`, `load`
  and `reload`; `restore` appends a new head version on the server.
- `useWorkspaceDraftHistory` is a client-side undo/redo stack of `DraftState`
  snapshots grouped by typing cadence (`record`, `stepBack`, `stepForward`,
  `translate`, `discardRedo`, `clear`). It never persists anything.
- `tabSaveState` is a pure formatter for tab save chrome; the host owns the
  save state machine and passes `status`, `versionLabel`, `offline` and
  `remoteChange`.
- Use `createInMemoryDocumentPersistenceAdapter()` from `@scribo/core` in
  tests and offline prototypes; it implements the same contract with
  append-only history, SHA-256 content hashes and optimistic concurrency.

### Following the caret and selection

`ScriboEditor` calls `onSelectionChange` whenever the caret or the selection
moves, so the host can act on what the person has chosen, for example to
anchor a comment:

```tsx
<ScriboEditor
  model={model}
  onSelectionChange={(selection) => setSelection(selection)}
/>
```

`selection` is `null` when nothing in the document is chosen. Otherwise:

- `caret` is where typing would go: `{ paragraphId, offset }`, at the end of
  the selection when there is one.
- `ranges` holds the selected text, one `{ paragraphId, from, to }` per
  paragraph in reading order. It is empty when there is only a caret.
- `text` is the selected text, with a line feed between paragraphs.
- `edited` is true when a paragraph it touches has unsaved text edits. Offsets
  count the edited text, and a paragraph added since the last save has an id
  that is not in `model`, so a host that stores anchors against the saved
  document should wait for the save first.

Typing reports a new caret on every keystroke, so debounce anything slow.

### Showing a passage in the document

To take the person to a passage, for example from a comment or a finding,
pass a `ref` and call `reveal`:

```tsx
const editor = useRef<ScriboEditorHandle>(null)

<ScriboEditor ref={editor} model={model} />

editor.current?.reveal({ paragraphId, from, to })
```

`reveal` scrolls the paragraph into view and selects `from` to `to`, as if the
person had selected it. Leave out `to` to put the caret at `from`, or both to
go to the start of the paragraph. Offsets count the text as currently edited,
like those in `onSelectionChange`, and are kept within the paragraph. It returns
`false`, and changes nothing, when the paragraph is not in the document.

### The formatting panel

**More formatting** in the ribbon, or `Ctrl+D` (`Cmd+D` on a Mac), opens the
"Font, paragraph and page" panel. It is not modal: it stays open while the
person works in the document, and closes from the same button, its own close
button, or `Escape` when focus is inside it. That `Escape` does not reach the
host, so it will not close a host dialog around the editor.

The panel floats in the browser's top layer, inside the visible part of the
editor, and the person can move it. When the editor is narrower than 640 px or
shorter than 360 px, it becomes a sheet along the bottom and the document area
shrinks to make room. The position is kept until the editor unmounts.

The panel hides while focus is in a dialog marked `aria-modal="true"` that does
not contain the editor. Mark your own modal dialogs that way, or use
`<dialog>` with `showModal()`, so that the panel does not cover them.

## 6. What stays in the host application

Scribo deliberately excludes the following; the host owns and implements them:

- **Authentication and sessions** — including bearer tokens, cookies, SSO and
  user identity resolution.
- **Access control** — matters, permissions, ethical walls, entitlements,
  tenant isolation and audit logging.
- **Routing and app shell** — web/desktop routing, IPC, window chrome and
  document tab management.
- **Storage and network** — database schemas, blob storage, version storage,
  API clients, query/mutation caches, retries and conflict resolution UX.
- **Product domain** — matters, folders, playbooks, review panels, AI features
  and anything else specific to the product.
- **UI components and design system** — toolbars, ribbons, dialogs, icons,
  tokens, fonts and styling. `@scribo/react` is headless: it returns state and
  callbacks, not markup.

If a capability needs auth, network, persistence or product state, it belongs
behind a host-provided adapter or in the host itself, not in Scribo.

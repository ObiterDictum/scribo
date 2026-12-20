# Scribo Extraction Boundary

This document defines the package layout, contract ownership, runtime boundaries, and integration seams for extracting **Scribo** from the Obiter product monorepo into this standalone MIT-licensed repository.

- **Source baseline commit:** `ObiterDictum/obiter` `origin/dev` at `166aaa906983e5d5680285e46ee204c1165bf223`
- **Target licence:** MIT (`LICENSE`)
- **Contribution model:** DCO 1.1 (`Signed-off-by:`), documented in [`CONTRIBUTING.md`](../CONTRIBUTING.md)

## 1. Guiding Principles

1. **Headless core first.** Extract the zero-DOM OOXML engine and its minimal contract schemas before any React layer.
2. **Original MIT-compatible code only.** No AGPL/GPL code, no `@docx-editor.dev` / ProseMirror / Tiptap / Lexical dependencies, and no third-party vendored code outside MIT/BSD/Apache/ISC dependencies.
3. **Public-safe fixtures only.** All test fixtures and conformance documents are synthetic with fixed fictional identities and values. No client documents, licensed legal text, or private corpus material enter this repository.
4. **Refuse rather than silently corrupt.** Unsupported OOXML constructs and edit operations fail explicitly rather than dropping content or metadata.
5. **Product stays in the host app.** Authentication, matters, permissions, billing, persistence, API clients, and design-system components stay in `obiter` and consume Scribo through narrow interfaces.

## 2. Package Layout and Exports

```text
scribo/
  packages/
    contracts/        # @scribo/contracts — Zod schemas, wire types, pure revision/term/cursor helpers
    ooxml/            # @scribo/ooxml — headless OOXML parser, serialiser, equivalence & edit engine
    core/             # @scribo/core — pure draft store, history/baseline/lineage, save plan, persistence seam
  docs/
    extraction-boundary.md
    specs/            # Normative OOXML fidelity & equivalence specifications
    conformance/      # Round-trip corpus manifest & Word acceptance runbook
  scripts/            # Test preload and repository hygiene checks
```

### `@scribo/contracts` (Phase 1 — extracted)

- **Purpose:** Owns the canonical document model, edit operation, lineage, comment, marking, tracked-change, defined-term, and revision-planning types and Zod schemas used by Scribo.
- **Runtime dependencies:** `zod` only. Zero DOM, React, or Node-specific APIs.
- **Exports:** Root barrel (`.`) re-exporting the 16-module document contract closure:
  - `document-model.ts` — wire model, stories, styles, fields, numbering, relationships, preserved XML fragments
  - `document-edit.ts`, `document-edit-format.ts`, `document-edit-request.ts`, `document-edit-shared.ts`, `document-edit-structural.ts`, `document-edit-table.ts` — typed edit operations and validation schemas
  - `document-lineage.ts` — immutable version lineage and reversal records
  - `document-comments.ts` — comment, reply, anchor, and imported-comment schemas
  - `document-markings.ts` — document classification markings wire state
  - `document-tracked-changes.ts` — tracked-change decision requests
  - `defined-terms.ts` — defined-term bookmark naming
  - `neutral-citation.ts` — citation pattern helper used in editorial tooling
  - `text-revision-plan.ts` — `planTextRevision` pure revision planner
  - `xml-text.ts` — XML character validity helper
  - `person.ts` — minimal person identity shape required by `document-comments.ts`

### `@scribo/ooxml` (Phase 1 — extracted)

- **Purpose:** Headless `.docx` package loader, XML parser/serialiser, structural and text edit engine, tracked-change application/decisions, comment/footnote/table/field/TOC/TOA support, semantic XML equivalence checker, package comparison, share-safe export, and synthetic fixture builder.
- **Runtime dependencies:** `@scribo/contracts`, `fast-xml-parser`, `jszip`. Zero DOM, React, or host-app imports.
- **Exports:** Root barrel (`.`) exposing `parseDocx`, `serialiseDocx`, `compareXmlSemantics`, `compareOoxmlPackages`, edit/model/lineage helpers, and share-safe export utilities.

### `@scribo/core` (Phase 2 — extracted)

- **Purpose:** Pure TypeScript client helpers extracted from `packages/app-shell/src/` (74 modules): draft store/state/schema/recovery, history grouping & baseline lineage, save plan/partition/slots, selection/edits/page layout helpers, selection notices, reviewer identity, tracked marks, and the host-inverted `DocumentPersistenceAdapter` seam with `createInMemoryDocumentPersistenceAdapter()`.
- **Runtime dependencies:** `@scribo/contracts`, `@scribo/ooxml`, `zod`. Zero React, `@obiter/ui`, API clients, or `node:*` imports.
- **Note on DOM:** `document-page-table-xml.ts` uses browser `DOMParser` when parsing table XML; all other helpers and the persistence adapter are runtime-agnostic.

### `@scribo/react` (Phase 3 — extracted)

- **Purpose:** Minimal headless React layer extracted from Obiter's workspace hooks: `useWorkspaceDraftHistory` with pure push/pop helpers and a controller, `useCaretLineageRemap` with pure remapping helpers, `useLatestCallback`/`useLatestHandlers`, the `tabSaveState`/`readOnlySaveState` helpers with a local `SaveState` union, and `useDocumentPersistence` wrapping `DocumentPersistenceAdapter` with sequence-guarded loads and explicit `DocumentPersistenceError` codes.
- **Runtime dependencies:** `@scribo/contracts`, `@scribo/core`. `react` is a peer dependency only. Zero DOM assumptions, `@obiter/ui`, API clients, `@tanstack/react-query`, `better-auth`, matters, or `@docx-editor.dev` imports.
- **Exports:** Root barrel (`.`) exposing the hooks, their pure controllers/helpers, `SaveState`, and the persistence controller and state types.
- **Tests:** Pure controller/state-machine and helper tests with zero DOM globals.

### Planned Future Packages (Phase 4+)

- Unstyled/slot-based workspace primitives and paragraph editing hooks, parameterised by `DocumentPersistenceAdapter`, with injected UI slots and no `@obiter/ui` dependency.

## 3. Contract Ownership

Before extraction, `packages/ooxml` imported 52 distinct symbols from `@obiter/contracts` (spanning the 16 files listed above). Three options were considered:

| Option                                            | Pros                                                                                                     | Cons                                                      | Decision   |
| ------------------------------------------------- | -------------------------------------------------------------------------------------------------------- | --------------------------------------------------------- | ---------- |
| Keep importing `@obiter/contracts`                | Zero moves in `obiter`                                                                                   | Breaks standalone build/OSS release; circular dependency  | Rejected   |
| Inline types directly inside `@scribo/ooxml`      | Single package in Phase 1                                                                                | Duplication with `obiter`/backend Zod schemas; drift risk | Rejected   |
| Extract minimal `@scribo/contracts` inside Scribo | Clean standalone MIT package; single source of truth for model/edit/lineage schemas; `obiter` re-exports | Adds one tiny workspace package                           | **Chosen** |

### How `obiter` and `backend` consume Scribo contracts

Once `obiter` adopts Scribo (via pinned workspace package or submodule with a CI sync check):

1. `@obiter/contracts` depends on `@scribo/contracts` and re-exports the document contract modules verbatim so existing imports across `apps/*`, `packages/*`, and `backend` continue to work without a flag day.
2. Product-only contract modules (`matter*.ts`, `agent*.ts`, `verification.ts`, `playbooks.ts`, `tabular-review.ts`, `document-collaboration.ts`, `document-compare.ts`, `document-name*.ts`, auth, audit, entitlements) remain owned by `@obiter/contracts`.
3. Any future breaking change to `@scribo/contracts` follows semantic versioning and is accompanied by a compatibility note in release notes.

## 4. What Stays in `obiter`

The following surfaces and modules are explicitly **out of scope** for Scribo and stay in the host product repository:

- **Identity & access:** authentication, sessions, current-user hooks (`useCurrentUser`), entitlements, ethical walls.
- **Product domain:** matters, folders, playbooks, tabular review, inbox, saved sources, case law, legislation, authority map.
- **Routing & app shell:** `apps/web`, `apps/desktop` shell/IPC, `apps/word-addin`.
- **Network & persistence:** `document-workspace-api.ts`, `document-workspace-queries.ts`, `document-workspace-mutations.ts`, `document-workspace-downloads.ts`, `@tanstack/react-query` hooks, database schemas, blob storage, comments DB, version storage, audit log emission.
- **Product panels & AI:** Verify findings panel, Redact panel/Litura integration, agent chat/review panels.
- **Design system:** `@obiter/ui` components, icons, tokens, and fonts.
- **Optional third-party embedded editor:** `@docx-editor.dev/react` (`embedded-word-workspace.tsx`) and ProseMirror dependencies remain outside Scribo.

## 5. Persistence and History Adapter Seam

Scribo operates on immutable document snapshots, typed edit operations, and lineage records. It never calls HTTP APIs, reads auth tokens, or writes directly to a database.

The planned Phase 2 seam for the editor workspace is a narrow adapter interface provided by the host application:

```ts
export interface DocumentVersionMeta {
  readonly versionId: string
  readonly parentVersionId: string | null
  readonly contentHash: string
  readonly authorId: string
  readonly authorName: string
  readonly createdAt: string
  readonly reason: string | null
}

export interface DocumentPersistenceAdapter {
  loadVersion(
    documentId: string,
    versionId?: string,
  ): Promise<{
    meta: DocumentVersionMeta
    bytes: Uint8Array
  }>
  saveVersion(input: {
    documentId: string
    baseVersionId: string
    bytes: Uint8Array
    reason: string | null
    lineage?: unknown
  }): Promise<DocumentVersionMeta>
  listVersions(documentId: string): Promise<readonly DocumentVersionMeta[]>
  restoreVersion(input: {
    documentId: string
    targetVersionId: string
    reason: string | null
  }): Promise<DocumentVersionMeta>
}
```

- **Linear append-only history:** Restore creates a new head version referencing `targetVersionId`; prior versions are never mutated or deleted.
- **Host implementation (`obiter`):** Wraps the existing API query/mutation/download modules against the backend service.
- **Standalone / test implementation:** In-memory adapter backed by `Uint8Array` snapshots, enabling deterministic round-trip, undo/redo, and save-flight tests without a backend.

## 6. Phase 2 Inventory — React Editor Seam (Deferred)

At baseline commit `166aaa90`, the host editor layer consists of:

- **`packages/app-shell/src/components/document-workspace/`** — 240 files (143 non-test, 97 test)
  - 96 non-test files import `react`
  - 54 import `@obiter/ui`
  - 57 import `@obiter/contracts`
  - 3 import `@obiter/ooxml` (`table-structure-surface.tsx`, `use-insert-ribbon.tsx`, `ribbon-types.ts`)
  - 19 touch the API boundary (`./api`, `../../api`, `document-workspace-*`)
  - 3 use `useCurrentUser` (`docx-workspace.tsx`, `use-presence-names.ts`, `embedded-word-workspace.tsx`)
  - 19 are pure local-only modules (caret lineage, save state, selection notices, ruler/toolbar helpers, reviewer identity, tracked marks)
- **`packages/app-shell/src/document-*.ts*`** — 200 files (115 non-test, 85 test)
  - 86 non-test files import `@obiter/contracts`, 19 import `@obiter/ooxml`
  - Only 5 touch the API boundary (`document-workspace-api.ts`, `queries`, `mutations`, `downloads`, `document-render.tsx`)
  - 2 import `@obiter/ui`, 0 import auth/matters
  - 24 are pure local-only helpers

Recommended extraction order for Phase 2:

1. Pure helpers: `document-draft-store.ts`, `document-draft-state.ts`, `document-history-grouping.ts`, `document-history-baseline.ts`, `document-baseline-lineage.ts`, `document-save-plan.ts`, `document-selection-notices.ts`.
2. Headless React hooks: `document-editor-history.ts` and selection/edit state hooks parameterized by `DocumentPersistenceAdapter`.
3. Unstyled/slot-based workspace primitives (`model-view.tsx`, `model-paragraph-editor.tsx`) accepting host-supplied icons/buttons/toolbars.
4. Keep `workspace.tsx`, `docx-workspace.tsx` product chrome, API wiring, and `@obiter/ui` styling in `obiter`.

## 7. Conformance Corpus Scope

The standing legal `.docx` round-trip conformance corpus lives under `docs/conformance/` and `packages/ooxml/conformance/`. All fixtures are deterministically generated synthetic documents with fixed fictional identities and timestamps. See [`docs/conformance/word-acceptance-runbook.md`](conformance/word-acceptance-runbook.md) for the desktop Word verification procedure.

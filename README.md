# Scribo

**Scribo** is Obiter Research's open-source document editor: a model-driven
OOXML (`.docx`) editing and round-trip engine. The name is Latin **scribo — “I
write.”** Short, writing-native, and neutral across legal drafting, academic
work and general writing.

## Status

Scribo is under active MIT-licensed extraction as a standalone workspace from
Obiter's product codebase. This repository starts with fresh history so it can
be populated and prepared for open-source release under the [MIT licence](LICENSE)
without carrying product-repo history. The extraction boundary — what belongs
here and what does not — is described in
[docs/extraction-boundary.md](docs/extraction-boundary.md).

The first package is `@scribo/ooxml` in [`packages/ooxml`](packages/ooxml):
the OOXML document model, `.docx` package parsing and serialisation, and
round-trip editing primitives. It needs nothing from the editor.
`bun run pack:ooxml` builds it as a self-contained package in `release/`. It is
pre-1.0, so its exports may still change.

## Repository layout

- `packages/contracts` — `@scribo/contracts`, Zod schemas and wire types for
  document models, edits, lineage, comments, markings, tracked changes, and
  cursors (`zod` only).
- `packages/ooxml` — `@scribo/ooxml`, the headless OOXML document model,
  `.docx` round-trip engine, share-safe export, and synthetic legal conformance
  corpus.
- `packages/core` — `@scribo/core`, pure TypeScript client helpers (draft
  store, history grouping, baseline lineage, save plan, selection notices) and
  the `DocumentPersistenceAdapter` seam (`createInMemoryDocumentPersistenceAdapter`).
- `packages/react` — `@scribo/react`, minimal headless React hooks
  (`useWorkspaceDraftHistory`, `useDocumentPersistence`, `useLatestCallback`,
  `useLatestHandlers`, caret lineage remapping) and save-state helpers, with
  `react` as a peer dependency.
- `packages/playground` — a local app to try the editor in. Its History tab uses
  [Stet](https://github.com/ObiterDictum/stet), a separate project that keeps
  and compares the versions of a document.
- `docs/` — extraction boundary, normative OOXML specs, and conformance corpus
  / Word acceptance runbook.
- `scripts/test/vitest-compat.ts` — Bun test preload with a small `vi`
  compatibility shim.
- `scripts/check-private-paths.mjs` — public-safety check that rejects
  machine-local paths and private references in tracked files.
- `.github/workflows/ci.yml` — install, typecheck, lint, format check, test and
  build on push and pull requests.

## Quick start (library)

Once `@scribo/ooxml` is available, the intended usage is:

```ts
import { createBlankDocx, parseDocx, serialiseDocx } from '@scribo/ooxml'

const blank = await createBlankDocx()
const document = await parseDocx(blank)
const bytes = await serialiseDocx(document)
```

The package export is `@scribo/ooxml`. Exact signatures, options and limits are
being finalised with the extraction; see [`packages/ooxml`](packages/ooxml)
source and tests for the current API.

## Working on Scribo

Scribo uses [Bun](https://bun.sh). The pinned version is in
[`.bun-version`](.bun-version) (currently Bun 1.4.2) and declared in
`packageManager` in `package.json`.

```sh
bun install
bun run check   # typecheck + lint (including private-path check) + format check
bun run test
bun run build
```

| Command                | What it does                                                |
| ---------------------- | ----------------------------------------------------------- |
| `bun run build`        | Build every package that needs it, and pack `@scribo/ooxml` |
| `bun run typecheck`    | Run `typecheck` in every workspace package that defines it  |
| `bun run test`         | Run `test` in every workspace package that defines it       |
| `bun run lint`         | Run oxlint and the private-path/public-safety check         |
| `bun run format`       | Format the repository with Prettier                         |
| `bun run format:check` | Verify formatting without writing                           |
| `bun run check`        | Run `typecheck`, `lint` and `format:check`                  |

### Trying the editor

```sh
cd packages/playground
bun run start   # http://localhost:4173
```

In Chrome and Edge, documents open from and save to `.docx` files on your
computer. Other browsers can't write to files, so there you download a copy.

Every version of a document you open is also kept in `.stet` in your home folder.
That is the
[Stet library](https://github.com/ObiterDictum/stet/blob/main/docs/library.md),
which any app that uses Stet can share. Set `STET_LIBRARY` to keep it elsewhere. To
delete a document and its versions, remove it from the sidebar. Edits you haven't
saved are kept in the browser until you save them.

The library and those edits are not encrypted until you choose **Set up** at the top
of the side panel. Scribo then opens them with a key that your computer keeps for
you, or with a recovery code. On Linux that needs a desktop keyring and
`secret-tool`; without them it asks for the code each time it starts. `.docx` files
are never encrypted, and the browser still remembers their names.

In an encrypted library, each version you save is marked as confirmed. The mark means
that it has not changed since whoever saved it did so. It does not prove who they are,
as names are what people typed. It is not a signature on the document.

Choose **Send…** in the History tab to download a file for someone and record who it
went to. You can send one version as a Word file, or some or all of the history as a
`.stet` file, with a password if you want one. Who you sent it to, and your note, stay in
your library and are never put in the file. Scribo does put a random number in the Word
file, so that it knows the file when it comes back, even under another name.

Open a file that has come back as you would any other. If you sent it, Scribo shows what
changed since, including changes made without tracking. For a `.stet` file it also checks
the history against yours. If the number is gone but the text is close to something you
sent, Scribo asks first. Nothing is added to your history until you save it.

Once it is encrypted, Scribo can keep a backup on a USB stick, a network drive or in a
synced folder, and adds to it as you save. Deleted documents stay there for 30 days.
To get everything back on another computer, choose **Restore a backup** from the menu
for a new document and enter your recovery code. Don't put `.stet` itself in a synced
folder: two computers could overwrite each other's changes.

Documents an earlier Scribo kept in `.scribo` are copied to the library when it
starts. Those copies are not encrypted. Scribo offers to delete them once the library
is, or you can delete the folder yourself.

Scribo only answers requests made to this computer; list any other
host names it is served from in `SCRIBO_HOSTS`.

Use synthetic fixtures in tests and never commit real or private documents,
credentials, local paths, or private provenance references.

## Contributing and security

- [CONTRIBUTING.md](CONTRIBUTING.md) — local setup, testing, PR checklist and
  the DCO 1.1 `Signed-off-by` sign-off policy.
- [SECURITY.md](SECURITY.md) — how to report vulnerabilities privately, scope
  (OOXML parsing, ZIP bombs/limits, XML safety) and supported versions.
- [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) — third-party runtime and
  development dependency licenses.
- [NOTICE](NOTICE) — project notice.

## Licence

Scribo is licensed under the [MIT License](LICENSE).

Copyright (c) 2026 Obiter Research.

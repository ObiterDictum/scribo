# Word round-trip acceptance runbook

This runbook defines the deterministic desktop Microsoft Word acceptance
procedure for the synthetic legal `.docx` conformance corpus. Its purpose is to
prove that documents exported by Scribo open cleanly in Word, accept controlled
edits, and round-trip back into Scribo without silent corruption.

Use only the synthetic corpus fixtures described in
[README.md](README.md). Never use client documents, real legal text, client
names, private paths or provider metadata as test material.

## Prerequisites and test environment

- Desktop Microsoft Word (Windows or macOS) from a known build. Record the exact
  version from **File → Account → About Word** (or **Word → About Microsoft
  Word** on macOS).
- A local checkout of this repository at a recorded commit SHA.
- Bun installed as required by the repository.
- A clean temporary working folder outside the repository for exported test
  copies and evidence notes.
- The Word display and editing language recorded in the evidence record.
- No LibreOffice, Google Docs, Word Online or third-party converter substituted
  for desktop Word. If another product is checked, record it separately as
  supplementary evidence only.
- No macros, add-ins or custom templates enabled. Disable tracked-change
  author customization if needed; the acceptance run uses only the fixture's
  fixed fictional reviewers.
- The corpus suite passes locally before the Word run:

```sh
cd packages/ooxml
bun test --isolate --preload ../../scripts/test/vitest-compat.ts conformance/conformance.test.ts
bun scripts/check-private-paths.mjs
```

Record the fixture SHA-256 values from
`packages/ooxml/conformance/corpus-manifest.ts` before starting. If a fixture
hash differs, stop and treat the corpus as changed for that run.

## Generating fixture copies

For each profile under test, generate the deterministic `.docx` into a temporary
folder. From `packages/ooxml`:

```sh
bun -e "import { writeFile } from 'node:fs/promises'; import { buildConformanceCorpusFixture } from './conformance/corpus-builder.ts'; const id = 'numbered-clauses-defined-terms'; await writeFile('/tmp/scribo-conformance-' + id + '.docx', await buildConformanceCorpusFixture(id))"
```

Repeat for each profile id:

- `numbered-clauses-defined-terms`
- `mixed-styles-direct-formatting`
- `preexisting-tracked-changes`
- `comments-and-replies`
- `sections-notes-headers-footers`
- `tables-fields-bundle`

If Scribo's import/export surface is available in the build under test, also
import the generated fixture into Scribo and export a fresh working copy from
Scribo before working in Word. Use that exported copy for the procedure and
note the Scribo commit SHA. The generated fixture remains the deterministic
reference for the manifest SHA-256.

## Acceptance procedure

Perform these steps for each profile, using a separate working copy per profile.

1. **Baseline open in Word**
   - Copy the generated or Scribo-exported `.docx` to a fresh temporary file.
   - Open it in desktop Word.
   - Verify there is no "Word found unreadable content", "Word found a problem
     with some content", repair prompt, missing-document prompt or blocked-edit
     notice.
   - Verify the baseline renders: headings and body styles, numbered clauses,
     tables, headers/footers, footnotes/endnotes, comments, tracked changes and
     fields appear as described for the profile.
   - Leave the baseline copy unmodified as the reference.

2. **Untouched Word save and Scribo reopen**
   - On a second working copy, open in Word and immediately save with **Save As**
     to a new `.docx` file without editing.
   - Reopen the saved file in Scribo through its document import/open path.
   - Verify parse succeeds with no curated or unexpected error, the document
     model renders, and the profile-specific legal features remain present:
     numbered clauses, defined-term references, styles, direct formatting, tab
     stops, tracked changes with both fictional reviewers and fixed dates,
     comment ranges and threads/replies, sections with distinct headers and
     footers, footnotes and endnotes, merged table cells and repeated header
     row, hyperlinks, TOC/TOA-like fields, embedded image and opaque metadata.
   - Re-export or inspect the model to confirm no footnotes, endnotes, comments,
     tracked changes, sections, headers, footers, relationship targets or opaque
     parts were silently dropped.
   - Record any Word-normalized differences (for example rewritten identifiers,
     timestamps or theme formatting). Word save is an external producer, so
     acceptance is semantic preservation and explicit observation, not byte
     identity across Word's save. The Scribo-only untouched round trip remains
     byte-identical under `conformance.test.ts`.

3. **Controlled Word edits**
   - On a third working copy, open in Word and make these controlled edits using
     only synthetic fixture text:
     - **Text edit:** replace one synthetic sentence in the body with a clearly
       marked synthetic replacement (for example, append `(Word round-trip
check)` to a sentence containing `Northbridge Holdings Ltd` or
       `Alderney Partners LLP`). Do not use real legal text or client names.
     - **Tracked change:** ensure Track Changes is on (or toggle it on before the
       edit) and insert or delete a short synthetic phrase. Confirm the change
       is attributed to the current local user or leave it untracked only if the
       profile under test has no tracked-change feature; record which choice was
       used.
     - **Comment reply:** for the comments profile, reply to an existing comment
       thread. For other profiles, add and resolve a short synthetic comment only
       where the profile's acceptance row asks for comment behavior; otherwise
       leave comments absent or unchanged so the fixture stays minimal.
   - Save as a new `.docx` in Word.

4. **Reopen in Scribo and verify**
   - Import the saved Word file into Scribo.
   - Verify the edited text is present and no repair, refusal or parse error
     occurred.
   - Verify each controlled tracked change appears with its author and timestamp
     and can be accepted/rejected if that operation is supported; if unsupported,
     verify Scribo shows an explicit notice and preserved the original revision
     markup instead of silently dropping it.
   - Verify comment replies, thread links and resolved state round-trip where the
     profile covers comments. Verify existing pre-existing tracked changes and
     comment threads from the fixture were not lost.
   - Verify untouched structural features from the baseline are still present:
     numbering, bookmarks/cross-references, styles and direct formatting, tab
     stops, sections, headers/footers, page breaks, footnotes, endnotes, table
     merges/header row, hyperlinks, TOC/TOA fields, image and opaque parts.
   - If Scribo cannot represent or safely transform a Word-created construct,
     it must surface an explicit refusal or unsupported-operation notice. Silent
     removal or corruption of content is a failure.
   - Record the observed result and any explicit refusal/notice text in the
     evidence record. Use synthetic excerpts only.

## Pass/fail checklist

Mark every row for every profile. `PASS` requires all applicable cells to pass;
write `N/A` only where the profile does not cover the operation and explain it in
notes.

| Profile id                       | Opens in Word without repair | Baseline renders as specified | Untouched Word save reopens in Scribo | Controlled text edit round-trips | Tracked change preserved/visible | Comment reply/thread round-trips | Structural features preserved (numbering/styles/tables/notes/sections/fields/image/opaque) | Result |
| -------------------------------- | ---------------------------- | ----------------------------- | ------------------------------------- | -------------------------------- | -------------------------------- | -------------------------------- | ------------------------------------------------------------------------------------------ | ------ |
| `numbered-clauses-defined-terms` |                              |                               |                                       |                                  | N/A                              | N/A                              |                                                                                            |        |
| `mixed-styles-direct-formatting` |                              |                               |                                       |                                  | N/A                              | N/A                              |                                                                                            |        |
| `preexisting-tracked-changes`    |                              |                               |                                       |                                  |                                  | N/A                              |                                                                                            |        |
| `comments-and-replies`           |                              |                               |                                       |                                  | N/A                              |                                  |                                                                                            |        |
| `sections-notes-headers-footers` |                              |                               |                                       |                                  | N/A                              | N/A                              |                                                                                            |        |
| `tables-fields-bundle`           |                              |                               |                                       |                                  | N/A                              | N/A                              |                                                                                            |        |
| `long-bundle` (optional future)  |                              |                               |                                       |                                  |                                  |                                  |                                                                                            |        |

The optional `long-bundle` row is reserved for a future large synthetic
long-document profile; it is not part of the current six-profile manifest until
the manifest and test suite add it.

## Evidence recording template

Copy this template into the run evidence record. Do not attach real client
files, client names, real legal text or screenshots containing non-synthetic
content.

```text
Fixture id:
Fixture manifest SHA-256:
Corpus/test commit SHA:
Scribo commit SHA:
Word build (About Word, full version):
Operating system and version:
Word UI/editing language and region:
Tester and date:
Baseline copy filename (temp folder only):
Untouched save filename (temp folder only):
Controlled-edit save filename (temp folder only):

Result: PASS / FAIL
Checklist row values:
- Opens in Word without repair:
- Baseline renders as specified:
- Untouched Word save reopens in Scribo:
- Controlled text edit round-trips:
- Tracked change preserved/visible:
- Comment reply/thread round-trips:
- Structural features preserved:

Observed Word normalization (if any):
Explicit refusal or unsupported-operation notices (if any):
Failure detail and minimal reproduction notes (synthetic content only):
```

## Known refusal and unsupported-operation expectations

Word acceptance is not a promise that every Word-created construct is editable.
The contract is explicit notice or faithful preservation, never silent corruption.

- If a Word-saved package contains a construct Scribo does not support for
  editing, Scribo must preserve the original part or refuse the operation with a
  curated, explicit error/notice. It must not silently drop footnotes, endnotes,
  comments, tracked changes, sections, headers, footers, relationships, tables,
  fields, media or opaque parts.
- Share-safe export may intentionally refuse tracked changes, comments,
  themes, customXml or other unsupported content with an explicit refusal reason.
  A refusal is acceptable acceptance evidence only when the notice is explicit
  and the original document remains unchanged; silently stripping content is a
  failure.
- Unsupported revision decisions, field updates, content-control edits or
  comment operations must be refused or reported as read-only/unsupported while
  preserving the source markup. They must not rewrite or discard the underlying
  OOXML.
- Word repair dialogs, unreadable-content prompts, missing headers/footers or
  notes after a Word save, or lost tracked changes/comments after re-import are
  failures. Record the fixture id, manifest SHA-256, Word build, OS and exact
  observed dialog/notice text in the evidence record, then add a minimal
  synthetic fixture under `packages/ooxml/conformance/` that reproduces the
  defect.
- Only synthetic fixture material is permitted in evidence notes, error excerpts,
  screenshots and reports. If a dialog or path would disclose a machine-local
  path or non-synthetic identity, redact it to the generic product or fixture
  label before recording it.

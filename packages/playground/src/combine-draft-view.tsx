import { useState, type ReactNode } from 'react'

import type {
  CombineChoice,
  CombinedDraft,
  CombinedDraftItem,
} from '@scribo/tracker'

import { Redline, versionLabel } from './history-panel'

const capitalised = (text: string) =>
  text.charAt(0).toUpperCase() + text.slice(1)

type Choices = Readonly<Record<string, CombineChoice>>

const PLACES: Partial<Record<CombinedDraftItem['place'], string>> = {
  header: 'In a header',
  footer: 'In a footer',
  footnote: 'In a footnote',
  endnote: 'In an endnote',
}

/** The words are the same on both sides, so the question is just where. */
const onlyMoved = (item: CombinedDraftItem) =>
  item.kind === 'moved' &&
  item.choice === null &&
  item.currentText === item.draftText

/** What the marked-up words do not show. `draft` is what to call the draft. */
function notesOn(item: CombinedDraftItem, draft: string) {
  return [
    PLACES[item.place],
    item.kind === 'formatting' ? 'Formatting changed' : undefined,
    item.kind === 'moved' && !onlyMoved(item)
      ? item.bothChanged
        ? `Moved in the ${draft}`
        : 'Moved'
      : undefined,
    item.moved && item.kind !== 'moved'
      ? `Also moved in the ${draft}`
      : undefined,
    item.undoesMove
      ? `Moved in the current version. Choosing the ${draft} puts it back.`
      : undefined,
    item.losesComment
      ? `Choosing the ${draft} loses a comment added in the current version.`
      : undefined,
    item.formattingClash
      ? 'Both changed the formatting. The current version’s is kept.'
      : undefined,
  ].filter((note) => note !== undefined)
}

function Notes({
  item,
  draft,
}: {
  readonly item: CombinedDraftItem
  readonly draft: string
}) {
  return notesOn(item, draft).map((note) => (
    <span key={note} className="pg-diff-note">
      {note}
    </span>
  ))
}

function Section({
  title,
  hint,
  children,
}: {
  readonly title: string
  readonly hint?: string
  readonly children: ReactNode
}) {
  return (
    <div className="pg-section">
      <h4 className="pg-subhead">{title}</h4>
      {hint ? <p className="pg-footnote">{hint}</p> : null}
      <ul className="pg-diff-paragraphs">{children}</ul>
    </div>
  )
}

/** Changes neither side can win without being asked. */
function Question({
  item,
  chosen,
  currentLabel,
  draft,
  onChoose,
}: {
  readonly item: CombinedDraftItem
  readonly chosen: CombineChoice | undefined
  readonly currentLabel: string
  readonly draft: string
  readonly onChoose: (choice: CombineChoice) => void
}) {
  const moved = onlyMoved(item)
  return (
    <li className="pg-diff-paragraph">
      <fieldset className="pg-choice" aria-label="Which to keep">
        {moved ? <p className="pg-redline">{item.baseText}</p> : null}
        {(['current', 'draft'] as const).map((choice) => (
          <label key={choice} className="pg-choice-option">
            <input
              type="radio"
              name={item.id}
              checked={chosen === choice}
              onChange={() => onChoose(choice)}
            />
            <span>
              <span className="pg-choice-label">
                {moved ? 'Where it is in ' : ''}
                {choice === 'current'
                  ? currentLabel
                  : moved
                    ? `the ${draft}`
                    : capitalised(draft)}
              </span>
              {moved ? null : (
                <Redline
                  deltas={
                    choice === 'current' ? item.currentDeltas : item.draftDeltas
                  }
                />
              )}
            </span>
          </label>
        ))}
      </fieldset>
      <Notes item={item} draft={draft} />
    </li>
  )
}

function deltasFor(item: CombinedDraftItem, choice: CombineChoice) {
  if (choice === 'combined') return item.combinedDeltas ?? item.draftDeltas
  return choice === 'current' ? item.currentDeltas : item.draftDeltas
}

function DraftChange({
  item,
  chosen,
  draft,
  onChoose,
}: {
  readonly item: CombinedDraftItem
  readonly chosen: CombineChoice
  readonly draft: string
  readonly onChoose: (choice: CombineChoice) => void
}) {
  const included = chosen !== 'current'
  return (
    <li className="pg-diff-paragraph">
      <label className="pg-choice-option">
        <input
          type="checkbox"
          checked={included}
          aria-label="Include this change"
          onChange={() => onChoose(included ? 'current' : 'draft')}
        />
        <span className={included ? undefined : 'pg-choice-off'}>
          <Redline deltas={item.draftDeltas} />
          <Notes item={item} draft={draft} />
        </span>
      </label>
    </li>
  )
}

export function CombineDraftView({
  combined,
  name,
  draft,
  backLabel,
  versions,
  busy,
  hasUnsavedEdits,
  onSave,
  onClose,
}: {
  readonly combined: Omit<CombinedDraft, 'bytes'>
  /** What the draft is called. */
  readonly name: string
  /** What kind of draft it is, such as “returned draft”. */
  readonly draft: string
  readonly backLabel: string
  readonly versions: readonly { readonly versionId: string }[]
  readonly busy: boolean
  readonly hasUnsavedEdits: boolean
  readonly onSave: (choices: Choices) => void
  readonly onClose: () => void
}) {
  const [choices, setChoices] = useState<Choices>({})
  const { items } = combined
  const currentLabel = versionLabel(versions, combined.currentVersionId)
  const baseLabel = versionLabel(versions, combined.base.versionId)
  const questions = items.filter(({ choice }) => choice === null)
  const together = items.filter(
    ({ choice, bothChanged }) => choice !== null && bothChanged,
  )
  const fromDraft = items.filter(
    ({ choice, bothChanged }) => choice !== null && !bothChanged,
  )
  const left = questions.filter(({ id }) => choices[id] === undefined).length
  const choose = (id: string) => (choice: CombineChoice) =>
    setChoices((known) => ({ ...known, [id]: choice }))

  return (
    <>
      <div className="pg-returned-head">
        <button type="button" className="pg-text-btn" onClick={onClose}>
          {backLabel}
        </button>
        <h3 className="pg-returned-title">Combine with {currentLabel}</h3>
        <p className="pg-muted-line">
          Brings what changed in {name} since {baseLabel} into {currentLabel}.
        </p>
      </div>

      {questions.length > 0 ? (
        <Section
          title="You choose"
          hint="Both sides changed these in ways that can’t be combined."
        >
          {questions.map((item) => (
            <Question
              key={item.id}
              item={item}
              chosen={choices[item.id]}
              currentLabel={currentLabel}
              draft={draft}
              onChoose={choose(item.id)}
            />
          ))}
        </Section>
      ) : null}

      {together.length > 0 ? (
        <Section
          title="Changed on both sides"
          hint="Both changes fit together. Check that each still reads correctly."
        >
          {together.map((item) => {
            const chosen = choices[item.id] ?? item.choice ?? 'combined'
            return (
              <li key={item.id} className="pg-diff-paragraph">
                <Redline deltas={deltasFor(item, chosen)} />
                <Notes item={item} draft={draft} />
                <select
                  className="pg-compare-select pg-choice-select"
                  aria-label="Which changes to keep"
                  value={chosen}
                  onChange={(event) =>
                    choose(item.id)(event.target.value as CombineChoice)
                  }
                >
                  <option value="combined">Both changes</option>
                  <option value="current">Only {currentLabel}</option>
                  <option value="draft">Only the {draft}</option>
                </select>
              </li>
            )
          })}
        </Section>
      ) : null}

      {fromDraft.length > 0 ? (
        <Section title={`From the ${draft}`}>
          {fromDraft.map((item) => (
            <DraftChange
              key={item.id}
              item={item}
              draft={draft}
              chosen={choices[item.id] ?? item.choice ?? 'draft'}
              onChoose={choose(item.id)}
            />
          ))}
        </Section>
      ) : null}

      {items.length === 0 ? (
        <p className="pg-muted-line">
          This draft has no changes to the text that aren’t already in{' '}
          {currentLabel}.
        </p>
      ) : null}

      {items.length > 0 || combined.commentsAdded > 0 ? (
        <div className="pg-returned-save">
          <p className="pg-footnote">
            New comments come over too. Page setup and changes to the styles
            themselves don’t.
          </p>
          {hasUnsavedEdits ? (
            <p className="pg-muted-line">
              Save or undo your own edits before saving this.
            </p>
          ) : (
            <button
              type="button"
              className="pg-text-btn"
              disabled={busy || left > 0}
              onClick={() => onSave(choices)}
            >
              {left > 0
                ? `${String(left)} left to choose`
                : 'Save as new version'}
            </button>
          )}
        </div>
      ) : null}
    </>
  )
}

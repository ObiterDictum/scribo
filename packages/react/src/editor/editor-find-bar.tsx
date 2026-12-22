import { Button } from '../ui'
import { CaretDown, CaretUp, X } from '../ui/icons'
import { EditorIconButton, EditorTextButton } from './editor-controls'
import type { DocumentFindToolbar } from './ribbon-types'

/** Takes the keyboard, so a search is never typed into the document. */
export function focusFindField(field: HTMLInputElement | null) {
  field?.focus()
  field?.select()
}

export function EditorFindBar({
  find,
  onClose,
}: {
  find: DocumentFindToolbar
  onClose: () => void
}) {
  const canReplace = find.onReplaceAll !== undefined
  return (
    <div
      className="scribo-find-bar flex flex-wrap items-center gap-2 border-b border-line bg-surface px-3 py-1.5"
      role="search"
      aria-label={canReplace ? 'Find and replace' : 'Find'}
    >
      <input
        ref={focusFindField}
        id="document-find"
        type="text"
        onKeyDown={(event) => {
          if (event.key !== 'Enter' || event.nativeEvent.isComposing) return
          event.preventDefault()
          if (event.shiftKey) find.onPrevious()
          else find.onNext()
        }}
        value={find.query}
        onChange={(event) => find.onQuery(event.target.value)}
        placeholder="Find"
        aria-label="Find in document"
        className="h-7 w-40 rounded-sm bg-fill px-2 text-caption text-ink placeholder:text-subtle focus:outline-2 focus:outline-offset-1 focus:outline-ring pointer-coarse:h-11"
      />
      <span
        role="status"
        className="min-w-12 text-center text-caption text-muted tabular-nums"
      >
        {find.matchLabel}
      </span>
      <EditorIconButton
        label="Previous match"
        onClick={find.onPrevious}
        icon={<CaretUp size={14} aria-hidden />}
      />
      <EditorIconButton
        label="Next match"
        onClick={find.onNext}
        icon={<CaretDown size={14} aria-hidden />}
      />
      <EditorTextButton
        label="Match case"
        pressed={find.options.matchCase}
        onClick={() => find.onToggleOption('matchCase')}
      />
      <EditorTextButton
        label="Whole word"
        pressed={find.options.wholeWord}
        onClick={() => find.onToggleOption('wholeWord')}
      />
      {canReplace ? (
        <>
          <span className="mx-1 h-5 w-px bg-line" aria-hidden />
          <input
            type="text"
            value={find.replace}
            onChange={(event) => find.onReplace?.(event.target.value)}
            onKeyDown={(event) => {
              if (event.key !== 'Enter' || event.nativeEvent.isComposing) return
              event.preventDefault()
              if (find.canReplace) find.onReplaceOne?.()
            }}
            placeholder="Replace with"
            aria-label="Replace in document"
            className="h-7 w-40 rounded-sm bg-fill px-2 text-caption text-ink placeholder:text-subtle focus:outline-2 focus:outline-offset-1 focus:outline-ring pointer-coarse:h-11"
          />
          <EditorTextButton
            label="Replace"
            disabled={!find.canReplace}
            onClick={find.onReplaceOne}
          />
          <EditorTextButton
            label="Replace all"
            disabled={!find.canReplace}
            onClick={find.onReplaceAll}
          />
        </>
      ) : null}
      <div className="ms-auto">
        <Button
          variant="ghost"
          size="sm"
          className="size-7 px-0 pointer-coarse:size-11"
          aria-label="Close find"
          onClick={onClose}
          iconStart={<X size={14} aria-hidden />}
        />
      </div>
    </div>
  )
}

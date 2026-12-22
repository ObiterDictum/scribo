import { useRef, useState, type FormEvent } from 'react'
import {
  DOCUMENT_EDIT_TABLE_MAX_COLUMNS,
  DOCUMENT_EDIT_TABLE_MAX_ROWS,
  documentEditHyperlinkTargetSchema,
} from '@scribo/contracts'

import {
  Button,
  Dialog,
  DialogCloseButton,
  DialogContent,
  DialogFooter,
  DialogTitle,
  Input,
} from '../ui'

export function TableDialog({
  onInsert,
  onClose,
}: {
  onInsert: (rows: number, columns: number) => void
  onClose: () => void
}) {
  const [rows, setRows] = useState('3')
  const [columns, setColumns] = useState('3')
  const first = useRef<HTMLInputElement | null>(null)
  const rowsError = sizeError(rows, DOCUMENT_EDIT_TABLE_MAX_ROWS)
  const columnsError = sizeError(columns, DOCUMENT_EDIT_TABLE_MAX_COLUMNS)
  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (!rowsError && !columnsError) onInsert(Number(rows), Number(columns))
  }
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent size="sm" initialFocus={first}>
        <DialogTitle>Insert table</DialogTitle>
        <DialogCloseButton />
        <form onSubmit={submit} className="scribo-form">
          <div className="scribo-form-row">
            <Input
              label="Rows"
              type="number"
              inputMode="numeric"
              min={1}
              max={DOCUMENT_EDIT_TABLE_MAX_ROWS}
              value={rows}
              error={rowsError}
              ref={first}
              onChange={(event) => setRows(event.target.value)}
            />
            <Input
              label="Columns"
              type="number"
              inputMode="numeric"
              min={1}
              max={DOCUMENT_EDIT_TABLE_MAX_COLUMNS}
              value={columns}
              error={columnsError}
              onChange={(event) => setColumns(event.target.value)}
            />
          </div>
          <DialogFooter>
            <Button type="button" variant="secondary" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit">Insert table</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

function sizeError(value: string, most: number) {
  const size = Number(value)
  return Number.isInteger(size) && size >= 1 && size <= most
    ? undefined
    : `Enter a number from 1 to ${String(most)}.`
}

export function LinkDialog({
  selectedText,
  onInsert,
  onClose,
}: {
  selectedText: string
  onInsert: (target: string, text: string) => void
  onClose: () => void
}) {
  const [text, setText] = useState('')
  const [address, setAddress] = useState('')
  const [error, setError] = useState<string>()
  const first = useRef<HTMLInputElement | null>(null)
  const submit = (event: FormEvent) => {
    event.preventDefault()
    const target = linkTarget(address)
    if (!target) setError('Enter a web or email address.')
    else onInsert(target, text.trim() || address.trim())
  }
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent size="sm" initialFocus={first}>
        <DialogTitle>Link</DialogTitle>
        <DialogCloseButton />
        <form onSubmit={submit} className="scribo-form">
          {selectedText ? (
            <p className="scribo-form-note">
              “
              {selectedText.length > 80
                ? `${selectedText.slice(0, 80)}…`
                : selectedText}
              ” will become the link.
            </p>
          ) : (
            <Input
              label="Words to show"
              value={text}
              placeholder="Leave empty to show the address"
              ref={first}
              onChange={(event) => setText(event.target.value)}
            />
          )}
          <Input
            label="Address"
            value={address}
            placeholder="https://"
            error={error}
            ref={selectedText ? first : undefined}
            onChange={(event) => {
              setAddress(event.target.value)
              setError(undefined)
            }}
          />
          <DialogFooter>
            <Button type="button" variant="secondary" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit">Add link</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

/** People leave out `https://` and `mailto:`; a link needs them. */
export function linkTarget(address: string) {
  const typed = address.trim()
  if (!typed) return undefined
  const full = /^[a-z][a-z\d+.-]*:/iu.test(typed)
    ? typed
    : /^[^\s@/]+@[^\s@/]+$/u.test(typed)
      ? `mailto:${typed}`
      : /^[^\s/]+\.[^\s/]{2,}/u.test(typed)
        ? `https://${typed}`
        : ''
  const parsed = documentEditHyperlinkTargetSchema.safeParse(full)
  return parsed.success ? parsed.data : undefined
}

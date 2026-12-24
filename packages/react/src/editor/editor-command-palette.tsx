import { memo, useMemo, useRef, useState } from 'react'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  Input,
  KeyboardHint,
  cn,
} from '../ui'
import type { EditorCommand, EditorMenu } from './editor-commands'
import {
  ALL_COMMANDS_SHORTCUT,
  FORMATTING_PANEL_SHORTCUT,
  editorCommandList,
} from './editor-commands'
import { formatShortcut, isMacPlatform, shortcutLabels } from '@scribo/core'

type Hit = {
  menu: EditorMenu
  group: string
  command: EditorCommand
  label: string
}

type EditorCommandPaletteProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  menus: readonly EditorMenu[]
}

function EditorCommandPaletteInner({
  open,
  onOpenChange,
  menus,
}: EditorCommandPaletteProps) {
  const searchRef = useRef<HTMLInputElement>(null)
  const [query, setQuery] = useState('')
  const [highlighted, setHighlighted] = useState(0)
  const all = useMemo(
    () =>
      open
        ? editorCommandList(menus).map((hit) => ({
            ...hit,
            group: hit.group.label,
            label:
              hit.command.id === 'verify' ? 'Run Verify' : hit.command.label,
          }))
        : [],
    [open, menus],
  )
  const needle = query.trim().toLowerCase()
  const hits = needle
    ? all.filter(
        (hit) =>
          `${hit.menu.label} ${hit.command.label} ${hit.label}`
            .toLowerCase()
            .includes(needle) ||
          hit.group.toLowerCase().includes(needle) ||
          hit.menu.label.toLowerCase().includes(needle),
      )
    : all
  const current = Math.min(highlighted, Math.max(0, hits.length - 1))

  function close() {
    setQuery('')
    setHighlighted(0)
    onOpenChange(false)
  }

  function run(hit: Hit) {
    close()
    if (hit.command.disabled || hit.command.soon) return
    // Closing hands focus back to the page; a command may then move it.
    requestAnimationFrame(() => hit.command.run?.())
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => (next ? onOpenChange(true) : close())}
    >
      <DialogContent
        size="md"
        surface="palette"
        className="p-0"
        initialFocus={searchRef}
      >
        <div className="flex flex-col">
          <div className="border-b border-line p-4">
            <DialogTitle className="text-item text-ink">
              Editor commands
            </DialogTitle>
            <DialogDescription className="text-caption text-subtle">
              Every document command by name. Arrow keys choose, Enter runs.
            </DialogDescription>
            <Input
              ref={searchRef}
              aria-label="Search commands"
              placeholder="Search commands"
              value={query}
              className="mt-3"
              onChange={(event) => {
                setQuery(event.target.value)
                setHighlighted(0)
              }}
              onKeyDown={(event) => {
                if (event.key === 'ArrowDown') {
                  event.preventDefault()
                  setHighlighted((index) =>
                    Math.min(index + 1, hits.length - 1),
                  )
                  return
                }
                if (event.key === 'ArrowUp') {
                  event.preventDefault()
                  setHighlighted((index) => Math.max(index - 1, 0))
                  return
                }
                if (event.key !== 'Enter') return
                event.preventDefault()
                const hit = hits[current]
                if (hit) run(hit)
              }}
            />
          </div>
          {needle === '' ? <ShortcutHelp /> : null}
          <ul className="max-h-80 overflow-y-auto p-2" aria-label="Commands">
            {hits.length === 0 ? (
              <li className="px-3 py-2 text-caption text-muted">
                No command matches “{query.trim()}”.
              </li>
            ) : (
              hits.map((hit, index) => (
                <li key={`${hit.menu.id}-${hit.command.id}`}>
                  <button
                    type="button"
                    className={cn(
                      'flex w-full items-center gap-3 rounded-md px-3 py-2 text-left text-item text-muted',
                      index === current && 'bg-hover text-ink',
                      hit.command.disabled || hit.command.soon
                        ? 'opacity-45'
                        : null,
                    )}
                    aria-current={index === current ? 'true' : undefined}
                    aria-disabled={hit.command.disabled || undefined}
                    disabled={hit.command.disabled || Boolean(hit.command.soon)}
                    onMouseEnter={() => setHighlighted(index)}
                    onClick={() => run(hit)}
                  >
                    <span className="min-w-0 flex-1 truncate">{hit.label}</span>
                    <span className="shrink-0 text-caption text-subtle">
                      {hit.menu.label} · {hit.group}
                    </span>
                    {hit.command.shortcut ? (
                      <span className="shrink-0 font-mono text-caption text-subtle">
                        {formatShortcut(hit.command.shortcut)}
                      </span>
                    ) : null}
                  </button>
                </li>
              ))
            )}
          </ul>
        </div>
      </DialogContent>
    </Dialog>
  )
}

const SHORTCUTS: ReadonlyArray<{ keys: readonly string[]; action: string }> = [
  { keys: ['primary', 'S'], action: 'Save' },
  { keys: ['primary', 'Z'], action: 'Undo' },
  { keys: ['primary', 'shift', 'Z'], action: 'Redo' },
  { keys: ALL_COMMANDS_SHORTCUT, action: 'All commands' },
  { keys: ['primary', 'F'], action: 'Find' },
  { keys: ['primary', 'P'], action: 'Print' },
  { keys: ['primary', 'B'], action: 'Bold' },
  { keys: ['primary', 'I'], action: 'Italic' },
  { keys: ['primary', 'U'], action: 'Underline' },
  { keys: FORMATTING_PANEL_SHORTCUT, action: 'Font, paragraph and page' },
]

function ShortcutHelp() {
  const isMac = isMacPlatform()
  return (
    <dl
      className="flex flex-col gap-1 border-b border-line px-4 py-3"
      aria-label="Keyboard shortcuts"
    >
      {SHORTCUTS.map((shortcut) => (
        <div
          key={shortcut.action}
          className="flex items-center justify-between gap-3"
        >
          <dt className="flex items-center gap-1">
            {shortcutLabels(shortcut.keys, isMac).map((label, index) => (
              <KeyboardHint key={`${label}-${index}`}>{label}</KeyboardHint>
            ))}
          </dt>
          <dd className="text-caption text-muted">{shortcut.action}</dd>
        </div>
      ))}
    </dl>
  )
}

export const EditorCommandPalette = memo(
  EditorCommandPaletteInner,
  (prev, next) => prev.open === next.open && !prev.open,
)

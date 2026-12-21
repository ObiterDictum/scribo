import { useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { KeyboardHint } from '../ui'
import {
  AlignTop,
  ArrowClockwise,
  ArrowCounterClockwise,
  CaretDown,
  CaretUp,
  Command,
  FloppyDisk,
  SidebarSimple,
} from '../ui/icons'
import { formatShortcut, isMacPlatform, shortcutAttribute } from '@scribo/core'
import {
  EditorIconButton,
  EditorSelect,
  EditorTextButton,
} from './editor-controls'
import { refocusCaret } from './document-actions'
import type {
  EditorChromeProps,
  EditorCommand,
  EditorMenu,
  EditorMenuGroup,
  EditorMenuId,
} from './editor-commands'
import { ALL_COMMANDS_SHORTCUT, EDITING_HINT } from './editor-commands'
import type { ToolbarLayout } from './toolbar-layout'

const DEFAULT_TAB_ID: EditorMenuId = 'format'

type EditorRibbonProps = {
  menus: readonly EditorMenu[]
  props: EditorChromeProps
  onOpenPalette: () => void
  documentTitle?: string
  showDocumentTitle?: boolean
  versionLabel?: string
  showSidePanelToggle?: boolean
  formattingStrip?: ReactNode
  layout?: ToolbarLayout
  onLayout?: (layout: ToolbarLayout) => void
}

export function EditorRibbon({
  menus,
  props,
  onOpenPalette,
  documentTitle,
  showDocumentTitle = true,
  versionLabel,
  showSidePanelToggle = false,
  formattingStrip,
  layout = 'ribbon',
  onLayout,
}: EditorRibbonProps) {
  const [selectedId, setSelectedId] = useState<EditorMenuId>(
    menus.some((menu) => menu.id === DEFAULT_TAB_ID)
      ? DEFAULT_TAB_ID
      : (menus[0]?.id ?? DEFAULT_TAB_ID),
  )
  const [shownLayout, setShownLayout] = useState<ToolbarLayout>(
    layout === 'hidden' ? 'ribbon' : layout,
  )
  const tabRefs = useRef(new Map<EditorMenuId, HTMLButtonElement>())
  const active = menus.find((menu) => menu.id === selectedId) ?? menus[0]

  const selectTab = (id: EditorMenuId, keepTabFocus: boolean) => {
    setSelectedId(id)
    if (keepTabFocus) tabRefs.current.get(id)?.focus()
    else refocusCaret()
  }

  const changeLayout = (next: ToolbarLayout) => {
    if (next !== 'hidden') setShownLayout(next)
    onLayout?.(next)
  }

  const onTabKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!active) return
    const index = menus.findIndex((menu) => menu.id === active.id)
    const next = nextTabIndex(event.key, index, menus.length)
    if (next === undefined) return
    const target = menus[next]
    if (!target) return
    event.preventDefault()
    selectTab(target.id, true)
  }

  const tabList = (
    <div
      role="tablist"
      aria-label="Ribbon tabs"
      className="scribo-ribbon-tabs flex shrink-0 items-center gap-0.5"
      onKeyDown={onTabKeyDown}
    >
      {menus.map((menu) => {
        const selected = menu.id === active?.id
        return (
          <button
            key={menu.id}
            ref={(node) => {
              if (node) tabRefs.current.set(menu.id, node)
              else tabRefs.current.delete(menu.id)
            }}
            type="button"
            role="tab"
            id={tabId(menu.id)}
            aria-selected={selected}
            aria-controls={panelId(menu.id)}
            tabIndex={selected ? 0 : -1}
            className="scribo-ribbon-tab"
            onClick={(event) => selectTab(menu.id, event.detail === 0)}
          >
            {menu.label}
          </button>
        )
      })}
    </div>
  )

  const panel = active ? (
    <div
      role="tabpanel"
      id={panelId(active.id)}
      aria-labelledby={tabId(active.id)}
      className="scribo-ribbon-panel flex shrink-0 items-center gap-1"
    >
      {active.id === 'format' && formattingStrip
        ? formattingStrip
        : active.groups.map((group) => (
            <RibbonGroup key={group.label} group={group} />
          ))}
    </div>
  ) : null

  if (layout === 'hidden') {
    return (
      <div className="pointer-events-none absolute right-4 bottom-4 z-40">
        <div className="pointer-events-auto rounded-full border border-line bg-raised p-1 shadow-lg">
          <EditorIconButton
            label="Show toolbar"
            hint="Show toolbar"
            onClick={() => changeLayout(shownLayout)}
            icon={<CaretUp size={16} aria-hidden />}
          />
        </div>
      </div>
    )
  }

  if (layout === 'floating') {
    return (
      <div className="pointer-events-none absolute inset-x-0 bottom-4 z-40 flex justify-center px-4">
        <div
          data-floating-toolbar
          className="pointer-events-auto flex max-w-full min-w-0 items-center gap-1 rounded-full border border-line bg-raised px-2 py-1 shadow-lg"
        >
          {tabList}
          <ToolbarDivider />
          <div
            data-editor-toolbar
            role="toolbar"
            aria-label="Document toolbar"
            className="scribo-floating-panel flex min-w-0 items-center gap-1 overflow-x-auto"
          >
            {panel}
          </div>
          <ToolbarDivider />
          <AllCommands onOpenPalette={onOpenPalette} />
          <EditorIconButton
            label="Dock toolbar at top"
            hint="Dock toolbar at top"
            onClick={() => changeLayout('ribbon')}
            icon={<AlignTop size={16} aria-hidden />}
          />
          <EditorIconButton
            label="Hide toolbar"
            hint="Hide toolbar"
            onClick={() => changeLayout('hidden')}
            icon={<CaretDown size={16} aria-hidden />}
          />
        </div>
      </div>
    )
  }

  return (
    <div className="scribo-ribbon shrink-0">
      <div className="scribo-ribbon-tabs-row flex items-center gap-2 px-3">
        {tabList}
        <div className="scribo-ribbon-actions ms-auto flex shrink-0 items-center gap-1.5">
          <RibbonDocumentIdentity
            documentTitle={documentTitle}
            showDocumentTitle={showDocumentTitle}
            versionLabel={versionLabel}
          />
          <ToolbarDivider />
          <EditorIconButton
            label="Save"
            hint={`Save (${formatShortcut(['primary', 'S'])})`}
            disabled={!props.canSave}
            disabledReason={props.saveReason}
            onClick={props.onSave}
            icon={<FloppyDisk size={16} aria-hidden />}
          />
          <EditorIconButton
            label="Undo"
            hint={`Undo (${formatShortcut(['primary', 'Z'])})`}
            disabled={!props.canEdit || !props.canUndo}
            disabledReason={
              !props.canEdit
                ? EDITING_HINT
                : props.canUndo
                  ? undefined
                  : 'Nothing to undo'
            }
            onClick={props.onUndo}
            icon={<ArrowCounterClockwise size={16} aria-hidden />}
          />
          <EditorIconButton
            label="Redo"
            hint={`Redo (${formatShortcut(['primary', 'shift', 'Z'])})`}
            disabled={!props.canEdit || !props.canRedo}
            disabledReason={
              !props.canEdit
                ? EDITING_HINT
                : props.canRedo
                  ? undefined
                  : 'Nothing to redo'
            }
            onClick={props.onRedo}
            icon={<ArrowClockwise size={16} aria-hidden />}
          />
          {showSidePanelToggle ? (
            <EditorIconButton
              label={props.navOpen ? 'Hide panel' : 'Show panel'}
              hint={props.navOpen ? 'Hide side panel' : 'Show side panel'}
              pressed={props.navOpen}
              onClick={props.onToggleNavPane}
              icon={<SidebarSimple size={16} aria-hidden />}
            />
          ) : null}
          <AllCommands onOpenPalette={onOpenPalette} />
        </div>
      </div>
      <div
        data-editor-toolbar
        role="toolbar"
        aria-label="Document toolbar"
        className="scribo-ribbon-panel-row flex min-w-0 items-center gap-1 px-3"
      >
        {panel}
      </div>
    </div>
  )
}

export function RibbonDocumentIdentity({
  documentTitle,
  showDocumentTitle = true,
  versionLabel,
}: {
  documentTitle?: string
  showDocumentTitle?: boolean
  versionLabel?: string
}) {
  return (
    <>
      {showDocumentTitle ? (
        <span
          className="scribo-document-title truncate"
          title={documentTitle ?? 'Document'}
        >
          {documentTitle ?? 'Document'}
        </span>
      ) : null}
      {versionLabel ? (
        <span className="scribo-version-pill" title={`Version ${versionLabel}`}>
          {versionLabel}
        </span>
      ) : null}
    </>
  )
}

function AllCommands({ onOpenPalette }: { onOpenPalette: () => void }) {
  const isMac = isMacPlatform()
  const shortcut = formatShortcut(ALL_COMMANDS_SHORTCUT, isMac)
  return (
    <EditorIconButton
      label="All commands"
      hint={`All commands (${shortcut})`}
      keyshortcuts={shortcutAttribute(ALL_COMMANDS_SHORTCUT, isMac)}
      onClick={onOpenPalette}
      className="scribo-ctrl-k w-auto shrink-0 px-1.5"
      icon={
        isMac ? (
          <Command size={16} aria-hidden />
        ) : (
          <KeyboardHint aria-hidden>{shortcut}</KeyboardHint>
        )
      }
    />
  )
}

function nextTabIndex(key: string, index: number, count: number) {
  if (count === 0) return undefined
  if (key === 'ArrowRight') return (index + 1) % count
  if (key === 'ArrowLeft') return (index - 1 + count) % count
  if (key === 'Home') return 0
  if (key === 'End') return count - 1
  return undefined
}

function tabId(id: EditorMenuId) {
  return `ribbon-tab-${id}`
}

function panelId(id: EditorMenuId) {
  return `ribbon-panel-${id}`
}

function ToolbarDivider() {
  return (
    <div
      className="scribo-ribbon-divider mx-1 h-5 w-px shrink-0 self-center bg-line"
      aria-hidden
    />
  )
}

function RibbonGroup({ group }: { group: EditorMenuGroup }) {
  const commands = group.commands.filter(
    (command) => command.host === undefined && !command.hidden,
  )
  const selected = commands.filter((command) => command.checked !== undefined)
  const buttons = commands.filter((command) => command.checked === undefined)
  if (!group.select && buttons.length === 0) return null
  return (
    <div
      role="group"
      aria-label={group.label}
      title={group.label}
      className="scribo-ribbon-group flex shrink-0 items-center border-e border-line px-1.5 last:border-e-0"
    >
      <div className="flex items-center gap-1">
        {group.select ? (
          <EditorSelect
            label={group.select.label ?? group.label}
            className="w-30"
            value={selected.find((command) => command.checked)?.id ?? ''}
            options={selected.map((command) => ({
              value: command.id,
              label: command.label,
            }))}
            placeholder={group.select.placeholder}
            disabled={selected.every(isUnavailable)}
            disabledReason={
              selected.find((command) => command.disabled)?.disabledReason
            }
            onChange={(id) => {
              const command = selected.find((item) => item.id === id)
              if (command) runCommand(command)
            }}
          />
        ) : null}
        {buttons.map((command) => (
          <RibbonCommand key={command.id} command={command} />
        ))}
      </div>
    </div>
  )
}

function isUnavailable(command: EditorCommand) {
  return Boolean(command.disabled || command.soon)
}

function runCommand(command: EditorCommand) {
  if (isUnavailable(command)) return
  command.run?.()
}

function RibbonCommand({ command }: { command: EditorCommand }) {
  const hint = commandHint(command)
  const keyshortcuts = command.shortcut
    ? shortcutAttribute(command.shortcut)
    : undefined
  if (command.icon) {
    return (
      <EditorIconButton
        label={command.label}
        status={command.status}
        pressed={command.pressed}
        disabled={command.disabled}
        soon={command.soon}
        disabledReason={command.disabledReason}
        hint={hint}
        keyshortcuts={keyshortcuts}
        onClick={command.run}
        icon={command.icon}
      />
    )
  }
  return (
    <EditorTextButton
      label={command.label}
      status={command.status}
      pressed={command.pressed}
      disabled={command.disabled}
      soon={command.soon}
      disabledReason={command.disabledReason}
      hint={hint}
      keyshortcuts={keyshortcuts}
      onClick={command.run}
      className="max-w-none"
    />
  )
}

function commandHint(command: EditorCommand): string | undefined {
  const shortcut = command.shortcut
    ? formatShortcut(command.shortcut)
    : undefined
  const label = shortcut ? `${command.label} (${shortcut})` : command.label
  if (command.hint)
    return shortcut ? `${command.hint} (${shortcut})` : command.hint
  return shortcut ? label : undefined
}

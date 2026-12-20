import { useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { KeyboardHint, cn } from '../ui'
import {
  AlignBottom,
  AlignTop,
  ArrowClockwise,
  ArrowCounterClockwise,
  Browser,
  CaretDown,
  CaretUp,
  Command,
  DownloadSimple,
  FileDoc,
  FloppyDisk,
  MagnifyingGlass,
  MagnifyingGlassMinus,
  MagnifyingGlassPlus,
  Printer,
  Ruler,
  TextAa,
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
  onOpenFormatting?: () => void
  onOpenFind?: () => void
  quickExtras?: ReactNode
  formattingStrip?: ReactNode
  layout?: ToolbarLayout
  onLayout?: (layout: ToolbarLayout) => void
}

function tabClassName(selected: boolean) {
  return cn(
    'scribo-ribbon-tab inline-flex h-7 items-center rounded-sm px-2.5 text-caption whitespace-nowrap transition-colors duration-150',
    'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring',
    selected ? 'bg-fill text-ink' : 'text-muted hover:bg-hover hover:text-ink',
    'data-[popup-open]:bg-fill data-[popup-open]:text-ink',
  )
}

export function EditorRibbon({
  menus,
  props,
  onOpenPalette,
  onOpenFormatting,
  onOpenFind,
  quickExtras,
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
            className={tabClassName(selected)}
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
      className="scribo-ribbon-panel flex shrink-0 items-center"
    >
      {active.groups.map((group) => (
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
            className="flex min-w-0 items-center gap-1 overflow-x-auto"
          >
            <RibbonQuickAccess
              props={props}
              onOpenFormatting={onOpenFormatting}
              onOpenFind={onOpenFind}
            />
            <ToolbarDivider />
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
    <div className="scribo-ribbon shrink-0 border-b border-line bg-surface">
      <div className="scribo-ribbon-tabs-row flex items-center gap-2 px-3 pt-1">
        {tabList}
        <div className="ms-auto flex shrink-0 items-center gap-1">
          {quickExtras}
          {onLayout ? (
            <EditorIconButton
              label="Float toolbar"
              hint="Float the toolbar at the bottom of the page"
              onClick={() => changeLayout('floating')}
              icon={<AlignBottom size={16} aria-hidden />}
            />
          ) : null}
          <AllCommands onOpenPalette={onOpenPalette} />
        </div>
      </div>
      {formattingStrip ? (
        <div
          className="scribo-format-strip flex flex-wrap items-center gap-1 px-3 py-1"
          data-format-strip
          role="toolbar"
          aria-label="Home formatting"
        >
          {formattingStrip}
        </div>
      ) : null}
      <div
        data-editor-toolbar
        role="toolbar"
        aria-label="Document toolbar"
        className="flex min-w-0 items-center gap-1 overflow-x-auto px-3 py-1"
      >
        <RibbonQuickAccess
          props={props}
          onOpenFormatting={onOpenFormatting}
          onOpenFind={onOpenFind}
        />
        <ToolbarDivider />
        {panel}
      </div>
    </div>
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
      className="w-auto px-1.5"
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

function RibbonQuickAccess({
  props,
  onOpenFormatting,
  onOpenFind,
}: {
  props: EditorChromeProps
  onOpenFormatting?: () => void
  onOpenFind?: () => void
}) {
  const setZoom = (next: number) =>
    props.onZoom(Math.min(200, Math.max(50, next)))
  return (
    <div
      role="group"
      aria-label="Quick access"
      className="scribo-ribbon-quick flex shrink-0 items-center gap-1"
    >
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
      <ToolbarDivider />
      <EditorIconButton
        label="Download .docx"
        hint="Download .docx"
        disabled={!props.onDownload}
        disabledReason="Download is not available here."
        onClick={props.onDownload}
        icon={<DownloadSimple size={16} aria-hidden />}
      />
      <EditorIconButton
        label="Print"
        hint={`Print (${formatShortcut(['primary', 'P'])})`}
        onClick={props.onPrint}
        icon={<Printer size={16} aria-hidden />}
      />
      {onOpenFind ? (
        <EditorIconButton
          label="Find and replace"
          hint={`Find (${formatShortcut(['primary', 'F'])})`}
          onClick={onOpenFind}
          icon={<MagnifyingGlass size={16} aria-hidden />}
        />
      ) : null}
      {onOpenFormatting ? (
        <EditorIconButton
          label="Formatting panel"
          hint="Font, paragraph and page"
          onClick={onOpenFormatting}
          icon={<TextAa size={16} aria-hidden />}
        />
      ) : null}
      <EditorIconButton
        label="Toggle ruler"
        pressed={props.rulerOn}
        hint="Toggle ruler"
        onClick={props.onToggleRuler}
        icon={<Ruler size={16} aria-hidden />}
      />
      <EditorIconButton
        label={props.view === 'print' ? 'Web layout' : 'Print layout'}
        hint={
          props.view === 'print'
            ? 'Switch to web layout'
            : 'Switch to print layout'
        }
        pressed={props.view === 'web'}
        onClick={() => props.onView(props.view === 'print' ? 'web' : 'print')}
        icon={
          props.view === 'print' ? (
            <Browser size={16} aria-hidden />
          ) : (
            <FileDoc size={16} aria-hidden />
          )
        }
      />
      <ToolbarDivider />
      <EditorIconButton
        label="Zoom out"
        hint="Zoom out"
        disabled={props.zoom <= 50}
        onClick={() => setZoom(props.zoom - 10)}
        icon={<MagnifyingGlassMinus size={16} aria-hidden />}
      />
      <span className="scribo-zoom-label tabular-nums">{props.zoom}%</span>
      <EditorIconButton
        label="Zoom in"
        hint="Zoom in"
        disabled={props.zoom >= 200}
        onClick={() => setZoom(props.zoom + 10)}
        icon={<MagnifyingGlassPlus size={16} aria-hidden />}
      />
    </div>
  )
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

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from 'react'
import {
  Button,
  KeyboardHint,
  Popover,
  PopoverPopup,
  PopoverPortal,
  PopoverPositioner,
  PopoverTrigger,
} from '../ui'
import {
  AlignTop,
  ArrowClockwise,
  ArrowCounterClockwise,
  CaretDown,
  CaretUp,
  Command,
  DotsThree,
  FloppyDisk,
  ListDashes,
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
export const RIBBON_NARROW_MAX_WIDTH = 700

function ribbonControlKey(element: Element): string | null {
  if (element.id) return `id:${element.id}`
  const label = element.getAttribute('aria-label')
  if (label) return `label:${label}`
  const text = element.textContent?.trim()
  return text ? `text:${element.tagName}:${text}` : null
}

function restoreRibbonFocus(root: HTMLElement, key: string) {
  const controls = root.querySelectorAll<HTMLElement>(
    'button, select, input, textarea, a[href], [tabindex]',
  )
  for (const control of controls) {
    if (control.hasAttribute('disabled')) continue
    if (ribbonControlKey(control) !== key) continue
    control.focus({ preventScroll: true })
    if (document.activeElement === control) return
  }
}

function useNarrowRibbon(
  ref: RefObject<HTMLDivElement | null>,
  active: boolean,
) {
  const [narrow, setNarrow] = useState(false)
  const narrowRef = useRef(false)
  const pendingFocusRef = useRef<string | null>(null)
  useLayoutEffect(() => {
    if (!active) return undefined
    const node = ref.current
    if (!node) return undefined
    const measure = (width = node.getBoundingClientRect().width) => {
      if (!(width > 0)) return
      const next = width <= RIBBON_NARROW_MAX_WIDTH
      if (narrowRef.current === next) return
      const focused = document.activeElement
      pendingFocusRef.current =
        focused && focused !== node && node.contains(focused)
          ? ribbonControlKey(focused)
          : null
      narrowRef.current = next
      setNarrow(next)
    }
    measure()
    if (typeof ResizeObserver === 'undefined') {
      if (typeof window === 'undefined') return undefined
      const onResize = () => measure()
      window.addEventListener('resize', onResize)
      return () => window.removeEventListener('resize', onResize)
    }
    const observer = new ResizeObserver((entries) => {
      const width = entries[0]?.contentRect.width
      measure(width ?? node.getBoundingClientRect().width)
    })
    observer.observe(node)
    return () => observer.disconnect()
  }, [active, ref])
  useLayoutEffect(() => {
    const key = pendingFocusRef.current
    if (!key) return
    pendingFocusRef.current = null
    const node = ref.current
    if (!node) return
    restoreRibbonFocus(node, key)
  }, [narrow, ref])
  return narrow
}

type EditorRibbonProps = {
  menus: readonly EditorMenu[]
  props: EditorChromeProps
  onOpenPalette: () => void
  documentTitle?: string
  showDocumentTitle?: boolean
  versionLabel?: string
  showSidePanelToggle?: boolean
  formattingStrip?: readonly ReactNode[]
  reviewTools?: readonly ReactNode[]
  defaultTab?: EditorMenuId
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
  reviewTools,
  defaultTab,
  layout = 'ribbon',
  onLayout,
}: EditorRibbonProps) {
  const [selectedId, setSelectedId] = useState<EditorMenuId>(() => {
    if (defaultTab && menus.some((menu) => menu.id === defaultTab))
      return defaultTab
    return menus.some((menu) => menu.id === DEFAULT_TAB_ID)
      ? DEFAULT_TAB_ID
      : (menus[0]?.id ?? DEFAULT_TAB_ID)
  })
  const [shownLayout, setShownLayout] = useState<ToolbarLayout>(
    layout === 'hidden' ? 'ribbon' : layout,
  )
  const ribbonRef = useRef<HTMLDivElement>(null)
  const narrow = useNarrowRibbon(ribbonRef, layout === 'ribbon')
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

  const panelItems: readonly ReactNode[] = !active
    ? []
    : active.id === 'format' && formattingStrip
      ? formattingStrip
      : active.groups
          .filter(ribbonGroupHasContent)
          .map((group) => <RibbonGroup key={group.label} group={group} />)
  const hostReview = active?.id === 'review' ? reviewTools : undefined
  const reviewPanel = hostReview ? (
    <div
      role="tabpanel"
      id={panelId(active.id)}
      aria-labelledby={tabId(active.id)}
      className="scribo-ribbon-panel flex min-w-0 flex-1 items-center gap-1 overflow-x-auto"
    >
      {hostReview.map((item, index) => (
        <div key={String(index)} className="flex shrink-0 items-center">
          {item}
        </div>
      ))}
    </div>
  ) : null

  if (layout === 'hidden') {
    return (
      <div className="scribo-floating-chrome pointer-events-none absolute right-4 z-40">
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
      <div className="scribo-floating-chrome pointer-events-none absolute inset-x-0 z-40 flex justify-center px-4">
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
            {active
              ? (reviewPanel ?? (
                  <RibbonPanel
                    id={panelId(active.id)}
                    labelledBy={tabId(active.id)}
                    items={panelItems}
                    collapse={false}
                  />
                ))
              : null}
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

  const actions = (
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
  )

  const panelRow = (
    <div
      data-editor-toolbar
      role="toolbar"
      aria-label="Document toolbar"
      className="scribo-ribbon-panel-row flex min-w-0 items-center gap-1 px-3"
    >
      {active
        ? (reviewPanel ?? (
            <RibbonPanel
              id={panelId(active.id)}
              labelledBy={tabId(active.id)}
              items={panelItems}
              collapse
            />
          ))
        : null}
    </div>
  )

  return (
    <div
      ref={ribbonRef}
      className="scribo-ribbon shrink-0"
      data-ribbon-narrow={narrow ? 'true' : undefined}
    >
      {narrow ? (
        <>
          {actions}
          {tabList}
        </>
      ) : (
        <div className="scribo-ribbon-tabs-row flex items-center gap-2 px-3">
          {tabList}
          {actions}
        </div>
      )}
      {panelRow}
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

const MORE_BUTTON_WIDTH = 28

export function ribbonOverflowCount(
  itemWidths: readonly number[],
  availableWidth: number,
  gap: number,
  moreWidth: number,
) {
  const count = itemWidths.length
  if (count === 0) return 0
  if (!(availableWidth > 0)) return count
  if (itemWidths.some((width) => !(width > 0))) return count
  const total =
    itemWidths.reduce((sum, width) => sum + width, 0) +
    gap * Math.max(0, count - 1)
  if (total <= availableWidth + 0.5) return count
  for (let visible = count - 1; visible >= 0; visible -= 1) {
    const visibleWidth =
      itemWidths.slice(0, visible).reduce((sum, width) => sum + width, 0) +
      gap * visible +
      moreWidth
    if (visibleWidth <= availableWidth + 0.5) return visible
  }
  return 0
}

function RibbonPanel({
  id,
  labelledBy,
  items,
  collapse,
}: {
  id: string
  labelledBy: string
  items: readonly ReactNode[]
  collapse: boolean
}) {
  if (!collapse) {
    return (
      <div
        role="tabpanel"
        id={id}
        aria-labelledby={labelledBy}
        className="scribo-ribbon-panel flex shrink-0 items-center gap-1"
      >
        {items}
      </div>
    )
  }
  return (
    <CollapsibleRibbonPanel id={id} labelledBy={labelledBy} items={items} />
  )
}

function CollapsibleRibbonPanel({
  id,
  labelledBy,
  items,
}: {
  id: string
  labelledBy: string
  items: readonly ReactNode[]
}) {
  const panelRef = useRef<HTMLDivElement>(null)
  const [visibleCount, setVisibleCount] = useState(items.length)
  const [showAll, setShowAll] = useState(true)
  const [measureTick, setMeasureTick] = useState(0)
  const resetKey = `${id}:${String(items.length)}`
  const requestMeasure = useCallback(() => {
    setShowAll(true)
    setMeasureTick((tick) => tick + 1)
  }, [])

  useEffect(() => {
    setVisibleCount(items.length)
    requestMeasure()
  }, [resetKey, items.length, requestMeasure])

  useLayoutEffect(() => {
    if (!showAll) return
    const node = panelRef.current
    if (!node) return
    const elements = [
      ...node.querySelectorAll<HTMLElement>('[data-ribbon-item]'),
    ]
    const widths = elements.map(
      (element) => element.getBoundingClientRect().width,
    )
    const gap = Number.parseFloat(getComputedStyle(node).columnGap) || 4
    const count = ribbonOverflowCount(
      widths,
      node.clientWidth,
      gap,
      MORE_BUTTON_WIDTH,
    )
    setVisibleCount(count)
    setShowAll(false)
  }, [showAll, measureTick])

  useEffect(() => {
    const node = panelRef.current
    if (!node || typeof ResizeObserver === 'undefined') return undefined
    const observer = new ResizeObserver(requestMeasure)
    observer.observe(node)
    return () => observer.disconnect()
  }, [requestMeasure])

  const visible = showAll ? items : items.slice(0, visibleCount)
  const hidden = showAll ? [] : items.slice(visibleCount)

  return (
    <div
      ref={panelRef}
      role="tabpanel"
      id={id}
      aria-labelledby={labelledBy}
      className="scribo-ribbon-panel flex min-w-0 flex-1 items-center gap-1"
    >
      {visible.map((item, index) => (
        <div
          key={`${id}-${String(index)}`}
          data-ribbon-item
          className="flex shrink-0 items-center"
        >
          {item}
        </div>
      ))}
      {hidden.length > 0 ? <RibbonOverflowMenu items={hidden} /> : null}
    </div>
  )
}

function RibbonOverflowMenu({ items }: { items: readonly ReactNode[] }) {
  return (
    <Popover>
      <PopoverTrigger
        render={
          <Button
            variant="ghost"
            size="sm"
            className="h-7 w-7 shrink-0 rounded-sm px-0 text-muted pointer-coarse:h-11 pointer-coarse:w-11"
            data-ribbon-more
            aria-label="More commands"
            title="More commands"
            onMouseDown={(event) => event.preventDefault()}
            iconStart={<DotsThree size={16} aria-hidden />}
          />
        }
      />
      <PopoverPortal>
        <PopoverPositioner side="bottom" align="end">
          <PopoverPopup
            aria-label="More commands"
            className="scribo-ribbon-overflow-popover"
          >
            <div className="scribo-ribbon-overflow">
              {items.map((item, index) => (
                <div
                  key={`overflow-${String(index)}`}
                  className="flex shrink-0 items-center"
                >
                  {item}
                </div>
              ))}
            </div>
          </PopoverPopup>
        </PopoverPositioner>
      </PopoverPortal>
    </Popover>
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
      className="scribo-all-commands shrink-0 px-1.5"
      icon={
        <>
          <span
            className={
              isMac ? 'inline-flex' : 'scribo-ctrl-k-icon items-center'
            }
          >
            {isMac ? (
              <Command size={16} aria-hidden />
            ) : (
              <ListDashes size={16} aria-hidden />
            )}
          </span>
          {isMac ? null : (
            <KeyboardHint className="scribo-ctrl-k" aria-hidden>
              {shortcut}
            </KeyboardHint>
          )}
        </>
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

function ribbonGroupHasContent(group: EditorMenuGroup) {
  const commands = group.commands.filter(
    (command) => command.host === undefined && !command.hidden,
  )
  return (
    Boolean(group.select) ||
    commands.some((command) => command.checked === undefined)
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
      className="scribo-ribbon-group flex shrink-0 items-center border-e border-line px-1.5"
    >
      <div className="flex items-center gap-1">
        {group.select ? (
          <EditorSelect
            label={group.select.label ?? group.label}
            className={group.select.wide ? 'w-44' : 'w-30'}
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

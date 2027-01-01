import {
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from 'react'
import {
  AlignTop,
  ArrowClockwise,
  ArrowCounterClockwise,
  CaretDown,
  CaretUp,
  FloppyDisk,
  SidebarSimple,
} from '../ui/icons'
import { formatShortcut, shortcutAttribute } from '@scribo/core'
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
import { EDITING_HINT } from './editor-commands'
import type { ToolbarLayout } from './toolbar-layout'

const DEFAULT_TAB_ID: EditorMenuId = 'format'
export const RIBBON_NARROW_MAX_WIDTH = 560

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
  documentTitle?: string
  showDocumentTitle?: boolean
  versionLabel?: string
  showSidePanelToggle?: boolean
  formattingStrip?: readonly ReactNode[]
  reviewTools?: readonly ReactNode[]
  defaultTab?: EditorMenuId
  unsaved?: boolean
  layout?: ToolbarLayout
  onLayout?: (layout: ToolbarLayout) => void
  /** Shows the one menu's groups on their own, with no tabs and no editing controls. */
  viewer?: boolean
}

export function EditorRibbon({
  menus,
  props,
  documentTitle,
  showDocumentTitle = true,
  versionLabel,
  showSidePanelToggle = false,
  formattingStrip,
  reviewTools,
  defaultTab,
  unsaved = false,
  layout = 'ribbon',
  onLayout,
  viewer = false,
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
      className="scribo-ribbon-tabs"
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
            {narrow && unsaved && menu.id === 'file' ? (
              <span className="scribo-ribbon-tab-unsaved">
                {menu.label}
                <span className="sr-only">, unsaved changes</span>
              </span>
            ) : (
              menu.label
            )}
          </button>
        )
      })}
    </div>
  )

  const quickAccess = viewer ? null : (
    <>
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
    </>
  )

  const panelItems: readonly ReactNode[] = !active
    ? []
    : active.id === 'format' && formattingStrip
      ? formattingStrip
      : [
          ...(narrow && active.id === 'file'
            ? [
                <div
                  key="quick-access"
                  role="group"
                  aria-label="Save and history"
                  className="scribo-ribbon-group flex shrink-0 items-center gap-1 border-e border-line px-1.5"
                >
                  {quickAccess}
                </div>,
              ]
            : []),
          ...active.groups
            .filter(ribbonGroupHasContent)
            .map((group) => <RibbonGroup key={group.label} group={group} />),
        ]
  const hostReview = active?.id === 'review' ? reviewTools : undefined
  const reviewPanel = hostReview ? (
    <div
      role="tabpanel"
      id={panelId(active.id)}
      aria-labelledby={tabId(active.id)}
      className="scribo-ribbon-panel scribo-ribbon-panel--host"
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
                  />
                ))
              : null}
          </div>
          <ToolbarDivider />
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

  const ribbonActions = viewer ? null : (
    <div className="scribo-ribbon-actions">
      <RibbonDocumentIdentity
        documentTitle={documentTitle}
        showDocumentTitle={showDocumentTitle}
        versionLabel={versionLabel}
      />
      <ToolbarDivider />
      {quickAccess}
      {showSidePanelToggle ? (
        <EditorIconButton
          label={props.navOpen ? 'Hide panel' : 'Show panel'}
          hint={props.navOpen ? 'Hide side panel' : 'Show side panel'}
          pressed={props.navOpen}
          onClick={props.onToggleNavPane}
          icon={<SidebarSimple size={16} aria-hidden />}
        />
      ) : null}
    </div>
  )

  if (viewer) {
    return (
      <div ref={ribbonRef} className="scribo-ribbon shrink-0">
        <div
          data-editor-toolbar
          role="toolbar"
          aria-label="Document toolbar"
          className="scribo-ribbon-panel-row"
        >
          {active
            ? active.groups
                .filter(ribbonGroupHasContent)
                .map((group) => <RibbonGroup key={group.label} group={group} />)
            : null}
        </div>
      </div>
    )
  }

  const panelRow = (
    <div
      data-editor-toolbar
      role="toolbar"
      aria-label="Document toolbar"
      className="scribo-ribbon-panel-row"
    >
      {active
        ? (reviewPanel ?? (
            <RibbonPanel
              id={panelId(active.id)}
              labelledBy={tabId(active.id)}
              items={panelItems}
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
          {ribbonActions}
          {tabList}
        </>
      ) : (
        <div className="scribo-ribbon-tabs-row">
          {tabList}
          {ribbonActions}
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

function RibbonPanel({
  id,
  labelledBy,
  items,
}: {
  id: string
  labelledBy: string
  items: readonly ReactNode[]
}) {
  return (
    <div
      role="tabpanel"
      id={id}
      aria-labelledby={labelledBy}
      className="scribo-ribbon-panel"
    >
      {items}
    </div>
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
  return <div className="scribo-ribbon-divider" aria-hidden />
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

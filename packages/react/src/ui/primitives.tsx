import {
  cloneElement,
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type CSSProperties,
  type HTMLAttributes,
  type InputHTMLAttributes,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEventHandler,
  type ReactElement,
  type ReactNode,
  type Ref,
  type RefObject,
} from 'react'
import { ArrowsInSimple, ArrowsOutSimple, CaretDown, X } from './icons'
import { cn } from './cn'

export type RenderProp =
  | ReactElement
  | ((
      props: Record<string, unknown>,
      state?: Record<string, unknown>,
    ) => ReactElement)

export type OpenChangeDetails = { reason: string }

export type OpenChangeHandler = (
  open: boolean,
  details: OpenChangeDetails,
) => void

function assignRef<T>(ref: Ref<T> | undefined, value: T | null) {
  if (typeof ref === 'function') {
    ref(value)
  } else if (ref && typeof ref === 'object') {
    const writable = ref as { current: T | null }
    writable.current = value
  }
}

function mergeRefs<T>(...refs: Array<Ref<T> | undefined>): Ref<T> {
  return (value: T | null) => {
    for (const ref of refs) assignRef(ref, value)
  }
}

function useMergedRef<T>(
  first: Ref<T> | undefined,
  second: Ref<T> | undefined,
): Ref<T> {
  const refs = useRef<Array<Ref<T> | undefined>>([first, second])
  refs.current = [first, second]
  return useCallback((value: T | null) => {
    for (const ref of refs.current) assignRef(ref, value)
  }, [])
}

function chain<Event>(
  ...handlers: Array<((event: Event) => void) | undefined>
): (event: Event) => void {
  return (event) => {
    for (const handler of handlers) handler?.(event)
  }
}

function mergeElement(
  element: ReactElement,
  ownProps: Record<string, unknown>,
): ReactElement {
  const combined: Record<string, unknown> = {
    ...(element.props as Record<string, unknown>),
  }
  for (const [key, value] of Object.entries(ownProps)) {
    if (value === undefined) continue
    const previous = combined[key]
    if (key === 'className') {
      combined[key] = cn(
        typeof previous === 'string' ? previous : undefined,
        typeof value === 'string' ? value : undefined,
      )
    } else if (key === 'style') {
      combined[key] = {
        ...(previous as CSSProperties | undefined),
        ...(value as CSSProperties),
      }
    } else if (
      key.startsWith('on') &&
      typeof previous === 'function' &&
      typeof value === 'function'
    ) {
      const previousHandler = previous as (...args: unknown[]) => void
      const ownHandler = value as (...args: unknown[]) => void
      combined[key] = (...args: unknown[]) => {
        ownHandler(...args)
        previousHandler(...args)
      }
    } else if (key === 'ref' && previous && value) {
      combined[key] = mergeRefs(previous as Ref<unknown>, value as Ref<unknown>)
    } else {
      combined[key] = value
    }
  }
  return cloneElement(element, combined)
}

function mergeRender(
  render: RenderProp | undefined,
  fallback: ReactElement,
  ownProps: Record<string, unknown>,
): ReactElement {
  if (typeof render === 'function') {
    return mergeElement(render({}, {}), ownProps)
  }
  return mergeElement(render ?? fallback, ownProps)
}

const useIsomorphicLayoutEffect =
  typeof window === 'undefined' ? useEffect : useLayoutEffect

function usePopoverTopLayer(ref: RefObject<HTMLElement | null>) {
  useIsomorphicLayoutEffect(() => {
    const node = ref.current
    if (!node || !node.isConnected || typeof node.showPopover !== 'function')
      return undefined
    if (!node.matches(':popover-open')) node.showPopover()
    return () => {
      if (node.matches(':popover-open')) node.hidePopover()
    }
  }, [ref])
}

type FloatingSide = 'top' | 'right' | 'bottom' | 'left'
type FloatingAlign = 'start' | 'center' | 'end'

function useFloatingPosition({
  anchor,
  open,
  side,
  align,
  sideOffset = 8,
  alignOffset = 0,
  panelRef,
}: {
  anchor: Element | null
  open: boolean
  side: FloatingSide
  align: FloatingAlign
  sideOffset?: number
  alignOffset?: number
  panelRef: { readonly current: HTMLElement | null }
}): { left: number; top: number } | null {
  const [position, setPosition] = useState<{
    left: number
    top: number
  } | null>(null)

  useIsomorphicLayoutEffect(() => {
    if (!open) {
      setPosition(null)
      return
    }
    const update = () => {
      if (!anchor || typeof window === 'undefined') {
        setPosition(null)
        return
      }
      const rect = anchor.getBoundingClientRect()
      const panelRect = panelRef.current?.getBoundingClientRect()
      const width = panelRect?.width ?? 0
      const height = panelRect?.height ?? 0
      const crossStart =
        align === 'end'
          ? { top: rect.bottom - height, left: rect.right - width }
          : align === 'center'
            ? {
                top: rect.top + (rect.height - height) / 2,
                left: rect.left + (rect.width - width) / 2,
              }
            : { top: rect.top, left: rect.left }
      let left = crossStart.left
      let top = crossStart.top
      if (side === 'top') {
        top = rect.top - height - sideOffset
        left += alignOffset
      } else if (side === 'right') {
        left = rect.right + sideOffset
        top += alignOffset
      } else if (side === 'left') {
        left = rect.left - width - sideOffset
        top += alignOffset
      } else {
        top = rect.bottom + sideOffset
        left += alignOffset
      }
      const margin = 8
      if (width > 0) {
        left = Math.min(
          Math.max(margin, left),
          Math.max(margin, window.innerWidth - width - margin),
        )
      }
      if (height > 0) {
        top = Math.min(
          Math.max(margin, top),
          Math.max(margin, window.innerHeight - height - margin),
        )
      }
      setPosition({ left: Math.round(left), top: Math.round(top) })
    }
    update()
    window.addEventListener('resize', update)
    window.addEventListener('scroll', update, true)
    return () => {
      window.removeEventListener('resize', update)
      window.removeEventListener('scroll', update, true)
    }
  }, [anchor, open, side, align, sideOffset, alignOffset, panelRef])

  return position
}

function useOpenState({
  open: controlledOpen,
  defaultOpen = false,
  onOpenChange,
}: {
  open?: boolean
  defaultOpen?: boolean
  onOpenChange?: OpenChangeHandler
}) {
  const [uncontrolledOpen, setUncontrolledOpen] = useState(defaultOpen)
  const open = controlledOpen ?? uncontrolledOpen
  const setOpen = useCallback(
    (
      next: boolean,
      details: OpenChangeDetails = { reason: 'programmatic' },
    ) => {
      if (controlledOpen === undefined) setUncontrolledOpen(next)
      onOpenChange?.(next, details)
    },
    [controlledOpen, onOpenChange],
  )
  return { open, setOpen }
}

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger'
export type ButtonSize = 'sm' | 'md' | 'lg'

export interface ButtonProps extends Omit<
  ButtonHTMLAttributes<HTMLButtonElement>,
  'children'
> {
  variant?: ButtonVariant
  size?: ButtonSize
  loading?: boolean
  iconStart?: ReactNode
  iconEnd?: ReactNode
  render?: RenderProp
  nativeButton?: boolean
  children?: ReactNode
  ref?: Ref<HTMLButtonElement>
  'data-testid'?: string
}

export function buttonClassName({
  variant = 'primary',
  size = 'md',
  loading = false,
  className,
}: {
  variant?: ButtonVariant
  size?: ButtonSize
  loading?: boolean
  className?: string
} = {}) {
  return cn(
    'scribo-btn',
    `scribo-btn--${variant}`,
    `scribo-btn--${size}`,
    loading && 'scribo-btn--loading',
    className,
  )
}

export function Button({
  variant = 'primary',
  size = 'md',
  loading = false,
  iconStart,
  iconEnd,
  className,
  disabled,
  render,
  nativeButton = true,
  children,
  ref,
  type = 'button',
  ...rest
}: ButtonProps) {
  const classes = buttonClassName({ variant, size, loading, className })
  const unavailable = !nativeButton && (disabled || loading) ? true : undefined
  const content = (
    <>
      {loading ? (
        <span className="scribo-spinner" aria-hidden="true" />
      ) : (
        iconStart
      )}
      {children}
      {iconEnd}
    </>
  )
  if (render) {
    const hasContent =
      loading ||
      iconStart !== undefined ||
      iconEnd !== undefined ||
      children !== undefined
    return mergeRender(render, <button />, {
      ...rest,
      type,
      className: classes,
      disabled: disabled || loading || undefined,
      'aria-busy': loading || undefined,
      'aria-disabled': unavailable,
      ref,
      children: hasContent ? content : undefined,
    })
  }
  return (
    <button
      ref={ref}
      type={type}
      className={classes}
      disabled={disabled || loading || undefined}
      aria-busy={loading || undefined}
      aria-disabled={unavailable}
      {...rest}
    >
      {content}
    </button>
  )
}

export type BadgeTone =
  'neutral' | 'brand' | 'info' | 'success' | 'warning' | 'danger'

export interface BadgeProps extends Omit<
  HTMLAttributes<HTMLSpanElement>,
  'children'
> {
  tone?: BadgeTone
  children: ReactNode
}

export function Badge({
  tone = 'neutral',
  className,
  children,
  ...props
}: BadgeProps) {
  return (
    <span data-tone={tone} className={cn('scribo-badge', className)} {...props}>
      {children}
    </span>
  )
}

export interface InputProps extends Omit<
  InputHTMLAttributes<HTMLInputElement>,
  'children'
> {
  label?: ReactNode
  helperText?: ReactNode
  error?: ReactNode
  invalid?: boolean
  trailing?: ReactNode
  ref?: Ref<HTMLInputElement>
}

export function Input({
  label,
  helperText,
  error,
  invalid,
  trailing,
  id,
  className,
  ref,
  ...props
}: InputProps) {
  const generatedId = useId()
  const inputId = id ?? generatedId
  const describedById = `${inputId}-describe`
  const showError = Boolean(invalid || error)
  const describedBy = showError || helperText ? describedById : undefined
  return (
    <div className="scribo-field" data-invalid={showError || undefined}>
      {label ? (
        <label htmlFor={inputId} className="scribo-field-label">
          {label}
        </label>
      ) : null}
      <div className="scribo-input-wrap">
        <input
          ref={ref}
          id={inputId}
          aria-invalid={showError || undefined}
          aria-describedby={describedBy}
          className={cn(
            'scribo-input',
            showError && 'scribo-input--invalid',
            className,
          )}
          {...props}
        />
        {trailing ? (
          <div className="scribo-input-trailing">{trailing}</div>
        ) : null}
      </div>
      {showError || helperText ? (
        <p
          id={describedById}
          className={cn(
            'scribo-field-help',
            showError && 'scribo-field-help--error',
          )}
        >
          {showError ? error : helperText}
        </p>
      ) : null}
    </div>
  )
}

export interface SelectOption {
  value: string
  label: string
}

export interface SelectProps {
  options: readonly SelectOption[]
  ariaLabel?: string
  value?: string
  defaultValue?: string
  onValueChange?: (value: string | null) => void
  placeholder?: string
  label?: ReactNode
  invalid?: boolean
  name?: string
  disabled?: boolean
  size?: 'default' | 'compact'
  className?: string
}

const SELECT_PLACEHOLDER = '__scribo_select_placeholder__'

export function Select({
  options,
  ariaLabel,
  value,
  defaultValue,
  onValueChange,
  placeholder = 'Select…',
  label,
  invalid,
  name,
  disabled,
  size = 'default',
  className,
}: SelectProps) {
  const selectId = useId()
  const compact = size === 'compact'
  const currentValue = value !== undefined ? value : defaultValue
  const hasMatch =
    currentValue !== undefined &&
    options.some((option) => option.value === currentValue)
  const selectValue =
    value !== undefined ? (hasMatch ? value : SELECT_PLACEHOLDER) : undefined
  const selectDefaultValue =
    value === undefined
      ? defaultValue !== undefined && hasMatch
        ? defaultValue
        : SELECT_PLACEHOLDER
      : undefined
  return (
    <div
      className={cn(
        'scribo-select-field',
        compact && 'scribo-select-field--compact',
        className,
      )}
    >
      {label ? (
        <label htmlFor={selectId} className="scribo-field-label">
          {label}
        </label>
      ) : null}
      <span className="scribo-select-wrap">
        <select
          id={selectId}
          name={name}
          disabled={disabled}
          aria-label={label ? undefined : (ariaLabel ?? placeholder)}
          aria-invalid={invalid || undefined}
          className={cn(
            'scribo-select',
            compact && 'scribo-select--compact',
            invalid && 'scribo-select--invalid',
          )}
          value={selectValue}
          defaultValue={selectDefaultValue}
          onChange={(event) => {
            const next = event.target.value
            if (next === SELECT_PLACEHOLDER) return
            onValueChange?.(next)
          }}
        >
          {!hasMatch ? (
            <option value={SELECT_PLACEHOLDER} disabled>
              {placeholder}
            </option>
          ) : null}
          {options.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
        <CaretDown
          size={compact ? 12 : 16}
          className="scribo-select-caret"
          aria-hidden={true}
        />
      </span>
    </div>
  )
}

export function KeyboardHint({
  className,
  ...props
}: HTMLAttributes<HTMLElement>) {
  return <kbd className={cn('scribo-kbd', className)} {...props} />
}

export interface EmptyStateProps {
  title: ReactNode
  body?: ReactNode
  icon?: ReactNode
  action?: ReactNode
  className?: string
}

export function EmptyState({
  title,
  body,
  icon,
  action,
  className,
}: EmptyStateProps) {
  return (
    <div className={cn('scribo-empty', className)}>
      {icon ? <div className="scribo-empty-icon">{icon}</div> : null}
      <div className="scribo-empty-copy">
        <h2 className="scribo-empty-title">{title}</h2>
        {body ? <p className="scribo-empty-body">{body}</p> : null}
      </div>
      {action ? <div className="scribo-empty-action">{action}</div> : null}
    </div>
  )
}

export const FORMER_MEMBER_MARKER = '(former member)'

export type PersonSummary = { name: string; formerMember?: boolean }

export function formerMemberName(name: string, formerMember?: boolean) {
  return formerMember ? `${name} ${FORMER_MEMBER_MARKER}` : name
}

export function PersonName({
  person,
  className,
}: {
  person: PersonSummary
  className?: string
}) {
  return (
    <span className={className}>
      {person.name}
      {person.formerMember ? (
        <span className="scribo-person-former"> {FORMER_MEMBER_MARKER}</span>
      ) : null}
    </span>
  )
}

export type PanelPosition = { x: number; y: number }

export interface PanelPopout {
  mode: 'docked' | 'floating'
  position: PanelPosition
  onToggle: () => void
  onMove: (position: PanelPosition) => void
  canFloat: boolean
  minTop?: number
}

export interface DockedPanelProps {
  title: ReactNode
  titleText?: string
  onClose: () => void
  action?: ReactNode
  footer?: ReactNode
  children: ReactNode
  className?: string
  popout?: PanelPopout
}

export function clampPanelPosition(
  position: PanelPosition,
  viewport: { width: number; height: number },
  panel: { width: number; height: number },
  minTop = 8,
): PanelPosition {
  const maxX = Math.max(8, viewport.width - panel.width - 8)
  const maxY = Math.max(minTop, viewport.height - panel.height - 8)
  return {
    x: Math.min(Math.max(8, Math.round(position.x)), maxX),
    y: Math.min(Math.max(minTop, Math.round(position.y)), maxY),
  }
}

export function DockedPanel({
  title,
  titleText,
  onClose,
  action,
  footer,
  children,
  className,
  popout,
}: DockedPanelProps) {
  const name = titleText ?? (typeof title === 'string' ? title : undefined)
  const panelRef = useRef<HTMLElement>(null)
  const drag = useRef<{
    pointerId: number
    startX: number
    startY: number
    origin: PanelPosition
  } | null>(null)
  const floating = popout?.mode === 'floating'

  const move = (next: PanelPosition) => {
    if (!popout) return
    const rect = panelRef.current?.getBoundingClientRect()
    popout.onMove(
      clampPanelPosition(
        next,
        { width: window.innerWidth, height: window.innerHeight },
        {
          width: rect?.width ?? 380,
          height: rect?.height ?? 480,
        },
        popout.minTop,
      ),
    )
  }

  const titleNode = <h2 className="scribo-panel-title">{title}</h2>

  return (
    <aside
      ref={panelRef}
      data-docked-panel
      data-panel-mode={floating ? 'floating' : 'docked'}
      aria-label={name}
      style={
        floating && popout
          ? { left: popout.position.x, top: popout.position.y }
          : undefined
      }
      className={cn(
        'scribo-panel',
        floating && 'scribo-panel--floating',
        className,
      )}
    >
      <div
        className={cn(
          'scribo-panel-header',
          floating && 'scribo-panel-header--floating',
        )}
        onPointerDown={
          floating
            ? (event) => {
                if ((event.target as HTMLElement).closest('button')) return
                if (!popout) return
                drag.current = {
                  pointerId: event.pointerId,
                  startX: event.clientX,
                  startY: event.clientY,
                  origin: popout.position,
                }
                event.currentTarget.setPointerCapture(event.pointerId)
              }
            : undefined
        }
        onPointerMove={
          floating
            ? (event) => {
                const state = drag.current
                if (!state || state.pointerId !== event.pointerId) return
                move({
                  x: state.origin.x + event.clientX - state.startX,
                  y: state.origin.y + event.clientY - state.startY,
                })
              }
            : undefined
        }
        onPointerUp={
          floating
            ? (event) => {
                if (drag.current?.pointerId !== event.pointerId) return
                drag.current = null
                event.currentTarget.releasePointerCapture(event.pointerId)
              }
            : undefined
        }
        onPointerCancel={
          floating
            ? () => {
                drag.current = null
              }
            : undefined
        }
      >
        {floating ? (
          <div
            tabIndex={0}
            role="group"
            aria-label={`Move ${name ?? 'panel'} panel: arrow keys move it, Shift moves further`}
            className="scribo-panel-title-wrap"
            onKeyDown={(event: ReactKeyboardEvent<HTMLDivElement>) => {
              const step = event.shiftKey ? 64 : 16
              const delta =
                event.key === 'ArrowLeft'
                  ? { x: -step, y: 0 }
                  : event.key === 'ArrowRight'
                    ? { x: step, y: 0 }
                    : event.key === 'ArrowUp'
                      ? { x: 0, y: -step }
                      : event.key === 'ArrowDown'
                        ? { x: 0, y: step }
                        : null
              if (!delta || !popout) return
              event.preventDefault()
              move({
                x: popout.position.x + delta.x,
                y: popout.position.y + delta.y,
              })
            }}
          >
            {titleNode}
          </div>
        ) : (
          <div className="scribo-panel-title-wrap">{titleNode}</div>
        )}
        <div className="scribo-panel-actions">
          {action}
          {popout?.canFloat ? (
            <Button
              variant="ghost"
              size="sm"
              className="scribo-panel-action-btn"
              aria-label={
                floating
                  ? `Dock ${name ?? 'panel'}`
                  : `Pop out ${name ?? 'panel'}`
              }
              aria-pressed={floating}
              onClick={popout.onToggle}
              iconStart={
                floating ? (
                  <ArrowsInSimple size={14} aria-hidden={true} />
                ) : (
                  <ArrowsOutSimple size={14} aria-hidden={true} />
                )
              }
            >
              {floating ? 'Dock' : 'Pop out'}
            </Button>
          ) : null}
          <Button
            variant="ghost"
            size="sm"
            className="scribo-panel-action-btn scribo-panel-close-btn"
            aria-label={name ? `Close ${name}` : 'Close panel'}
            onClick={onClose}
            iconStart={<X size={14} aria-hidden={true} />}
          />
        </div>
      </div>
      <div className="scribo-panel-body">{children}</div>
      {footer ? <div className="scribo-panel-footer">{footer}</div> : null}
    </aside>
  )
}

interface TooltipContextValue {
  open: boolean
  setOpen: (next: boolean) => void
  triggerRef: RefObject<HTMLElement | null>
  contentId: string
}

const TooltipContext = createContext<TooltipContextValue | null>(null)

function useTooltipContext() {
  const value = useContext(TooltipContext)
  if (!value) {
    throw new Error('Tooltip parts must be rendered inside <Tooltip>')
  }
  return value
}

export interface TooltipProps {
  children?: ReactNode
  open?: boolean
  defaultOpen?: boolean
  onOpenChange?: (open: boolean) => void
}

export function Tooltip({
  children,
  open: controlledOpen,
  defaultOpen = false,
  onOpenChange,
}: TooltipProps) {
  const [uncontrolledOpen, setUncontrolledOpen] = useState(defaultOpen)
  const open = controlledOpen ?? uncontrolledOpen
  const setOpen = useCallback(
    (next: boolean) => {
      if (controlledOpen === undefined) setUncontrolledOpen(next)
      onOpenChange?.(next)
    },
    [controlledOpen, onOpenChange],
  )
  const triggerRef = useRef<HTMLElement | null>(null)
  const id = useId()
  const contentId = `${id}-tooltip`
  return (
    <TooltipContext.Provider value={{ open, setOpen, triggerRef, contentId }}>
      {children}
    </TooltipContext.Provider>
  )
}

export interface TooltipTriggerProps extends Omit<
  ButtonHTMLAttributes<HTMLButtonElement>,
  'children'
> {
  render?: RenderProp
  children?: ReactNode
  ref?: Ref<HTMLElement>
}

export function TooltipTrigger({
  render,
  children,
  className,
  ref,
  ...rest
}: TooltipTriggerProps) {
  const { open, setOpen, triggerRef, contentId } = useTooltipContext()
  const mergedRef = useMergedRef<HTMLElement>(ref, triggerRef)
  const ownProps: Record<string, unknown> = {
    ...rest,
    ref: mergedRef,
    className,
    children,
    'aria-describedby': open ? contentId : rest['aria-describedby'],
    'data-popup-open': open || undefined,
    onPointerEnter: chain(rest.onPointerEnter, () => setOpen(true)),
    onPointerLeave: chain(rest.onPointerLeave, () => setOpen(false)),
    onFocus: chain(rest.onFocus, () => setOpen(true)),
    onBlur: chain(rest.onBlur, () => setOpen(false)),
    onKeyDown: chain(
      rest.onKeyDown,
      (event: ReactKeyboardEvent<HTMLButtonElement>) => {
        if (event.key === 'Escape') setOpen(false)
      },
    ),
  }
  return mergeRender(render, <button type="button" />, ownProps)
}

export interface TooltipContentProps {
  children: ReactNode
  className?: string
  side?: FloatingSide
}

export function TooltipContent({
  children,
  className,
  side = 'top',
}: TooltipContentProps) {
  const { open, triggerRef, contentId } = useTooltipContext()
  const panelRef = useRef<HTMLDivElement>(null)
  const position = useFloatingPosition({
    anchor: triggerRef.current,
    open,
    side,
    align: 'center',
    sideOffset: 8,
    panelRef,
  })
  if (!open) return null
  return (
    <div
      ref={panelRef}
      id={contentId}
      role="tooltip"
      className={cn('scribo-tooltip', className)}
      style={{
        position: 'fixed',
        left: position?.left ?? 0,
        top: position?.top ?? 0,
        visibility: position ? undefined : 'hidden',
      }}
    >
      {children}
    </div>
  )
}

interface MenuContextValue {
  open: boolean
  setOpen: (next: boolean, details?: OpenChangeDetails) => void
  triggerRef: RefObject<HTMLElement | null>
  contentId: string
}

const MenuContext = createContext<MenuContextValue | null>(null)

function useMenuContext() {
  const value = useContext(MenuContext)
  if (!value) {
    throw new Error('Menu parts must be rendered inside <Menu>')
  }
  return value
}

export interface MenuProps {
  children?: ReactNode
  open?: boolean
  defaultOpen?: boolean
  onOpenChange?: OpenChangeHandler
}

export function Menu({
  children,
  open: controlledOpen,
  defaultOpen = false,
  onOpenChange,
}: MenuProps) {
  const { open, setOpen } = useOpenState({
    open: controlledOpen,
    defaultOpen,
    onOpenChange,
  })
  const triggerRef = useRef<HTMLElement | null>(null)
  const id = useId()
  const contentId = `${id}-menu`
  return (
    <MenuContext.Provider value={{ open, setOpen, triggerRef, contentId }}>
      {children}
    </MenuContext.Provider>
  )
}

export interface MenuTriggerProps extends Omit<
  ButtonHTMLAttributes<HTMLButtonElement>,
  'children'
> {
  render?: RenderProp
  children?: ReactNode
  ref?: Ref<HTMLElement>
}

export function MenuTrigger({
  render,
  children,
  className,
  ref,
  ...rest
}: MenuTriggerProps) {
  const { open, setOpen, triggerRef, contentId } = useMenuContext()
  const mergedRef = useMergedRef<HTMLElement>(ref, triggerRef)
  const ownProps: Record<string, unknown> = {
    ...rest,
    ref: mergedRef,
    className,
    children,
    'aria-haspopup': 'menu',
    'aria-expanded': open,
    'aria-controls': open ? contentId : undefined,
    'data-popup-open': open || undefined,
    onClick: chain(rest.onClick, () =>
      setOpen(!open, { reason: 'trigger-press' }),
    ),
    onKeyDown: chain(
      rest.onKeyDown,
      (event: ReactKeyboardEvent<HTMLButtonElement>) => {
        if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
        event.preventDefault()
        setOpen(true, { reason: 'trigger-key' })
      },
    ),
  }
  return mergeRender(render, <button type="button" />, ownProps)
}

export interface MenuContentProps extends Omit<
  HTMLAttributes<HTMLDivElement>,
  'children'
> {
  align?: 'start' | 'center' | 'end'
  children?: ReactNode
  ref?: Ref<HTMLDivElement>
}

export function MenuContent({
  align = 'end',
  className,
  children,
  ref,
  onKeyDown,
  style,
  ...rest
}: MenuContentProps) {
  const { open, setOpen, triggerRef, contentId } = useMenuContext()
  const contentRef = useRef<HTMLDivElement>(null)
  const mergedRef = useMergedRef<HTMLDivElement>(ref, contentRef)
  const position = useFloatingPosition({
    anchor: triggerRef.current,
    open,
    side: 'bottom',
    align,
    sideOffset: 8,
    panelRef: contentRef,
  })

  useEffect(() => {
    if (!open) return
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target
      if (!(target instanceof Node)) return
      if (
        contentRef.current?.contains(target) ||
        triggerRef.current?.contains(target)
      ) {
        return
      }
      setOpen(false, { reason: 'outside-press' })
    }
    const onEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      setOpen(false, { reason: 'escape-key' })
      triggerRef.current?.focus()
    }
    document.addEventListener('pointerdown', onPointerDown, true)
    document.addEventListener('keydown', onEscape)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true)
      document.removeEventListener('keydown', onEscape)
    }
  }, [open, setOpen, triggerRef])

  useEffect(() => {
    if (!open) return
    const first = contentRef.current?.querySelector<HTMLElement>(
      '[role="menuitem"]:not([disabled])',
    )
    const target = first ?? contentRef.current
    target?.focus({ preventScroll: true })
  }, [open])

  if (!open) return null

  return (
    <div
      ref={mergedRef}
      id={contentId}
      role="menu"
      tabIndex={-1}
      className={cn('scribo-menu', className)}
      style={{
        position: 'fixed',
        left: position?.left ?? 0,
        top: position?.top ?? 0,
        visibility: position ? undefined : 'hidden',
        ...style,
      }}
      onKeyDown={chain(
        onKeyDown,
        (event: ReactKeyboardEvent<HTMLDivElement>) => {
          const key = event.key
          if (
            key !== 'ArrowDown' &&
            key !== 'ArrowUp' &&
            key !== 'Home' &&
            key !== 'End'
          ) {
            return
          }
          const items = [
            ...(contentRef.current?.querySelectorAll<HTMLElement>(
              '[role="menuitem"]:not([disabled])',
            ) ?? []),
          ]
          if (items.length === 0) return
          event.preventDefault()
          const active = document.activeElement
          const currentIndex =
            active instanceof HTMLElement ? items.indexOf(active) : -1
          let nextIndex = 0
          if (key === 'ArrowDown') {
            nextIndex = currentIndex < 0 ? 0 : (currentIndex + 1) % items.length
          } else if (key === 'ArrowUp') {
            nextIndex = currentIndex <= 0 ? items.length - 1 : currentIndex - 1
          } else if (key === 'End') {
            nextIndex = items.length - 1
          }
          items[nextIndex]?.focus()
        },
      )}
      {...rest}
    >
      {children}
    </div>
  )
}

export interface MenuItemProps extends Omit<
  ButtonHTMLAttributes<HTMLButtonElement>,
  'onClick'
> {
  onClick?: MouseEventHandler<HTMLButtonElement>
  ref?: Ref<HTMLButtonElement>
}

export function MenuItem({
  className,
  disabled,
  onClick,
  children,
  ref,
  ...rest
}: MenuItemProps) {
  const { setOpen } = useMenuContext()
  return (
    <button
      ref={ref}
      type="button"
      role="menuitem"
      tabIndex={-1}
      disabled={disabled}
      data-disabled={disabled || undefined}
      className={cn('scribo-menu-item', className)}
      onClick={(event) => {
        onClick?.(event)
        if (!event.defaultPrevented) {
          setOpen(false, { reason: 'item-press' })
        }
      }}
      {...rest}
    >
      {children}
    </button>
  )
}

export function MenuSeparator({
  className,
  ...props
}: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      role="separator"
      className={cn('scribo-menu-separator', className)}
      {...props}
    />
  )
}

interface PopoverContextValue {
  open: boolean
  setOpen: (next: boolean, details?: OpenChangeDetails) => void
  triggerRef: RefObject<HTMLElement | null>
  anchorRef: RefObject<HTMLElement | null>
  popupRef: RefObject<HTMLDivElement | null>
  contentId: string
  dismiss: (details: OpenChangeDetails) => void
}

const PopoverContext = createContext<PopoverContextValue | null>(null)

type PopoverStackEntry = {
  popupRef: RefObject<HTMLDivElement | null>
  triggerRef: RefObject<HTMLElement | null>
  anchorRef: RefObject<HTMLElement | null>
  close: (details: OpenChangeDetails) => void
  opener: HTMLElement | null
  parent: PopoverStackEntry | null
  persistent: boolean
}

const POPOVER_CONTROL_SELECTOR =
  'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])'

const popoverStack: PopoverStackEntry[] = []
let popoverListenersAttached = false
let lastPopoverControl: HTMLElement | null = null

function popoverControlAt(target: EventTarget | null): HTMLElement | null {
  if (!(target instanceof Element)) return null
  return target.closest<HTMLElement>(POPOVER_CONTROL_SELECTOR)
}

function popoverEntryContains(entry: PopoverStackEntry, target: Node) {
  if (entry.popupRef.current?.contains(target)) return true
  if (entry.persistent) return false
  return Boolean(
    entry.triggerRef.current?.contains(target) ||
    entry.anchorRef.current?.contains(target),
  )
}

function topPopover(matches: (entry: PopoverStackEntry) => boolean) {
  return [...popoverStack].reverse().find(matches)
}

function popoverEntryAt(target: Node) {
  return topPopover((entry) => popoverEntryContains(entry, target))
}

function isWithinPopover(
  entry: PopoverStackEntry | null | undefined,
  ancestor: PopoverStackEntry,
): boolean {
  if (!entry) return false
  return entry === ancestor || isWithinPopover(entry.parent, ancestor)
}

function closePopovers(
  closing: (entry: PopoverStackEntry) => boolean,
  details: OpenChangeDetails,
) {
  const closed = popoverStack.filter(closing)
  if (closed.length === 0) return
  for (const entry of closed)
    popoverStack.splice(popoverStack.indexOf(entry), 1)
  syncPopoverListeners()
  for (const entry of closed) entry.close(details)
}

function syncPopoverListeners() {
  if (typeof window === 'undefined') return
  const listening = popoverStack.length > 0
  if (listening === popoverListenersAttached) return
  popoverListenersAttached = listening
  if (listening) {
    window.addEventListener('pointerdown', onPopoverPointerDown, true)
    window.addEventListener('focusin', onPopoverFocusIn, true)
    window.addEventListener('keydown', onPopoverKeyDown, true)
  } else {
    window.removeEventListener('pointerdown', onPopoverPointerDown, true)
    window.removeEventListener('focusin', onPopoverFocusIn, true)
    window.removeEventListener('keydown', onPopoverKeyDown, true)
    lastPopoverControl = null
  }
}

function onPopoverPointerDown(event: PointerEvent) {
  const target = event.target
  if (!(target instanceof Node)) return
  const pressed = popoverEntryAt(target)
  lastPopoverControl = pressed ? popoverControlAt(target) : null
  closePopovers(
    (entry) => !entry.persistent && !isWithinPopover(pressed, entry),
    { reason: 'outside-press' },
  )
}

function onPopoverFocusIn(event: FocusEvent) {
  if (popoverControlAt(event.target) !== lastPopoverControl)
    lastPopoverControl = null
}

function onPopoverKeyDown(event: KeyboardEvent) {
  lastPopoverControl = null
  if (event.key !== 'Escape' || event.isComposing) return
  const entry = topPopover((item) => !item.persistent || popoverHasFocus(item))
  if (!entry) return
  event.preventDefault()
  event.stopPropagation()
  dismissPopover(entry, { reason: 'escape-key' })
}

function popoverHasFocus(entry: PopoverStackEntry) {
  return Boolean(entry.popupRef.current?.contains(document.activeElement))
}

function dismissPopover(entry: PopoverStackEntry, details: OpenChangeDetails) {
  const hadFocus = popoverHasFocus(entry)
  closePopovers((item) => isWithinPopover(item, entry), details)
  const focusLost =
    popoverHasFocus(entry) || document.activeElement === document.body
  if (hadFocus && focusLost) entry.opener?.focus({ preventScroll: true })
}

function registerPopover(entry: PopoverStackEntry) {
  if (popoverStack.includes(entry)) return
  if (entry.persistent) {
    closePopovers((item) => !item.persistent, { reason: 'replaced' })
  }
  entry.parent =
    entry.persistent || !entry.opener
      ? null
      : (popoverEntryAt(entry.opener) ?? null)
  popoverStack.push(entry)
  syncPopoverListeners()
}

function unregisterPopover(entry: PopoverStackEntry) {
  const index = popoverStack.indexOf(entry)
  if (index === -1) return
  popoverStack.splice(index, 1)
  syncPopoverListeners()
  closePopovers((item) => isWithinPopover(item, entry), {
    reason: 'parent-close',
  })
}

function popoverOpener(
  triggerRef: RefObject<HTMLElement | null>,
  anchorRef: RefObject<HTMLElement | null>,
): HTMLElement | null {
  const pointerOpener =
    lastPopoverControl?.isConnected === true ? lastPopoverControl : null
  lastPopoverControl = null
  const active =
    document.activeElement instanceof HTMLElement &&
    document.activeElement !== document.body
      ? document.activeElement
      : null
  return triggerRef.current ?? pointerOpener ?? active ?? anchorRef.current
}

function usePopoverContext() {
  const value = useContext(PopoverContext)
  if (!value) {
    throw new Error('Popover parts must be rendered inside <Popover>')
  }
  return value
}

export interface PopoverProps {
  children?: ReactNode
  open?: boolean
  defaultOpen?: boolean
  onOpenChange?: OpenChangeHandler
  persistent?: boolean
}

export function Popover({
  children,
  open: controlledOpen,
  defaultOpen = false,
  onOpenChange,
  persistent = false,
}: PopoverProps) {
  const { open, setOpen } = useOpenState({
    open: controlledOpen,
    defaultOpen,
    onOpenChange,
  })
  const triggerRef = useRef<HTMLElement | null>(null)
  const anchorRef = useRef<HTMLElement | null>(null)
  const popupRef = useRef<HTMLDivElement | null>(null)
  const id = useId()
  const contentId = `${id}-popover`
  const setOpenRef = useRef(setOpen)
  setOpenRef.current = setOpen
  const entryRef = useRef<PopoverStackEntry | null>(null)
  if (entryRef.current === null) {
    entryRef.current = {
      popupRef,
      triggerRef,
      anchorRef,
      close: (details) => setOpenRef.current(false, details),
      opener: null,
      parent: null,
      persistent,
    }
  }
  const dismiss = useCallback((details: OpenChangeDetails) => {
    if (entryRef.current) dismissPopover(entryRef.current, details)
  }, [])

  useEffect(() => {
    const entry = entryRef.current
    if (!entry) return undefined
    if (!open) {
      entry.opener = null
      return undefined
    }
    if (typeof window === 'undefined') return undefined
    if (entry.opener === null) {
      entry.opener = popoverOpener(triggerRef, anchorRef)
    }
    registerPopover(entry)
    return () => unregisterPopover(entry)
  }, [open])

  return (
    <PopoverContext.Provider
      value={{
        open,
        setOpen,
        triggerRef,
        anchorRef,
        popupRef,
        contentId,
        dismiss,
      }}
    >
      {children}
    </PopoverContext.Provider>
  )
}

export interface PopoverTriggerProps extends Omit<
  ButtonHTMLAttributes<HTMLButtonElement>,
  'children'
> {
  render?: RenderProp
  children?: ReactNode
  ref?: Ref<HTMLElement>
}

export function PopoverTrigger({
  render,
  children,
  className,
  ref,
  ...rest
}: PopoverTriggerProps) {
  const { open, setOpen, triggerRef, contentId } = usePopoverContext()
  const mergedRef = useMergedRef<HTMLElement>(ref, triggerRef)
  const ownProps: Record<string, unknown> = {
    ...rest,
    ref: mergedRef,
    className,
    children,
    'aria-haspopup': 'dialog',
    'aria-expanded': open,
    'aria-controls': open ? contentId : undefined,
    'data-popup-open': open || undefined,
    onClick: chain(rest.onClick, () =>
      setOpen(!open, { reason: 'trigger-press' }),
    ),
  }
  return mergeRender(render, <button type="button" />, ownProps)
}

export function PopoverPortal({ children }: { children: ReactNode }) {
  const { open } = usePopoverContext()
  return open ? <>{children}</> : null
}

export function PopoverClose({
  onClick,
  ...props
}: Omit<ButtonProps, 'render' | 'nativeButton'>) {
  const { dismiss } = usePopoverContext()
  return (
    <Button
      {...props}
      onClick={chain(onClick, () => dismiss({ reason: 'close-press' }))}
    />
  )
}

export interface PopoverPositionerProps extends HTMLAttributes<HTMLDivElement> {
  position?: { left: number; top: number }
  anchor?: HTMLElement | null
  side?: FloatingSide
  align?: FloatingAlign
  sideOffset?: number
  alignOffset?: number
  children?: ReactNode
  ref?: Ref<HTMLDivElement>
}

export function PopoverPositioner({
  position: fixedPosition,
  anchor,
  side = 'bottom',
  align = 'center',
  sideOffset = 8,
  alignOffset = 0,
  className,
  children,
  ref,
  style,
  ...rest
}: PopoverPositionerProps) {
  const context = usePopoverContext()
  const anchorElement = anchor ?? context.triggerRef.current
  const anchorRef = context.anchorRef
  const positionerRef = useRef<HTMLDivElement>(null)
  const mergedRef = useMergedRef(ref, positionerRef)

  usePopoverTopLayer(positionerRef)

  useIsomorphicLayoutEffect(() => {
    anchorRef.current = anchorElement
  }, [anchorElement, anchorRef])

  const anchored = useFloatingPosition({
    anchor: anchorElement,
    open: context.open && fixedPosition === undefined,
    side,
    align,
    sideOffset,
    alignOffset,
    panelRef: context.popupRef,
  })
  const position = fixedPosition ?? anchored

  return (
    <div
      ref={mergedRef}
      popover="manual"
      className={cn('scribo-popover-positioner', className)}
      style={{
        position: 'fixed',
        zIndex: 50,
        ...(position
          ? { left: position.left, top: position.top }
          : { left: 0, top: 0, visibility: 'hidden' }),
        ...style,
      }}
      {...rest}
    >
      {children}
    </div>
  )
}

export interface PopoverPopupProps extends Omit<
  HTMLAttributes<HTMLDivElement>,
  'children'
> {
  children?: ReactNode
  ref?: Ref<HTMLDivElement>
}

export function PopoverPopup({
  className,
  children,
  ref,
  ...rest
}: PopoverPopupProps) {
  const { popupRef, contentId } = usePopoverContext()
  const mergedRef = useMergedRef<HTMLDivElement>(ref, popupRef)
  return (
    <div
      ref={mergedRef}
      id={contentId}
      role="dialog"
      className={cn('scribo-popover', className)}
      {...rest}
    >
      {children}
    </div>
  )
}

interface DialogContextValue {
  open: boolean
  setOpen: (next: boolean, details?: OpenChangeDetails) => void
  contentId: string
  titleId: string
  descriptionId: string
  popupRef: RefObject<HTMLDivElement | null>
}

const DialogContext = createContext<DialogContextValue | null>(null)

function useDialogContext() {
  const value = useContext(DialogContext)
  if (!value) {
    throw new Error('Dialog parts must be rendered inside <Dialog>')
  }
  return value
}

export interface DialogProps {
  children?: ReactNode
  open?: boolean
  defaultOpen?: boolean
  onOpenChange?: OpenChangeHandler
}

export function Dialog({
  children,
  open: controlledOpen,
  defaultOpen = false,
  onOpenChange,
}: DialogProps) {
  const { open, setOpen } = useOpenState({
    open: controlledOpen,
    defaultOpen,
    onOpenChange,
  })
  const id = useId()
  const contentId = `${id}-dialog`
  const titleId = `${contentId}-title`
  const descriptionId = `${contentId}-description`
  const popupRef = useRef<HTMLDivElement | null>(null)
  return (
    <DialogContext.Provider
      value={{
        open,
        setOpen,
        contentId,
        titleId,
        descriptionId,
        popupRef,
      }}
    >
      {children}
    </DialogContext.Provider>
  )
}

export interface DialogContentProps {
  children: ReactNode
  size?: 'sm' | 'md' | 'lg'
  surface?: 'dialog' | 'palette'
  className?: string
  initialFocus?: { readonly current: HTMLElement | null } | HTMLElement | null
}

export function DialogContent({
  children,
  size = 'md',
  surface = 'dialog',
  className,
  initialFocus,
}: DialogContentProps) {
  const { open, setOpen, contentId, titleId, descriptionId, popupRef } =
    useDialogContext()

  useEffect(() => {
    if (!open) return
    const previous =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null
    const preferred = initialFocus
      ? 'current' in initialFocus
        ? initialFocus.current
        : initialFocus
      : null
    const target = preferred ?? popupRef.current
    target?.focus({ preventScroll: true })
    return () => {
      if (previous && previous !== document.body && previous.isConnected) {
        previous.focus({ preventScroll: true })
      }
    }
  }, [open, initialFocus, popupRef])

  useEffect(() => {
    if (!open) return
    const onEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      setOpen(false, { reason: 'escape-key' })
    }
    document.addEventListener('keydown', onEscape)
    return () => document.removeEventListener('keydown', onEscape)
  }, [open, setOpen])

  if (!open) return null

  return (
    <>
      <div
        className="scribo-dialog-backdrop"
        data-dialog-backdrop
        onPointerDown={(event) => {
          if (event.target === event.currentTarget) {
            setOpen(false, { reason: 'outside-press' })
          }
        }}
      />
      <div
        ref={popupRef}
        id={contentId}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={descriptionId}
        tabIndex={-1}
        className={cn(
          'scribo-dialog',
          surface === 'palette' && 'scribo-dialog--palette',
          `scribo-dialog--${size}`,
          className,
        )}
        onKeyDown={(event) => {
          if (event.key !== 'Tab') return
          const popup = popupRef.current
          if (!popup) return
          const focusable = [
            ...popup.querySelectorAll<HTMLElement>(
              'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
            ),
          ]
          const first = focusable[0]
          const last = focusable.at(-1)
          if (!first || !last) return
          const active = document.activeElement
          if (event.shiftKey && (active === first || active === popup)) {
            event.preventDefault()
            last.focus()
          } else if (!event.shiftKey && active === last) {
            event.preventDefault()
            first.focus()
          }
        }}
      >
        {children}
      </div>
    </>
  )
}

export function DialogTrigger({
  render,
  children,
  className,
  ref,
  onClick,
  type = 'button',
  ...rest
}: Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children'> & {
  render?: RenderProp
  children?: ReactNode
  ref?: Ref<HTMLElement>
}) {
  const { open, setOpen } = useDialogContext()
  return mergeRender(render, <button type="button" />, {
    ...rest,
    type,
    ref,
    className,
    children,
    'aria-haspopup': 'dialog',
    'aria-expanded': open,
    'data-popup-open': open || undefined,
    onClick: chain(onClick, () => setOpen(true, { reason: 'trigger-press' })),
  })
}

export function DialogClose({
  render,
  children,
  className,
  ref,
  onClick,
  type = 'button',
  ...rest
}: Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children'> & {
  render?: RenderProp
  children?: ReactNode
  ref?: Ref<HTMLElement>
}) {
  const { setOpen } = useDialogContext()
  return mergeRender(render, <button type="button" />, {
    ...rest,
    type,
    ref,
    className,
    children,
    onClick: chain(onClick, () => setOpen(false, { reason: 'close-press' })),
  })
}

export function DialogTitle({
  className,
  ...props
}: HTMLAttributes<HTMLHeadingElement>) {
  const { titleId } = useDialogContext()
  return (
    <h2
      id={titleId}
      className={cn('scribo-dialog-title', className)}
      {...props}
    />
  )
}

export function DialogDescription({
  className,
  ...props
}: HTMLAttributes<HTMLParagraphElement>) {
  const { descriptionId } = useDialogContext()
  return (
    <p
      id={descriptionId}
      className={cn('scribo-dialog-description', className)}
      {...props}
    />
  )
}

export function DialogFooter({
  className,
  ...props
}: HTMLAttributes<HTMLDivElement>) {
  return <div className={cn('scribo-dialog-footer', className)} {...props} />
}

export function DialogCloseButton({
  inline = false,
  className,
}: {
  inline?: boolean
  className?: string
}) {
  return (
    <DialogClose
      className={cn(
        inline ? 'scribo-dialog-close-inline' : 'scribo-dialog-close',
        className,
      )}
      aria-label="Close"
    >
      <X size={16} aria-hidden={true} />
    </DialogClose>
  )
}

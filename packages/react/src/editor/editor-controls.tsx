import type { ReactNode, Ref } from 'react'
import {
  Button,
  Select,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
  cn,
} from '../ui'

function controlReason(
  soon: boolean | string | undefined,
  disabled: boolean | undefined,
  disabledReason: string | undefined,
) {
  if (typeof soon === 'string') return soon
  if (soon) return 'Not available yet.'
  return disabled ? disabledReason : undefined
}

export type EditorControl = {
  label: string
  status?: string
  pressed?: boolean
  disabled?: boolean
  soon?: boolean | string
  disabledReason?: string
  hint?: string
  keyshortcuts?: string
  onClick?: () => void
}

export function EditorIconButton({
  label,
  status,
  pressed,
  expanded,
  disabled,
  soon,
  disabledReason,
  hint,
  keyshortcuts,
  onClick,
  icon,
  className,
  buttonRef,
}: EditorControl & {
  icon: ReactNode
  className?: string
  expanded?: boolean
  buttonRef?: Ref<HTMLButtonElement>
}) {
  const unavailable = Boolean(soon)
  const reason = controlReason(soon, disabled, disabledReason)
  const tooltip = reason ?? hint ?? label
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <span
            className="inline-flex"
            onMouseDown={(event) => event.preventDefault()}
          />
        }
      >
        <Button
          ref={buttonRef}
          variant={pressed || expanded ? 'secondary' : 'ghost'}
          size="sm"
          className={cn(
            'h-7 w-7 rounded-sm px-0 text-muted pointer-coarse:h-11 pointer-coarse:w-11',
            status ? 'w-auto gap-1 px-1.5' : null,
            className,
          )}
          aria-label={label}
          aria-pressed={pressed}
          aria-expanded={expanded}
          aria-keyshortcuts={keyshortcuts}
          disabled={disabled || unavailable}
          title={reason}
          onClick={unavailable ? undefined : onClick}
          iconStart={icon}
        >
          {status ? (
            <span className="max-w-20 truncate text-caption text-subtle">
              {status}
            </span>
          ) : null}
        </Button>
      </TooltipTrigger>
      <TooltipContent>{tooltip}</TooltipContent>
    </Tooltip>
  )
}

export function EditorTextButton({
  label,
  status,
  pressed,
  disabled,
  soon,
  disabledReason,
  hint,
  keyshortcuts,
  onClick,
  className,
}: EditorControl & { className?: string }) {
  const unavailable = Boolean(soon)
  const reason = controlReason(soon, disabled, disabledReason)
  const tooltip = reason ?? hint ?? label
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <span
            className="inline-flex"
            onMouseDown={(event) => event.preventDefault()}
          />
        }
      >
        <Button
          variant={pressed ? 'secondary' : 'ghost'}
          size="sm"
          className={cn(
            'h-7 max-w-40 rounded-sm px-2 text-caption pointer-coarse:h-11 pointer-coarse:min-w-11',
            className,
          )}
          aria-label={label}
          aria-pressed={pressed}
          aria-keyshortcuts={keyshortcuts}
          disabled={disabled || unavailable}
          title={reason}
          onClick={unavailable ? undefined : onClick}
        >
          {label}
          {status ? (
            <span aria-hidden className="ms-1 text-subtle">
              {status}
            </span>
          ) : null}
        </Button>
      </TooltipTrigger>
      <TooltipContent>{tooltip}</TooltipContent>
    </Tooltip>
  )
}

export function EditorSelect({
  label,
  value,
  options,
  disabled,
  soon,
  disabledReason,
  onChange,
  placeholder,
  className,
}: {
  label: string
  value: string
  options: ReadonlyArray<{ value: string; label: string }>
  disabled?: boolean
  soon?: boolean | string
  disabledReason?: string
  onChange?: (value: string) => void
  placeholder?: string
  className?: string
}) {
  const unavailable = Boolean(soon)
  const reason = controlReason(soon, disabled, disabledReason)
  const selected = options.find((option) => option.value === value)?.label
  return (
    <span className="inline-flex" title={reason ?? label}>
      <Select
        ariaLabel={label}
        size="compact"
        value={value}
        placeholder={selected ?? placeholder}
        options={[...options]}
        disabled={disabled || unavailable}
        onValueChange={(next) => {
          if (unavailable) return
          onChange?.(next ?? '')
        }}
        className={className}
      />
    </span>
  )
}

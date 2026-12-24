import { useEffect, useRef, useState, type RefObject } from 'react'
import { useLatestCallback } from '../use-latest-callback'
import { revealTypingLine } from './paragraph-reveal'

export function useFormattingPanel(editor: RefObject<HTMLElement | null>) {
  const [open, setOpen] = useState(false)
  const [reservedHeight, setReservedHeight] = useState(0)
  const toggleRef = useRef<HTMLButtonElement>(null)
  const openedFromDocument = useRef(false)
  const focusWhenOpen = useRef(false)

  const find = (selector: string) =>
    editor.current?.querySelector<HTMLElement>(selector) ?? null
  const panel = () => find('.scribo-formatting-panel')
  const typingField = () =>
    find('[data-paragraph-id][aria-current="true"] textarea')

  const returnTarget = () => {
    if (openedFromDocument.current) return typingField() ?? toggleRef.current
    return (
      toggleRef.current ??
      find('#ribbon-panel-format [data-ribbon-more]') ??
      typingField()
    )
  }

  const show = useLatestCallback((from: 'document' | 'button') => {
    openedFromDocument.current = from === 'document'
    focusWhenOpen.current =
      from === 'document' || document.activeElement === toggleRef.current
    setOpen(true)
  })

  const close = useLatestCallback(() => {
    const target = panel()?.contains(document.activeElement)
      ? returnTarget()
      : null
    setOpen(false)
    target?.focus({ preventScroll: true })
  })

  const toggle = useLatestCallback(() => {
    if (open) close()
    else show('button')
  })

  const openWithFocus = useLatestCallback(() => {
    if (open) panel()?.focus({ preventScroll: true })
    else show('document')
  })

  const toggleByShortcut = useLatestCallback(() => {
    if (panel()?.contains(document.activeElement)) close()
    else openWithFocus()
  })

  useEffect(() => {
    if (!open || !focusWhenOpen.current) return
    focusWhenOpen.current = false
    editor.current
      ?.querySelector<HTMLElement>('.scribo-formatting-panel')
      ?.focus({ preventScroll: true })
  }, [open, editor])

  useEffect(() => {
    if (reservedHeight === 0) return
    const field = editor.current?.querySelector<HTMLElement>(
      '[data-paragraph-id][aria-current="true"] textarea',
    )
    if (field) revealTypingLine(field)
  }, [reservedHeight, editor])

  return {
    open,
    toggleRef,
    reservedHeight,
    setReservedHeight,
    onOpenChange: useLatestCallback((next: boolean) => {
      if (next) show('button')
      else close()
    }),
    toggle,
    openWithFocus,
    toggleByShortcut,
  }
}

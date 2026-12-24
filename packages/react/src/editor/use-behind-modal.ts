import { useEffect, useState, type RefObject } from 'react'

export function useBehindModal(
  open: boolean,
  panel: RefObject<HTMLElement | null>,
): boolean {
  const [modal, setModal] = useState<Element | null>(null)

  useEffect(() => {
    if (!open) return undefined
    const onFocusIn = (event: FocusEvent) => {
      if (!(event.target instanceof Element)) return
      const focused = event.target.closest('[aria-modal="true"]')
      setModal(focused?.contains(panel.current) ? null : focused)
    }
    document.addEventListener('focusin', onFocusIn, true)
    return () => {
      document.removeEventListener('focusin', onFocusIn, true)
      setModal(null)
    }
  }, [open, panel])

  useEffect(() => {
    if (!modal) return undefined
    const observer = new MutationObserver(() => {
      if (modal.getClientRects().length === 0) setModal(null)
    })
    observer.observe(document, {
      attributes: true,
      childList: true,
      subtree: true,
    })
    return () => observer.disconnect()
  }, [modal])

  return modal !== null
}

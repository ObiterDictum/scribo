export function refocusCaret(): void {
  if (typeof document === 'undefined') return
  const field =
    document.querySelector<HTMLElement>(
      '[data-paragraph-id][aria-current="true"] textarea',
    ) ?? document.querySelector<HTMLElement>('[data-paragraph-id] textarea')
  field?.focus({ preventScroll: true })
}

export function revealParagraph(
  paragraphId: string,
  options: { keepFocus?: boolean } = {},
): void {
  if (typeof document === 'undefined') return
  requestAnimationFrame(() => {
    const region = document.querySelector<HTMLElement>(
      `[data-paragraph-id="${CSS.escape(paragraphId)}"]`,
    )
    if (region && typeof region.scrollIntoView === 'function') {
      region.scrollIntoView({ block: 'center' })
    }
    if (!options.keepFocus) refocusCaret()
  })
}

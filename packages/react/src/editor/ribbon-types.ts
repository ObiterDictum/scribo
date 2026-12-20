export type DocumentReviewToolbar = {
  unavailable?: string
  bulkUnavailable?: string
  targetUnavailable?: string
  undecidableCount: number
  canPrevious: boolean
  canNext: boolean
  onPreviousChange: () => void
  onNextChange: () => void
  onAcceptChange: () => void
  onRejectChange: () => void
  onAcceptAll: () => void
  onRejectAll: () => void
}

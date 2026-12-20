export interface DocumentPresence {
  readonly userId: string
  readonly name?: string
  readonly color?: string
  readonly paragraphId?: string
  readonly offset?: number
  readonly cursor?: {
    readonly paragraphId?: string
    readonly runId?: string
    readonly offset?: number
  } | null
}

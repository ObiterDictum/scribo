import type { DocumentModelWire } from '@scribo/contracts'

export type WorkspaceDraftScope = {
  organisationId: string
  userId: string
  documentId: string
  baseVersionId: string | undefined
  baseVersionNumber?: number | undefined
  modelError?: boolean
  model: DocumentModelWire | undefined
}

export type DraftPersistence = 'ok' | 'unavailable'

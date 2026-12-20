import { describe, expect, it } from 'bun:test'
import {
  discardDocumentDrafts,
  listRecoverableDocumentDrafts,
  readDocumentDraft,
  resolveDocumentDraftWriter,
  touchDocumentDraftWriterClaim,
  writeDocumentDraft,
} from './document-draft-store'
import {
  MapStorage,
  scope,
  stateWithText,
} from './document-draft-store-test-support'

describe('document draft persistence', () => {
  it('discovers a draft after the tab that wrote it has gone', () => {
    const storage = new MapStorage()
    writeDocumentDraft(
      storage,
      { ...scope, tabId: 'closed-tab' },
      {
        baseVersionId: 'ver_1',
        state: stateWithText('closed tab work'),
        held: [],
      },
    )

    const restored = readDocumentDraft(
      storage,
      { ...scope, tabId: 'new-tab' },
      'ver_1',
    )
    expect(restored.status).toBe('restored')
    if (restored.status !== 'restored') throw new Error('expected restored')
    expect(restored.state.drafts).toEqual({ r1: 'closed tab work' })
  })

  it('parks abandoned drafts for an earlier version before recovering current work', () => {
    const storage = new MapStorage()
    for (const tabId of ['old-a', 'old-b', 'current']) {
      writeDocumentDraft(
        storage,
        { ...scope, tabId },
        {
          baseVersionId: tabId === 'current' ? 'ver_2' : 'ver_1',
          state: stateWithText(tabId),
          held: [],
        },
      )
    }
    const result = readDocumentDraft(storage, scope, 'ver_2')
    expect(result).toMatchObject({
      status: 'restored',
      state: { drafts: { r1: 'current' } },
    })
    expect(listRecoverableDocumentDrafts(storage, scope)).toEqual([
      expect.objectContaining({ writerId: 'old-a', status: 'parked' }),
      expect.objectContaining({ writerId: 'old-b', status: 'parked' }),
    ])
  })

  it('recovers a closed tab draft carrying the full emphasis shape', () => {
    const storage = new MapStorage()
    const state = stateWithText('formatting')
    state.format.emphasis = [
      {
        runId: 'r1',
        strikethrough: true,
        fontFamily: 'Georgia',
        fontSize: 28,
        colour: 'FF0000',
        highlight: 'yellow',
        vertAlign: 'superscript',
        smallCaps: true,
      },
    ]
    writeDocumentDraft(
      storage,
      { ...scope, tabId: 'closed-tab' },
      { baseVersionId: 'ver_1', state, held: [] },
    )

    const restored = readDocumentDraft(
      storage,
      { ...scope, tabId: 'new-tab' },
      'ver_1',
    )
    expect(restored.status).toBe('restored')
    if (restored.status !== 'restored') throw new Error('expected restored')
    expect(restored.state.format.emphasis).toEqual(state.format.emphasis)
  })

  it('does not let a duplicated session identity write the original draft key', () => {
    const storage = new MapStorage()
    const session = new MapStorage()
    const originalWriter = resolveDocumentDraftWriter(
      session,
      storage,
      'instance-a',
      1_000,
    )
    writeDocumentDraft(
      storage,
      { ...scope, tabId: originalWriter },
      {
        baseVersionId: 'ver_1',
        state: stateWithText('from the original tab'),
        held: [],
      },
    )

    const duplicatedSession = new MapStorage()
    duplicatedSession.setItem('obiter.document-draft.tab', originalWriter)
    const duplicateWriter = resolveDocumentDraftWriter(
      duplicatedSession,
      storage,
      'instance-b',
      1_500,
    )
    expect(duplicateWriter).not.toBe(originalWriter)

    writeDocumentDraft(
      storage,
      { ...scope, tabId: duplicateWriter },
      {
        baseVersionId: 'ver_1',
        state: stateWithText('from the duplicate tab'),
        held: [],
      },
    )

    const original = readDocumentDraft(
      storage,
      { ...scope, tabId: originalWriter },
      'ver_1',
    )
    expect(original.status === 'restored' && original.state.drafts).toEqual({
      r1: 'from the original tab',
    })
  })

  it('asks which draft to restore when two abandoned writers exist', () => {
    const storage = new MapStorage()
    writeDocumentDraft(
      storage,
      { ...scope, tabId: 'gone-a' },
      {
        baseVersionId: 'ver_1',
        state: stateWithText('draft a'),
        held: [],
      },
    )
    writeDocumentDraft(
      storage,
      { ...scope, tabId: 'gone-b' },
      {
        baseVersionId: 'ver_1',
        state: stateWithText('draft b'),
        held: [],
      },
    )

    const result = readDocumentDraft(
      storage,
      { ...scope, tabId: 'new-tab' },
      'ver_1',
    )
    expect(result.status).toBe('choice')
    if (result.status !== 'choice') throw new Error('expected choice')
    expect(result.drafts.map((item) => item.writerId).sort()).toEqual([
      'gone-a',
      'gone-b',
    ])
  })

  it('does not offer a live sibling tab as recoverable', () => {
    const storage = new MapStorage()
    const tabA = { ...scope, tabId: 'tab_a' }
    const tabB = { ...scope, tabId: 'tab_b' }
    writeDocumentDraft(storage, tabA, {
      baseVersionId: 'ver_1',
      state: stateWithText('from tab a'),
      held: [],
    })
    touchDocumentDraftWriterClaim(storage, 'tab_a', 'instance-a')

    expect(listRecoverableDocumentDrafts(storage, tabB)).toEqual([])
  })

  it('rebuilds recovery from payloads when the registry is corrupt', () => {
    const storage = new MapStorage()
    writeDocumentDraft(storage, scope, {
      baseVersionId: 'ver_1',
      state: stateWithText('payload wins'),
      held: [],
    })
    storage.setItem(
      'obiter.document-draft.registry.1.org_1.usr_1.doc_1',
      '{not json',
    )
    const restored = readDocumentDraft(storage, scope, 'ver_1')
    expect(restored.status === 'restored' && restored.state.drafts).toEqual({
      r1: 'payload wins',
    })
  })

  it('discards a parked draft without deleting live work', () => {
    const storage = new MapStorage()
    writeDocumentDraft(storage, scope, {
      baseVersionId: 'ver_1',
      state: stateWithText('parked'),
      held: [],
    })
    expect(readDocumentDraft(storage, scope, 'ver_2').status).toBe('stale')
    writeDocumentDraft(storage, scope, {
      baseVersionId: 'ver_2',
      state: stateWithText('live work'),
      held: [],
    })

    discardDocumentDrafts(storage, scope)
    const live = readDocumentDraft(storage, scope, 'ver_2')
    expect(live.status === 'restored' && live.state.drafts).toEqual({
      r1: 'live work',
    })
  })
})

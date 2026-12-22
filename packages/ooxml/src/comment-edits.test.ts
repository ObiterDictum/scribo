import { describe, expect, it } from 'bun:test'
import type { CommentEdit } from '@scribo/contracts'

import {
  fixtureDocument,
  requiredXml,
  zipParts,
} from './comments-export.test-support'
import { parseDocx, serialiseDocxWithCommentEdit } from './index'

const written = { author: 'Ben', date: '2026-01-01T00:00:00Z' }

async function edit(bytes: Uint8Array | undefined, change: CommentEdit) {
  const document = bytes ? await parseDocx(bytes) : await fixtureDocument()
  const output = await serialiseDocxWithCommentEdit(document, change)
  return { output, parts: await zipParts(output) }
}

describe('serialiseDocxWithCommentEdit', () => {
  it('marks a reply in the text beside the comment it answers', async () => {
    const { parts } = await edit(undefined, {
      comment: 'reply',
      commentId: 'ooxml-0',
      body: 'Agreed & done',
      ...written,
    })
    const story = requiredXml(parts, 'word/document.xml')
    for (const marker of ['RangeStart', 'RangeEnd', 'Reference']) {
      expect(story).toContain(`<w:comment${marker} w:id="0"/>`)
      expect(story).toContain(`<w:comment${marker} w:id="1"/>`)
    }
    expect(requiredXml(parts, 'word/comments.xml')).toContain(
      'Agreed &amp; done',
    )
    const extended = requiredXml(parts, 'word/commentsExtended.xml')
    const [parent] = extended.match(/(?<=paraId=")\w+/u) ?? []
    expect(extended).toContain(`w15:paraIdParent="${parent}"`)
  })

  it('changes the entry a comment has rather than adding another', async () => {
    const change = { comment: 'resolve', commentId: 'ooxml-0' } as const
    const done = await edit(undefined, { ...change, resolved: true })
    const open = await edit(done.output, { ...change, resolved: false })
    const entries = (parts: typeof done.parts) =>
      requiredXml(parts, 'word/commentsExtended.xml').match(
        /<w15:commentEx [^>]*>/gu,
      )
    expect(entries(done.parts)).toHaveLength(1)
    expect(entries(done.parts)?.[0]).toContain('w15:done="1"')
    expect(entries(open.parts)).toHaveLength(1)
    expect(entries(open.parts)?.[0]).toContain('w15:done="0"')
  })

  it('leaves nothing of a comment and its replies behind', async () => {
    const answered = await edit(undefined, {
      comment: 'reply',
      commentId: 'ooxml-0',
      body: 'Agreed',
      ...written,
    })
    const { output, parts } = await edit(answered.output, {
      comment: 'delete',
      commentId: 'ooxml-0',
    })
    expect((await parseDocx(output)).model.comments).toEqual([])
    expect(requiredXml(parts, 'word/document.xml')).not.toMatch(
      /<w:comment(Range|Reference)/u,
    )
    expect(requiredXml(parts, 'word/comments.xml')).not.toContain('<w:comment ')
    expect(requiredXml(parts, 'word/commentsExtended.xml')).not.toContain(
      '<w15:commentEx ',
    )
  })

  it('refuses a comment that is not there', async () => {
    const document = await fixtureDocument()
    expect(
      serialiseDocxWithCommentEdit(document, {
        comment: 'delete',
        commentId: 'ooxml-9',
      }),
    ).rejects.toThrow('could not be exported')
  })
})

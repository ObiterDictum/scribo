import { commentsInText } from './comment-carry'
import { serialiseDocxWithCommentEdit } from './comment-edits'
import type { OoxmlDocument } from './model'
import { parseDocx } from './parse'

/**
 * As in Word, a comment goes when an edit takes the last of the words it is
 * about. Takes the document before the edit, and gives what to do after it.
 */
export function dropLostComments(document: OoxmlDocument) {
  const none = document.model.comments.length === 0
  const before = none ? undefined : commentsInText(document)
  return async (bytes: Uint8Array): Promise<Uint8Array> => {
    if (!before || before.size === 0) return bytes
    let edited = await parseDocx(bytes)
    const after = commentsInText(edited)
    let kept = bytes
    for (const [number, { words }] of before) {
      const now = after.get(number)
      if (now && (now.words || !words)) continue
      // It may have gone already, with the comment it answers.
      const comment = edited.model.comments.find(
        ({ ooxmlId }) => ooxmlId === number,
      )
      if (!comment) continue
      kept = await serialiseDocxWithCommentEdit(edited, {
        comment: 'delete',
        commentId: comment.id,
      })
      edited = await parseDocx(kept)
    }
    return kept
  }
}

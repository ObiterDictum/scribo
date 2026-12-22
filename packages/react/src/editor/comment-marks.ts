import { useEffect, useRef, type RefObject } from 'react'

import { useLatestCallback } from '../use-latest-callback'
import { linePieces } from './painted-text'
import type { CommentMark } from './use-comments'

const MARK = 'scribo-comment'
const ACTIVE_MARK = 'scribo-comment-active'

type PaintedMark = { id: string | undefined; range: Range }

/** The painted text of some words, which may be on several lines or pages. */
function paintedRanges(
  desk: Element,
  { paragraphId, from, to }: CommentMark['segments'][number],
) {
  const lines = desk.querySelectorAll(
    `[data-paragraph-id="${CSS.escape(paragraphId)}"] [data-line-from]`,
  )
  return [...lines].flatMap((line) => {
    const start = Number(line.getAttribute('data-line-from'))
    return linePieces(line, true).flatMap(({ node, ...piece }) => {
      const first = Math.max(from - start, piece.from)
      const last = Math.min(to - start, piece.to)
      if (!(node instanceof Text) || last <= first) return []
      const range = document.createRange()
      range.setStart(node, first - piece.from)
      range.setEnd(node, last - piece.from)
      return [range]
    })
  })
}

/**
 * Marks the words that have comments. The browser draws the marks itself, so
 * the text on the page is left as it is.
 */
export function useCommentMarks(
  desk: RefObject<HTMLElement | null>,
  marks: readonly CommentMark[],
) {
  const painted = useRef<PaintedMark[]>([])
  const paint = useLatestCallback(() => {
    const root = desk.current
    if (!root || typeof Highlight === 'undefined') return
    const active: Range[] = []
    const others: Range[] = []
    painted.current = marks.flatMap((mark) =>
      mark.segments
        .flatMap((segment) => paintedRanges(root, segment))
        .map((range) => {
          ;(mark.active ? active : others).push(range)
          return { id: mark.id, range }
        }),
    )
    CSS.highlights.set(MARK, new Highlight(...others))
    CSS.highlights.set(ACTIVE_MARK, new Highlight(...active))
  })
  const any = marks.length > 0

  useEffect(paint, [marks, paint])
  useEffect(() => {
    const root = desk.current
    if (!any || !root || typeof MutationObserver === 'undefined') return
    // Lines are drawn again as the text around them changes.
    let frame = 0
    const observer = new MutationObserver(() => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(paint)
    })
    observer.observe(root, {
      childList: true,
      characterData: true,
      subtree: true,
    })
    return () => {
      cancelAnimationFrame(frame)
      observer.disconnect()
    }
  }, [any, desk, paint])
  useEffect(
    () => () => {
      if (typeof Highlight === 'undefined') return
      CSS.highlights.delete(MARK)
      CSS.highlights.delete(ACTIVE_MARK)
    },
    [],
  )

  /** The comment on the words at a point; the last to start, if several. */
  return (x: number, y: number) =>
    [...painted.current]
      .reverse()
      .find(
        ({ id, range }) =>
          id !== undefined &&
          [...range.getClientRects()].some(
            (box) =>
              x >= box.left &&
              x <= box.right &&
              y >= box.top &&
              y <= box.bottom,
          ),
      )?.id
}

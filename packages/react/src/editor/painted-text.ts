export type PaintedPiece = {
  node: Text | HTMLElement
  from: number
  to: number
}

const UNCOUNTED = 'button, sup, [data-field-marker], [data-empty-line]'
const REMOVED_TEXT = '[data-inline-change]:not([data-inline-editable])'

/**
 * Text and tab stops in one painted line, without note marks or labels.
 * `editable` also leaves out tracked text that typing cannot change.
 */
export function linePieces(line: Element, editable = false): PaintedPiece[] {
  const pieces: PaintedPiece[] = []
  let at = 0
  const visit = (parent: Element) => {
    for (const child of parent.childNodes) {
      if (child instanceof Text) {
        pieces.push({ node: child, from: at, to: at + child.data.length })
        at += child.data.length
      } else if (child instanceof HTMLElement) {
        if (child.dataset.tabStop !== undefined) {
          pieces.push({ node: child, from: at, to: at + 1 })
          at += 1
        } else if (
          !child.matches(UNCOUNTED) &&
          !(editable && child.matches(REMOVED_TEXT))
        ) {
          visit(child)
        }
      }
    }
  }
  visit(line)
  return pieces
}

/** The paragraph text position of a point in its painted lines. */
export function paintedTextOffset(
  textRoot: Element,
  node: Node,
  nodeOffset: number,
): number | undefined {
  const line = [...textRoot.querySelectorAll('[data-line-from]')].find((item) =>
    item.contains(node),
  )
  if (!line) return undefined
  const point = document.createRange()
  point.setStart(node, nodeOffset)
  let count = 0
  for (const piece of linePieces(line, true)) {
    if (piece.node === node) {
      count += nodeOffset
      break
    }
    if (point.comparePoint(piece.node, 0) >= 0) break
    count += piece.to - piece.from
  }
  return Number(line.getAttribute('data-line-from')) + count
}

/** A mouse selection made in the page, when it stays in one paragraph. */
export function selectedParagraphText(
  root: Element,
):
  | { paragraph: HTMLElement; from: number; to: number; backward: boolean }
  | undefined {
  const selection = window.getSelection()
  const { anchorNode, focusNode } = selection ?? {}
  if (!selection || selection.isCollapsed || !anchorNode || !focusNode) return
  const paragraph = anchorNode.parentElement?.closest('[data-paragraph-id]')
  if (
    !(paragraph instanceof HTMLElement) ||
    !root.contains(paragraph) ||
    !paragraph.contains(focusNode)
  )
    return
  const anchor = paintedTextOffset(
    paragraph,
    anchorNode,
    selection.anchorOffset,
  )
  const focus = paintedTextOffset(paragraph, focusNode, selection.focusOffset)
  if (anchor === undefined || focus === undefined || anchor === focus) return
  return {
    paragraph,
    from: Math.min(anchor, focus),
    to: Math.max(anchor, focus),
    backward: focus < anchor,
  }
}

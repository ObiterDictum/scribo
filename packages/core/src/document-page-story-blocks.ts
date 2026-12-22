import {
  flowIds,
  insertParagraphWire,
  type LocalInsert,
} from './document-story-flow'
import type { StoryBlock } from './document-page-tables'

/**
 * Puts new paragraphs in place. `removed` paragraphs are left out here, not by
 * the caller, because new paragraphs may follow them. New paragraphs that are
 * already among the blocks stay where they are.
 */
export function storyBlocksWithInserts(
  blocks: StoryBlock[],
  inserts: LocalInsert[],
  removed: ReadonlySet<string> = new Set(),
): StoryBlock[] {
  if (inserts.length === 0 && removed.size === 0) return blocks
  const insertById = new Map(inserts.map((item) => [item.clientId, item]))
  const hostIds: string[] = []
  const hostBlock = new Map<string, StoryBlock>()
  for (const block of blocks) {
    if (block.type === 'paragraph') {
      hostIds.push(block.paragraph.id)
      hostBlock.set(block.paragraph.id, block)
    } else {
      for (const id of block.table.paragraphIds) {
        hostIds.push(id)
        hostBlock.set(id, block)
      }
    }
  }
  const seen = new Set<StoryBlock>()
  const result: StoryBlock[] = []
  const pending = inserts.filter((item) => !hostBlock.has(item.clientId))
  for (const id of flowIds(hostIds, pending)) {
    const insert = hostBlock.has(id) ? undefined : insertById.get(id)
    if (insert) {
      result.push({
        type: 'paragraph',
        paragraph: insertParagraphWire(insert),
      })
      continue
    }
    const block = hostBlock.get(id)
    if (!block || seen.has(block)) continue
    if (block.type === 'paragraph' && removed.has(id)) continue
    seen.add(block)
    result.push(block)
  }
  return result
}

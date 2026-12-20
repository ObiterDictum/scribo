import { useMemo } from 'react'
import type { DocumentModelWire, DocumentStoryWire } from '@scribo/contracts'
import { storyFlowParagraphIds, type LocalInsert } from '@scribo/core'
import { effectiveParagraph } from '@scribo/core'
import type { ExtraRuns } from '@scribo/core'
import { storyBlocks } from '@scribo/core'
import { storyBlocksWithInserts, type LaidOutBlock } from '@scribo/core'
import { paragraphNeighborResolver } from '@scribo/core'

export function useMarginEdit(
  marginEditing: DocumentStoryWire | undefined,
  model: DocumentModelWire,
  inserts: LocalInsert[],
  deletedParagraphIds: string[],
  drafts: Record<string, string> | undefined,
  extraRuns: ExtraRuns,
) {
  return useMemo(() => {
    if (!marginEditing) return undefined
    const marginOrder = storyFlowParagraphIds(
      marginEditing,
      inserts,
      deletedParagraphIds,
    )
    return {
      partName: marginEditing.partName,
      order: marginOrder,
      blocks: storyBlocksWithInserts(storyBlocks(marginEditing), inserts).map(
        (block): LaidOutBlock =>
          block.type === 'table'
            ? block
            : {
                ...block,
                paragraph: effectiveParagraph(
                  block.paragraph,
                  drafts,
                  extraRuns[block.paragraph.id] ?? [],
                ),
              },
      ),
      neighbors: paragraphNeighborResolver({
        model,
        extraRuns,
        inserts,
        deletedParagraphIds,
        paragraphs: marginEditing.paragraphs,
        order: marginOrder,
      }),
    }
  }, [marginEditing, model, inserts, deletedParagraphIds, drafts, extraRuns])
}

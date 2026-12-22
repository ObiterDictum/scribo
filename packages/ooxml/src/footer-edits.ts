import type { DocumentStoryWire } from '@scribo/contracts'

import {
  recordInsertedParagraph,
  type LineageRecorder,
} from './document-lineage'
import { OoxmlError, type OoxmlDocument } from './model'
import { requireEditablePart } from './model-edit-overlay'
import { parseXmlElements } from './parts/overlay'
import { isWord } from './parts/xml-elements'
import { insertFooterReference } from './section-edits'
import {
  addXmlStoryPart,
  appendRelationship,
  ensureMediaContentType,
  nextPackageSyntheticParaId,
  relationshipsPartName,
} from './structure-package'
import {
  buildFooterRootXml,
  FOOTER_CONTENT_TYPE,
  FOOTER_RELATIONSHIP_TYPE,
} from './structure-xml'

/** Later sections without a footer of their own carry on the first one's. */
export function insertFooter(
  document: OoxmlDocument,
  lineage?: { recorder: LineageRecorder; operationIndex: number },
) {
  const story = document.model.stories.find((item) => item.kind === 'document')
  if (!story) throw new OoxmlError('model-node-not-editable')
  const main = requireEditablePart(document, story.partName)
  if (
    document.model.stories.some((item) => item.kind === 'footer') ||
    parseXmlElements(main.overlay.source).some((element) =>
      isWord(element, 'footerReference'),
    )
  ) {
    throw new OoxmlError('invalid-document-edit')
  }

  let index = 1
  while (document.sourceParts.has(`word/footer${String(index)}.xml`)) index += 1
  const name = `footer${String(index)}.xml`
  const partName = `word/${name}`
  const paraId = nextPackageSyntheticParaId(document)
  addXmlStoryPart(document, partName, buildFooterRootXml(paraId), [
    relationshipsPartName(story.partName),
  ])
  ensureMediaContentType(document, partName, 'xml', FOOTER_CONTENT_TYPE)
  const relationship = appendRelationship(document, story.partName, {
    type: FOOTER_RELATIONSHIP_TYPE,
    target: name,
  })
  insertFooterReference(document, relationship.id)

  const footer: DocumentStoryWire = {
    partName,
    kind: 'footer',
    paragraphs: [
      {
        id: `para-w14-${paraId}`,
        sourceParaId: paraId,
        runs: [],
        preservedXmlFragments: ['<w:pPr><w:jc w:val="center"/></w:pPr>'],
      },
    ],
    preservedXmlFragments: [],
    fields: [],
    unanchoredFieldParagraphIds: [],
  }
  document.model.stories.push(footer)
  const [paragraph] = footer.paragraphs
  if (lineage && paragraph) {
    recordInsertedParagraph(lineage.recorder, paragraph, lineage.operationIndex)
  }
}

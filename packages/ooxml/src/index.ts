export {
  documentModelWireSchema,
  TRACKED_DECISION_MAX_IDS,
  type DocumentChangeWire,
  type DocumentFieldWire,
  type DocumentModelWire,
  type DocumentNumberingLevelWire,
  type DocumentNumberingWire,
  type DocumentParagraphWire,
  type DocumentRelationshipWire,
  type DocumentStoryWire,
  type DocumentStyleWire,
  type DocumentTextRunWire,
  type PreservedDocumentXmlFragment,
} from '@scribo/contracts'

export { createBlankDocx } from './blank'
export { isObjectRun, typingPropertiesAfter } from './typed-runs'
export { createSyntheticDocx } from './synthetic-document'
export {
  DEFAULT_OOXML_PACKAGE_LIMITS,
  OOXML_INFLATE_CONCURRENCY,
  OOXML_MAX_COMPRESSION_RATIO,
  OOXML_MAX_ENTRIES,
  OOXML_MAX_ENTRY_UNCOMPRESSED_BYTES,
  OOXML_MAX_UNCOMPRESSED_BYTES,
  OOXML_MIN_RATIO_COMPRESSED_BYTES,
  type OoxmlPackageLimits,
} from './package-limits-defaults'
export {
  assertOoxmlPackageCentralDirectory,
  loadOoxmlZipEntries,
  packageLimitViolationMessage,
} from './package-loader'
export { getActiveInflateCount, mapWithConcurrency } from './inflate-pool'
export { serialiseDocxWithCommentEdit } from './comment-edits'
export { commentsInText } from './comment-carry'
export { dropLostComments } from './lost-comments'
export {
  listNumbers,
  nextListNumber,
  paragraphListLevel,
  paragraphNumPr,
} from './list-numbers'
export {
  withoutTrackedParagraphProperties,
  withoutTrackedRunProperties,
  xmlMarkupEnd,
} from './tracked-history'
export { bareParagraphIds } from './bare-paragraphs'
export { tableParagraphIds } from './table-cell-paragraphs'
export { acceptTablesAndFormatting } from './accept-for-reading'
export { movedTogether, movesAsEdits } from './moves-as-edits'
export { validateCommentAnchor } from './comment-anchors'
export {
  isPackageImagePartName,
  readPackageImageParts,
  requestedImagePartName,
} from './package-part'
export { resolveRelationshipTarget } from './parts/rels'
export { imageExtensionForContentType } from './structure-package'
export {
  buildFootnoteReferenceRunXml,
  buildFootnoteSeparatorXml,
  buildFootnoteXml,
  missingFootnoteStyles,
  buildInlineDrawingXml,
  drawingSizeSupport,
  setDrawingExtent,
  type DrawingSizeSupport,
  FOOTNOTES_PART_NAME,
  buildTableParagraphXml,
  buildTableXml,
  decideTablePlacement,
  IMAGE_RELATIONSHIP_TYPE,
  type TablePlacement,
  type TablePlacementContext,
} from './structure-xml'
export {
  paragraphOutlineLevel,
  tableOfContentsEntries,
  type TableOfContentsEntry,
} from './table-of-contents-entries'
export {
  entryParagraphWire,
  FALLBACK_TAB_POSITION_TWIPS,
  type TocEntry,
} from './table-of-contents-xml'
export {
  tableOfAuthoritiesCitations,
  isGeneratedFieldResultStyle,
  type AuthorityOccurrence,
  type TableOfAuthoritiesEntry,
} from './table-of-authorities-entries'
export {
  tableAuthorityMarkWires,
  toaEntryParagraphWire,
  toaHeadingParagraphWire,
  type ToaEntry,
} from './table-of-authorities-xml'
export { decodeXmlReferences, findXmlTagEnd } from './xml-lexemes'
export {
  fieldInstructionsInXml,
  isTableOfAuthoritiesField,
  tableAuthorityMarkMatches,
} from './field-instructions'
export * from './collaboration-merge'
export {
  combineDocx,
  type AlignableParagraph,
  type AlignedParagraphs,
  type AlignParagraphs,
  type CombinedDocx,
  type CombineChoice,
  type CombineDocxOptions,
  type CombineItem,
} from './combine'
export * from './document-identity'
export { fillMissingIds } from './missing-ids'
export { isParagraphId } from './paragraph-ids'
export * from './document-lineage'
export * from './equivalence'
export * from './model'
export * from './model-run-range-edits'
export type { RunEmphasis } from './model-property-edits'
export {
  patchRunEmphasisXml,
  patchParagraphFormatXml,
} from './model-property-edits'
export { insertPropertyChild, stripPropertyChild } from './property-xml'
export {
  activeSectionXml,
  patchSectionPropertiesXml,
  splitSectionHistory,
  type SectionMarginPatch,
  type SectionPropertiesPatch,
} from './section-xml'
export {
  buildOverrideFragment,
  hasPureStartOverride,
  levelStartOverride,
} from './numbering-edits'
export type { ImportedThreadReply } from './comments-package'
export {
  CUSTOM_PROPERTIES_PART,
  readDocumentMarkings,
} from './parts/custom-properties'
export { writeDocumentMarkings } from './parts/custom-properties-write'
export { readFileId, writeFileId } from './parts/file-id'
export { writeTrackRevisions } from './parts/settings'
export { buildShareSafeDocx, ShareSafeRefusal } from './share-safe-export'
export type { ShareSafeRefusalReason } from './share-safe-refusal'
export * from './model-json'
export * from './parse'
export * from './serialise'
export * from './tracked-change-decisions'

export { parseXmlElements, escapeXmlText } from './parts/overlay'
export {
  attributeValue,
  isWord,
  WORD_NAMESPACE,
  type XmlElement,
} from './parts/xml-elements'

export {
  transformTableXml,
  type TableStructureOperation,
} from './table-structure-edits'

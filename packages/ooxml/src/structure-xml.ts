import type {
  DocumentEditInsertTableOperation,
  DocumentStyleWire,
  TableCellEdit,
} from '@scribo/contracts'

import { escapeXmlAttribute } from './parts/overlay'
import { WORD_NAMESPACE } from './parts/xml-elements'
import { wordRunInnerTextXml } from './text-run-edit'
import { insertRunPropertiesXml } from './model-paragraph-edits'

export const W14_NAMESPACE =
  'http://schemas.microsoft.com/office/word/2010/wordml'
export const IMAGE_RELATIONSHIP_TYPE =
  'http://schemas.openxmlformats.org/officeDocument/2006/relationships/image'
export const HYPERLINK_RELATIONSHIP_TYPE =
  'http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink'
export const FOOTNOTES_RELATIONSHIP_TYPE =
  'http://schemas.openxmlformats.org/officeDocument/2006/relationships/footnotes'
export const FOOTNOTES_CONTENT_TYPE =
  'application/vnd.openxmlformats-officedocument.wordprocessingml.footnotes+xml'
export const FOOTNOTES_PART_NAME = 'word/footnotes.xml'
export const FOOTER_RELATIONSHIP_TYPE =
  'http://schemas.openxmlformats.org/officeDocument/2006/relationships/footer'
export const FOOTER_CONTENT_TYPE =
  'application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml'
export const RELATIONSHIPS_NAMESPACE =
  'http://schemas.openxmlformats.org/officeDocument/2006/relationships'

const EMU_PER_PX = 9525

function pxToEmu(px: number) {
  return Math.round(px * EMU_PER_PX)
}

const TABLE_WIDTH_TWIPS = 9000

const DRAWING_NAMESPACES =
  'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" ' +
  'xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" ' +
  'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" ' +
  'xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"'

export type TablePlacementContext = {
  hasPendingTail: boolean
  hasFollowingBlock: boolean
  followingIsTable: boolean
  followingIsSectionProperties: boolean
  occurrence: number
}

export type TablePlacement = {
  chainAfterPendingTail: boolean
  needsSeparatorParagraph: boolean
  needsTrailingParagraph: boolean
}

export function decideTablePlacement(
  context: TablePlacementContext,
): TablePlacement {
  return {
    chainAfterPendingTail: context.hasPendingTail,
    needsSeparatorParagraph: context.occurrence > 0,
    needsTrailingParagraph:
      !context.hasFollowingBlock ||
      context.followingIsTable ||
      context.followingIsSectionProperties,
  }
}

export function buildTableParagraphXml(
  paraId: string,
  declareNamespace: boolean,
) {
  return declareNamespace
    ? `<w:p xmlns:w14="${W14_NAMESPACE}" w14:paraId="${paraId}"/>`
    : `<w:p w14:paraId="${paraId}"/>`
}

export function tableCellParagraphPropertiesXml(
  paragraph: TableCellEdit['paragraph'],
) {
  if (!paragraph) return ''
  const children: string[] = []
  if (paragraph.styleId) {
    children.push(
      `<w:pStyle w:val="${escapeXmlAttribute(paragraph.styleId)}"/>`,
    )
  }
  if (paragraph.numbering) {
    children.push(
      `<w:numPr><w:ilvl w:val="${String(paragraph.numbering.ilvl)}"/>` +
        `<w:numId w:val="${escapeXmlAttribute(paragraph.numbering.numId)}"/></w:numPr>`,
    )
  }
  const spacing: string[] = []
  if (paragraph.spaceBefore != null) {
    spacing.push(`w:before="${String(paragraph.spaceBefore)}"`)
  }
  if (paragraph.spaceAfter != null) {
    spacing.push(`w:after="${String(paragraph.spaceAfter)}"`)
  }
  if (paragraph.lineSpacing) {
    spacing.push(`w:line="${String(paragraph.lineSpacing.line)}"`)
    if (paragraph.lineSpacing.lineRule) {
      spacing.push(`w:lineRule="${paragraph.lineSpacing.lineRule}"`)
    }
  }
  if (spacing.length > 0) children.push(`<w:spacing ${spacing.join(' ')}/>`)
  if (paragraph.indentation) {
    const indent: string[] = []
    for (const key of ['left', 'right', 'firstLine', 'hanging'] as const) {
      const value = paragraph.indentation[key]
      if (value != null) indent.push(`w:${key}="${String(value)}"`)
    }
    if (indent.length > 0) children.push(`<w:ind ${indent.join(' ')}/>`)
  }
  if (paragraph.alignment != null) {
    children.push(`<w:jc w:val="${escapeXmlAttribute(paragraph.alignment)}"/>`)
  }
  return children.length === 0 ? '' : `<w:pPr>${children.join('')}</w:pPr>`
}

export function tableCellEditContentXml(edit: TableCellEdit) {
  const runs = edit.runs?.length
    ? edit.runs
        .map(
          (run) =>
            `<w:r>${insertRunPropertiesXml('w', run)}${wordRunInnerTextXml('w', run.text)}</w:r>`,
        )
        .join('')
    : edit.text === undefined
      ? ''
      : `<w:r>${wordRunInnerTextXml('w', edit.text)}</w:r>`
  return tableCellParagraphPropertiesXml(edit.paragraph) + runs
}

export function buildTableXml(
  rows: number,
  columns: number,
  cellParaIds: readonly string[],
  cellEdits: DocumentEditInsertTableOperation['cellEdits'] = [],
) {
  const columnWidth = Math.floor(TABLE_WIDTH_TWIPS / columns)
  const grid = `<w:gridCol w:w="${String(columnWidth)}"/>`.repeat(columns)
  let cursor = 0
  const editByCell = new Map(
    cellEdits.map((edit) => [edit.row * columns + edit.column, edit]),
  )
  const cell = () => {
    const index = cursor++
    const edit = editByCell.get(index)
    const content = edit ? tableCellEditContentXml(edit) : ''
    const paragraph =
      content === ''
        ? buildTableParagraphXml(cellParaIds[index] ?? '', false)
        : `<w:p w14:paraId="${cellParaIds[index] ?? ''}">${content}</w:p>`
    return `<w:tc><w:tcPr><w:tcW w:w="${String(columnWidth)}" w:type="dxa"/></w:tcPr>${paragraph}</w:tc>`
  }
  const row = () =>
    `<w:tr>${Array.from({ length: columns }, cell).join('')}</w:tr>`
  return (
    `<w:tbl xmlns:w14="${W14_NAMESPACE}">` +
    `<w:tblPr><w:tblW w:w="5000" w:type="pct"/>` +
    `<w:tblBorders>${['top', 'left', 'bottom', 'right', 'insideH', 'insideV']
      .map(
        (edge) =>
          `<w:${edge} w:val="single" w:sz="4" w:space="0" w:color="auto"/>`,
      )
      .join('')}</w:tblBorders>` +
    `<w:tblCellMar><w:top w:w="0" w:type="dxa"/><w:left w:w="108" w:type="dxa"/><w:bottom w:w="0" w:type="dxa"/><w:right w:w="108" w:type="dxa"/></w:tblCellMar>` +
    `</w:tblPr><w:tblGrid>${grid}</w:tblGrid>${Array.from({ length: rows }, row).join('')}</w:tbl>`
  )
}

export function buildInlineDrawingXml({
  widthPx,
  heightPx,
  relId,
  name,
  docPrId,
}: {
  widthPx: number
  heightPx: number
  relId: string
  name: string
  docPrId: number
}) {
  const cx = pxToEmu(widthPx)
  const cy = pxToEmu(heightPx)
  const id = String(docPrId)
  const escaped = escapeXmlAttribute(name)
  return (
    `<w:drawing ${DRAWING_NAMESPACES}>` +
    `<wp:inline distT="0" distB="0" distL="0" distR="0">` +
    `<wp:extent cx="${String(cx)}" cy="${String(cy)}"/>` +
    `<wp:effectExtent l="0" t="0" r="0" b="0"/>` +
    `<wp:docPr id="${id}" name="${escaped}"/>` +
    `<wp:cNvGraphicFramePr><a:graphicFrameLocks noChangeAspect="1"/></wp:cNvGraphicFramePr>` +
    `<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">` +
    `<pic:pic><pic:nvPicPr><pic:cNvPr id="${id}" name="${escaped}"/><pic:cNvPicPr/></pic:nvPicPr>` +
    `<pic:blipFill><a:blip r:embed="${escapeXmlAttribute(relId)}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>` +
    `<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${String(cx)}" cy="${String(cy)}"/></a:xfrm>` +
    `<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr>` +
    `</pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing>`
  )
}

export type DrawingSizeSupport = 'resizable' | 'floating' | 'unsupported'

export function drawingSizeSupport(xml: string): DrawingSizeSupport {
  if (/<wp:anchor\b/i.test(xml)) return 'floating'
  if (!/<wp:inline\b/i.test(xml) || !/<pic:pic\b/i.test(xml)) {
    return 'unsupported'
  }
  if (/<wpg\b|<wps\b|<mc:AlternateContent\b/i.test(xml)) return 'unsupported'
  return 'resizable'
}

export function setDrawingExtent(
  xml: string,
  size: { widthPx: number; heightPx: number },
) {
  if (drawingSizeSupport(xml) !== 'resizable') return undefined
  const cx = String(pxToEmu(size.widthPx))
  const cy = String(pxToEmu(size.heightPx))
  const extent = /<wp:extent\b[^>]*>/i.exec(xml)?.[0]
  const resizedExtent = extent ? resizeEmuAttributes(extent, cx, cy) : undefined
  if (!extent || !resizedExtent) return undefined
  const resized = xml.replace(extent, resizedExtent)
  const properties = /<pic:spPr\b[\s\S]*?<\/pic:spPr>/i.exec(resized)?.[0]
  const ext = properties ? /<a:ext\b[^>]*>/i.exec(properties)?.[0] : undefined
  const resizedExt = ext ? resizeEmuAttributes(ext, cx, cy) : undefined
  if (!properties || !ext || !resizedExt) return resized
  return resized.replace(properties, properties.replace(ext, resizedExt))
}

function resizeEmuAttributes(tag: string, cx: string, cy: string) {
  if (!/\bcx="\d+"/i.test(tag) || !/\bcy="\d+"/i.test(tag)) return undefined
  return tag
    .replace(/\bcx="\d+"/i, `cx="${cx}"`)
    .replace(/\bcy="\d+"/i, `cy="${cy}"`)
}

const FOOTNOTE_REFERENCE_STYLE = 'FootnoteReference'
const FOOTNOTE_TEXT_STYLE = 'FootnoteText'

export function missingFootnoteStyles(
  styles: readonly DocumentStyleWire[],
): DocumentStyleWire[] {
  const present = new Set(styles.map((style) => style.styleId))
  const basedOn = (styleId: string) =>
    present.has(styleId) ? `<w:basedOn w:val="${styleId}"/>` : ''
  const wires: DocumentStyleWire[] = [
    {
      styleId: FOOTNOTE_TEXT_STYLE,
      ...(present.has('Normal') ? { basedOnStyleId: 'Normal' } : {}),
      sourceFragment:
        `<w:style w:type="paragraph" w:styleId="${FOOTNOTE_TEXT_STYLE}">` +
        `<w:name w:val="footnote text"/>${basedOn('Normal')}` +
        '<w:uiPriority w:val="99"/><w:unhideWhenUsed/>' +
        '<w:pPr><w:spacing w:after="0" w:line="240" w:lineRule="auto"/></w:pPr>' +
        '<w:rPr><w:sz w:val="20"/><w:szCs w:val="20"/></w:rPr></w:style>',
    },
    {
      styleId: FOOTNOTE_REFERENCE_STYLE,
      ...(present.has('DefaultParagraphFont')
        ? { basedOnStyleId: 'DefaultParagraphFont' }
        : {}),
      sourceFragment:
        `<w:style w:type="character" w:styleId="${FOOTNOTE_REFERENCE_STYLE}">` +
        `<w:name w:val="footnote reference"/>${basedOn('DefaultParagraphFont')}` +
        '<w:uiPriority w:val="99"/><w:unhideWhenUsed/>' +
        '<w:rPr><w:vertAlign w:val="superscript"/></w:rPr></w:style>',
    },
  ]
  return wires.filter((wire) => !present.has(wire.styleId))
}

export function buildFootnoteReferenceRunXml(footnoteId: number) {
  return (
    `<w:r><w:rPr><w:rStyle w:val="${FOOTNOTE_REFERENCE_STYLE}"/><w:vertAlign w:val="superscript"/></w:rPr>` +
    `<w:footnoteReference w:id="${String(footnoteId)}"/></w:r>`
  )
}

export function buildFootnoteXml(
  footnoteId: number,
  text: string,
  paraId?: string,
  contentXml = `<w:r>${wordRunInnerTextXml('w', text)}</w:r>`,
) {
  const identity = paraId === undefined ? '' : ` w14:paraId="${paraId}"`
  return (
    `<w:footnote w:id="${String(footnoteId)}">` +
    `<w:p${identity}><w:pPr><w:pStyle w:val="${FOOTNOTE_TEXT_STYLE}"/></w:pPr>` +
    `<w:r><w:rPr><w:rStyle w:val="${FOOTNOTE_REFERENCE_STYLE}"/><w:vertAlign w:val="superscript"/></w:rPr><w:footnoteRef/></w:r>` +
    `${contentXml}</w:p></w:footnote>`
  )
}

export function buildFooterRootXml(paraId: string) {
  return (
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
    `<w:ftr xmlns:w="${WORD_NAMESPACE}" xmlns:w14="${W14_NAMESPACE}">` +
    `<w:p w14:paraId="${paraId}"><w:pPr><w:jc w:val="center"/></w:pPr></w:p>` +
    `</w:ftr>`
  )
}

export function buildFootnotesRootXml() {
  return (
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
    `<w:footnotes xmlns:w="${WORD_NAMESPACE}" xmlns:w14="${W14_NAMESPACE}">` +
    `</w:footnotes>`
  )
}

export function buildFootnoteSeparatorXml(
  footnoteId: number,
  kind: 'separator' | 'continuationSeparator',
  paraId: string,
) {
  return (
    `<w:footnote w:type="${kind}" w:id="${String(footnoteId)}">` +
    `<w:p w14:paraId="${paraId}"><w:r><w:${kind}/></w:r></w:p>` +
    `</w:footnote>`
  )
}

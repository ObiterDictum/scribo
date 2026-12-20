import type { ConformanceCorpusProfileId } from './corpus-manifest'

const OFFICE_REL =
  'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const PACKAGE_REL =
  'http://schemas.openxmlformats.org/package/2006/relationships'
const WORD_NS = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'
const REL_NS =
  'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const W14_NS = 'http://schemas.microsoft.com/office/word/2010/wordml'
const W15_NS = 'http://schemas.microsoft.com/office/word/2012/wordml'
const WP_NS =
  'http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing'
const A_NS = 'http://schemas.openxmlformats.org/drawingml/2006/main'
const PIC_NS = 'http://schemas.openxmlformats.org/drawingml/2006/picture'
const XML_DECL = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'

export const SYNTHETIC_PNG_BYTES = new Uint8Array([
  137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 1, 0,
  0, 0, 1, 8, 6, 0, 0, 0, 31, 21, 196, 137, 0, 0, 0, 13, 73, 68, 65, 84, 8, 215,
  99, 248, 207, 192, 240, 31, 0, 5, 0, 1, 255, 137, 153, 61, 29, 0, 0, 0, 0, 73,
  69, 78, 68, 174, 66, 96, 130,
])

type Relationship = {
  id: string
  type: string
  target: string
  targetMode?: 'External'
}

type ContentTypeOverride = readonly [partName: string, contentType: string]

function compareStrings(left: string, right: string) {
  return left < right ? -1 : left > right ? 1 : 0
}

function escapeXmlAttribute(value: string) {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
}

function contentTypesXml(overrides: readonly ContentTypeOverride[]) {
  const defaults = [
    ['rels', 'application/vnd.openxmlformats-package.relationships+xml'],
    ['xml', 'application/xml'],
    ['png', 'image/png'],
  ] as const
  const sorted = [...overrides].sort(([left], [right]) =>
    compareStrings(left, right),
  )
  return `${XML_DECL}
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
${defaults
  .map(
    ([extension, contentType]) =>
      `  <Default Extension="${extension}" ContentType="${contentType}"/>`,
  )
  .join('\n')}
${sorted
  .map(
    ([partName, contentType]) =>
      `  <Override PartName="${escapeXmlAttribute(partName)}" ContentType="${contentType}"/>`,
  )
  .join('\n')}
</Types>`
}

function relationshipsXml(relationships: readonly Relationship[]) {
  return `${XML_DECL}
<Relationships xmlns="${PACKAGE_REL}">
${relationships
  .map((relationship) => {
    const mode = relationship.targetMode
      ? ` TargetMode="${relationship.targetMode}"`
      : ''
    return `  <Relationship Id="${relationship.id}" Type="${relationship.type}" Target="${escapeXmlAttribute(relationship.target)}"${mode}/>`
  })
  .join('\n')}
</Relationships>`
}

const rootRelationshipsXml = relationshipsXml([
  {
    id: 'rId1',
    type: `${OFFICE_REL}/officeDocument`,
    target: 'word/document.xml',
  },
  {
    id: 'rId2',
    type: `${PACKAGE_REL}/metadata/core-properties`,
    target: 'docProps/core.xml',
  },
  {
    id: 'rId3',
    type: `${OFFICE_REL}/extended-properties`,
    target: 'docProps/app.xml',
  },
])

const corePropertiesXml = `${XML_DECL}
<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
  <dc:title>Scribo OOXML conformance fixture</dc:title>
  <dc:creator>Scribo conformance generator</dc:creator>
  <cp:lastModifiedBy>Scribo conformance generator</cp:lastModifiedBy>
  <dcterms:created xsi:type="dcterms:W3CDTF">2026-08-10T00:00:00Z</dcterms:created>
  <dcterms:modified xsi:type="dcterms:W3CDTF">2026-08-10T00:00:00Z</dcterms:modified>
</cp:coreProperties>`

const appPropertiesXml = `${XML_DECL}
<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties" xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes">
  <Application>Scribo conformance generator</Application>
  <DocSecurity>0</DocSecurity>
  <ScaleCrop>false</ScaleCrop>
  <Company>Alderney Partners LLP</Company>
  <AppVersion>1.0</AppVersion>
</Properties>`

function settingsXml(options: { trackRevisions?: boolean } = {}) {
  const trackRevisions = options.trackRevisions ? '\n  <w:trackRevisions/>' : ''
  return `${XML_DECL}
<w:settings xmlns:w="${WORD_NS}">
  <w:zoom w:percent="100"/>${trackRevisions}
  <w:defaultTabStop w:val="720"/>
  <w:compat>
    <w:compatSetting w:name="compatibilityMode" w:uri="http://schemas.microsoft.com/office/word" w:val="15"/>
  </w:compat>
</w:settings>`
}

const stylesXml = `${XML_DECL}
<w:styles xmlns:w="${WORD_NS}">
  <w:style w:type="paragraph" w:default="1" w:styleId="Normal">
    <w:name w:val="Normal"/>
    <w:qFormat/>
  </w:style>
  <w:style w:type="character" w:default="1" w:styleId="DefaultParagraphFont">
    <w:name w:val="Default Paragraph Font"/>
    <w:uiPriority w:val="1"/>
    <w:semiHidden/>
  </w:style>
  <w:style w:type="paragraph" w:styleId="Heading1">
    <w:name w:val="heading 1"/>
    <w:basedOn w:val="Normal"/>
    <w:next w:val="BodyText"/>
    <w:link w:val="Heading1Char"/>
    <w:qFormat/>
    <w:pPr><w:keepNext/><w:spacing w:before="240" w:after="120"/><w:outlineLvl w:val="0"/></w:pPr>
    <w:rPr><w:b/><w:sz w:val="32"/><w:szCs w:val="32"/></w:rPr>
  </w:style>
  <w:style w:type="character" w:styleId="Heading1Char">
    <w:name w:val="Heading 1 Char"/>
    <w:basedOn w:val="DefaultParagraphFont"/>
    <w:link w:val="Heading1"/>
  </w:style>
  <w:style w:type="paragraph" w:styleId="Heading2">
    <w:name w:val="heading 2"/>
    <w:basedOn w:val="Normal"/>
    <w:next w:val="BodyText"/>
    <w:link w:val="Heading2Char"/>
    <w:qFormat/>
    <w:pPr><w:keepNext/><w:spacing w:before="200" w:after="100"/><w:outlineLvl w:val="1"/></w:pPr>
    <w:rPr><w:b/><w:sz w:val="28"/><w:szCs w:val="28"/></w:rPr>
  </w:style>
  <w:style w:type="character" w:styleId="Heading2Char">
    <w:name w:val="Heading 2 Char"/>
    <w:basedOn w:val="DefaultParagraphFont"/>
    <w:link w:val="Heading2"/>
  </w:style>
  <w:style w:type="paragraph" w:styleId="BodyText">
    <w:name w:val="Body Text"/>
    <w:basedOn w:val="Normal"/>
    <w:qFormat/>
    <w:pPr><w:spacing w:after="120"/></w:pPr>
  </w:style>
  <w:style w:type="paragraph" w:styleId="Quote">
    <w:name w:val="Quote"/>
    <w:basedOn w:val="Normal"/>
    <w:next w:val="BodyText"/>
    <w:qFormat/>
    <w:pPr><w:ind w:left="720" w:right="720"/></w:pPr>
    <w:rPr><w:i/></w:rPr>
  </w:style>
  <w:style w:type="paragraph" w:styleId="FootnoteText">
    <w:name w:val="footnote text"/>
    <w:basedOn w:val="Normal"/>
    <w:rPr><w:sz w:val="18"/></w:rPr>
  </w:style>
  <w:style w:type="character" w:styleId="FootnoteReference">
    <w:name w:val="footnote reference"/>
    <w:basedOn w:val="DefaultParagraphFont"/>
    <w:rPr><w:vertAlign w:val="superscript"/></w:rPr>
  </w:style>
  <w:style w:type="paragraph" w:styleId="EndnoteText">
    <w:name w:val="endnote text"/>
    <w:basedOn w:val="Normal"/>
    <w:rPr><w:sz w:val="18"/></w:rPr>
  </w:style>
  <w:style w:type="character" w:styleId="EndnoteReference">
    <w:name w:val="endnote reference"/>
    <w:basedOn w:val="DefaultParagraphFont"/>
    <w:rPr><w:vertAlign w:val="superscript"/></w:rPr>
  </w:style>
  <w:style w:type="character" w:styleId="Hyperlink">
    <w:name w:val="Hyperlink"/>
    <w:basedOn w:val="DefaultParagraphFont"/>
    <w:rPr><w:color w:val="0563C1"/><w:u w:val="single"/></w:rPr>
  </w:style>
  <w:style w:type="paragraph" w:styleId="CommentText">
    <w:name w:val="annotation text"/>
    <w:basedOn w:val="Normal"/>
    <w:rPr><w:sz w:val="20"/></w:rPr>
  </w:style>
  <w:style w:type="character" w:styleId="CommentReference">
    <w:name w:val="annotation reference"/>
    <w:basedOn w:val="DefaultParagraphFont"/>
    <w:rPr><w:sz w:val="16"/></w:rPr>
  </w:style>
  <w:style w:type="table" w:styleId="TableGrid">
    <w:name w:val="Table Grid"/>
    <w:tblPr>
      <w:tblBorders>
        <w:top w:val="single" w:sz="4" w:space="0" w:color="auto"/>
        <w:left w:val="single" w:sz="4" w:space="0" w:color="auto"/>
        <w:bottom w:val="single" w:sz="4" w:space="0" w:color="auto"/>
        <w:right w:val="single" w:sz="4" w:space="0" w:color="auto"/>
        <w:insideH w:val="single" w:sz="4" w:space="0" w:color="auto"/>
        <w:insideV w:val="single" w:sz="4" w:space="0" w:color="auto"/>
      </w:tblBorders>
    </w:tblPr>
  </w:style>
</w:styles>`

const numberingXml = `${XML_DECL}
<w:numbering xmlns:w="${WORD_NS}">
  <w:abstractNum w:abstractNumId="0">
    <w:multiLevelType w:val="multilevel"/>
    <w:lvl w:ilvl="0">
      <w:start w:val="1"/>
      <w:numFmt w:val="decimal"/>
      <w:lvlText w:val="%1."/>
      <w:lvlJc w:val="left"/>
      <w:pPr><w:ind w:left="720" w:hanging="720"/></w:pPr>
      <w:rPr><w:b/></w:rPr>
    </w:lvl>
    <w:lvl w:ilvl="1">
      <w:start w:val="1"/>
      <w:numFmt w:val="decimal"/>
      <w:lvlText w:val="%1.%2"/>
      <w:lvlJc w:val="left"/>
      <w:pPr><w:ind w:left="1440" w:hanging="720"/></w:pPr>
    </w:lvl>
    <w:lvl w:ilvl="2">
      <w:start w:val="1"/>
      <w:numFmt w:val="lowerLetter"/>
      <w:lvlText w:val="%1.%2(%3)"/>
      <w:lvlJc w:val="left"/>
      <w:pPr><w:ind w:left="2160" w:hanging="720"/></w:pPr>
    </w:lvl>
  </w:abstractNum>
  <w:num w:numId="1">
    <w:abstractNumId w:val="0"/>
  </w:num>
</w:numbering>`

const documentNamespaceAttributes = [
  `xmlns:w="${WORD_NS}"`,
  `xmlns:r="${REL_NS}"`,
  `xmlns:w14="${W14_NS}"`,
  `xmlns:wp="${WP_NS}"`,
  `xmlns:a="${A_NS}"`,
  `xmlns:pic="${PIC_NS}"`,
].join(' ')

function documentXml(body: string) {
  return `${XML_DECL}
<w:document ${documentNamespaceAttributes}>
  <w:body>
${body}
  </w:body>
</w:document>`
}

function sectionPropertiesXml(options: {
  headerId?: string
  footerId?: string
  landscape?: boolean
  sectionBreak?: boolean
}) {
  const header = options.headerId
    ? `<w:headerReference w:type="default" r:id="${options.headerId}"/>`
    : ''
  const footer = options.footerId
    ? `<w:footerReference w:type="default" r:id="${options.footerId}"/>`
    : ''
  const breakType = options.sectionBreak ? '<w:type w:val="nextPage"/>' : ''
  const pageSize = options.landscape
    ? '<w:pgSz w:w="15840" w:h="12240" w:orient="landscape"/>'
    : '<w:pgSz w:w="12240" w:h="15840"/>'
  return `<w:sectPr>${header}${footer}${breakType}${pageSize}<w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="720" w:footer="720" w:gutter="0"/></w:sectPr>`
}

function headerXml(text: string) {
  return `${XML_DECL}
<w:hdr xmlns:w="${WORD_NS}">
  <w:p><w:pPr><w:pStyle w:val="BodyText"/></w:pPr><w:r><w:t>${text}</w:t></w:r></w:p>
</w:hdr>`
}

function footerXml(text: string) {
  return `${XML_DECL}
<w:ftr xmlns:w="${WORD_NS}">
  <w:p><w:pPr><w:pStyle w:val="BodyText"/><w:jc w:val="center"/></w:pPr><w:r><w:t>${text} </w:t></w:r><w:fldSimple w:instr=" PAGE "><w:r><w:t>1</w:t></w:r></w:fldSimple></w:p>
</w:ftr>`
}

function buildMetadataParts(overrides: readonly ContentTypeOverride[]) {
  return {
    '[Content_Types].xml': contentTypesXml(overrides),
    '_rels/.rels': rootRelationshipsXml,
    'docProps/core.xml': corePropertiesXml,
    'docProps/app.xml': appPropertiesXml,
  }
}

const coreOverride: ContentTypeOverride = [
  '/docProps/core.xml',
  'application/vnd.openxmlformats-package.core-properties+xml',
]
const appOverride: ContentTypeOverride = [
  '/docProps/app.xml',
  'application/vnd.openxmlformats-officedocument.extended-properties+xml',
]
const stylesOverride: ContentTypeOverride = [
  '/word/styles.xml',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml',
]
const documentOverride: ContentTypeOverride = [
  '/word/document.xml',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml',
]
const settingsOverride: ContentTypeOverride = [
  '/word/settings.xml',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.settings+xml',
]

function documentRelationshipsXml(relationships: readonly Relationship[]) {
  return relationshipsXml(relationships)
}

function numberedClausesParts() {
  const body = [
    '<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Northbridge Holdings Ltd — Master Services Agreement</w:t></w:r></w:p>',
    '<w:p><w:pPr><w:pStyle w:val="BodyText"/></w:pPr><w:r><w:t>This agreement is made between </w:t></w:r><w:bookmarkStart w:id="1" w:name="Northbridge"/><w:r><w:t>Northbridge Holdings Ltd</w:t></w:r><w:bookmarkEnd w:id="1"/><w:r><w:t> and </w:t></w:r><w:bookmarkStart w:id="2" w:name="Alderney"/><w:r><w:t>Alderney Partners LLP</w:t></w:r><w:bookmarkEnd w:id="2"/><w:r><w:t> (together, the Parties).</w:t></w:r></w:p>',
    '<w:p><w:pPr><w:pStyle w:val="Heading1"/><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr></w:pPr><w:r><w:t>Definitions and Interpretation</w:t></w:r></w:p>',
    '<w:p><w:pPr><w:numPr><w:ilvl w:val="1"/><w:numId w:val="1"/></w:numPr></w:pPr><w:r><w:t>In this Agreement, the following definitions apply.</w:t></w:r></w:p>',
    '<w:p><w:pPr><w:numPr><w:ilvl w:val="2"/><w:numId w:val="1"/></w:numPr></w:pPr><w:bookmarkStart w:id="3" w:name="Agreement"/><w:r><w:t>Agreement</w:t></w:r><w:bookmarkEnd w:id="3"/><w:r><w:t> means the terms set out in this document.</w:t></w:r></w:p>',
    '<w:p><w:pPr><w:numPr><w:ilvl w:val="2"/><w:numId w:val="1"/></w:numPr></w:pPr><w:bookmarkStart w:id="4" w:name="EffectiveDate"/><w:r><w:t>Effective Date</w:t></w:r><w:bookmarkEnd w:id="4"/><w:r><w:t> means the date stated for </w:t></w:r><w:fldSimple w:instr=" REF Northbridge \\h "><w:r><w:t>Northbridge Holdings Ltd</w:t></w:r></w:fldSimple><w:r><w:t>.</w:t></w:r></w:p>',
    '<w:p><w:pPr><w:pStyle w:val="Heading1"/><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr></w:pPr><w:r><w:t>Services</w:t></w:r></w:p>',
    '<w:p><w:pPr><w:numPr><w:ilvl w:val="1"/><w:numId w:val="1"/></w:numPr></w:pPr><w:r><w:t>Alderney Partners LLP shall provide the services described in the </w:t></w:r><w:fldSimple w:instr=" REF Agreement \\h "><w:r><w:t>Agreement</w:t></w:r></w:fldSimple><w:r><w:t>.</w:t></w:r></w:p>',
    `    ${sectionPropertiesXml({})}`,
  ].join('\n    ')

  return {
    ...buildMetadataParts([
      coreOverride,
      appOverride,
      documentOverride,
      stylesOverride,
      [
        '/word/numbering.xml',
        'application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml',
      ],
    ]),
    'word/document.xml': documentXml(body),
    'word/_rels/document.xml.rels': documentRelationshipsXml([
      {
        id: 'rId1',
        type: `${OFFICE_REL}/styles`,
        target: 'styles.xml',
      },
      {
        id: 'rId2',
        type: `${OFFICE_REL}/numbering`,
        target: 'numbering.xml',
      },
    ]),
    'word/styles.xml': stylesXml,
    'word/numbering.xml': numberingXml,
  }
}

function mixedStylesParts() {
  const body = [
    '<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Alderney Partners LLP — Review Notes</w:t></w:r></w:p>',
    '<w:p><w:pPr><w:pStyle w:val="Heading2"/></w:pPr><w:r><w:t>Executive Summary</w:t></w:r></w:p>',
    '<w:p><w:pPr><w:pStyle w:val="BodyText"/></w:pPr><w:r><w:t>Prepared for </w:t></w:r><w:r><w:rPr><w:b/></w:rPr><w:t>Northbridge Holdings Ltd</w:t></w:r><w:r><w:t> by </w:t></w:r><w:r><w:rPr><w:i/></w:rPr><w:t>Alex Example</w:t></w:r><w:r><w:t>.</w:t></w:r></w:p>',
    '<w:p><w:pPr><w:pStyle w:val="BodyText"/><w:tabs><w:tab w:val="left" w:pos="3600"/><w:tab w:val="right" w:pos="9000" w:leader="dot"/></w:tabs></w:pPr><w:r><w:t>Lead reviewer</w:t></w:r><w:r><w:tab/></w:r><w:r><w:t>Alex Example</w:t></w:r><w:r><w:tab/></w:r><w:r><w:t>10 August 2026</w:t></w:r></w:p>',
    '<w:p><w:pPr><w:pStyle w:val="Quote"/></w:pPr><w:r><w:t>“The parties shall act in good faith.”</w:t></w:r></w:p>',
    '<w:p><w:pPr><w:pStyle w:val="BodyText"/></w:pPr><w:r><w:t>Formatting probe: </w:t></w:r><w:r><w:rPr><w:u w:val="single"/></w:rPr><w:t>underlined</w:t></w:r><w:r><w:t>, </w:t></w:r><w:r><w:rPr><w:color w:val="1F4E79"/></w:rPr><w:t>coloured</w:t></w:r><w:r><w:t>, and </w:t></w:r><w:r><w:rPr><w:sz w:val="28"/><w:szCs w:val="28"/></w:rPr><w:t>larger text</w:t></w:r><w:r><w:t>.</w:t></w:r></w:p>',
    '<w:p><w:pPr><w:jc w:val="both"/></w:pPr><w:r><w:rPr><w:b/><w:i/><w:u w:val="single"/><w:color w:val="7030A0"/><w:sz w:val="24"/></w:rPr><w:t>Combined direct formatting</w:t></w:r><w:r><w:t> sits beside ordinary body text.</w:t></w:r></w:p>',
    `    ${sectionPropertiesXml({})}`,
  ].join('\n    ')

  return {
    ...buildMetadataParts([
      coreOverride,
      appOverride,
      documentOverride,
      stylesOverride,
    ]),
    'word/document.xml': documentXml(body),
    'word/_rels/document.xml.rels': documentRelationshipsXml([
      {
        id: 'rId1',
        type: `${OFFICE_REL}/styles`,
        target: 'styles.xml',
      },
    ]),
    'word/styles.xml': stylesXml,
  }
}

function trackedChangesParts() {
  const body = [
    '<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Northbridge Holdings Ltd — Audit Rights</w:t></w:r></w:p>',
    '<w:p><w:pPr><w:pStyle w:val="BodyText"/></w:pPr><w:r><w:t>Northbridge Holdings Ltd retains the right to audit Alderney Partners LLP on reasonable notice.</w:t></w:r></w:p>',
    '<w:p><w:pPr><w:pStyle w:val="BodyText"/></w:pPr><w:ins w:id="10" w:author="Alex Example" w:date="2026-08-10T00:00:00Z"><w:r><w:t>Inserted clause text </w:t></w:r></w:ins><w:del w:id="11" w:author="Jordan Example" w:date="2026-08-10T00:00:00Z"><w:r><w:delText>Deleted clause text</w:delText></w:r></w:del></w:p>',
    '<w:p><w:pPr><w:pStyle w:val="BodyText"/></w:pPr><w:moveFromRangeStart w:id="20" w:name="move1" w:author="Alex Example" w:date="2026-08-10T00:00:00Z"/><w:moveFrom w:id="12" w:author="Alex Example" w:date="2026-08-10T00:00:00Z"><w:r><w:delText>Moved source text</w:delText></w:r></w:moveFrom><w:moveFromRangeEnd w:id="20"/><w:moveToRangeStart w:id="21" w:name="move1" w:author="Jordan Example" w:date="2026-08-10T00:00:00Z"/><w:moveTo w:id="13" w:author="Jordan Example" w:date="2026-08-10T00:00:00Z"><w:r><w:t>Moved destination text</w:t></w:r></w:moveTo><w:moveToRangeEnd w:id="21"/></w:p>',
    '<w:p><w:pPr><w:pStyle w:val="BodyText"/><w:pPrChange w:id="14" w:author="Alex Example" w:date="2026-08-10T00:00:00Z"><w:pPr><w:jc w:val="center"/></w:pPr></w:pPrChange></w:pPr><w:r><w:rPr><w:rPrChange w:id="15" w:author="Jordan Example" w:date="2026-08-10T00:00:00Z"><w:rPr><w:b/></w:rPr></w:rPrChange></w:rPr><w:t>Tracked formatting change</w:t></w:r></w:p>',
    `    ${sectionPropertiesXml({})}`,
  ].join('\n    ')

  return {
    ...buildMetadataParts([
      coreOverride,
      appOverride,
      documentOverride,
      stylesOverride,
      settingsOverride,
    ]),
    'word/document.xml': documentXml(body),
    'word/_rels/document.xml.rels': documentRelationshipsXml([
      {
        id: 'rId1',
        type: `${OFFICE_REL}/styles`,
        target: 'styles.xml',
      },
      {
        id: 'rId2',
        type: `${OFFICE_REL}/settings`,
        target: 'settings.xml',
      },
    ]),
    'word/styles.xml': stylesXml,
    'word/settings.xml': settingsXml({ trackRevisions: true }),
  }
}

function commentsParts() {
  const body = [
    '<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Northbridge Holdings Ltd — Draft Review</w:t></w:r></w:p>',
    '<w:p><w:pPr><w:pStyle w:val="BodyText"/></w:pPr><w:commentRangeStart w:id="0"/><w:r><w:t>The parties agree that </w:t></w:r><w:r><w:rPr><w:b/></w:rPr><w:t>Alderney Partners LLP</w:t></w:r><w:r><w:t> shall deliver the report within ten Business Days.</w:t></w:r><w:commentRangeEnd w:id="0"/><w:r><w:rPr><w:rStyle w:val="CommentReference"/></w:rPr><w:commentReference w:id="0"/></w:r></w:p>',
    '<w:p><w:pPr><w:pStyle w:val="BodyText"/></w:pPr><w:commentRangeStart w:id="1"/><w:r><w:t>This obligation survives termination and binds </w:t></w:r></w:p>',
    '<w:p><w:pPr><w:pStyle w:val="BodyText"/></w:pPr><w:r><w:t>Northbridge Holdings Ltd</w:t></w:r><w:r><w:t> and its permitted successors.</w:t></w:r><w:commentRangeEnd w:id="1"/><w:r><w:rPr><w:rStyle w:val="CommentReference"/></w:rPr><w:commentReference w:id="1"/></w:r></w:p>',
    '<w:p><w:pPr><w:pStyle w:val="BodyText"/></w:pPr><w:r><w:t>Notices must be sent to </w:t></w:r><w:commentRangeStart w:id="2"/><w:r><w:t>Alex Example</w:t></w:r><w:r><w:t> at the registered office.</w:t></w:r><w:commentRangeEnd w:id="2"/><w:r><w:rPr><w:rStyle w:val="CommentReference"/></w:rPr><w:commentReference w:id="2"/></w:r></w:p>',
    '<w:p><w:pPr><w:pStyle w:val="BodyText"/></w:pPr><w:r><w:rPr><w:b/></w:rPr><w:t>Signed for and on behalf of Northbridge Holdings Ltd.</w:t></w:r></w:p>',
    `    ${sectionPropertiesXml({})}`,
  ].join('\n    ')

  const commentsXml = `${XML_DECL}
<w:comments xmlns:w="${WORD_NS}" xmlns:w14="${W14_NS}">
  <w:comment w:id="0" w:author="Alex Example" w:date="2026-08-10T00:00:00Z" w:initials="AE">
    <w:p w14:paraId="1A2B3C40" w14:textId="00000001"><w:r><w:t>Please confirm the reporting period for this synthetic template.</w:t></w:r></w:p>
  </w:comment>
  <w:comment w:id="1" w:author="Jordan Example" w:date="2026-08-10T00:00:00Z" w:initials="JE">
    <w:p w14:paraId="1A2B3C41" w14:textId="00000002"><w:r><w:t>Confirmed: ten Business Days from the Effective Date.</w:t></w:r></w:p>
  </w:comment>
  <w:comment w:id="2" w:author="Alex Example" w:date="2026-08-10T00:00:00Z" w:initials="AE">
    <w:p w14:paraId="1A2B3C42" w14:textId="00000003"><w:r><w:t>This survival clause spans two paragraphs on purpose.</w:t></w:r></w:p>
  </w:comment>
  <w:comment w:id="3" w:author="Jordan Example" w:date="2026-08-10T00:00:00Z" w:initials="JE">
    <w:p w14:paraId="1A2B3C43" w14:textId="00000004"><w:r><w:t>Agreed; the survival wording is intentional.</w:t></w:r></w:p>
  </w:comment>
  <w:comment w:id="4" w:author="Jordan Example" w:date="2026-08-10T00:00:00Z" w:initials="JE">
    <w:p w14:paraId="1A2B3C44" w14:textId="00000005"><w:r><w:t>Use the registered office shown in the synthetic records.</w:t></w:r></w:p>
  </w:comment>
</w:comments>`

  const commentsExtendedXml = `${XML_DECL}
<w15:commentsEx xmlns:w15="${W15_NS}">
  <w15:commentEx w15:paraId="1A2B3C41" w15:paraIdParent="1A2B3C40" w15:done="0"/>
  <w15:commentEx w15:paraId="1A2B3C42" w15:done="1"/>
  <w15:commentEx w15:paraId="1A2B3C43" w15:paraIdParent="1A2B3C42" w15:done="0"/>
</w15:commentsEx>`

  return {
    ...buildMetadataParts([
      coreOverride,
      appOverride,
      documentOverride,
      stylesOverride,
      [
        '/word/comments.xml',
        'application/vnd.openxmlformats-officedocument.wordprocessingml.comments+xml',
      ],
      [
        '/word/commentsExtended.xml',
        'application/vnd.openxmlformats-officedocument.wordprocessingml.commentsExtended+xml',
      ],
    ]),
    'word/document.xml': documentXml(body),
    'word/_rels/document.xml.rels': documentRelationshipsXml([
      {
        id: 'rId1',
        type: `${OFFICE_REL}/styles`,
        target: 'styles.xml',
      },
      {
        id: 'rId2',
        type: `${OFFICE_REL}/comments`,
        target: 'comments.xml',
      },
      {
        id: 'rId3',
        type: 'http://schemas.microsoft.com/office/2011/relationships/commentsExtended',
        target: 'commentsExtended.xml',
      },
    ]),
    'word/styles.xml': stylesXml,
    'word/comments.xml': commentsXml,
    'word/commentsExtended.xml': commentsExtendedXml,
  }
}

function sectionsNotesParts() {
  const body = [
    '<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Northbridge Holdings Ltd — Execution Version</w:t></w:r></w:p>',
    '<w:p><w:pPr><w:pStyle w:val="BodyText"/></w:pPr><w:r><w:t>This synthetic execution version records </w:t></w:r><w:r><w:rPr><w:rStyle w:val="FootnoteReference"/></w:rPr><w:footnoteReference w:id="1"/></w:r><w:r><w:t> the first section.</w:t></w:r></w:p>',
    '<w:p><w:pPr><w:pStyle w:val="BodyText"/></w:pPr><w:r><w:t>Second footnote reference</w:t></w:r><w:r><w:rPr><w:rStyle w:val="FootnoteReference"/></w:rPr><w:footnoteReference w:id="2"/></w:r><w:r><w:t>.</w:t></w:r></w:p>',
    `<w:p><w:pPr><w:pStyle w:val="Heading1"/>${sectionPropertiesXml({ headerId: 'rId2', footerId: 'rId3', sectionBreak: true })}</w:pPr><w:r><w:t>Section break after the first section.</w:t></w:r></w:p>`,
    '<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Second Section</w:t></w:r></w:p>',
    '<w:p><w:pPr><w:pStyle w:val="BodyText"/></w:pPr><w:r><w:t>Endnote reference: </w:t></w:r><w:r><w:rPr><w:rStyle w:val="EndnoteReference"/></w:rPr><w:endnoteReference w:id="1"/></w:r><w:r><w:t>.</w:t></w:r></w:p>',
    '<w:p><w:pPr><w:pStyle w:val="BodyText"/></w:pPr><w:r><w:br w:type="page"/></w:r><w:r><w:t>Text after an explicit page break.</w:t></w:r></w:p>',
    `<w:p><w:pPr><w:pStyle w:val="BodyText"/>${sectionPropertiesXml({ headerId: 'rId4', footerId: 'rId5', landscape: true, sectionBreak: true })}</w:pPr><w:r><w:t>Section break after the landscape section.</w:t></w:r></w:p>`,
    '<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Third Section</w:t></w:r></w:p>',
    '<w:p><w:pPr><w:pStyle w:val="BodyText"/></w:pPr><w:r><w:t>Alderney Partners LLP signs as witness.</w:t></w:r></w:p>',
    `    ${sectionPropertiesXml({ headerId: 'rId2', footerId: 'rId3' })}`,
  ].join('\n    ')

  const footnotesXml = `${XML_DECL}
<w:footnotes xmlns:w="${WORD_NS}">
  <w:footnote w:type="separator" w:id="-1"><w:p><w:r><w:separator/></w:r></w:p></w:footnote>
  <w:footnote w:type="continuationSeparator" w:id="0"><w:p><w:r><w:continuationSeparator/></w:r></w:p></w:footnote>
  <w:footnote w:id="1">
    <w:p><w:pPr><w:pStyle w:val="FootnoteText"/></w:pPr><w:r><w:rPr><w:rStyle w:val="FootnoteReference"/></w:rPr><w:footnoteRef/></w:r><w:r><w:t> Alex Example confirms the synthetic delivery date.</w:t></w:r></w:p>
  </w:footnote>
  <w:footnote w:id="2">
    <w:p><w:pPr><w:pStyle w:val="FootnoteText"/></w:pPr><w:r><w:rPr><w:rStyle w:val="FootnoteReference"/></w:rPr><w:footnoteRef/></w:r><w:r><w:t> Jordan Example confirms the review period.</w:t></w:r></w:p>
  </w:footnote>
</w:footnotes>`

  const endnotesXml = `${XML_DECL}
<w:endnotes xmlns:w="${WORD_NS}">
  <w:endnote w:type="separator" w:id="-1"><w:p><w:r><w:separator/></w:r></w:p></w:endnote>
  <w:endnote w:type="continuationSeparator" w:id="0"><w:p><w:r><w:continuationSeparator/></w:r></w:p></w:endnote>
  <w:endnote w:id="1">
    <w:p><w:pPr><w:pStyle w:val="EndnoteText"/></w:pPr><w:r><w:rPr><w:rStyle w:val="EndnoteReference"/></w:rPr><w:endnoteRef/></w:r><w:r><w:t> This synthetic endnote records the landscape schedule.</w:t></w:r></w:p>
  </w:endnote>
</w:endnotes>`

  return {
    ...buildMetadataParts([
      coreOverride,
      appOverride,
      documentOverride,
      stylesOverride,
      [
        '/word/header1.xml',
        'application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml',
      ],
      [
        '/word/header2.xml',
        'application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml',
      ],
      [
        '/word/footer1.xml',
        'application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml',
      ],
      [
        '/word/footer2.xml',
        'application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml',
      ],
      [
        '/word/footnotes.xml',
        'application/vnd.openxmlformats-officedocument.wordprocessingml.footnotes+xml',
      ],
      [
        '/word/endnotes.xml',
        'application/vnd.openxmlformats-officedocument.wordprocessingml.endnotes+xml',
      ],
    ]),
    'word/document.xml': documentXml(body),
    'word/_rels/document.xml.rels': documentRelationshipsXml([
      {
        id: 'rId1',
        type: `${OFFICE_REL}/styles`,
        target: 'styles.xml',
      },
      {
        id: 'rId2',
        type: `${OFFICE_REL}/header`,
        target: 'header1.xml',
      },
      {
        id: 'rId3',
        type: `${OFFICE_REL}/footer`,
        target: 'footer1.xml',
      },
      {
        id: 'rId4',
        type: `${OFFICE_REL}/header`,
        target: 'header2.xml',
      },
      {
        id: 'rId5',
        type: `${OFFICE_REL}/footer`,
        target: 'footer2.xml',
      },
      {
        id: 'rId6',
        type: `${OFFICE_REL}/footnotes`,
        target: 'footnotes.xml',
      },
      {
        id: 'rId7',
        type: `${OFFICE_REL}/endnotes`,
        target: 'endnotes.xml',
      },
    ]),
    'word/styles.xml': stylesXml,
    'word/header1.xml': headerXml('Northbridge Holdings Ltd — Confidential'),
    'word/header2.xml': headerXml('Alderney Partners LLP — Landscape Schedule'),
    'word/footer1.xml': footerXml('Alderney Partners LLP | Page'),
    'word/footer2.xml': footerXml('Landscape footer | Page'),
    'word/footnotes.xml': footnotesXml,
    'word/endnotes.xml': endnotesXml,
  }
}

function tablesFieldsParts() {
  const body = [
    '<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Northbridge Holdings Ltd — Authorities and Schedules</w:t></w:r></w:p>',
    '<w:p><w:pPr><w:pStyle w:val="BodyText"/></w:pPr><w:r><w:t>All defined terms have the meanings given in this synthetic template.</w:t></w:r></w:p>',
    '<w:p><w:pPr><w:pStyle w:val="Heading2"/></w:pPr><w:r><w:t>Contents</w:t></w:r></w:p>',
    '<w:p><w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve"> TOC \\o "1-3" \\h \\z \\u </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:t>Table of Contents</w:t></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r></w:p>',
    '<w:p><w:pPr><w:pStyle w:val="Heading2"/></w:pPr><w:r><w:t>Table of Authorities</w:t></w:r></w:p>',
    '<w:p><w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve"> TOA \\h \\c "1" \\p </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:t>Table of Authorities</w:t></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r></w:p>',
    '<w:p><w:pPr><w:pStyle w:val="BodyText"/></w:pPr><w:r><w:t>Authority: Northbridge Holdings Ltd v Alderney Partners LLP [2026] SCR 1</w:t></w:r><w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve"> TA \\l "[2026] SCR 1" \\s "Case" \\c 1 </w:instrText></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r></w:p>',
    '<w:p><w:pPr><w:pStyle w:val="BodyText"/></w:pPr><w:r><w:t>Reference: </w:t></w:r><w:hyperlink r:id="rId6" w:history="1"><w:r><w:rPr><w:rStyle w:val="Hyperlink"/></w:rPr><w:t>Northbridge Holdings Ltd filing index</w:t></w:r></w:hyperlink></w:p>',
    '<w:p><w:pPr><w:pStyle w:val="BodyText"/></w:pPr><w:r><w:t>Synthetic embedded mark:</w:t></w:r></w:p>',
    '<w:p><w:pPr><w:pStyle w:val="BodyText"/></w:pPr><w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="9525" cy="9525"/><wp:docPr id="1" name="Synthetic mark"/><wp:cNvGraphicFramePr><a:graphicFrameLocks noChangeAspect="1"/></wp:cNvGraphicFramePr><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="0" name="synthetic-mark.png"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="rId7"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="9525" cy="9525"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>',
    '<w:p><w:pPr><w:pStyle w:val="Heading2"/></w:pPr><w:r><w:t>Schedules</w:t></w:r></w:p>',
    '<w:tbl>',
    '  <w:tblPr>',
    '    <w:tblStyle w:val="TableGrid"/>',
    '    <w:tblW w:w="9360" w:type="dxa"/>',
    '    <w:tblBorders>',
    '      <w:top w:val="single" w:sz="4" w:space="0" w:color="auto"/>',
    '      <w:left w:val="single" w:sz="4" w:space="0" w:color="auto"/>',
    '      <w:bottom w:val="single" w:sz="4" w:space="0" w:color="auto"/>',
    '      <w:right w:val="single" w:sz="4" w:space="0" w:color="auto"/>',
    '      <w:insideH w:val="single" w:sz="4" w:space="0" w:color="auto"/>',
    '      <w:insideV w:val="single" w:sz="4" w:space="0" w:color="auto"/>',
    '    </w:tblBorders>',
    '    <w:tblLook w:val="04A0" w:firstRow="1" w:lastRow="0" w:firstColumn="1" w:lastColumn="0" w:noHBand="0" w:noVBand="1"/>',
    '  </w:tblPr>',
    '  <w:tblGrid><w:gridCol w:w="3120"/><w:gridCol w:w="3120"/><w:gridCol w:w="3120"/></w:tblGrid>',
    '  <w:tr>',
    '    <w:trPr><w:tblHeader/></w:trPr>',
    '    <w:tc><w:tcPr><w:tcW w:w="3120" w:type="dxa"/></w:tcPr><w:p><w:r><w:t>Party</w:t></w:r></w:p></w:tc>',
    '    <w:tc><w:tcPr><w:tcW w:w="3120" w:type="dxa"/></w:tcPr><w:p><w:r><w:t>Role</w:t></w:r></w:p></w:tc>',
    '    <w:tc><w:tcPr><w:tcW w:w="3120" w:type="dxa"/></w:tcPr><w:p><w:r><w:t>Status</w:t></w:r></w:p></w:tc>',
    '  </w:tr>',
    '  <w:tr>',
    '    <w:tc><w:tcPr><w:tcW w:w="3120" w:type="dxa"/><w:vMerge w:val="restart"/></w:tcPr><w:p><w:r><w:t>Northbridge Holdings Ltd</w:t></w:r></w:p></w:tc>',
    '    <w:tc><w:tcPr><w:tcW w:w="6240" w:type="dxa"/><w:gridSpan w:val="2"/></w:tcPr><w:p><w:r><w:t>Lead counterparty</w:t></w:r></w:p></w:tc>',
    '  </w:tr>',
    '  <w:tr>',
    '    <w:tc><w:tcPr><w:tcW w:w="3120" w:type="dxa"/><w:vMerge/></w:tcPr><w:p/></w:tc>',
    '    <w:tc><w:tcPr><w:tcW w:w="3120" w:type="dxa"/></w:tcPr><w:p><w:r><w:t>Alderney Partners LLP</w:t></w:r></w:p></w:tc>',
    '    <w:tc><w:tcPr><w:tcW w:w="3120" w:type="dxa"/></w:tcPr><w:p><w:r><w:t>Signed</w:t></w:r></w:p></w:tc>',
    '  </w:tr>',
    '  <w:tr>',
    '    <w:tc><w:tcPr><w:tcW w:w="3120" w:type="dxa"/></w:tcPr><w:p><w:r><w:t>Jordan Example</w:t></w:r></w:p></w:tc>',
    '    <w:tc><w:tcPr><w:tcW w:w="6240" w:type="dxa"/><w:gridSpan w:val="2"/></w:tcPr><w:p><w:r><w:t>Witness</w:t></w:r></w:p></w:tc>',
    '  </w:tr>',
    '</w:tbl>',
    '<w:p><w:pPr><w:pStyle w:val="BodyText"/></w:pPr><w:r><w:t>End of synthetic bundle.</w:t></w:r></w:p>',
    `    ${sectionPropertiesXml({})}`,
  ].join('\n    ')

  const themeXml = `${XML_DECL}
<a:theme xmlns:a="${A_NS}" name="Scribo Conformance">
  <a:themeElements>
    <a:clrScheme name="Scribo Conformance">
      <a:dk1><a:sysClr val="windowText" lastClr="000000"/></a:dk1>
      <a:lt1><a:sysClr val="window" lastClr="FFFFFF"/></a:lt1>
      <a:dk2><a:srgbClr val="1F4E79"/></a:dk2>
      <a:lt2><a:srgbClr val="D9E2F3"/></a:lt2>
      <a:accent1><a:srgbClr val="2E74B5"/></a:accent1>
      <a:accent2><a:srgbClr val="70AD47"/></a:accent2>
      <a:accent3><a:srgbClr val="ED7D31"/></a:accent3>
      <a:accent4><a:srgbClr val="FFC000"/></a:accent4>
      <a:accent5><a:srgbClr val="5B9BD5"/></a:accent5>
      <a:accent6><a:srgbClr val="A5A5A5"/></a:accent6>
      <a:hlink><a:srgbClr val="0563C1"/></a:hlink>
      <a:folHlink><a:srgbClr val="954F72"/></a:folHlink>
    </a:clrScheme>
    <a:fontScheme name="Scribo Conformance">
      <a:majorFont><a:latin typeface="Arial"/><a:ea typeface=""/><a:cs typeface=""/></a:majorFont>
      <a:minorFont><a:latin typeface="Arial"/><a:ea typeface=""/><a:cs typeface=""/></a:minorFont>
    </a:fontScheme>
    <a:fmtScheme name="Scribo Conformance">
      <a:fillStyleLst>
        <a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill>
        <a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill>
        <a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill>
      </a:fillStyleLst>
      <a:lnStyleLst>
        <a:ln w="9525"><a:solidFill><a:srgbClr val="000000"/></a:solidFill></a:ln>
        <a:ln w="9525"><a:solidFill><a:srgbClr val="000000"/></a:solidFill></a:ln>
        <a:ln w="9525"><a:solidFill><a:srgbClr val="000000"/></a:solidFill></a:ln>
      </a:lnStyleLst>
      <a:effectStyleLst>
        <a:effectStyle><a:effectLst/></a:effectStyle>
        <a:effectStyle><a:effectLst/></a:effectStyle>
        <a:effectStyle><a:effectLst/></a:effectStyle>
      </a:effectStyleLst>
      <a:bgFillStyleLst>
        <a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill>
        <a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill>
        <a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill>
      </a:bgFillStyleLst>
    </a:fmtScheme>
  </a:themeElements>
</a:theme>`

  const fontTableXml = `${XML_DECL}
<w:fonts xmlns:w="${WORD_NS}">
  <w:font w:name="Arial">
    <w:family w:val="swiss"/>
    <w:pitch w:val="variable"/>
  </w:font>
</w:fonts>`

  const webSettingsXml = `${XML_DECL}
<w:webSettings xmlns:w="${WORD_NS}">
  <w:optimizeForBrowser/>
  <w:allowPNG/>
</w:webSettings>`

  const customXml = `${XML_DECL}
<conformance xmlns="urn:scribo:conformance:synthetic">
  <record id="fixed-1">Synthetic custom XML part</record>
</conformance>`

  const customXmlProps = `${XML_DECL}
<ds:datastoreItem ds:itemID="{B7E9C4A2-3F51-4D08-9E6A-7C2D5F1A8B30}" xmlns:ds="http://schemas.openxmlformats.org/officeDocument/2006/customXml">
  <ds:schemaRefs>
    <ds:schemaRef ds:uri="urn:scribo:conformance:synthetic"/>
  </ds:schemaRefs>
</ds:datastoreItem>`

  return {
    ...buildMetadataParts([
      coreOverride,
      appOverride,
      documentOverride,
      stylesOverride,
      settingsOverride,
      [
        '/word/fontTable.xml',
        'application/vnd.openxmlformats-officedocument.wordprocessingml.fontTable+xml',
      ],
      [
        '/word/webSettings.xml',
        'application/vnd.openxmlformats-officedocument.wordprocessingml.webSettings+xml',
      ],
      [
        '/word/theme/theme1.xml',
        'application/vnd.openxmlformats-officedocument.theme+xml',
      ],
      [
        '/customXml/itemProps1.xml',
        'application/vnd.openxmlformats-officedocument.customXmlProperties+xml',
      ],
    ]),
    'word/document.xml': documentXml(body),
    'word/_rels/document.xml.rels': documentRelationshipsXml([
      {
        id: 'rId1',
        type: `${OFFICE_REL}/styles`,
        target: 'styles.xml',
      },
      {
        id: 'rId2',
        type: `${OFFICE_REL}/settings`,
        target: 'settings.xml',
      },
      {
        id: 'rId3',
        type: `${OFFICE_REL}/fontTable`,
        target: 'fontTable.xml',
      },
      {
        id: 'rId4',
        type: `${OFFICE_REL}/webSettings`,
        target: 'webSettings.xml',
      },
      {
        id: 'rId5',
        type: `${OFFICE_REL}/theme`,
        target: 'theme/theme1.xml',
      },
      {
        id: 'rId6',
        type: `${OFFICE_REL}/hyperlink`,
        target: 'https://example.invalid/northbridge',
        targetMode: 'External',
      },
      {
        id: 'rId7',
        type: `${OFFICE_REL}/image`,
        target: 'media/image1.png',
      },
      {
        id: 'rId8',
        type: `${OFFICE_REL}/customXml`,
        target: '../customXml/item1.xml',
      },
    ]),
    'word/styles.xml': stylesXml,
    'word/settings.xml': settingsXml(),
    'word/theme/theme1.xml': themeXml,
    'word/fontTable.xml': fontTableXml,
    'word/webSettings.xml': webSettingsXml,
    'customXml/item1.xml': customXml,
    'customXml/itemProps1.xml': customXmlProps,
    'customXml/_rels/item1.xml.rels': relationshipsXml([
      {
        id: 'rId1',
        type: `${OFFICE_REL}/customXmlProps`,
        target: 'itemProps1.xml',
      },
    ]),
  }
}

export type ConformanceFixtureParts = {
  xmlParts: Readonly<Record<string, string>>
  binaryParts?: Readonly<Record<string, Uint8Array>>
}

const fixtureParts: Record<
  ConformanceCorpusProfileId,
  ConformanceFixtureParts
> = {
  'numbered-clauses-defined-terms': {
    xmlParts: numberedClausesParts(),
  },
  'mixed-styles-direct-formatting': {
    xmlParts: mixedStylesParts(),
  },
  'preexisting-tracked-changes': {
    xmlParts: trackedChangesParts(),
  },
  'comments-and-replies': {
    xmlParts: commentsParts(),
  },
  'sections-notes-headers-footers': {
    xmlParts: sectionsNotesParts(),
  },
  'tables-fields-bundle': {
    xmlParts: tablesFieldsParts(),
    binaryParts: {
      'word/media/image1.png': SYNTHETIC_PNG_BYTES,
    },
  },
}

export function conformanceFixtureParts(id: ConformanceCorpusProfileId) {
  const fixture = fixtureParts[id]
  if (!fixture) throw new Error('Unknown conformance corpus profile')
  return fixture
}

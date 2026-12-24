import JSZip from 'jszip'

const NAMESPACES =
  'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:w14="http://schemas.microsoft.com/office/word/2010/wordml"'
const TYPE = 'application/vnd.openxmlformats-officedocument.wordprocessingml.'
const RELATIONSHIP =
  'http://schemas.openxmlformats.org/officeDocument/2006/relationships/'
const PACKAGE = 'http://schemas.openxmlformats.org/package/2006/'

/** A Word file with this body and, if given, these footnotes. */
export async function trackedDocx(body: string, footnotes?: string) {
  const zip = new JSZip()
  const notes = footnotes !== undefined
  zip.file(
    '[Content_Types].xml',
    `<Types xmlns="${PACKAGE}content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="${TYPE}document.main+xml"/>${notes ? `<Override PartName="/word/footnotes.xml" ContentType="${TYPE}footnotes+xml"/>` : ''}</Types>`,
  )
  zip.file(
    '_rels/.rels',
    `<Relationships xmlns="${PACKAGE}relationships"><Relationship Id="rId1" Type="${RELATIONSHIP}officeDocument" Target="word/document.xml"/></Relationships>`,
  )
  zip.file(
    'word/document.xml',
    `<w:document ${NAMESPACES}><w:body>${body}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/></w:sectPr></w:body></w:document>`,
  )
  if (notes) {
    zip.file(
      'word/_rels/document.xml.rels',
      `<Relationships xmlns="${PACKAGE}relationships"><Relationship Id="rId1" Type="${RELATIONSHIP}footnotes" Target="footnotes.xml"/></Relationships>`,
    )
    zip.file(
      'word/footnotes.xml',
      `<w:footnotes ${NAMESPACES}>${footnotes}</w:footnotes>`,
    )
  }
  return zip.generateAsync({ type: 'uint8array' })
}

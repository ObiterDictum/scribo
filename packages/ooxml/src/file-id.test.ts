import { describe, expect, it } from 'bun:test'
import JSZip from 'jszip'

import {
  createBlankDocx,
  createSyntheticDocx,
  parseDocx,
  readFileId,
  serialiseDocx,
  writeDocumentMarkings,
  writeFileId,
} from './index'

const FIRST = '0f8fad5b-d9cb-469f-a165-70867728950e'
const SECOND = '7c9e6679-7425-40de-944b-e07fc1f90ae7'

async function withId(bytes: Uint8Array, fileId: string) {
  const document = await parseDocx(bytes)
  writeFileId(document, fileId)
  return serialiseDocx(document)
}

const idIn = async (bytes: Uint8Array) => readFileId(await parseDocx(bytes))

async function part(bytes: Uint8Array, name: string) {
  return (await JSZip.loadAsync(bytes)).file(name)!.async('string')
}

describe('the id a file is known by', () => {
  it('is put in and read back, and leaves the document alone', async () => {
    for (const bytes of [
      await createBlankDocx(),
      await createSyntheticDocx(['The fee is ten pounds.']),
    ]) {
      expect(await idIn(bytes)).toBeNull()
      const sent = await withId(bytes, FIRST)
      expect(await idIn(sent)).toBe(FIRST)
      expect(await part(sent, 'word/document.xml')).toBe(
        await part(bytes, 'word/document.xml'),
      )
      expect(await part(sent, '[Content_Types].xml')).toContain(
        '/docProps/custom.xml',
      )
    }
  })

  it('is replaced each time, and leaves other properties in place', async () => {
    const document = await parseDocx(await createSyntheticDocx(['Terms']))
    const markings = {
      documentKind: 'advice',
      draft: true,
      privileged: false,
      withoutPrejudice: false,
    }
    writeDocumentMarkings(document, markings)
    writeFileId(document, FIRST)
    const once = await serialiseDocx(document)
    const twice = await withId(once, SECOND)
    expect(await idIn(twice)).toBe(SECOND)
    const custom = await part(twice, 'docProps/custom.xml')
    expect(custom).not.toContain(FIRST)
    const pids = [...custom.matchAll(/pid="(\d+)"/gu)].map(([, pid]) => pid)
    expect(new Set(pids).size).toBe(pids.length)
    expect((await parseDocx(twice)).model.markings).toEqual(markings)
  })

  it('is read as Word writes it, and ignored if it is not one', async () => {
    const zip = await JSZip.loadAsync(
      await withId(await createSyntheticDocx(['Terms']), FIRST),
    )
    const property = (value: string) =>
      `<?xml version="1.0"?><Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/custom-properties" xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes"><property fmtid="{D5CDD505-2E9C-101B-9397-08002B2CF9AE}" pid="2" name="stet.fileId"><vt:lpwstr>${value}</vt:lpwstr></property></Properties>`
    const read = async (value: string) => {
      zip.file('docProps/custom.xml', property(value))
      return idIn(await zip.generateAsync({ type: 'uint8array' }))
    }
    expect(await read(SECOND)).toBe(SECOND)
    expect(await read('../somewhere')).toBeNull()
  })

  it('refuses to write anything else', async () => {
    const document = await parseDocx(await createBlankDocx())
    expect(() => writeFileId(document, 'Smith')).toThrow()
  })
})

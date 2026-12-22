import JSZip from 'jszip'
import { documentCommentSchema, type DocumentComment } from '@scribo/contracts'

import { placeCommentAnchors } from './comment-anchors'
import {
  appendCommentsExtended,
  appendProductComments,
  prepareCommentsPackage,
  type ImportedThreadReply,
} from './comments-package'
import { OoxmlError, type OoxmlDocument, type SourcePart } from './model'
import { assertOoxmlPackageCentralDirectory } from './package-loader'
import { serialiseOverlay } from './parts/overlay'

const encoder = new TextEncoder()

const STORE_EXTENSIONS = new Set([
  '.png',
  '.jpg',
  '.jpeg',
  '.webp',
  '.gif',
  '.woff2',
])

const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let i = 0; i < 256; i += 1) {
    let c = i
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    }
    table[i] = c >>> 0
  }
  return table
})()

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff
  for (let i = 0; i < bytes.byteLength; i += 1) {
    c = CRC_TABLE[(c ^ bytes[i]!) & 0xff]! ^ (c >>> 8)
  }
  return (c ^ 0xffffffff) >>> 0
}

type BunZipRuntime = {
  deflateSync?: (data: Uint8Array, options?: { level?: number }) => Uint8Array
  hash?: { crc32?: (data: Uint8Array) => number }
}

function shouldStore(name: string): boolean {
  const dot = name.lastIndexOf('.')
  if (dot === -1) return false
  return STORE_EXTENSIONS.has(name.slice(dot).toLowerCase())
}

function buildNativeZip(
  parts: Iterable<SourcePart>,
  runtime: BunZipRuntime,
): Uint8Array | null {
  const deflate = runtime.deflateSync
  if (!deflate) return null
  const nativeCrc = runtime.hash?.crc32

  const entries: Array<{
    nameBytes: Uint8Array
    method: number
    crc: number
    compressed: Uint8Array
    uncompressedSize: number
    externalAttr: number
    localOffset: number
  }> = []

  const seenDirs = new Set<string>()
  const emptyBytes = new Uint8Array(0)
  let localTotal = 0
  let centralTotal = 0

  const addDir = (dirName: string) => {
    if (seenDirs.has(dirName)) return
    seenDirs.add(dirName)
    const nameBytes = encoder.encode(dirName)
    entries.push({
      nameBytes,
      method: 0,
      crc: 0,
      compressed: emptyBytes,
      uncompressedSize: 0,
      externalAttr: 0x10,
      localOffset: localTotal,
    })
    localTotal += 30 + nameBytes.byteLength
    centralTotal += 46 + nameBytes.byteLength
  }

  for (const part of parts) {
    const segments = part.name.split('/')
    for (let depth = 1; depth < segments.length; depth += 1) {
      addDir(`${segments.slice(0, depth).join('/')}/`)
    }
    const payload = serialisePart(part)
    const nameBytes = encoder.encode(part.name)
    const crc = nativeCrc ? nativeCrc(payload) >>> 0 : crc32(payload)
    const store = payload.byteLength === 0 || shouldStore(part.name)
    const compressed = store ? payload : deflate(payload, { level: 3 })
    const method = store ? 0 : 8
    entries.push({
      nameBytes,
      method,
      crc,
      compressed,
      uncompressedSize: payload.byteLength,
      externalAttr: 0,
      localOffset: localTotal,
    })
    localTotal += 30 + nameBytes.byteLength + compressed.byteLength
    centralTotal += 46 + nameBytes.byteLength
  }

  const out = new Uint8Array(localTotal + centralTotal + 22)
  const view = new DataView(out.buffer)
  let offset = 0

  for (const entry of entries) {
    view.setUint32(offset, 0x04034b50, true)
    view.setUint16(offset + 4, 20, true)
    view.setUint16(offset + 6, 0x0800, true)
    view.setUint16(offset + 8, entry.method, true)
    view.setUint16(offset + 10, 0, true)
    view.setUint16(offset + 12, 0x0021, true)
    view.setUint32(offset + 14, entry.crc, true)
    view.setUint32(offset + 18, entry.compressed.byteLength, true)
    view.setUint32(offset + 22, entry.uncompressedSize, true)
    view.setUint16(offset + 26, entry.nameBytes.byteLength, true)
    view.setUint16(offset + 28, 0, true)
    out.set(entry.nameBytes, offset + 30)
    out.set(entry.compressed, offset + 30 + entry.nameBytes.byteLength)
    offset += 30 + entry.nameBytes.byteLength + entry.compressed.byteLength
  }

  const centralStart = offset
  for (const entry of entries) {
    view.setUint32(offset, 0x02014b50, true)
    view.setUint16(offset + 4, 20, true)
    view.setUint16(offset + 6, 20, true)
    view.setUint16(offset + 8, 0x0800, true)
    view.setUint16(offset + 10, entry.method, true)
    view.setUint16(offset + 12, 0, true)
    view.setUint16(offset + 14, 0x0021, true)
    view.setUint32(offset + 16, entry.crc, true)
    view.setUint32(offset + 20, entry.compressed.byteLength, true)
    view.setUint32(offset + 24, entry.uncompressedSize, true)
    view.setUint16(offset + 28, entry.nameBytes.byteLength, true)
    view.setUint16(offset + 30, 0, true)
    view.setUint16(offset + 32, 0, true)
    view.setUint16(offset + 34, 0, true)
    view.setUint16(offset + 36, 0, true)
    view.setUint32(offset + 38, entry.externalAttr, true)
    view.setUint32(offset + 42, entry.localOffset, true)
    out.set(entry.nameBytes, offset + 46)
    offset += 46 + entry.nameBytes.byteLength
  }

  view.setUint32(offset, 0x06054b50, true)
  view.setUint16(offset + 4, 0, true)
  view.setUint16(offset + 6, 0, true)
  view.setUint16(offset + 8, entries.length, true)
  view.setUint16(offset + 10, entries.length, true)
  view.setUint32(offset + 12, centralTotal, true)
  view.setUint32(offset + 16, centralStart, true)
  view.setUint16(offset + 20, 0, true)
  return out
}

declare const Bun: BunZipRuntime | undefined

function getBunZipRuntime(): BunZipRuntime | undefined {
  if (typeof Bun === 'undefined') {
    return undefined
  }
  return Bun
}

export async function serialiseDocx(document: OoxmlDocument) {
  let bytes: Uint8Array
  try {
    const bunRuntime = getBunZipRuntime()
    const nativeBytes = bunRuntime
      ? buildNativeZip(document.sourceParts.values(), bunRuntime)
      : null
    if (nativeBytes) {
      bytes = nativeBytes
    } else {
      const zip = new JSZip()
      for (const part of document.sourceParts.values()) {
        const payload = serialisePart(part)
        zip.file(part.name, payload, { binary: true })
      }
      bytes = await zip.generateAsync({
        type: 'uint8array',
        compression: 'DEFLATE',
        platform: 'DOS',
      })
    }
  } catch {
    throw new OoxmlError('serialisation-failed')
  }
  assertOoxmlPackageCentralDirectory(bytes)
  return bytes
}

export async function serialiseDocxWithComments(
  document: OoxmlDocument,
  comments: readonly DocumentComment[],
  importedReplies: readonly ImportedThreadReply[] = [],
) {
  if (comments.length === 0 && importedReplies.length === 0) {
    return serialiseDocx(document)
  }

  try {
    const validatedComments = comments.map((comment) =>
      documentCommentSchema.parse(comment),
    )
    const exportedDocument = cloneDocument(document)
    const prepared = prepareCommentsPackage(
      exportedDocument,
      validatedComments,
      importedReplies,
    )
    placeCommentAnchors(exportedDocument, prepared.allocated)
    const extendedEntries = appendProductComments(
      exportedDocument,
      prepared.partName,
      prepared.allocated,
      prepared.importedReplies,
    )
    appendCommentsExtended(exportedDocument, extendedEntries)
    return await serialiseDocx(exportedDocument)
  } catch (error) {
    if (error instanceof OoxmlError) throw error
    throw new OoxmlError('comment-export-failed')
  }
}

export function cloneDocument(document: OoxmlDocument): OoxmlDocument {
  return {
    model: document.model,
    sourceParts: new Map(
      [...document.sourceParts].map(([name, part]) => [
        name,
        {
          ...part,
          overlay: part.overlay
            ? {
                source: part.overlay.source,
                replacements: new Map(part.overlay.replacements),
              }
            : undefined,
          trackedChanges: [...part.trackedChanges],
        },
      ]),
    ),
    textRunAnchors: new Map(document.textRunAnchors),
    paragraphAnchors: new Map(document.paragraphAnchors),
    trackedChanges: new Map(document.trackedChanges),
  }
}

export function serialisePart(part: SourcePart) {
  if (!part.dirty) return part.originalPayload
  if (part.kind !== 'xml' || !part.overlay) {
    throw new Error('Dirty part has no XML overlay')
  }
  return encoder.encode(serialiseOverlay(part.overlay))
}

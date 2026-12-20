import JSZip from 'jszip'

import { mapWithConcurrency } from './inflate-pool'
import { OoxmlError } from './model'
import {
  DEFAULT_OOXML_PACKAGE_LIMITS,
  type OoxmlPackageLimits,
} from './package-limits-defaults'
import {
  assertZipCentralDirectoryLimits,
  parseZipCentralDirectory,
  type PackageLimitViolation,
  type ZipCentralDirectory,
} from './zip-central-directory'

export function packageLimitViolationMessage(
  violation: PackageLimitViolation,
): string {
  switch (violation) {
    case 'entries':
      return 'The document package exceeds the allowed entry count.'
    case 'uncompressed-total':
      return 'The document package exceeds the allowed uncompressed size.'
    case 'entry-uncompressed':
      return 'The document package contains an entry that exceeds the allowed uncompressed size.'
    case 'compression-ratio':
      return 'The document package exceeds the allowed compression ratio.'
  }
}

export function assertOoxmlPackageCentralDirectory(
  input: Uint8Array,
  limits: OoxmlPackageLimits = DEFAULT_OOXML_PACKAGE_LIMITS,
): ZipCentralDirectory {
  let directory
  try {
    directory = parseZipCentralDirectory(input)
  } catch {
    throw new OoxmlError('invalid-package')
  }

  const violation = assertZipCentralDirectoryLimits(directory, limits)
  if (violation) throw limitsExceeded(violation)
  return directory
}

function limitsExceeded(violation: PackageLimitViolation) {
  return new OoxmlError(
    'package-limits-exceeded',
    packageLimitViolationMessage(violation),
  )
}

interface EntryStream {
  on(event: 'data', listener: (chunk: Uint8Array) => void): EntryStream
  on(event: 'error', listener: (error: Error) => void): EntryStream
  on(event: 'end', listener: () => void): EntryStream
  pause(): EntryStream
  resume(): EntryStream
}

type StreamableEntry = JSZip.JSZipObject & {
  internalStream(type: 'uint8array'): EntryStream
}

function inflateWithinLimit(
  entry: StreamableEntry,
  entryCap: number,
  claimTotal: (bytes: number) => boolean,
): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    const chunks: Uint8Array[] = []
    let received = 0
    let settled = false
    const stream = entry.internalStream('uint8array')
    const fail = (error: OoxmlError) => {
      if (settled) return
      settled = true
      stream.pause()
      chunks.length = 0
      reject(error)
    }
    stream
      .on('data', (chunk: Uint8Array) => {
        if (settled) return
        received += chunk.byteLength
        if (received > entryCap) {
          fail(limitsExceeded('entry-uncompressed'))
          return
        }
        if (!claimTotal(chunk.byteLength)) {
          fail(limitsExceeded('uncompressed-total'))
          return
        }
        chunks.push(chunk)
      })
      .on('error', () => fail(new OoxmlError('invalid-package')))
      .on('end', () => {
        if (settled) return
        settled = true
        const bytes = new Uint8Array(received)
        let offset = 0
        for (const chunk of chunks) {
          bytes.set(chunk, offset)
          offset += chunk.byteLength
        }
        resolve(bytes)
      })
      .resume()
  })
}

const LOCAL_HEADER_SIGNATURE = 0x04034b50
const ZIP64_SENTINEL = 0xffffffff

type NativeInflateRawSync = (
  input: Uint8Array,
  options: { maxOutputLength: number },
) => Uint8Array

let cachedNativeInflate: Promise<NativeInflateRawSync | null> | undefined

function loadNativeInflateRawSync(): Promise<NativeInflateRawSync | null> {
  if (cachedNativeInflate !== undefined) return cachedNativeInflate
  if (typeof process === 'undefined' || !process.versions?.node) {
    cachedNativeInflate = Promise.resolve(null)
    return cachedNativeInflate
  }
  const moduleName = 'node:zlib'
  cachedNativeInflate = import(moduleName)
    .then((mod: { inflateRawSync?: NativeInflateRawSync }) =>
      typeof mod.inflateRawSync === 'function' ? mod.inflateRawSync : null,
    )
    .catch(() => null)
  return cachedNativeInflate
}

function tryLoadNativeZipEntries(
  input: Uint8Array,
  directory: ZipCentralDirectory,
  limits: OoxmlPackageLimits,
  inflateRawSync: NativeInflateRawSync,
): Map<string, Uint8Array> | null {
  for (const entry of directory.entries) {
    if (
      (entry.compressionMethod !== 0 && entry.compressionMethod !== 8) ||
      entry.compressedSize === ZIP64_SENTINEL ||
      entry.uncompressedSize === ZIP64_SENTINEL ||
      entry.localHeaderOffset === ZIP64_SENTINEL
    ) {
      return null
    }
  }

  const view = new DataView(input.buffer, input.byteOffset, input.byteLength)
  const payloads = new Map<string, Uint8Array>()
  let actualUncompressedBytes = 0

  for (const entry of directory.entries) {
    if (entry.name.endsWith('/')) continue
    if (entry.localHeaderOffset + 30 > input.byteLength) {
      throw new OoxmlError('invalid-package')
    }
    if (
      view.getUint32(entry.localHeaderOffset, true) !== LOCAL_HEADER_SIGNATURE
    ) {
      throw new OoxmlError('invalid-package')
    }
    const localNameLength = view.getUint16(entry.localHeaderOffset + 26, true)
    const localExtraLength = view.getUint16(entry.localHeaderOffset + 28, true)
    const dataStart =
      entry.localHeaderOffset + 30 + localNameLength + localExtraLength
    const dataEnd = dataStart + entry.compressedSize
    if (dataEnd > input.byteLength) {
      throw new OoxmlError('invalid-package')
    }

    const entryCap = Math.min(
      entry.uncompressedSize,
      limits.maxEntryUncompressedBytes,
    )
    const remainingTotal = limits.maxUncompressedBytes - actualUncompressedBytes
    if (remainingTotal < 0) {
      throw limitsExceeded('uncompressed-total')
    }
    const maxOutputLength = Math.min(entryCap, remainingTotal)
    const compressed = input.subarray(dataStart, dataEnd)

    let inflated: Uint8Array
    if (entry.compressionMethod === 0) {
      if (compressed.byteLength > entryCap) {
        throw limitsExceeded('entry-uncompressed')
      }
      if (compressed.byteLength > remainingTotal) {
        throw limitsExceeded('uncompressed-total')
      }
      if (compressed.byteLength !== entry.uncompressedSize) {
        throw new OoxmlError('invalid-package')
      }
      inflated = compressed.slice()
    } else {
      try {
        const result = inflateRawSync(compressed, { maxOutputLength })
        inflated =
          result.byteOffset === 0 &&
          result.byteLength === result.buffer.byteLength
            ? new Uint8Array(result.buffer, 0, result.byteLength)
            : new Uint8Array(result)
      } catch (error) {
        const code =
          error instanceof Error && 'code' in error ? error.code : undefined
        if (code === 'ERR_BUFFER_TOO_LARGE') {
          throw limitsExceeded(
            entryCap <= remainingTotal
              ? 'entry-uncompressed'
              : 'uncompressed-total',
          )
        }
        throw new OoxmlError('invalid-package')
      }
      if (inflated.byteLength !== entry.uncompressedSize) {
        throw new OoxmlError('invalid-package')
      }
    }

    actualUncompressedBytes += inflated.byteLength
    if (actualUncompressedBytes > limits.maxUncompressedBytes) {
      throw limitsExceeded('uncompressed-total')
    }
    payloads.set(entry.name, inflated)
  }

  return payloads
}

export async function loadOoxmlZipEntries(
  input: Uint8Array,
  limits: OoxmlPackageLimits = DEFAULT_OOXML_PACKAGE_LIMITS,
): Promise<Map<string, Uint8Array>> {
  const directory = assertOoxmlPackageCentralDirectory(input, limits)
  const inflateRawSync = await loadNativeInflateRawSync()
  if (inflateRawSync) {
    const nativePayloads = tryLoadNativeZipEntries(
      input,
      directory,
      limits,
      inflateRawSync,
    )
    if (nativePayloads) return nativePayloads
  }

  const declaredSizes = new Map(
    directory.entries.map((entry) => [entry.name, entry.uncompressedSize]),
  )

  let zip: JSZip
  try {
    zip = await JSZip.loadAsync(input)
  } catch {
    throw new OoxmlError('invalid-package')
  }

  const fileEntries = Object.values(zip.files).filter(
    (entry): entry is StreamableEntry => !entry.dir,
  )
  let actualUncompressedBytes = 0
  const claimTotal = (bytes: number) => {
    actualUncompressedBytes += bytes
    return actualUncompressedBytes <= limits.maxUncompressedBytes
  }
  const payloads = new Map<string, Uint8Array>()

  await mapWithConcurrency(
    fileEntries,
    limits.inflateConcurrency,
    async (entry) => {
      const entryCap = Math.min(
        declaredSizes.get(entry.name) ?? limits.maxEntryUncompressedBytes,
        limits.maxEntryUncompressedBytes,
      )
      payloads.set(
        entry.name,
        await inflateWithinLimit(entry, entryCap, claimTotal),
      )
    },
  )

  return payloads
}

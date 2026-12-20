import { createHash } from 'node:crypto'

import JSZip from 'jszip'

import type { ConformanceCorpusProfileId } from './corpus-manifest'
import { conformanceFixtureParts } from './corpus-parts'

export const FIXED_DATE = new Date('2026-08-10T00:00:00.000Z')
export const FIXED_TIMESTAMP = '2026-08-10T00:00:00.000Z'
export const FIXED_IDENTITIES = {
  client: 'Northbridge Holdings Ltd',
  adviser: 'Alderney Partners LLP',
  firstReviewer: 'Alex Example',
  secondReviewer: 'Jordan Example',
  provenanceAuthor: 'Scribo conformance generator',
} as const

export function computeSha256Hex(bytes: Uint8Array) {
  return createHash('sha256').update(bytes).digest('hex')
}

export async function buildConformanceCorpusFixture(
  id: ConformanceCorpusProfileId,
) {
  const fixture = conformanceFixtureParts(id)
  const zip = new JSZip()
  const entries: Array<
    | { kind: 'xml'; name: string; value: string }
    | { kind: 'binary'; name: string; value: Uint8Array }
  > = [
    ...Object.entries(fixture.xmlParts).map(([name, value]) => ({
      kind: 'xml' as const,
      name,
      value,
    })),
    ...Object.entries(fixture.binaryParts ?? {}).map(([name, value]) => ({
      kind: 'binary' as const,
      name,
      value,
    })),
  ].sort((left, right) =>
    left.name < right.name ? -1 : left.name > right.name ? 1 : 0,
  )

  for (const entry of entries) {
    if (entry.kind === 'binary') {
      zip.file(entry.name, entry.value, {
        binary: true,
        createFolders: false,
        date: FIXED_DATE,
      })
    } else {
      zip.file(entry.name, entry.value, {
        createFolders: false,
        date: FIXED_DATE,
      })
    }
  }

  return zip.generateAsync({
    type: 'uint8array',
    compression: 'DEFLATE',
    platform: 'DOS',
  })
}

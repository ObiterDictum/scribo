import { describe, expect, it } from 'bun:test'

import { createBlankDocx } from '@scribo/ooxml'
import {
  createMemoryFiles,
  createRecoveryCode,
  openLibrary,
  type KnownPerson,
  type VersionMeta,
} from 'stet'

import { createPlaygroundApp } from './app'
import { findConfirmedVersions } from './confirmed-versions'

async function savedBy(name: string, isEncrypted = true) {
  const library = await openLibrary(createMemoryFiles())
  await library.setPersonName(name)
  const app = await createPlaygroundApp(library)
  const upload = async () => {
    const response = await app.fetch(
      new Request('http://localhost/api/documents/upload', {
        method: 'POST',
        headers: { 'x-filename': 'Lease.docx' },
        body: new Uint8Array(await createBlankDocx()),
      }),
    )
    return ((await response.json()) as { documentId: string }).documentId
  }
  if (isEncrypted) {
    await library.encrypt({ recoveryCode: await createRecoveryCode() })
  }
  const documentId = await upload()
  const versions = await library.store.listVersions(documentId)
  const history = { documentId, versions, milestones: [] }
  const versionId = versions[0]!.versionId
  const people = await library.listPeople()
  return { app, history, versionId, people }
}

const asOther = (people: readonly KnownPerson[], firstSeenAt: string) =>
  people.map((person) => ({ ...person, isYou: false, firstSeenAt }))

describe('confirmed versions', () => {
  it('come with the history of a document', async () => {
    const { app, history, versionId } = await savedBy('Anna')
    const response = await app.fetch(
      new Request(
        `http://localhost/api/documents/${history.documentId}/history`,
      ),
    )
    expect(await response.json()).toMatchObject({
      confirmed: { versions: { [versionId]: 'you' }, changedVersionId: null },
    })
  })

  it('are none in a library that is not encrypted', async () => {
    const { history, people } = await savedBy('Anna', false)
    expect(await findConfirmedVersions(history, async () => people)).toEqual({
      versions: {},
      changedVersionId: null,
    })
  })

  it('point out a name that came with another key before', async () => {
    const you = await savedBy('Anna')
    const { history, versionId, people } = await savedBy('anna ')
    const ben = await savedBy('Ben')
    const check = async (known: readonly KnownPerson[]) =>
      (await findConfirmedVersions(history, async () => known)).versions[
        versionId
      ]
    const early = asOther(people, '2026-01-01T00:00:00.000Z')
    const late = asOther(people, '2026-03-01T00:00:00.000Z')
    const rival = asOther(you.people, '2026-02-01T00:00:00.000Z')
    expect(await check([...ben.people, ...early])).toBe('someone')
    expect(await check([...early, ...rival])).toBe('someone')
    expect(await check([...late, ...rival])).toBe('other-key')
    expect(await check(rival)).toBe('other-key')
    expect(await check([...early, ...you.people])).toBe('other-key')
  })

  it('say which version was changed since', async () => {
    const { history, versionId, people } = await savedBy('Anna')
    const versions: VersionMeta[] = history.versions.map((version) => ({
      ...version,
      authorName: 'Somebody else',
    }))
    expect(
      await findConfirmedVersions({ ...history, versions }, async () => people),
    ).toEqual({ versions: {}, changedVersionId: versionId })
  })
})

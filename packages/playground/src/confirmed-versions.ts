import {
  checkConfirmations,
  isTrackerRefusalError,
  type KnownPerson,
  type Milestone,
  type VersionMeta,
} from 'stet'

/**
 * `other-key`: confirmed, but the same name came with another key before.
 * `unknown`: confirmed in a way that this version of Scribo cannot check.
 */
export type ConfirmedAs = 'you' | 'someone' | 'other-key' | 'unknown'

/** `changedVersionId` is set if something was changed after it was confirmed. */
export type ConfirmedVersions = {
  readonly versions: Readonly<Record<string, ConfirmedAs>>
  readonly changedVersionId: string | null
}

const sameName = (one: string, other: string) =>
  one.trim().toLowerCase() === other.trim().toLowerCase()

function confirmedAs(
  key: string,
  name: string,
  people: readonly KnownPerson[],
): ConfirmedAs {
  const known = people.find((person) => person.key === key)
  if (known?.isYou) return 'you'
  const isTaken = people.some(
    (person) =>
      person.key !== key &&
      sameName(person.name, name) &&
      (person.isYou || !known || person.firstSeenAt < known.firstSeenAt),
  )
  return isTaken ? 'other-key' : 'someone'
}

/** Versions that nobody confirmed are left out. */
export async function findConfirmedVersions(
  history: {
    readonly documentId: string
    readonly versions: readonly VersionMeta[]
    readonly milestones: readonly Milestone[]
  },
  listPeople: () => Promise<readonly KnownPerson[]>,
): Promise<ConfirmedVersions> {
  let checked: Awaited<ReturnType<typeof checkConfirmations>>
  try {
    checked = await checkConfirmations(history)
  } catch (error) {
    if (
      isTrackerRefusalError(error) &&
      error.code === 'confirmation_mismatch'
    ) {
      return {
        versions: {},
        changedVersionId: error.refusal.versionId ?? null,
      }
    }
    throw error
  }
  const people = await listPeople()
  const found: Record<string, ConfirmedAs> = {}
  for (const { versionId, authorName } of history.versions) {
    const state = checked.versions.get(versionId)
    if (state?.state === 'unknown') found[versionId] = 'unknown'
    if (state?.state === 'confirmed') {
      found[versionId] = confirmedAs(state.key, authorName, people)
    }
  }
  return { versions: found, changedVersionId: null }
}

import type { DocumentEditOperation } from '@scribo/contracts'

/**
 * Ids for paragraphs that have none. They are worked out, not drawn at random,
 * because the edits in a working copy are applied again when it is saved and
 * have to give the same ids. They are not counted up from one either: a number
 * freed by a deleted paragraph would go to the next new one, and two copies of
 * a document would give the same number to different paragraphs.
 */
export function paragraphIdFrom(...parts: readonly (string | number)[]) {
  // Two FNV-1a passes, mixed, as one alone is weak in its last few characters.
  let first = 0x811c9dc5
  let second = 0x1000193
  for (const part of parts) {
    const text = `${String(part)}\u0000`
    for (let index = 0; index < text.length; index += 1) {
      const code = text.charCodeAt(index)
      first = Math.imul(first ^ code, 0x01000193)
      second = Math.imul(second ^ code, 0x85ebca6b)
      second ^= second >>> 13
    }
  }
  let value = first ^ Math.imul(second ^ (second >>> 16), 0xc2b2ae35)
  value ^= value >>> 15
  // Word reads only ids from 1 up to, but not including, 80000000.
  return (value & 0x7fffffff || 1).toString(16).toUpperCase().padStart(8, '0')
}

/** Whether Word would keep this id. */
export function isParagraphId(value: string | undefined): value is string {
  return (
    value !== undefined &&
    /^[0-7][0-9A-Fa-f]{7}$/u.test(value) &&
    value !== '00000000'
  )
}

const editsBehind = new WeakMap<object, string>()

/** Remembers the edits that the next new paragraphs come from. */
export function rememberEdits(
  document: object,
  operations: readonly DocumentEditOperation[],
) {
  editsBehind.set(
    document,
    paragraphIdFrom(
      editsBehind.get(document) ?? '',
      JSON.stringify(operations),
    ),
  )
}

export function editsBefore(document: object) {
  return editsBehind.get(document) ?? ''
}

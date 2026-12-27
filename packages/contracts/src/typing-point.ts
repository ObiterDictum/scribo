/**
 * A place to type where a paragraph has no run of its own: at, or inside, a
 * tracked insertion. The offset counts characters of the insertion's text.
 */
export type TypingPoint = { changeId: string; offset: number }

export function typingPointId({ changeId, offset }: TypingPoint) {
  return `${changeId}@${String(offset)}`
}

export function parseTypingPoint(id: string): TypingPoint | undefined {
  const found = /^([^@]+)@(\d{1,9})$/u.exec(id)
  return found?.[1] && found[2]
    ? { changeId: found[1], offset: Number(found[2]) }
    : undefined
}

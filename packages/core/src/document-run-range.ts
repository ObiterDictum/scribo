import { normaliseEditText, type DocumentTextRunWire } from '@scribo/contracts'

export function replaceRunRange(
  runs: DocumentTextRunWire[],
  from: number,
  to: number,
  insert: string,
): DocumentTextRunWire[] {
  insert = normaliseEditText(insert)
  if (runs.length === 0) {
    return [{ id: 'empty', text: insert, preservedXmlFragments: [] }]
  }
  let cursor = 0
  let written = false
  const next: DocumentTextRunWire[] = []
  for (const run of runs) {
    const start = cursor
    const end = cursor + run.text.length
    cursor = end
    if (end < from || start > to) {
      next.push(run)
      continue
    }
    const localFrom = Math.max(0, from - start)
    const localTo = Math.min(run.text.length, Math.max(0, to - start))
    const prefix = run.text.slice(0, localFrom)
    const suffix = run.text.slice(localTo)
    const piece = written ? '' : insert
    written = true
    next.push({ ...run, text: normaliseEditText(prefix + piece + suffix) })
  }
  if (!written) {
    const last = next[next.length - 1]
    if (last)
      next[next.length - 1] = {
        ...last,
        text: normaliseEditText(last.text + insert),
      }
  }
  return next
}

export type SplitRunsResult = {
  left: DocumentTextRunWire[]
  right: DocumentTextRunWire[]
}

export function splitRuns(
  runs: DocumentTextRunWire[],
  offset: number,
  newId: string,
): SplitRunsResult {
  let cursor = 0
  const left: DocumentTextRunWire[] = []
  const right: DocumentTextRunWire[] = []
  let tail = 0
  for (const run of runs) {
    const start = cursor
    const end = cursor + run.text.length
    cursor = end
    if (end <= offset) left.push({ ...run })
    else if (start >= offset) {
      right.push({ ...run, id: `${newId}-r${tail}` })
      tail += 1
    } else {
      const at = offset - start
      if (at > 0) left.push({ ...run, text: run.text.slice(0, at) })
      right.push({
        ...run,
        id: `${newId}-r${tail}`,
        text: run.text.slice(at),
      })
      tail += 1
    }
  }
  if (left.length === 0) {
    left.push({ id: `${newId}-left`, text: '', preservedXmlFragments: [] })
  }
  if (right.length === 0) {
    right.push({ id: `${newId}-r0`, text: '', preservedXmlFragments: [] })
  }
  return { left, right }
}

export interface StringMap<T> {
  [key: string]: T
}

export function omitKey<T>(
  record: Record<string, T>,
  key: string,
): StringMap<T> {
  if (!(key in record)) return record
  const next = { ...record }
  delete next[key]
  return next
}

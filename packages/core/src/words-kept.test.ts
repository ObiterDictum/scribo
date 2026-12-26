import { describe, expect, it } from 'bun:test'
import JSZip from 'jszip'

import {
  canDecide,
  decidableChanges,
  reviewItems,
  stageDecision,
} from './change-review'
import { emptyFormatDrafts } from './document-format-types'
import { editWorkingCopy, openWorkingCopy } from './document-working-copy'
import { emptyEditorState } from './document-word-edits'
import { trackedDocx } from './tracked-docx-test-support'

type Decision = 'accept' | 'reject'
type Word = { text: string; addedBy: number[]; deletedBy: number[] }
type Copy = Awaited<ReturnType<typeof openWorkingCopy>>

/** The same numbers every time, so that a failure can be found again. */
function numbers(seed: number) {
  let state = seed * 2654435761
  return (below: number) => {
    state = (state + 0x6d2b79f5) | 0
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state)
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed
    return ((mixed ^ (mixed >>> 14)) >>> 0) % below
  }
}

function randomDocument(seed: number) {
  const next = numbers(seed)
  const chance = (percent: number) => next(100) < percent
  const words: Word[] = []
  let id = 0
  const who = (own: number) =>
    `w:id="${own}" w:author="Author ${next(4)}" w:date="2026-01-01T00:00:00Z"`
  const newId = () => (id += 1)

  const word = (addedBy: number[], deletedBy: number[], element = 't') => {
    const text = `word${words.length}.`
    words.push({ text, addedBy, deletedBy })
    return `<w:r><w:${element}>${text}</w:${element}></w:r>`
  }
  const piece = (added: number[], deleted: number[]): string => {
    const kind = next(10)
    if (kind < 5) {
      const own = newId()
      return `<w:del ${who(own)}>${word(added, [...deleted, own], 'delText')}</w:del>`
    }
    if (kind < 7) {
      const own = newId()
      return `<w:ins ${who(own)}>${word([...added, own], deleted)}</w:ins>`
    }
    if (kind < 8) {
      const [outer, inner] = [newId(), newId()]
      return `<w:ins ${who(outer)}><w:del ${who(inner)}>${word([...added, outer], [...deleted, inner], 'delText')}</w:del></w:ins>`
    }
    if (kind < 9) {
      const own = newId()
      return `<w:moveFrom ${who(own)}>${word(added, [...deleted, own])}</w:moveFrom>`
    }
    return word(added, deleted)
  }
  const marks = (percent: number) =>
    ['ins', 'del']
      .filter(() => chance(percent))
      .map((name) => ({ name, id: newId() }))
  const written = (items: ReturnType<typeof marks>) =>
    items.map((mark) => `<w:${mark.name} ${who(mark.id)}/>`).join('')
  const paragraph = (added: number[], deleted: number[]) => {
    const properties = chance(60)
      ? `<w:pPr><w:rPr>${written(marks(55))}</w:rPr></w:pPr>`
      : ''
    const pieces = Array.from({ length: next(4) }, () => piece(added, deleted))
    return `<w:p>${properties}${pieces.join('')}</w:p>`
  }
  const deletedParagraph = (added: number[], deleted: number[]) => {
    const pieces = [newId(), newId()].map(
      (own) =>
        `<w:del ${who(own)}>${word(added, [...deleted, own], 'delText')}</w:del>`,
    )
    return `<w:p><w:pPr><w:rPr><w:del ${who(newId())}/></w:rPr></w:pPr>${pieces.join('')}</w:p>`
  }
  const table = (added: number[], deleted: number[], depth: number): string => {
    const rows = Array.from({ length: 1 + next(3) }, () => {
      const own = marks(30)
      const of = (name: string) =>
        own.filter((mark) => mark.name === name).map((mark) => mark.id)
      const cells = Array.from({ length: 1 + next(2) }, () => {
        const cellMark = chance(8)
          ? `<w:${['cellIns', 'cellDel', 'cellMerge'][next(3)]} ${who(newId())}/>`
          : ''
        const merge = chance(15)
          ? `<w:vMerge${chance(50) ? ' w:val="restart"' : ''}/>`
          : ''
        return `<w:tc><w:tcPr>${merge}${cellMark}</w:tcPr>${blocks([...added, ...of('ins')], [...deleted, ...of('del')], depth + 1)}</w:tc>`
      })
      return `<w:tr>${own.length > 0 ? `<w:trPr>${written(own)}</w:trPr>` : ''}${cells.join('')}</w:tr>`
    })
    return `<w:tbl>${rows.join('')}</w:tbl>`
  }
  const blocks = (added: number[], deleted: number[], depth: number) => {
    const items = Array.from({ length: 1 + next(depth ? 2 : 6) }, () => {
      if (depth > 1 || !chance(60)) return paragraph(added, deleted)
      const before = chance(70)
        ? deletedParagraph(added, deleted)
        : paragraph(added, deleted)
      const inner = table(added, deleted, depth)
      const own = newId()
      const around = next(10)
      return (
        before +
        (around === 0
          ? `<w:sdt><w:sdtContent>${inner}</w:sdtContent></w:sdt>`
          : around === 1
            ? `<w:moveToRangeStart ${who(own)} w:name="move${own}"/>${inner}<w:moveToRangeEnd w:id="${own}"/>`
            : inner)
      )
    })
    return `${items.join('')}${depth ? paragraph(added, deleted) : ''}`
  }
  const movedTable = () => {
    const rowMarks = chance(50)
    const [from, to] = [newId(), newId()]
    const side = (name: 'From' | 'To', range: number) => {
      const [text, end, row] = [newId(), newId(), newId()]
      const owners = [text, ...(rowMarks ? [row] : [])]
      const moved = word(
        name === 'To' ? owners : [],
        name === 'From' ? owners : [],
      )
      const mark = name === 'To' ? 'ins' : 'del'
      return (
        deletedParagraph([], []) +
        `<w:move${name}RangeStart ${who(range)} w:name="moved"/><w:tbl><w:tr>${rowMarks ? `<w:trPr><w:${mark} ${who(row)}/></w:trPr>` : ''}<w:tc><w:p><w:pPr><w:rPr><w:move${name} ${who(end)}/></w:rPr></w:pPr><w:move${name} ${who(text)}>${moved}</w:move${name}></w:p></w:tc></w:tr></w:tbl><w:move${name}RangeEnd w:id="${range}"/>`
      )
    }
    return side('From', from) + side('To', to)
  }
  const body = `${blocks([], [], 0)}${chance(40) ? movedTable() : ''}<w:p>${word([], [])}</w:p>`
  return { body, words, next }
}

async function decide(
  copy: Copy,
  decision: Decision,
  changeIds: string[],
  everything: boolean,
) {
  const copies = new Map([[copy.model, copy]])
  const { model } = await stageDecision(
    { model: copy.model, state: emptyEditorState(), format: emptyFormatDrafts },
    null,
    { decision, changeIds, everything },
    async (from, batch) => {
      const start = copies.get(from)
      if (!start) throw new Error('Unknown document.')
      const after = await editWorkingCopy(start, batch)
      copies.set(after.model, after)
      return after.model
    },
  )
  const after = copies.get(model)
  if (!after) throw new Error('Unknown document.')
  return after
}

async function xmlOf({ bytes }: Copy) {
  const zip = await JSZip.loadAsync(bytes)
  return (await zip.file('word/document.xml')?.async('string')) ?? ''
}

describe('words in documents made at random', () => {
  it.each(Array.from({ length: 25 }, (_, index) => index + 1))(
    'stay unless somebody agreed to lose them (%i)',
    async (seed) => {
      const { body, words, next } = randomDocument(seed)
      let copy = await openWorkingCopy(await trackedDocx(body))
      const decided = { accept: new Set<number>(), reject: new Set<number>() }
      for (let step = 2 + next(6); step > 0; step -= 1) {
        const decision = next(3) === 0 ? 'reject' : 'accept'
        const ids = decidableChanges(copy.model, decision)
        const known = copy.model.changes.filter(({ id }) => ids.includes(id))
        const breaks = known.filter(({ inlinePosition }) => !inlinePosition)
        const from = breaks.length > 0 && next(4) > 0 ? breaks : known
        const chosen = from[next(Math.max(from.length, 1))]
        if (!chosen) break
        const before = copy.model.changes
        try {
          copy = await decide(copy, decision, [chosen.id], false)
        } catch {
          continue
        }
        for (const { id, moveId, ooxmlId } of before)
          if (id === chosen.id || (moveId && moveId === chosen.moveId))
            decided[decision].add(Number(ooxmlId))
      }
      const any = (owners: number[], decision: Decision) =>
        owners.some((owner) => decided[decision].has(owner))
      for (const decision of ['accept', 'reject'] as const)
        for (const everything of [true, false]) {
          const ids = decidableChanges(copy.model, decision)
          const after =
            ids.length > 0
              ? await decide(copy, decision, ids, everything)
              : copy
          if (everything)
            expect(decidableChanges(after.model, decision)).toEqual([])
          const xml = await xmlOf(after)
          const lost = words.filter(
            ({ text, addedBy, deletedBy }) =>
              !xml.includes(`>${text}<`) &&
              !any(deletedBy, 'accept') &&
              !any(addedBy, 'reject') &&
              (decision === 'accept'
                ? deletedBy.length === 0
                : addedBy.length === 0),
          )
          expect({ decision, everything, lost }).toEqual({
            decision,
            everything,
            lost: [],
          })
        }
    },
    60_000,
  )
})

const by = (id: number) =>
  `w:id="${id}" w:author="Author ${id % 3}" w:date="2026-01-01T00:00:00Z"`
const live = (text: string) => `<w:r><w:t>${text}</w:t></w:r>`
const mark = (name: string, id: number) => `<w:${name} ${by(id)}/>`
const paragraphOf = (inner: string, marks = '') =>
  `<w:p>${marks && `<w:pPr><w:rPr>${marks}</w:rPr></w:pPr>`}${inner}</w:p>`
const tableOf = (rowMark: string, cell: string) =>
  `<w:tbl><w:tr>${rowMark && `<w:trPr>${rowMark}</w:trPr>`}<w:tc>${cell}</w:tc></w:tr></w:tbl>`
const taken = (id: number) =>
  paragraphOf(
    `<w:del ${by(id)}><w:r><w:delText>Original</w:delText></w:r></w:del>`,
    mark('del', id + 1),
  )
const moved = (side: 'From' | 'To', id: number, rowMark = '') =>
  `<w:move${side}RangeStart ${by(id)} w:name="moved"/>` +
  tableOf(
    rowMark,
    paragraphOf(
      `<w:move${side} ${by(id + 1)}>${live('Moved')}</w:move${side}>`,
      mark(`move${side}`, id + 2),
    ),
  ) +
  `<w:move${side}RangeEnd w:id="${id}"/>`

const TABLES: Record<string, string> = {
  'a moved table':
    taken(1) +
    moved('From', 20) +
    paragraphOf(live('Between')) +
    taken(3) +
    moved('To', 10),
  'a moved table with marked rows':
    taken(1) +
    moved('From', 20, mark('del', 25)) +
    taken(3) +
    moved('To', 10, mark('ins', 15)),
  'an added table':
    taken(1) +
    tableOf(
      mark('ins', 5),
      paragraphOf(`<w:ins ${by(6)}>${live('New')}</w:ins>`, mark('ins', 7)),
    ),
  'added words in a table':
    taken(1) +
    tableOf(
      '',
      paragraphOf(`<w:ins ${by(6)}>${live('New')}</w:ins>`, mark('ins', 7)),
    ),
  'a deleted table': taken(1) + tableOf(mark('del', 5), taken(6)),
  'an added table deleted by somebody else':
    taken(1) +
    tableOf(
      mark('ins', 5) + mark('del', 6),
      paragraphOf(live('New'), mark('ins', 7) + mark('del', 8)),
    ),
}

const openTable = async (name: string) =>
  openWorkingCopy(
    await trackedDocx(
      paragraphOf(live('Start')) +
        (TABLES[name] ?? '') +
        paragraphOf(live('End')),
    ),
  )

/** Both buttons for everything, as the panel works them out. */
async function expectAWayOut(copy: Copy, path: string) {
  for (const decision of ['accept', 'reject'] as const) {
    const ids = reviewItems(copy.model)
      .filter((item) => canDecide(item, decision))
      .flatMap((item) => item.changeIds)
    if (ids.length === 0) continue
    const after = await decide(copy, decision, ids, true).catch(() => undefined)
    expect({
      path,
      decision,
      left: after && decidableChanges(after.model, decision),
    }).toEqual({ path, decision, left: [] })
  }
}

async function choices(copy: Copy) {
  const found: { step: string; run: () => Promise<Copy> }[] = []
  for (const item of reviewItems(copy.model))
    for (const decision of ['accept', 'reject'] as const)
      if (canDecide(item, decision))
        found.push({
          step: `${decision} ${copy.model.changes
            .filter(({ id }) => item.changeIds.includes(id))
            .map(({ ooxmlId }) => ooxmlId)
            .join('+')}`,
          run: () => decide(copy, decision, [...item.changeIds], false),
        })
  return found
}

describe('deciding one change at a time', () => {
  it('never leaves a moved table that can’t be decided, in any order', async () => {
    const start = await openTable('a moved table')
    const seen = new Set([await xmlOf(start)])
    const waiting = [{ copy: start, path: '' }]
    for (let state = waiting.pop(); state; state = waiting.pop()) {
      const { copy, path } = state
      await expectAWayOut(copy, path)
      for (const { step, run } of await choices(copy)) {
        const after = await run().catch(() => undefined)
        const xml = after && (await xmlOf(after))
        if (!after || !xml || seen.has(xml)) continue
        seen.add(xml)
        waiting.push({ copy: after, path: `${path}, ${step}` })
      }
    }
    expect(seen.size).toBeGreaterThan(100)
  }, 120_000)

  it.each(
    Object.keys(TABLES).flatMap((name) =>
      [1, 2, 3].map((seed) => [name, seed] as const),
    ),
  )(
    'leaves everything else decidable in %s (%i)',
    async (name, seed) => {
      const next = numbers(seed)
      let copy = await openTable(name)
      let path = ''
      for (;;) {
        await expectAWayOut(copy, path)
        const left = await choices(copy)
        let after: Copy | undefined
        while (!after && left.length > 0) {
          const [choice] = left.splice(next(left.length), 1)
          after = await choice?.run().catch(() => undefined)
          if (after) path += `, ${choice?.step}`
        }
        if (!after) break
        copy = after
      }
      expect(decidableChanges(copy.model, 'accept')).toEqual([])
    },
    60_000,
  )

  it('says what to decide first, and that works', async () => {
    let copy = await openTable('a moved table with marked rows')
    const choose = async (step: string) => {
      const choice = (await choices(copy)).find((item) => item.step === step)
      if (!choice) throw new Error(`missing ${step}`)
      copy = await choice.run()
    }
    const refused = (reason: string) =>
      expect(choose('accept 2')).rejects.toMatchObject({ reason })
    await refused('undecided-cell-move')
    await choose('reject 25')
    await choose('accept 15')
    await refused('undecided-cell-move')
    await choose('reject 22+21+12+11')
    await choose('accept 2')
    await choose('reject 1')
    await expectAWayOut(copy, 'followed')
    expect(await xmlOf(copy)).toContain('>Original<')
  })
})

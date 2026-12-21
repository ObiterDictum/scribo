import { describe, expect, it } from 'bun:test'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

const editorDirectory = join(import.meta.dir, '../editor')

const UNSTYLED = new Set([
  'scribo-ctrl-k',
  // The stylesheet gives document sheets their own softer shadow.
  'shadow-[0_12px_40px_rgba(0,0,0,0.38)]',
])

function classesInUse(source: string): string[] {
  return [...source.matchAll(/className=(?:"([^"]*)"|\{([^}]*)\})/gu)].flatMap(
    ([, literal, expression]) =>
      literal !== undefined
        ? literal.split(/\s+/u)
        : [...(expression ?? '').matchAll(/['"]([^'"]*)['"]/gu)].flatMap(
            ([, value]) => (value ?? '').split(/\s+/u),
          ),
  )
}

describe('editor stylesheet', () => {
  it('has a rule for every utility class the editor uses', () => {
    const css = readFileSync(join(import.meta.dir, 'editor.css'), 'utf8')
    const defined = new Set(
      [...css.matchAll(/\.((?:\\.|[\w-])+)/gu)].map(([, name]) =>
        (name ?? '').replace(/\\(.)/gu, '$1'),
      ),
    )
    const missing = readdirSync(editorDirectory)
      .filter((name) => name.endsWith('.tsx') && !name.includes('.test.'))
      .flatMap((name) =>
        classesInUse(readFileSync(join(editorDirectory, name), 'utf8')).map(
          (used) => ({ name, used }),
        ),
      )
      .filter(
        ({ used }) =>
          /[\w\]]-|[[:]\w/u.test(used) &&
          !defined.has(used) &&
          !UNSTYLED.has(used),
      )
    expect(missing).toEqual([])
  })
})

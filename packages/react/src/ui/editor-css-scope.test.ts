import { describe, expect, it } from 'bun:test'
import { readFileSync } from 'node:fs'

const css = readFileSync(new URL('./editor.css', import.meta.url), 'utf8')

function topLevelRules(text: string) {
  const source = text.replace(/\/\*[\s\S]*?\*\//g, '')
  const rules: { prelude: string; body: string }[] = []
  let start = 0
  let depth = 0
  let open = -1
  for (let index = 0; index < source.length; index += 1) {
    const char = source[index]
    if (char === '{') {
      if (depth === 0) open = index
      depth += 1
    } else if (char === '}') {
      depth -= 1
      if (depth === 0) {
        rules.push({
          prelude: source.slice(start, open).trim(),
          body: source.slice(open + 1, index),
        })
        start = index + 1
      }
    }
  }
  return rules
}

describe('editor stylesheet scope', () => {
  it('styles nothing in a host page outside the editor subtree', () => {
    for (const { prelude, body } of topLevelRules(css)) {
      if (prelude === ':root') {
        const declarations = body
          .split(';')
          .map((part) => part.trim())
          .filter(Boolean)
        for (const declaration of declarations)
          expect(declaration.startsWith('--scribo-')).toBe(true)
      } else if (prelude.startsWith('@keyframes')) {
        expect(prelude).toMatch(/^@keyframes scribo-/)
      } else if (prelude === '@media print') {
        for (const inner of topLevelRules(body)) {
          if (inner.prelude.startsWith('@page')) continue
          for (const selector of inner.prelude.split(','))
            expect(selector).toContain(':has([data-scribo-editor]')
        }
      } else {
        expect(prelude).toBe(
          '@scope ([data-scribo-editor], [data-scribo-theme])',
        )
      }
    }
  })

  it('styles the editor root explicitly because @scope skips the scope root', () => {
    const scope = topLevelRules(css).find((rule) =>
      rule.prelude.startsWith('@scope '),
    )
    expect(scope).toBeDefined()
    const rootRule = topLevelRules(scope?.body ?? '').find(
      (rule) => rule.prelude === ':scope[data-scribo-editor]',
    )
    expect(rootRule?.body).toContain('display: flex;')
    expect(rootRule?.body).toContain('flex-direction: column;')
    expect(rootRule?.body).toContain('height: 100%;')
    expect(rootRule?.body).toContain('min-height: 0;')
    expect(rootRule?.body).toContain('overflow: hidden;')
  })
})

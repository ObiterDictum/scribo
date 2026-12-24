import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { act } from 'react'
import { expect, it } from 'bun:test'
import { JSDOM } from 'jsdom'
import { createSyntheticDocx, parseDocx } from '@scribo/ooxml'

const dom = new JSDOM('<!doctype html><body><div></div></body>', {
  url: 'http://localhost/',
  pretendToBeVisual: true,
})
const win = dom.window
Object.assign(globalThis, {
  IS_REACT_ACT_ENVIRONMENT: true,
  window: win,
  document: win.document,
  navigator: win.navigator,
  CSS: { escape: (value: string) => value },
  DOMParser: win.DOMParser,
  Node: win.Node,
  Element: win.Element,
  HTMLElement: win.HTMLElement,
  MutationObserver: win.MutationObserver,
  getComputedStyle: win.getComputedStyle.bind(win),
  requestAnimationFrame: win.requestAnimationFrame.bind(win),
  cancelAnimationFrame: win.cancelAnimationFrame.bind(win),
})
const { createRoot } = await import('react-dom/client')
const { ScriboEditor } = await import('./scribo-editor')

const css = readFileSync(join(import.meta.dir, '../ui/editor.css'), 'utf8')
/** Everything on the page that a rule with this declaration applies to. */
const styled = (declaration: string) =>
  [...css.matchAll(/([^{};/]+)\{([^{}]*)\}/gu)]
    .filter(([, , rules]) => rules?.includes(declaration))
    .flatMap(([, selector]) => [
      ...document.querySelectorAll(selector?.trim() ?? ''),
    ])

it('prints one sheet to a page, with no space left between them', async () => {
  const { model } = await parseDocx(
    await createSyntheticDocx(
      Array.from({ length: 120 }, (_, index) => ({ text: `Line ${index}` })),
    ),
  )
  const host = document.querySelector('div')
  if (!host) throw new Error('missing host')
  const root = createRoot(host)
  act(() => root.render(<ScriboEditor model={model} />))

  const sheets = [...document.querySelectorAll('[data-document-sheet]')]
  expect(sheets.length).toBeGreaterThan(1)
  const breaks = styled('break-before: page')
  expect(breaks.map((row) => row.contains(sheets[0] ?? null))).toEqual(
    sheets.slice(1).map(() => false),
  )
  expect(
    sheets.slice(1).every((sheet, at) => breaks[at]?.contains(sheet)),
  ).toBe(true)

  const closed = new Set(styled('gap: 0 !important'))
  const desk = document.querySelector('[data-document-desk]')
  for (let box = sheets[0]?.parentElement; box && box !== desk;) {
    if (/\bgap-/u.test(box.className)) expect(closed.has(box)).toBe(true)
    box = box.parentElement
  }
  act(() => root.unmount())
})

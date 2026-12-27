import { describe, expect, it } from 'bun:test'
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium as playwrightChromium } from 'playwright'
import { RIBBON_NARROW_MAX_WIDTH } from './editor-ribbon'

const css = readFileSync(new URL('../ui/editor.css', import.meta.url), 'utf8')

type Rule = { prelude: string; body: string }

function rulesIn(text: string): Rule[] {
  const source = text.replace(/\/\*[\s\S]*?\*\//gu, '')
  const rules: Rule[] = []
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

function declarations(body: string) {
  const result: Record<string, string> = {}
  for (const part of body.split(';')) {
    const colon = part.indexOf(':')
    if (colon < 0) continue
    const property = part.slice(0, colon).trim()
    const value = part
      .slice(colon + 1)
      .trim()
      .replace(/\s+/gu, ' ')
    if (property) result[property] = value
  }
  return result
}

const root = rulesIn(css).find((rule) => rule.prelude === ':root')
const rootTokens = declarations(root?.body ?? '')
const scope = rulesIn(css).find((rule) => rule.prelude.startsWith('@scope '))
const scoped = rulesIn(scope?.body ?? '')
const ribbonDeclarations = Object.assign(
  {},
  ...scoped
    .filter((rule) => rule.prelude === '.scribo-ribbon')
    .map((rule) => declarations(rule.body)),
)

const stack = scoped
  .map((rule) => {
    const match = /^@container scribo-ribbon \(max-width: (\d+)px\)$/u.exec(
      rule.prelude,
    )
    return match
      ? {
          maxWidth: Number(match[1]),
          body: rule.body,
          rules: rulesIn(rule.body),
        }
      : null
  })
  .find(
    (rule) =>
      rule?.body.includes('.scribo-ribbon-actions') &&
      rule.body.includes('.scribo-ribbon-tabs'),
  )

function ruleIn(rules: readonly Rule[], selector: string) {
  const rule = rules.find((item) => item.prelude === selector)
  if (!rule) throw new Error(`missing rule ${selector}`)
  return declarations(rule.body)
}

function scopedRule(selector: string) {
  const rule = scoped.find((item) => item.prelude === selector)
  if (!rule) throw new Error(`missing scoped rule ${selector}`)
  return declarations(rule.body)
}

describe('ribbon theme tokens and layout', () => {
  it('sets the toolbar and menu sizes as host-overridable tokens', () => {
    expect(rootTokens['--scribo-ribbon-row-height']).toBe('40px')
    expect(rootTokens['--scribo-ribbon-font-size']).toBe(
      'var(--scribo-text-meta)',
    )
    expect(rootTokens['--scribo-text-meta']).toBe('13px')
    expect(rootTokens['--scribo-text-caption']).toBe('12px')
  })

  it('shows a scrollbar the mouse can drag beside the document', () => {
    expect(scopedRule('[data-document-desk]')).not.toHaveProperty(
      'scrollbar-width',
    )
    const fine = scoped.find(
      (rule) => rule.prelude === '@media (pointer: fine)',
    )
    const rules = rulesIn(fine?.body ?? '')
    expect(ruleIn(rules, '[data-document-desk]::-webkit-scrollbar').width).toBe(
      '14px',
    )
    expect(
      ruleIn(rules, '[data-document-desk]::-webkit-scrollbar-thumb').background,
    ).toBe('var(--scribo-scrollbar)')
  })

  it('responds to the editor pane width through a named container query', () => {
    expect(ribbonDeclarations['container-type']).toBe('inline-size')
    expect(ribbonDeclarations['container-name']).toBe('scribo-ribbon')
    expect(stack).toBeDefined()
    expect(stack?.maxWidth).toBe(RIBBON_NARROW_MAX_WIDTH)
    expect(stack?.maxWidth).toBe(560)
    for (const viewportRule of scoped.filter((rule) =>
      rule.prelude.startsWith('@media '),
    )) {
      expect(viewportRule.body).not.toContain('.scribo-ribbon-tabs')
      expect(viewportRule.body).not.toContain('.scribo-ribbon-actions')
    }
  })

  it('styles the menu row and toolbar row at 40px with 13px text from tokens', () => {
    const tabsRow = scopedRule('.scribo-ribbon-tabs-row')
    const tab = scopedRule('.scribo-ribbon-tab')
    const panel = scopedRule('.scribo-ribbon-panel-row')
    const button = scopedRule('.scribo-ribbon .scribo-btn--sm')
    expect(tabsRow.height).toBe('var(--scribo-ribbon-row-height)')
    expect(tabsRow.padding).toBe('0 8px')
    expect(tabsRow.background).toBe('var(--scribo-surface)')
    expect(tabsRow['border-bottom']).toBe('1px solid var(--scribo-line)')
    expect(tab.height).toBe('var(--scribo-ribbon-row-height)')
    expect(tab.padding).toBe('0 10px')
    expect(tab.color).toBe('var(--scribo-muted)')
    expect(tab['font-size']).toBe('var(--scribo-ribbon-font-size)')
    expect(panel.height).toBe('var(--scribo-ribbon-row-height)')
    expect(panel.padding).toBe('0 8px')
    expect(panel.background).toBe('var(--scribo-surface)')
    expect(panel['border-bottom']).toBe('1px solid var(--scribo-line)')
    expect(button.height).toBe('var(--scribo-ribbon-control)')
    expect(button['font-size']).toBe('var(--scribo-ribbon-font-size)')
  })

  it('uses the brand underline and ink text for the active tab', () => {
    const active = scopedRule(".scribo-ribbon-tab[aria-selected='true']")
    expect(active.color).toBe('var(--scribo-ink)')
    expect(active['box-shadow']).toBe('inset 0 -2px var(--scribo-accent)')
    expect(active['font-weight']).toBe('500')
  })

  it('hides document actions and fits tabs and tools on narrow panes', () => {
    const narrow = stack?.rules ?? []
    const tabs = ruleIn(narrow, '.scribo-ribbon-tabs')
    const tab = ruleIn(narrow, '.scribo-ribbon-tab')
    const actions = ruleIn(narrow, '.scribo-ribbon-actions')
    const panel = ruleIn(narrow, '.scribo-ribbon-panel-row')
    expect(actions.display).toBe('none')
    expect(tabs.width).toBe('100%')
    expect(tabs['min-width']).toBe('0')
    expect(tabs['overflow-x']).toBe('auto')
    expect(tabs.padding).toBe('0 8px')
    expect(tabs['border-bottom']).toBe('1px solid var(--scribo-line)')
    expect(tab.flex).toBe('1 1 0%')
    expect(tab['min-width']).toBe('44px')
    expect(tab.padding).toBe('0 4px')
    expect(panel.height).toBe('48px')
    expect(panel['min-height']).toBe('48px')
    expect(panel.padding).toBe('0 6px')
    expect(panel['justify-content']).toBe('space-between')
    expect(scoped.some((rule) => rule.prelude.includes('scribo-ctrl-k'))).toBe(
      false,
    )
    const minTabWidth = Number.parseFloat(tab['min-width'] ?? '0')
    expect(6 * minTabWidth).toBeLessThanOrEqual(320 - 16)
  })

  const chromiumCheck = resolveChromium()
  const requireChromium = process.env.SCRIBO_REQUIRE_CHROMIUM === '1'

  if (chromiumCheck.error) {
    it('finds the Chromium binary for the layout check', () => {
      throw new Error(chromiumCheck.error ?? 'Chromium binary not found')
    })
  } else if (!chromiumCheck.path) {
    if (requireChromium) {
      it('requires Chromium for the layout check', () => {
        throw new Error(
          'Set SCRIBO_CHROMIUM=1 and install Playwright Chromium before this check.',
        )
      })
    } else {
      it.skip('has zero overlap, row order and hit target in Chromium (set SCRIBO_CHROMIUM)', () => {})
    }
  } else {
    const chromium = chromiumCheck.path
    for (const containerWidth of [320, 390, 600, 1440]) {
      it(`has zero overlap, ordered rows and Format hit in Chromium at ${containerWidth}px`, () => {
        const result = measureInChromium(chromium, containerWidth)
        expect(result.overlaps).toEqual([])
        expect(result.outside).toEqual([])
        expect(result.formatHit).toBe('Format')
        expect(result.clicked).toBe('Format')
        expect(result.tabFontSize).toBe('13px')
        expect(result.panelFontSize).toBe('13px')

        const narrow = containerWidth <= RIBBON_NARROW_MAX_WIDTH
        if (narrow) {
          expect(result.childOrder).toEqual(['actions', 'tabs', 'panel'])
          expect(result.actionsVisible).toBe(false)
          expect(result.tabsTop).toBeCloseTo(0, 1)
          expect(result.menuHeight).toBe(40)
          expect(result.tabsBottom).toBeLessThanOrEqual(result.panelTop + 0.5)
          expect(result.panelHeight).toBe(48)
          expect(result.focusOrder).toEqual(['Format', 'Bold'])
          expect(result.focusTops[0]).toBeLessThan(result.focusTops[1] ?? 0)
        } else {
          expect(result.childOrder).toEqual(['tabs-row', 'panel'])
          expect(result.innerChildOrder).toEqual(['tabs', 'actions'])
          expect(result.actionsVisible).toBe(true)
          expect(result.menuHeight).toBe(40)
          expect(result.panelHeight).toBe(40)
          expect(result.actionsBottom).toBeLessThanOrEqual(
            result.panelTop + 0.5,
          )
          expect(result.tabsBottom).toBeLessThanOrEqual(result.panelTop + 0.5)
          expect(result.focusOrder).toEqual([
            'Format',
            'Save',
            'Undo',
            'Redo',
            'Hide panel',
            'Bold',
          ])
          expect(result.focusOrder).not.toContain('All commands')
        }
      }, 30_000)
    }
  }
})

function resolveChromium() {
  const setting = process.env.SCRIBO_CHROMIUM
  if (!setting || setting === '0' || setting === 'false') {
    return { path: null, error: null }
  }
  let path: string
  if (setting === '1' || setting === 'true') {
    try {
      path = playwrightChromium.executablePath()
    } catch (error) {
      return {
        path: null,
        error: `Could not resolve Playwright Chromium: ${String(error)}`,
      }
    }
  } else {
    path = setting
  }
  if (!existsSync(path)) {
    return {
      path: null,
      error: `Chromium binary not found at ${path}. Run "bunx playwright install chromium" first.`,
    }
  }
  return { path, error: null }
}

type ChromiumLayout = {
  overlaps: unknown[]
  outside: unknown[]
  formatHit: string | null
  clicked: string | null
  childOrder: string[]
  innerChildOrder: string[]
  actionsVisible: boolean
  actionsBottom: number
  tabsTop: number
  menuHeight: number
  tabsBottom: number
  panelTop: number
  panelHeight: number
  tabFontSize: string
  panelFontSize: string
  focusOrder: string[]
  focusTops: number[]
}

function ribbonMarkup(width: number) {
  const narrow = width <= RIBBON_NARROW_MAX_WIDTH
  const tabs = ['File', 'Edit', 'Insert', 'Format', 'Review', 'View']
    .map(
      (label, index) =>
        `<button type="button" role="tab" id="ribbon-tab-${index}" aria-selected="${label === 'Format'}" tabindex="${label === 'Format' ? 0 : -1}" class="scribo-ribbon-tab">${label}</button>`,
    )
    .join('')
  const action = (label: string) =>
    `<span class="inline-flex"><button type="button" class="scribo-btn scribo-btn--ghost scribo-btn--sm" aria-label="${label}"></button></span>`
  const actions = `<div class="scribo-ribbon-actions">
    <span class="scribo-document-title">Synthetic Draft Memorandum</span>
    <span class="scribo-version-pill">v3</span>
    <div class="scribo-ribbon-divider" aria-hidden></div>
    ${action('Save')}
    ${action('Undo')}
    ${action('Redo')}
    ${action('Hide panel')}
  </div>`
  const tabList = `<div role="tablist" aria-label="Ribbon tabs" class="scribo-ribbon-tabs">${tabs}</div>`
  const panel = `<div data-editor-toolbar role="toolbar" aria-label="Document toolbar" class="scribo-ribbon-panel-row">
    <div role="tabpanel" id="ribbon-panel-format" aria-labelledby="ribbon-tab-3" class="scribo-ribbon-panel">
      <div role="group" aria-label="Character" title="Character" class="scribo-ribbon-group">
        <button type="button" class="scribo-btn scribo-btn--ghost scribo-btn--sm" aria-label="Bold">Bold</button>
      </div>
    </div>
  </div>`
  const top = narrow
    ? `${actions}${tabList}`
    : `<div class="scribo-ribbon-tabs-row">${tabList}${actions}</div>`
  return `<section data-scribo-editor style="width:${width}px;height:800px">
  <div class="scribo-ribbon"${narrow ? ' data-ribbon-narrow="true"' : ''}>${top}${panel}</div>
</section>`
}

function measureInChromium(
  chromium: string,
  containerWidth: number,
): ChromiumLayout {
  const directory = mkdtempSync(join(tmpdir(), 'scribo-ribbon-layout-'))
  const file = join(directory, 'layout.html')
  const script = `(() => {
    const rect = (el) => {
      const box = el.getBoundingClientRect()
      return { x: box.x, y: box.y, w: box.width, h: box.height, right: box.right, bottom: box.bottom }
    }
    const ribbon = document.querySelector('.scribo-ribbon')
    const tabsEl = document.querySelector('.scribo-ribbon-tabs')
    const actionsEl = document.querySelector('.scribo-ribbon-actions')
    const panelEl = document.querySelector('.scribo-ribbon-panel-row')
    const tabs = [...document.querySelectorAll('.scribo-ribbon-tab')].map((el) => ({ text: (el.textContent || '').trim(), ...rect(el) }))
    const actions = [...document.querySelectorAll('.scribo-ribbon-actions button, .scribo-ribbon-actions .scribo-version-pill')].map((el) => ({ label: el.getAttribute('aria-label') || (el.textContent || '').trim(), ...rect(el) }))
    const overlaps = []
    for (const tab of tabs) {
      for (const action of actions) {
        const ix = Math.max(0, Math.min(tab.right, action.right) - Math.max(tab.x, action.x))
        const iy = Math.max(0, Math.min(tab.bottom, action.bottom) - Math.max(tab.y, action.y))
        if (ix > 0.5 && iy > 0.5) overlaps.push({ tab: tab.text, action: action.label, ix, iy })
      }
    }
    const host = document.querySelector('[data-scribo-editor]').getBoundingClientRect()
    const visible = (el) => { const box = el.getBoundingClientRect(); return box.width > 0 && box.height > 0 }
    const outside = []
    for (const item of [...tabs, ...actions]) {
      if (!visible(document.elementFromPoint(item.x + 1, item.y + 1)) && !visible(document.querySelector('.scribo-ribbon-panel-row'))) continue
      if (item.w === 0 || item.h === 0) continue
      if (item.x < host.x - 0.5 || item.right > host.right + 0.5 || item.y < host.y - 0.5 || item.bottom > host.bottom + 0.5) outside.push(item.text || item.label)
    }
    const format = tabs.find((tab) => tab.text === 'Format')
    let formatHit = null
    let clicked = null
    if (format) {
      const x = format.x + format.w / 2
      const y = format.y + format.h / 2
      const hit = document.elementFromPoint(x, y)
      formatHit = hit?.closest('.scribo-ribbon-tab')?.textContent?.trim() ?? hit?.closest('button')?.getAttribute('aria-label') ?? hit?.tagName ?? null
      document.addEventListener('click', (event) => {
        const target = event.target
        clicked = target.closest('.scribo-ribbon-tab')?.textContent?.trim() ?? target.closest('button')?.getAttribute('aria-label') ?? target.tagName
      }, { capture: true })
      hit?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, clientX: x, clientY: y }))
    }
    const rowName = (el) => el.classList.contains('scribo-ribbon-actions') ? 'actions' : el.classList.contains('scribo-ribbon-tabs') ? 'tabs' : el.classList.contains('scribo-ribbon-tabs-row') ? 'tabs-row' : el.classList.contains('scribo-ribbon-panel-row') ? 'panel' : el.className
    const childOrder = [...ribbon.children].map(rowName)
    const tabsRow = ribbon.querySelector('.scribo-ribbon-tabs-row')
    const innerChildOrder = tabsRow ? [...tabsRow.children].map(rowName) : []
    const actionsBox = rect(actionsEl)
    const tabsBox = rect(tabsEl)
    const menuBox = tabsRow ? rect(tabsRow) : tabsBox
    const panelBox = rect(panelEl)
    const firstTab = tabsEl.querySelector('.scribo-ribbon-tab')
    const firstPanelControl = panelEl.querySelector('.scribo-ribbon-panel button')
    const focusables = [...ribbon.querySelectorAll('button')].filter((el) => !el.disabled && el.tabIndex >= 0 && visible(el))
    const focusOrder = focusables.map((el) => (el.getAttribute('role') === 'tab' ? (el.textContent || '').trim() : el.getAttribute('aria-label') || (el.textContent || '').trim()))
    const focusTops = focusables.map((el) => rect(el).y)
    const pre = document.getElementById('result')
    pre.textContent = btoa(JSON.stringify({
      overlaps,
      outside,
      formatHit,
      clicked,
      childOrder,
      innerChildOrder,
      actionsVisible: visible(actionsEl),
      actionsBottom: actionsBox.bottom,
      tabsTop: tabsBox.y,
      menuHeight: menuBox.h,
      tabsBottom: tabsBox.bottom,
      panelTop: panelBox.y,
      panelHeight: panelBox.h,
      tabFontSize: getComputedStyle(firstTab).fontSize,
      panelFontSize: getComputedStyle(firstPanelControl).fontSize,
      focusOrder,
      focusTops,
    }))
  })()`
  writeFileSync(
    file,
    `<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0;padding:0}${css}</style></head><body>${ribbonMarkup(containerWidth)}<pre id="result"></pre><script>${script}</script></body></html>`,
  )
  try {
    const process = Bun.spawnSync(
      [
        chromium,
        '--headless=new',
        '--no-sandbox',
        '--disable-gpu',
        '--disable-dev-shm-usage',
        '--hide-scrollbars',
        '--window-size=1440,900',
        '--virtual-time-budget=1000',
        '--dump-dom',
        `file://${file}`,
      ],
      { stdout: 'pipe', stderr: 'pipe', timeout: 15_000 },
    )
    const output = new TextDecoder().decode(process.stdout)
    const match = /<pre id="result">([^<]*)<\/pre>/u.exec(output)
    if (!match?.[1]) {
      throw new Error(
        `Chromium returned no layout result: ${new TextDecoder().decode(process.stderr)}`,
      )
    }
    return JSON.parse(atob(match[1])) as ChromiumLayout
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
}

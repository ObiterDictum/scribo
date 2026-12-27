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

describe('ribbon container layout', () => {
  it('responds to the editor pane width through a named container query', () => {
    expect(ribbonDeclarations['container-type']).toBe('inline-size')
    expect(ribbonDeclarations['container-name']).toBe('scribo-ribbon')
    expect(stack).toBeDefined()
    expect(stack?.maxWidth).toBe(RIBBON_NARROW_MAX_WIDTH)
    expect(stack?.maxWidth).toBe(700)
    for (const viewportRule of scoped.filter((rule) =>
      rule.prelude.startsWith('@media '),
    )) {
      expect(viewportRule.body).not.toContain('.scribo-ribbon-tabs')
      expect(viewportRule.body).not.toContain('.scribo-ribbon-actions')
    }
  })

  it('lays out actions, tabs and tools as three aligned rows without reordering CSS', () => {
    const narrow = stack?.rules ?? []
    const tabs = ruleIn(narrow, '.scribo-ribbon-tabs')
    const tab = ruleIn(narrow, '.scribo-ribbon-tab')
    const actions = ruleIn(narrow, '.scribo-ribbon-actions')

    // The component renders this same DOM order; CSS must not hide a
    // mismatch with order/flex-direction tricks.
    expect(stack?.body).not.toMatch(/\border\s*:/u)
    expect(stack?.body).not.toContain('column-reverse')

    expect(actions.width).toBe('100%')
    expect(actions['flex-wrap']).toBe('wrap')
    expect(actions['justify-content']).toBe('flex-start')
    expect(actions['margin-inline-start']).toBe('0')
    expect(actions.padding).toBe('6px 12px')
    expect(actions['border-bottom']).toBe('1px solid #e2e5ea')
    expect(tabs.width).toBe('100%')
    expect(tabs['min-width']).toBe('0')
    expect(tabs['overflow-x']).toBe('auto')
    expect(tabs.padding).toBe('0 12px')
    expect(tabs['border-bottom']).toBe('1px solid #e2e5ea')
    expect(tab.flex).toBe('0 0 auto')
    expect(tab['min-width']).toBe('44px')
    expect(tab.padding).toBe('0 4px')

    const firstGroup = narrow.find((rule) =>
      rule.prelude.includes('.scribo-ribbon-group:first-child'),
    )
    expect(declarations(firstGroup?.body ?? '')['padding-inline-start']).toBe(
      '0',
    )
    const panel = declarations(
      scoped.find((rule) => rule.prelude === '.scribo-ribbon-panel-row')
        ?.body ?? '',
    )
    expect(panel.padding).toBe('0 12px')

    // Six tabs at their 44px touch width and narrow side padding fit a 320px
    // editor pane, so no tab is clipped or hidden under the actions.
    const minTabWidth = Number.parseFloat(tab['min-width'] ?? '0')
    const tabsGap = Number.parseFloat(
      declarations(
        scoped.find((rule) => rule.prelude === '.scribo-ribbon-tabs')?.body ??
          '',
      ).gap ?? '0',
    )
    expect(6 * minTabWidth + 5 * tabsGap).toBeLessThanOrEqual(320 - 24)
  })

  it('uses the accent for the active tab and keeps all commands with its icon on narrow ribbons', () => {
    const activeTab = scoped.find(
      (rule) => rule.prelude === ".scribo-ribbon-tab[aria-selected='true']",
    )
    const activeTabStyle = declarations(activeTab?.body ?? '')
    expect(activeTabStyle['border-bottom-color']).toBe('var(--scribo-accent)')
    expect(activeTabStyle.color).toBe('var(--scribo-accent)')
    const narrow = scoped.find(
      (rule) =>
        rule.prelude === '@container scribo-ribbon (max-width: 420px)' &&
        rule.body.includes('.scribo-ctrl-k'),
    )
    expect(narrow?.body).toMatch(/\.scribo-ctrl-k\s*\{[^}]*display:\s*none/u)
    expect(narrow?.body).toMatch(
      /\.scribo-ctrl-k-icon\s*\{[^}]*display:\s*inline-flex/u,
    )
    expect(narrow?.body).toMatch(
      /\.scribo-all-commands\s*\{[^}]*width:\s*44px/u,
    )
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

        const narrow = containerWidth <= RIBBON_NARROW_MAX_WIDTH
        if (narrow) {
          expect(result.childOrder).toEqual(['actions', 'tabs', 'panel'])
          expect(result.actionsBottom).toBeLessThanOrEqual(result.tabsTop + 0.5)
          expect(result.tabsBottom).toBeLessThanOrEqual(result.panelTop + 0.5)
          expect(
            Math.max(...result.lefts) - Math.min(...result.lefts),
          ).toBeLessThanOrEqual(0.5)
          expect(result.lefts.every((left) => Math.abs(left - 12) <= 0.5)).toBe(
            true,
          )
          expect(result.focusOrder.slice(0, 5)).toEqual([
            'Save',
            'Undo',
            'Redo',
            'Hide panel',
            'All commands',
          ])
          expect(result.focusOrder[5]).toBe('Format')
          expect(result.focusOrder.at(-1)).toBe('Bold')
          expect(result.focusTops[0]).toBeLessThan(result.focusTops[5] ?? 0)
          expect(result.focusTops[5]).toBeLessThan(result.focusTops.at(-1) ?? 0)
          if (containerWidth <= 420) {
            expect(result.allCommands?.w).toBeGreaterThanOrEqual(44)
            expect(result.allCommands?.h).toBeGreaterThanOrEqual(44)
            expect(result.allCommands?.iconDisplay).not.toBe('none')
            expect(result.allCommands?.shortcutDisplay).toBe('none')
          } else {
            expect(result.allCommands?.iconDisplay).toBe('none')
            expect(result.allCommands?.shortcutDisplay).not.toBe('none')
          }
        } else {
          expect(result.childOrder).toEqual(['tabs-row', 'panel'])
          expect(result.innerChildOrder).toEqual(['tabs', 'actions'])
          expect(
            Math.abs(result.actionsCenter - result.tabsCenter),
          ).toBeLessThan(2)
          expect(result.tabsBottom).toBeLessThanOrEqual(result.panelTop + 0.5)
          expect(result.actionsBottom).toBeLessThanOrEqual(
            result.panelTop + 0.5,
          )
          expect(result.focusOrder[0]).toBe('Format')
          expect(result.focusOrder.slice(1, 6)).toEqual([
            'Save',
            'Undo',
            'Redo',
            'Hide panel',
            'All commands',
          ])
          expect(result.focusOrder.at(-1)).toBe('Bold')
          expect(result.allCommands?.iconDisplay).toBe('none')
          expect(result.allCommands?.shortcutDisplay).not.toBe('none')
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
  actionsBottom: number
  actionsCenter: number
  tabsTop: number
  tabsBottom: number
  tabsCenter: number
  panelTop: number
  lefts: number[]
  focusOrder: string[]
  focusTops: number[]
  allCommands: {
    w: number
    h: number
    iconDisplay: string
    shortcutDisplay: string
  } | null
}

function ribbonMarkup(width: number) {
  const narrow = width <= RIBBON_NARROW_MAX_WIDTH
  const tabs = ['File', 'Edit', 'Insert', 'Format', 'Review', 'View']
    .map(
      (label, index) =>
        `<button type="button" role="tab" id="ribbon-tab-${index}" aria-selected="${label === 'Format'}" tabindex="${label === 'Format' ? 0 : -1}" class="scribo-ribbon-tab">${label}</button>`,
    )
    .join('')
  const allCommandsMarkup =
    '<span class="scribo-ctrl-k-icon items-center"><svg width="16" height="16" aria-hidden="true"></svg></span><span class="scribo-ctrl-k">Ctrl+K</span>'
  const action = (label: string) =>
    `<span class="inline-flex"><button type="button" variant="ghost" size="sm" class="scribo-btn scribo-btn--ghost scribo-btn--sm ${label === 'All commands' ? 'scribo-all-commands shrink-0 px-1.5' : 'h-7 w-7 rounded-sm px-0 text-muted pointer-coarse:h-11 pointer-coarse:w-11'}" aria-label="${label}">${label === 'All commands' ? allCommandsMarkup : ''}</button></span>`
  const actions = `<div class="scribo-ribbon-actions ms-auto flex shrink-0 items-center gap-1.5">
    <span class="scribo-document-title truncate">Synthetic Draft Memorandum</span>
    <span class="scribo-version-pill">v3</span>
    <div class="scribo-ribbon-divider mx-1 h-5 w-px shrink-0 self-center bg-line" aria-hidden></div>
    ${action('Save')}
    ${action('Undo')}
    ${action('Redo')}
    ${action('Hide panel')}
    ${action('All commands')}
  </div>`
  const tabList = `<div role="tablist" aria-label="Ribbon tabs" class="scribo-ribbon-tabs flex shrink-0 items-center gap-0.5">${tabs}</div>`
  const panel = `<div data-editor-toolbar role="toolbar" aria-label="Document toolbar" class="scribo-ribbon-panel-row flex min-w-0 items-center gap-1 px-3">
    <div role="tabpanel" id="ribbon-panel-format" aria-labelledby="ribbon-tab-3" class="scribo-ribbon-panel flex min-w-0 flex-1 items-center gap-1">
      <div data-ribbon-item class="flex shrink-0 items-center">
        <div role="group" aria-label="Character" title="Character" class="scribo-ribbon-group flex shrink-0 items-center border-e border-line px-1.5">
          <div class="flex items-center gap-1"><button type="button" class="scribo-btn scribo-btn--ghost scribo-btn--sm h-7 w-7 rounded-sm px-0 text-muted" aria-label="Bold">Bold</button></div>
        </div>
      </div>
    </div>
  </div>`
  const top = narrow
    ? `${actions}${tabList}`
    : `<div class="scribo-ribbon-tabs-row flex items-center gap-2 px-3">${tabList}${actions}</div>`
  return `<section data-scribo-editor style="width:${width}px;height:800px">
  <div class="scribo-ribbon shrink-0"${narrow ? ' data-ribbon-narrow="true"' : ''}>${top}${panel}</div>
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
    const outside = []
    for (const item of [...tabs, ...actions]) {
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
    const panelBox = rect(panelEl)
    const visible = (el) => { const box = el.getBoundingClientRect(); return box.width > 0 && box.height > 0 }
    const firstAction = [...actionsEl.children].find(visible)
    const firstTab = tabsEl.querySelector('.scribo-ribbon-tab')
    const firstPanelControl = [...panelEl.querySelectorAll('button, select')].find(visible)
    const lefts = [rect(firstAction).x, rect(firstTab).x, rect(firstPanelControl).x]
    const focusables = [...ribbon.querySelectorAll('button, select')].filter((el) => !el.disabled && el.tabIndex >= 0 && visible(el))
    const focusOrder = focusables.map((el) => (el.getAttribute('role') === 'tab' ? (el.textContent || '').trim() : el.getAttribute('aria-label') || (el.textContent || '').trim()))
    const focusTops = focusables.map((el) => rect(el).y)
    const allCommandsEl = actionsEl.querySelector('[aria-label="All commands"]')
    const allCommandsBox = allCommandsEl ? rect(allCommandsEl) : null
    const iconDisplay = allCommandsEl?.querySelector('.scribo-ctrl-k-icon') ? getComputedStyle(allCommandsEl.querySelector('.scribo-ctrl-k-icon')).display : 'missing'
    const shortcutDisplay = allCommandsEl?.querySelector('.scribo-ctrl-k') ? getComputedStyle(allCommandsEl.querySelector('.scribo-ctrl-k')).display : 'missing'
    const allCommands = allCommandsBox ? { w: allCommandsBox.w, h: allCommandsBox.h, iconDisplay, shortcutDisplay } : null
    const pre = document.getElementById('result')
    pre.textContent = btoa(JSON.stringify({
      overlaps,
      outside,
      formatHit,
      clicked,
      childOrder,
      innerChildOrder,
      actionsBottom: actionsBox.bottom,
      actionsCenter: actionsBox.y + actionsBox.h / 2,
      tabsTop: tabsBox.y,
      tabsBottom: tabsBox.bottom,
      tabsCenter: tabsBox.y + tabsBox.h / 2,
      panelTop: panelBox.y,
      lefts,
      focusOrder,
      focusTops,
      allCommands,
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

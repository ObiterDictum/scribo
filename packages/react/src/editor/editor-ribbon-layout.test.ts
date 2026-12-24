import { describe, expect, it } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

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
      rule?.body.includes('.scribo-ribbon-tabs-row') &&
      rule.body.includes('.scribo-ribbon-actions'),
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
    expect(stack?.maxWidth).toBeGreaterThanOrEqual(600)
    expect(stack?.maxWidth).toBeLessThan(1440)
    for (const viewportRule of scoped.filter((rule) =>
      rule.prelude.startsWith('@media '),
    )) {
      expect(viewportRule.body).not.toContain('.scribo-ribbon-tabs')
      expect(viewportRule.body).not.toContain('.scribo-ribbon-actions')
    }
  })

  it('stacks tabs and actions at 320px, 390px and 600px widths with no overlap', () => {
    const width = stack?.maxWidth ?? 0
    for (const containerWidth of [320, 390, 600]) {
      expect(containerWidth).toBeLessThanOrEqual(width)
    }
    const narrow = stack?.rules ?? []
    const tabsRow = ruleIn(narrow, '.scribo-ribbon-tabs-row')
    const tabs = ruleIn(narrow, '.scribo-ribbon-tabs')
    const tab = ruleIn(narrow, '.scribo-ribbon-tab')
    const actions = ruleIn(narrow, '.scribo-ribbon-actions')

    expect(tabsRow['flex-wrap']).toBe('wrap')
    expect(tabsRow.height).toBe('auto')
    expect(tabsRow.gap).toBe('0')
    expect(tabsRow.padding).toBe('0')
    expect(tabs.flex).toBe('1 1 100%')
    expect(tabs['min-width']).toBe('0')
    expect(tabs['overflow-x']).toBe('auto')
    expect(tab.flex).toBe('0 0 auto')
    expect(tab['min-width']).toBe('44px')
    expect(actions.flex).toBe('1 1 100%')
    expect(actions['flex-wrap']).toBe('wrap')
    expect(actions['margin-inline-start']).toBe('0')

    // Six tabs at their 44px touch width and 8px side padding fit a 320px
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

  const chromium = process.env.SCRIBO_CHROMIUM
  const browserCases = [320, 390, 600, 1440]

  if (!chromium) {
    it.skip('has zero tab/action overlap and Format hit in Chromium (set SCRIBO_CHROMIUM)', () => {})
  } else {
    for (const containerWidth of browserCases) {
      it(`has zero tab/action overlap and Format hit in Chromium at ${containerWidth}px`, () => {
        const result = measureInChromium(chromium, containerWidth)
        expect(result.overlaps).toEqual([])
        expect(result.outside).toEqual([])
        expect(result.formatHit).toBe('Format')
        expect(result.clicked).toBe('Format')
      })
    }
  }
})

function ribbonMarkup(width: number) {
  const tabs = ['File', 'Edit', 'Insert', 'Format', 'Review', 'View']
    .map(
      (label, index) =>
        `<button type="button" role="tab" id="ribbon-tab-${index}" aria-selected="${label === 'Format'}" tabindex="${label === 'Format' ? 0 : -1}" class="scribo-ribbon-tab">${label}</button>`,
    )
    .join('')
  const action = (label: string) =>
    `<span class="inline-flex"><button type="button" variant="ghost" size="sm" class="scribo-btn scribo-btn--ghost scribo-btn--sm ${label === 'All commands' ? 'scribo-ctrl-k w-auto shrink-0 px-1.5' : 'h-7 w-7 rounded-sm px-0 text-muted pointer-coarse:h-11 pointer-coarse:w-11'}" aria-label="${label}">${label === 'All commands' ? 'Ctrl+K' : ''}</button></span>`
  return `<section data-scribo-editor style="width:${width}px;height:800px">
  <div class="scribo-ribbon shrink-0">
    <div class="scribo-ribbon-tabs-row flex items-center gap-2 px-3">
      <div role="tablist" aria-label="Ribbon tabs" class="scribo-ribbon-tabs flex shrink-0 items-center gap-0.5">${tabs}</div>
      <div class="scribo-ribbon-actions ms-auto flex shrink-0 items-center gap-1.5">
        <span class="scribo-document-title truncate">Synthetic Draft Memorandum</span>
        <span class="scribo-version-pill">v3</span>
        <div class="scribo-ribbon-divider mx-1 h-5 w-px shrink-0 self-center bg-line" aria-hidden></div>
        ${action('Save')}
        ${action('Undo')}
        ${action('Redo')}
        ${action('Hide panel')}
        ${action('All commands')}
      </div>
    </div>
  </div>
</section>`
}

function measureInChromium(chromium: string, containerWidth: number) {
  const directory = mkdtempSync(join(tmpdir(), 'scribo-ribbon-layout-'))
  const file = join(directory, 'layout.html')
  const script = `(() => {
    const rect = (el) => {
      const box = el.getBoundingClientRect()
      return { x: box.x, y: box.y, w: box.width, h: box.height, right: box.right, bottom: box.bottom }
    }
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
    const pre = document.getElementById('result')
    pre.textContent = btoa(JSON.stringify({ overlaps, outside, formatHit, clicked, tabs, actions }))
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
    return JSON.parse(atob(match[1])) as {
      overlaps: unknown[]
      outside: unknown[]
      formatHit: string | null
      clicked: string | null
    }
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
}

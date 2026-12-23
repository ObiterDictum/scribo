import { createRequire } from 'node:module'
import { describe, expect, it } from 'bun:test'
import type { DocumentModelWire } from '@scribo/contracts'
import {
  DocumentDesk,
  DocumentModelPage,
  DocumentPage,
  DocumentPrintStyle,
  DocumentRuler,
  ScriboEditor,
} from '../index'
import { RibbonDocumentIdentity } from './editor-ribbon'

const require = createRequire(
  new URL('../../../playground/package.json', import.meta.url),
)
const { renderToStaticMarkup } = require('react-dom/server') as {
  renderToStaticMarkup: (element: unknown) => string
}

const syntheticModel: DocumentModelWire = {
  version: 1,
  stories: [
    {
      partName: 'word/document.xml',
      kind: 'document',
      paragraphs: [
        {
          id: 'p1',
          runs: [
            {
              id: 'r1',
              text: 'Synthetic clause text.',
              preservedXmlFragments: [],
            },
          ],
          preservedXmlFragments: [],
        },
      ],
      preservedXmlFragments: [],
      fields: [],
      unanchoredFieldParagraphIds: [],
    },
  ],
  styles: [],
  numbering: [],
  relationships: [],
  preservedXmlFragments: [],
  changes: [],
  comments: [],
  trackRevisions: false,
  markings: {
    documentKind: null,
    draft: false,
    privileged: false,
    withoutPrejudice: false,
  },
}

function classNamesIn(node: unknown, found = new Set<string>()): Set<string> {
  if (node === null || node === undefined || typeof node === 'boolean') {
    return found
  }
  if (Array.isArray(node)) {
    for (const child of node) classNamesIn(child, found)
    return found
  }
  if (typeof node !== 'object') return found
  const element = node as {
    props?: { className?: unknown; children?: unknown }
  }
  if (typeof element.props?.className === 'string') {
    for (const token of element.props.className.split(/\s+/u)) {
      if (token.length > 0) found.add(token)
    }
  }
  classNamesIn(element.props?.children, found)
  return found
}

describe('Scribo editor surface', () => {
  it('exports the mountable editor and paper components', () => {
    expect(typeof ScriboEditor).toBe('function')
    expect(typeof DocumentModelPage).toBe('function')
    expect(typeof DocumentPage).toBe('function')
    expect(typeof DocumentDesk).toBe('function')
    expect(typeof DocumentPrintStyle).toBe('function')
    expect(typeof DocumentRuler).toBe('function')
  })
})

describe('Scribo editor ribbon', () => {
  it('renders the Format ribbon buttons without layout measurements', () => {
    const html = renderToStaticMarkup(<ScriboEditor model={syntheticModel} />)
    expect(html).toContain('aria-label="Bold"')
    expect(html).toContain('aria-label="Italic"')
    expect(html).not.toContain('aria-label="More commands"')
  })
})

describe('Scribo ribbon document identity', () => {
  it('shows the title and version pill by default', () => {
    const classes = classNamesIn(
      RibbonDocumentIdentity({
        documentTitle: 'Synthetic brief',
        versionLabel: 'v2',
      }),
    )
    expect(classes.has('scribo-document-title')).toBe(true)
    expect(classes.has('scribo-version-pill')).toBe(true)
  })

  it('hides the title with showTitle={false} while keeping the version pill', () => {
    const classes = classNamesIn(
      RibbonDocumentIdentity({
        documentTitle: 'Synthetic brief',
        showDocumentTitle: false,
        versionLabel: 'v2',
      }),
    )
    expect(classes.has('scribo-document-title')).toBe(false)
    expect(classes.has('scribo-version-pill')).toBe(true)
  })
})

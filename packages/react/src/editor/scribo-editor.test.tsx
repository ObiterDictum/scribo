import { describe, expect, it } from 'bun:test'
import {
  DocumentDesk,
  DocumentModelPage,
  DocumentPage,
  DocumentPrintStyle,
  DocumentRuler,
  ScriboEditor,
} from '../index'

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

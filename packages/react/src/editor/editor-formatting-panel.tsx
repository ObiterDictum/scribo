import type { ReactNode } from 'react'
import {
  Popover,
  PopoverPopup,
  PopoverPortal,
  PopoverPositioner,
  cn,
} from '../ui'
import {
  Eraser,
  Highlighter,
  ListChecks,
  ArrowsClockwise,
  TextIndent,
  TextOutdent,
  TextStrikethrough,
  TextSubscript,
  TextSuperscript,
  TreeStructure,
  Swap,
} from '../ui/icons'
import {
  INDENT_OPTIONS,
  LINE_SPACING_OPTIONS,
  PAGE_SIZE_OPTIONS,
  SECTION_MARGINS_OPTIONS,
} from '@scribo/core'
import type {
  DocumentFormatToolbar,
  DocumentMarkingsToolbar,
} from './ribbon-types'
import {
  EditorIconButton,
  EditorSelect,
  EditorTextButton,
} from './editor-controls'
import {
  EDITING_HINT,
  listControlReason,
  markingsDisabledReason,
} from './editor-commands'

export const FONT_FAMILY_NAMES = [
  'Calibri',
  'Arial',
  'Georgia',
  'Times New Roman',
  'Cambria',
  'Garamond',
  'Courier New',
  'Liberation Sans',
  'Inter',
  'Verdana',
] as const

export const FONT_FAMILY_OPTIONS = FONT_FAMILY_NAMES.map((name) => ({
  value: name,
  label: name,
}))

export const FONT_SIZE_POINTS = [
  '8',
  '9',
  '10',
  '10.5',
  '11',
  '12',
  '14',
  '16',
  '18',
  '20',
  '24',
  '28',
  '36',
] as const

export const FONT_SIZE_OPTIONS = FONT_SIZE_POINTS.map((size) => ({
  value: String(Math.round(Number(size) * 2)),
  label: size,
}))

export const FONT_COLOURS = [
  { value: '000000', label: 'Black' },
  { value: 'C00000', label: 'Dark red' },
  { value: 'FF0000', label: 'Red' },
  { value: 'E36C0A', label: 'Orange' },
  { value: 'FFC000', label: 'Gold' },
  { value: '00B050', label: 'Green' },
  { value: '0070C0', label: 'Blue' },
  { value: '7030A0', label: 'Purple' },
]

const DEFAULT_FONT = { value: '', label: 'Default font' }
const DEFAULT_SIZE = { value: '', label: 'Default' }
const DEFAULT_COLOUR = { value: '', label: 'Automatic' }

const MARGIN_OPTIONS = [
  { value: '', label: 'Custom' },
  ...SECTION_MARGINS_OPTIONS,
]
const PAGE_SIZE_SELECT_OPTIONS = [
  { value: '', label: 'Custom' },
  ...PAGE_SIZE_OPTIONS,
]

const DOCUMENT_KINDS = [
  { value: 'advice', label: 'Advice' },
  { value: 'letter', label: 'Letter before action' },
  { value: 'particulars', label: 'Particulars of claim' },
  { value: 'defence', label: 'Defence' },
  { value: 'witness', label: 'Witness statement' },
  { value: 'skeleton', label: 'Skeleton argument' },
  { value: 'order', label: 'Order' },
]

export function fontColourSelectValue(colour: string | null | undefined) {
  return colour === 'auto' ? '' : (colour ?? '')
}

function documentKindOptions(kind: string | null) {
  const options: Array<{ value: string; label: string }> = [
    { value: '', label: 'No type set' },
    ...DOCUMENT_KINDS,
  ]
  if (kind !== null && !options.some((option) => option.value === kind)) {
    options.push({ value: kind, label: kind })
  }
  return options
}

export function EditorFormattingPanel({
  open,
  onOpenChange,
  anchor,
  format,
  markings,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  anchor: HTMLElement | null
  format?: DocumentFormatToolbar
  markings?: DocumentMarkingsToolbar
}) {
  const editing = Boolean(format)
  const emphasis = format?.emphasisUnavailable
  const layoutDisabled = !format || Boolean(format.layoutUnavailable)
  return (
    <Popover
      open={open}
      onOpenChange={(next, details) => {
        if (
          !next &&
          (details.reason === 'outside-press' || details.reason === 'focus-out')
        ) {
          return
        }
        onOpenChange(next)
      }}
    >
      <PopoverPortal>
        <PopoverPositioner anchor={anchor} side="bottom" align="end">
          <PopoverPopup
            aria-label="Font, paragraph and page"
            className="scribo-formatting-panel w-[22rem] p-4"
          >
            <div className="flex flex-col gap-4">
              <Section label="Character">
                <Row label="Font">
                  <EditorSelect
                    label="Font"
                    className="w-36"
                    value={format?.fontFamily ?? ''}
                    options={[DEFAULT_FONT, ...FONT_FAMILY_OPTIONS]}
                    disabled={!editing || Boolean(emphasis)}
                    disabledReason={emphasis ?? EDITING_HINT}
                    onChange={(value) =>
                      format?.onFontFamily(value === '' ? null : value)
                    }
                  />
                  <EditorSelect
                    label="Font size"
                    className="w-20"
                    value={
                      format?.fontSize === null ||
                      format?.fontSize === undefined
                        ? ''
                        : String(format.fontSize)
                    }
                    options={[DEFAULT_SIZE, ...FONT_SIZE_OPTIONS]}
                    disabled={!editing || Boolean(emphasis)}
                    disabledReason={emphasis ?? EDITING_HINT}
                    onChange={(value) =>
                      format?.onFontSize(value === '' ? null : Number(value))
                    }
                  />
                </Row>
                <div className="flex flex-wrap items-center gap-1">
                  <EditorIconButton
                    label="Strikethrough"
                    pressed={format?.strikethrough}
                    disabled={!editing || Boolean(emphasis)}
                    disabledReason={emphasis ?? EDITING_HINT}
                    onClick={format?.onToggleStrikethrough}
                    icon={<TextStrikethrough size={16} aria-hidden />}
                  />
                  <EditorIconButton
                    label="Highlight"
                    pressed={Boolean(
                      format?.highlight && format.highlight !== 'none',
                    )}
                    disabled={!editing || Boolean(emphasis)}
                    disabledReason={emphasis ?? EDITING_HINT}
                    onClick={format?.onToggleHighlight}
                    icon={<Highlighter size={16} aria-hidden />}
                  />
                  <EditorIconButton
                    label="Superscript"
                    pressed={format?.vertAlign === 'superscript'}
                    disabled={!editing || Boolean(emphasis)}
                    disabledReason={emphasis ?? EDITING_HINT}
                    onClick={format?.onToggleSuperscript}
                    icon={<TextSuperscript size={16} aria-hidden />}
                  />
                  <EditorIconButton
                    label="Subscript"
                    pressed={format?.vertAlign === 'subscript'}
                    disabled={!editing || Boolean(emphasis)}
                    disabledReason={emphasis ?? EDITING_HINT}
                    onClick={format?.onToggleSubscript}
                    icon={<TextSubscript size={16} aria-hidden />}
                  />
                  <EditorIconButton
                    label="Clear formatting"
                    disabled={!editing || Boolean(emphasis)}
                    disabledReason={emphasis ?? EDITING_HINT}
                    onClick={format?.onClearFormatting}
                    icon={<Eraser size={16} aria-hidden />}
                  />
                </div>
                <Row label="Colour">
                  <EditorSelect
                    label="Font colour"
                    className="w-32"
                    value={fontColourSelectValue(format?.colour)}
                    options={[DEFAULT_COLOUR, ...FONT_COLOURS]}
                    disabled={!editing || Boolean(emphasis)}
                    disabledReason={emphasis ?? EDITING_HINT}
                    onChange={(value) =>
                      format?.onColour(value === '' ? null : value)
                    }
                  />
                </Row>
              </Section>

              <Section label="Paragraph">
                <Row label="Line spacing">
                  <EditorSelect
                    label="Line spacing"
                    className="w-20"
                    value={format?.lineSpacing ?? ''}
                    options={LINE_SPACING_OPTIONS}
                    disabled={!editing}
                    disabledReason={EDITING_HINT}
                    placeholder="Single"
                    onChange={(value) => format?.onLineSpacing(value)}
                  />
                  <EditorSelect
                    label="Indent"
                    className="w-36"
                    value={format?.indentKind ?? ''}
                    options={INDENT_OPTIONS}
                    disabled={!editing}
                    disabledReason={EDITING_HINT}
                    placeholder="None"
                    onChange={(value) => {
                      const option = INDENT_OPTIONS.find(
                        (item) => item.value === value,
                      )
                      if (option) format?.onIndentKind(option.value)
                    }}
                  />
                </Row>
                <div className="flex flex-wrap items-center gap-1">
                  <EditorIconButton
                    label="Multilevel numbering"
                    pressed={format?.listKind === 'multilevel'}
                    disabled={!editing || !format?.canApplyMultilevel}
                    disabledReason={
                      editing
                        ? listControlReason(format, 'canApplyMultilevel')
                        : EDITING_HINT
                    }
                    onClick={() => format?.onToggleList('multilevel')}
                    icon={<TreeStructure size={16} aria-hidden />}
                  />
                  <EditorIconButton
                    label="Increase list indent"
                    disabled={!editing || !format?.canIndent}
                    disabledReason={
                      editing
                        ? listControlReason(format, 'canIndent')
                        : EDITING_HINT
                    }
                    onClick={format?.onIndent}
                    icon={<TextIndent size={16} aria-hidden />}
                  />
                  <EditorIconButton
                    label="Decrease list indent"
                    disabled={!editing || !format?.canOutdent}
                    disabledReason={
                      editing
                        ? listControlReason(format, 'canOutdent')
                        : EDITING_HINT
                    }
                    onClick={format?.onOutdent}
                    icon={<TextOutdent size={16} aria-hidden />}
                  />
                  <EditorIconButton
                    label="Continue list"
                    disabled={!editing || !format?.canContinue}
                    disabledReason={
                      editing
                        ? listControlReason(format, 'canContinue')
                        : EDITING_HINT
                    }
                    onClick={format?.onContinueList}
                    icon={<ListChecks size={16} aria-hidden />}
                  />
                  <EditorIconButton
                    label="Restart numbering"
                    pressed={format?.listRestarted}
                    disabled={!editing || !format?.canRestart}
                    disabledReason={
                      editing
                        ? listControlReason(format, 'canRestart')
                        : EDITING_HINT
                    }
                    onClick={format?.onRestartList}
                    icon={<ArrowsClockwise size={16} aria-hidden />}
                  />
                </div>
              </Section>

              <Section label="Page">
                <Row label="Margins">
                  <EditorSelect
                    label="Margins"
                    className="w-28"
                    value={format?.marginsKind ?? ''}
                    options={MARGIN_OPTIONS}
                    disabled={layoutDisabled}
                    disabledReason={format?.layoutUnavailable ?? EDITING_HINT}
                    onChange={(value) => {
                      const option = SECTION_MARGINS_OPTIONS.find(
                        (item) => item.value === value,
                      )
                      if (option) format?.onMargins(option.value)
                    }}
                  />
                  <EditorSelect
                    label="Page size"
                    className="w-20"
                    value={format?.pageSizeKind ?? ''}
                    options={PAGE_SIZE_SELECT_OPTIONS}
                    disabled={layoutDisabled}
                    disabledReason={format?.layoutUnavailable ?? EDITING_HINT}
                    onChange={(value) => {
                      const option = PAGE_SIZE_OPTIONS.find(
                        (item) => item.value === value,
                      )
                      if (option) format?.onPageSize(option.value)
                    }}
                  />
                  <EditorIconButton
                    label="Orientation"
                    pressed={format?.orientation === 'landscape'}
                    disabled={layoutDisabled}
                    disabledReason={format?.layoutUnavailable ?? EDITING_HINT}
                    onClick={() => format?.onOrientation()}
                    icon={<Swap size={16} aria-hidden />}
                  />
                </Row>
              </Section>

              <Section label="Classification">
                <Row label="Document type">
                  <EditorSelect
                    label="Document type"
                    className="w-44"
                    value={markings?.markings.documentKind ?? ''}
                    options={documentKindOptions(
                      markings?.markings.documentKind ?? null,
                    )}
                    disabled={
                      !markings ||
                      markings.pending ||
                      Boolean(markings.unavailable)
                    }
                    disabledReason={markingsDisabledReason(markings)}
                    onChange={(value) =>
                      markings?.onDocumentKind(value === '' ? null : value)
                    }
                  />
                </Row>
                <div className="flex flex-wrap items-center gap-1">
                  <EditorTextButton
                    label="Draft"
                    pressed={markings?.markings.draft}
                    disabled={
                      !markings ||
                      markings.pending ||
                      Boolean(markings.unavailable)
                    }
                    disabledReason={markingsDisabledReason(markings)}
                    onClick={markings?.onToggleDraft}
                  />
                  <EditorTextButton
                    label="Privileged"
                    pressed={markings?.markings.privileged}
                    disabled={
                      !markings ||
                      markings.pending ||
                      Boolean(markings.unavailable)
                    }
                    disabledReason={markingsDisabledReason(markings)}
                    onClick={markings?.onTogglePrivileged}
                  />
                  <EditorTextButton
                    label="Without prejudice"
                    pressed={markings?.markings.withoutPrejudice}
                    disabled={
                      !markings ||
                      markings.pending ||
                      Boolean(markings.unavailable)
                    }
                    disabledReason={markingsDisabledReason(markings)}
                    onClick={markings?.onToggleWithoutPrejudice}
                  />
                </div>
              </Section>
            </div>
          </PopoverPopup>
        </PopoverPositioner>
      </PopoverPortal>
    </Popover>
  )
}

function Section({ label, children }: { label: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-2">
      <h3 className="text-caption text-subtle">{label}</h3>
      {children}
    </section>
  )
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className={cn('flex flex-wrap items-center gap-2')}>
      <span className="w-16 shrink-0 text-caption text-muted">{label}</span>
      {children}
    </div>
  )
}

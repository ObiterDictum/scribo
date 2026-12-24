import {
  ListBullets,
  ListNumbers,
  TextAlignCenter,
  TextAlignJustify,
  TextAlignLeft,
  TextAlignRight,
  TextB,
  TextItalic,
  TextUnderline,
} from '../ui/icons'

import type {
  DocumentFormatToolbar,
  DocumentMarkingsToolbar,
} from './ribbon-types'
import {
  EDITING_HINT,
  FORMATTING_PANEL_SHORTCUT,
  type EditorChromeActions,
  type EditorChromeProps,
  type EditorCommand,
  type EditorMenu,
} from './editor-command-types'

export function buildFormatMenu(
  props: EditorChromeProps,
  actions: EditorChromeActions,
): EditorMenu {
  const { format } = props
  const editing = props.canEdit && Boolean(format)
  const styles = format?.paragraphStyles ?? []
  const stylesReason =
    styles.length === 0
      ? 'This document has no paragraph styles.'
      : EDITING_HINT
  const stylesUnavailable = !editing || styles.length === 0

  return {
    id: 'format',
    label: 'Format',
    groups: [
      {
        label: 'Styles',
        select: {
          label: 'Paragraph style',
          placeholder: format?.paragraphStyleMixed ? 'Mixed styles' : undefined,
        },
        commands: [
          ...styles.map((style) => ({
            id: `style-${style.styleId}`,
            label: styleDisplayName(style.name, style.styleId),
            checked:
              !format?.paragraphStyleMixed &&
              format?.paragraphStyleId === style.styleId,
            disabled: stylesUnavailable,
            disabledReason: stylesReason,
            run: () => format?.onParagraphStyle(style.styleId),
          })),
          {
            id: 'style-none',
            label: 'No direct style',
            checked: !format?.paragraphStyleMixed && !format?.paragraphStyleId,
            disabled: stylesUnavailable,
            disabledReason: stylesReason,
            run: () => format?.onParagraphStyle(null),
          },
        ],
      },
      {
        label: 'Character',
        commands: [
          {
            id: 'bold',
            label: 'Bold',
            icon: <TextB size={16} aria-hidden />,
            shortcut: ['primary', 'B'],
            pressed: Boolean(format?.bold),
            disabled: !editing || Boolean(format?.emphasisUnavailable),
            disabledReason: format?.emphasisUnavailable ?? EDITING_HINT,
            run: format?.onToggleBold,
          },
          {
            id: 'italic',
            label: 'Italic',
            icon: <TextItalic size={16} aria-hidden />,
            shortcut: ['primary', 'I'],
            pressed: Boolean(format?.italic),
            disabled: !editing,
            disabledReason: format?.emphasisUnavailable ?? EDITING_HINT,
            run: format?.onToggleItalic,
          },
          {
            id: 'underline',
            label: 'Underline',
            icon: <TextUnderline size={16} aria-hidden />,
            shortcut: ['primary', 'U'],
            pressed: Boolean(format?.underline),
            disabled: !editing,
            disabledReason: format?.emphasisUnavailable ?? EDITING_HINT,
            run: format?.onToggleUnderline,
          },
          {
            id: 'strikethrough',
            label: 'Strikethrough',
            host: 'font-panel',
            pressed: Boolean(format?.strikethrough),
            disabled: !editing,
            disabledReason: format?.emphasisUnavailable ?? EDITING_HINT,
            run: format?.onToggleStrikethrough,
          },
          {
            id: 'highlight',
            label: 'Highlight',
            host: 'font-panel',
            pressed: Boolean(format?.highlight && format.highlight !== 'none'),
            disabled: !editing,
            disabledReason: format?.emphasisUnavailable ?? EDITING_HINT,
            run: format?.onToggleHighlight,
          },
          {
            id: 'superscript',
            label: 'Superscript',
            host: 'font-panel',
            pressed: format?.vertAlign === 'superscript',
            disabled: !editing,
            disabledReason: format?.emphasisUnavailable ?? EDITING_HINT,
            run: format?.onToggleSuperscript,
          },
          {
            id: 'subscript',
            label: 'Subscript',
            host: 'font-panel',
            pressed: format?.vertAlign === 'subscript',
            disabled: !editing,
            disabledReason: format?.emphasisUnavailable ?? EDITING_HINT,
            run: format?.onToggleSubscript,
          },
          {
            id: 'clear-formatting',
            label: 'Clear formatting',
            host: 'font-panel',
            disabled: !editing,
            disabledReason: format?.emphasisUnavailable ?? EDITING_HINT,
            run: format?.onClearFormatting,
          },
        ],
      },
      {
        label: 'Paragraph',
        commands: alignmentCommands(format, editing),
      },
      {
        label: 'Lists',
        commands: [
          {
            id: 'bullets',
            label: 'Bullets',
            icon: <ListBullets size={16} aria-hidden />,
            pressed: format?.listKind === 'bullet',
            disabled: !editing || !format?.canApplyBullet,
            disabledReason: editing
              ? listControlReason(format, 'canApplyBullet')
              : EDITING_HINT,
            run: () => format?.onToggleList('bullet'),
          },
          {
            id: 'numbering',
            label: 'Numbering',
            icon: <ListNumbers size={16} aria-hidden />,
            pressed: format?.listKind === 'number',
            disabled: !editing || !format?.canApplyNumber,
            disabledReason: editing
              ? listControlReason(format, 'canApplyNumber')
              : EDITING_HINT,
            run: () => format?.onToggleList('number'),
          },
          {
            id: 'multilevel',
            label: 'Multilevel numbering',
            host: 'font-panel',
            pressed: format?.listKind === 'multilevel',
            disabled: !editing || !format?.canApplyMultilevel,
            disabledReason: editing
              ? listControlReason(format, 'canApplyMultilevel')
              : EDITING_HINT,
            run: () => format?.onToggleList('multilevel'),
          },
          {
            id: 'increase-indent',
            label: 'Increase list indent',
            host: 'font-panel',
            disabled: !editing || !format?.canIndent,
            disabledReason: editing
              ? listControlReason(format, 'canIndent')
              : EDITING_HINT,
            run: format?.onIndent,
          },
          {
            id: 'decrease-indent',
            label: 'Decrease list indent',
            host: 'font-panel',
            disabled: !editing || !format?.canOutdent,
            disabledReason: editing
              ? listControlReason(format, 'canOutdent')
              : EDITING_HINT,
            run: format?.onOutdent,
          },
          {
            id: 'continue-list',
            label: 'Continue list',
            host: 'font-panel',
            disabled: !editing || !format?.canContinue,
            disabledReason: editing
              ? listControlReason(format, 'canContinue')
              : EDITING_HINT,
            run: format?.onContinueList,
          },
          {
            id: 'restart-numbering',
            label: 'Restart numbering',
            host: 'font-panel',
            pressed: format?.listRestarted,
            disabled: !editing || !format?.canRestart,
            disabledReason: editing
              ? listControlReason(format, 'canRestart')
              : EDITING_HINT,
            run: format?.onRestartList,
          },
        ],
      },
      {
        label: 'Markings',
        commands: markingsCommands(props.markings),
      },
      {
        label: 'Formatting',
        commands: [
          {
            id: 'formatting-panel',
            label: 'Font, paragraph and page',
            opensSurface: true,
            shortcut: FORMATTING_PANEL_SHORTCUT,
            disabled: !editing,
            disabledReason: EDITING_HINT,
            run: actions.openFormatting,
          },
        ],
      },
    ],
  }
}

function styleDisplayName(name: string, styleId: string) {
  const label = name.trim() === '' ? styleId : name.trim()
  if (label !== label.toLowerCase()) return label
  return label
    .split(/(\s+)/u)
    .map((part) => (/^\s+$/u.test(part) ? part : capitalise(part)))
    .join('')
}

function capitalise(word: string) {
  return word.charAt(0).toUpperCase() + word.slice(1)
}

function alignmentCommands(
  format: DocumentFormatToolbar | undefined,
  editing: boolean,
): EditorCommand[] {
  const alignments = [
    { value: 'left', label: 'Align left', icon: TextAlignLeft },
    { value: 'center', label: 'Align centre', icon: TextAlignCenter },
    { value: 'right', label: 'Align right', icon: TextAlignRight },
    { value: 'both', label: 'Justify', icon: TextAlignJustify },
  ] as const
  return alignments.map(({ value, label, icon: Icon }) => ({
    id: `align-${value}`,
    label,
    icon: <Icon size={16} aria-hidden />,
    pressed: format?.alignment === value,
    disabled: !editing,
    disabledReason: EDITING_HINT,
    run: () => format?.onAlignment(value),
  }))
}

const LIST_DISABLED_REASONS = {
  canApplyBullet: 'The document has no bullet list to apply.',
  canApplyNumber: 'The document has no numbered list to apply.',
  canApplyMultilevel: 'The document has no multilevel list to apply.',
  canIndent: 'No deeper list level is available here.',
  canOutdent: 'Place the cursor in a list to outdent.',
  canContinue: 'Place the cursor after a list to continue numbering.',
  canRestart: 'Place the cursor in a numbered list to restart numbering.',
} as const

export function listControlReason(
  format:
    | Pick<
        DocumentFormatToolbar,
        | 'canApplyBullet'
        | 'canApplyNumber'
        | 'canApplyMultilevel'
        | 'canIndent'
        | 'canOutdent'
        | 'canContinue'
        | 'canRestart'
      >
    | undefined,
  flag: keyof typeof LIST_DISABLED_REASONS,
): string | undefined {
  if (!format || format[flag]) return undefined
  return LIST_DISABLED_REASONS[flag]
}

export function markingsDisabledReason(
  markings: DocumentMarkingsToolbar | undefined,
): string {
  return (
    markings?.unavailable ??
    (markings?.pending
      ? 'The marking change is still saving.'
      : 'Document markings are not available here.')
  )
}

function markingsCommands(
  markings: DocumentMarkingsToolbar | undefined,
): EditorCommand[] {
  const disabled =
    !markings || markings.pending || Boolean(markings.unavailable)
  const base = {
    disabled,
    disabledReason: markingsDisabledReason(markings),
    host: 'font-panel' as const,
  }
  const stored = markings?.markings.documentKind
  const kinds: ReadonlyArray<{ value: string; label: string }> =
    stored && !DOCUMENT_KINDS.some((kind) => kind.value === stored)
      ? [...DOCUMENT_KINDS, { value: stored, label: stored }]
      : DOCUMENT_KINDS
  return [
    ...kinds.map((kind) => ({
      id: `kind-${kind.value}`,
      label: kind.label,
      checked: (markings?.markings.documentKind ?? '') === kind.value,
      ...base,
      run: () => markings?.onDocumentKind(kind.value),
    })),
    {
      id: 'kind-none',
      label: 'No document type',
      checked: !markings?.markings.documentKind,
      ...base,
      run: () => markings?.onDocumentKind(null),
    },
    {
      id: 'draft',
      label: 'Draft',
      pressed: Boolean(markings?.markings.draft),
      ...base,
      run: markings?.onToggleDraft,
    },
    {
      id: 'privileged',
      label: 'Privileged',
      pressed: Boolean(markings?.markings.privileged),
      ...base,
      run: markings?.onTogglePrivileged,
    },
    {
      id: 'without-prejudice',
      label: 'Without prejudice',
      pressed: Boolean(markings?.markings.withoutPrejudice),
      ...base,
      run: markings?.onToggleWithoutPrejudice,
    },
  ]
}

const DOCUMENT_KINDS = [
  { value: 'advice', label: 'Advice' },
  { value: 'letter', label: 'Letter before action' },
  { value: 'particulars', label: 'Particulars of claim' },
  { value: 'defence', label: 'Defence' },
  { value: 'witness', label: 'Witness statement' },
  { value: 'skeleton', label: 'Skeleton argument' },
  { value: 'order', label: 'Order' },
] as const

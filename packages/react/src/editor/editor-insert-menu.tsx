import { DOCUMENT_CITATION_STYLES } from '@scribo/core'

import {
  AlignBottom,
  AlignTop,
  ArrowsClockwise,
  Bookmarks,
  BookOpen,
  Hash,
  Image,
  Link,
  LinkBreak,
  ListDashes,
  NotePencil,
  RectangleDashed,
  Scales,
  SplitVertical,
  Table,
  Tag,
  Trash,
} from '../ui/icons'

import type {
  CitationStyle,
  EditorChromeActions,
  EditorChromeProps,
  EditorMenu,
  EditorMenuGroup,
} from './editor-command-types'

const CITATION_STYLES: ReadonlyArray<{ value: CitationStyle; label: string }> =
  [
    { value: 'oscola', label: 'OSCOLA' },
    { value: 'house', label: 'House style' },
  ]

function citationGroups(
  citations: EditorChromeProps['citations'],
): EditorMenuGroup[] {
  if (!citations) return []
  const disabled = Boolean(citations.unavailable)
  const disabledReason = citations.unavailable
  return [
    {
      label: 'Citations',
      select: { label: 'Citation style', wide: true },
      commands: [
        {
          id: 'add-citation',
          label: 'Add citation',
          opensSurface: true,
          disabled,
          disabledReason,
          run: citations.onAdd,
        },
        {
          id: 'edit-citation',
          label: 'Edit citation',
          opensSurface: true,
          hidden: !citations.onEdit,
          run: citations.onEdit,
        },
        ...DOCUMENT_CITATION_STYLES.map(({ value, label }) => ({
          id: `citation-style-${value}`,
          label,
          stayOpen: true,
          checked: citations.automatic && citations.style === value,
          disabled,
          disabledReason,
          run: () => citations.onStyle(value),
        })),
        {
          id: 'citation-style-off',
          label: 'Leave as I type them',
          stayOpen: true,
          checked: !citations.automatic,
          disabled,
          disabledReason,
          run: citations.onAutomaticOff,
        },
        ...citations.tables.map((table) => ({
          id: `citation-table-${table.value}`,
          label: table.label,
          stayOpen: true,
          disabled: Boolean(table.unavailable),
          disabledReason: table.unavailable,
          run: table.onInsert,
        })),
      ],
    },
  ]
}

export function buildInsertMenu(
  props: EditorChromeProps,
  actions: EditorChromeActions,
): EditorMenu {
  const { structure } = props
  const story = structure?.editingStoryKind
  const canInsertAuthority = props.canInsertAuthority === true
  return {
    id: 'insert',
    label: 'Insert',
    groups: [
      {
        label: 'Breaks',
        commands: [
          {
            id: 'page-break',
            stayOpen: true,
            label: 'Page break',
            icon: <SplitVertical size={16} aria-hidden />,
            disabled: Boolean(props.breakUnavailable),
            disabledReason: props.breakUnavailable,
            run: props.onPageBreak,
          },
          {
            id: 'section-break',
            stayOpen: true,
            label: 'Section break',
            icon: <RectangleDashed size={16} aria-hidden />,
            disabled: Boolean(props.breakUnavailable),
            disabledReason: props.breakUnavailable,
            run: props.onSectionBreak,
          },
        ],
      },
      {
        label: 'Insert',
        commands: [
          {
            id: 'table',
            label: 'Insert table',
            icon: <Table size={16} aria-hidden />,
            opensSurface: true,
            disabled: !structure || Boolean(structure.tableUnavailable),
            disabledReason: structure?.tableUnavailable,
            run: actions.openTable,
          },
          {
            id: 'picture',
            stayOpen: true,
            label: 'Picture',
            icon: <Image size={16} aria-hidden />,
            disabled: !structure || Boolean(structure.pictureUnavailable),
            disabledReason: structure?.pictureUnavailable,
            run: structure?.onInsertPicture,
          },
          ...(
            [
              ['Insert row above', 'insert_table_row', 'before'],
              ['Insert row below', 'insert_table_row', 'after'],
              ['Insert column left', 'insert_table_column', 'before'],
              ['Insert column right', 'insert_table_column', 'after'],
              ['Delete row', 'delete_table_row'],
              ['Delete column', 'delete_table_column'],
              ['Delete table', 'delete_table'],
            ] as const
          ).map(([label, type, position]) => ({
            id: type + (position ?? ''),
            label,
            hidden: !structure?.caretInTable,
            disabled:
              !structure?.onTableStructure ||
              Boolean(structure.tableStructureUnavailable),
            disabledReason:
              structure?.tableStructureUnavailable ??
              'Table structure editing is not available here.',
            run: () => {
              if (type === 'insert_table_row' || type === 'insert_table_column')
                structure?.onTableStructure?.({
                  type,
                  position: position ?? 'after',
                  paragraphId: '',
                })
              else structure?.onTableStructure?.({ type, paragraphId: '' })
            },
          })),
          {
            id: 'link',
            label: 'Link',
            icon: <Link size={16} aria-hidden />,
            opensSurface: true,
            disabled: !structure || Boolean(structure.linkUnavailable),
            disabledReason: structure?.linkUnavailable,
            run: actions.openLink,
          },
          {
            id: 'remove-link',
            label: 'Remove link',
            icon: <LinkBreak size={16} aria-hidden />,
            hidden: !structure?.onRemoveLink,
            run: structure?.onRemoveLink,
          },
          {
            id: 'cross-reference',
            label: 'Cross-reference',
            icon: <Bookmarks size={16} aria-hidden />,
            opensSurface: true,
            hidden: true,
            disabled:
              !structure || Boolean(structure.crossReferenceUnavailable),
            disabledReason: structure?.crossReferenceUnavailable,
            run: actions.openCrossReference,
          },
          {
            id: 'mark-defined-term',
            label: 'Mark defined term',
            icon: <Tag size={16} aria-hidden />,
            disabled: !structure || Boolean(structure.definedTermUnavailable),
            disabledReason: structure?.definedTermUnavailable,
            run: structure?.onMarkDefinedTerm,
          },
        ],
      },
      ...citationGroups(props.citations),
      {
        label: 'Notes',
        commands: [
          {
            id: 'footnote',
            label: story === 'footnotes' ? 'Close footnotes' : 'Footnote',
            icon: <NotePencil size={16} aria-hidden />,
            shortcut:
              story === 'footnotes' ? undefined : ['primary', 'alt', 'F'],
            pressed: story === 'footnotes',
            disabled:
              !structure ||
              (story !== 'footnotes' && Boolean(structure.footnoteUnavailable)),
            disabledReason: structure?.footnoteUnavailable,
            run: () => {
              if (story === 'footnotes') actions.closeStory()
              else structure?.onInsertFootnote()
            },
          },
          {
            id: 'delete-footnote',
            label: 'Delete footnote',
            icon: <Trash size={16} aria-hidden />,
            hidden: !structure?.onDeleteFootnote,
            run: structure?.onDeleteFootnote,
          },
          {
            id: 'page-number',
            stayOpen: true,
            label: 'Page number',
            icon: <Hash size={16} aria-hidden />,
            disabled: !structure || Boolean(structure.pageNumberUnavailable),
            disabledReason: structure?.pageNumberUnavailable,
            run: structure?.onInsertPageNumber,
          },
          {
            id: 'table-of-contents',
            stayOpen: true,
            label: 'Table of contents',
            icon: <ListDashes size={16} aria-hidden />,
            disabled:
              !structure || Boolean(structure.tableOfContentsUnavailable),
            disabledReason: structure?.tableOfContentsUnavailable,
            run: structure?.onInsertTableOfContents,
          },
          {
            id: 'table-of-authorities',
            label: 'Table of authorities',
            icon: <BookOpen size={16} aria-hidden />,
            disabled:
              !structure || Boolean(structure.tableOfAuthoritiesUnavailable),
            disabledReason: structure?.tableOfAuthoritiesUnavailable,
            run: structure?.onInsertTableOfAuthorities,
          },
        ],
      },
      {
        label: 'Header and footer',
        commands: [
          {
            id: 'header',
            stayOpen: true,
            label: story === 'header' ? 'Close header' : 'Header',
            icon: <AlignTop size={16} aria-hidden />,
            pressed: story === 'header',
            hidden: true,
            disabled:
              !structure ||
              (story !== 'header' && Boolean(structure.headerUnavailable)),
            disabledReason: structure?.headerUnavailable,
            run: () => {
              if (story === 'header') actions.closeStory()
              else structure?.onOpenStory('header')
            },
          },
          {
            id: 'footer',
            stayOpen: true,
            label: story === 'footer' ? 'Close footer' : 'Footer',
            icon: <AlignBottom size={16} aria-hidden />,
            pressed: story === 'footer',
            hidden: true,
            disabled:
              !structure ||
              (story !== 'footer' && Boolean(structure.footerUnavailable)),
            disabledReason: structure?.footerUnavailable,
            run: () => {
              if (story === 'footer') actions.closeStory()
              else structure?.onOpenStory('footer')
            },
          },
        ],
      },
      {
        label: 'Authorities',
        commands: [
          {
            id: 'insert-authority',
            opensSurface: true,
            label: 'Insert authority',
            icon: <Scales size={16} aria-hidden />,
            hidden: !canInsertAuthority,
            run: actions.openAuthority,
          },
          {
            id: 'update-authorities',
            label: 'Update table of authorities',
            icon: <ArrowsClockwise size={16} aria-hidden />,
            hidden: true,
            disabled:
              !structure ||
              Boolean(structure.tableOfAuthoritiesUpdateUnavailable),
            disabledReason: structure?.tableOfAuthoritiesUpdateUnavailable,
            run: structure?.onUpdateTableOfAuthorities,
          },
        ],
      },
      ...(canInsertAuthority
        ? [
            {
              label: 'Citation style',
              commands: CITATION_STYLES.map((style) => ({
                id: `citation-style-${style.value}`,
                label: style.label,
                pressed: props.citationStyle === style.value,
                stayOpen: true,
                disabled: props.onCitationStyle === undefined,
                disabledReason: 'Citation style is not available here.',
                run: () => props.onCitationStyle?.(style.value),
              })),
            },
          ]
        : []),
    ],
  }
}

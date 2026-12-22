import { createElement, type ComponentType } from 'react'

import type { IconProps } from '../ui/icons'
import {
  ClipboardText,
  Command,
  Copy,
  DownloadSimple,
  Eraser,
  FileDoc,
  FileText,
  FloppyDisk,
  FolderOpen,
  Info,
  MagnifyingGlass,
  Plus,
  Printer,
  Scissors,
  Swap,
  Trash,
} from '../ui/icons'
import {
  ALL_COMMANDS_SHORTCUT,
  EDITING_HINT,
  type EditorChromeActions,
  type EditorChromeProps,
  type EditorMenu,
  type EditorMenuGroup,
} from './editor-command-types'

function icon(Component: ComponentType<IconProps>) {
  return createElement(Component, { size: 16, 'aria-hidden': true })
}

export function buildFileMenu(props: EditorChromeProps): EditorMenu {
  const groups: EditorMenuGroup[] = [
    {
      label: 'Document',
      commands: [
        ...(props.onOpen === undefined
          ? []
          : [
              {
                id: 'open',
                label: 'Open…',
                icon: icon(FolderOpen),
                shortcut: ['primary', 'O'],
                run: props.onOpen,
              },
            ]),
        {
          id: 'save',
          label: 'Save',
          host: 'quick-access',
          shortcut: ['primary', 'S'],
          disabled: !props.canSave,
          disabledReason: props.saveReason,
          run: props.onSave,
        },
        ...(props.onSaveAs === undefined
          ? []
          : [
              {
                id: 'save-as',
                label: 'Save as…',
                icon: icon(FloppyDisk),
                shortcut: ['primary', 'shift', 'S'],
                run: props.onSaveAs,
              },
            ]),
        {
          id: 'info',
          label: 'Document information',
          icon: icon(Info),
          pressed: props.infoOpen,
          disabled: props.onToggleInfo === undefined,
          disabledReason: 'The document detail is not loaded.',
          stayOpen: true,
          run: props.onToggleInfo,
        },
        {
          id: 'download',
          label: 'Download .docx',
          icon: icon(DownloadSimple),
          shortcut: ['primary', 'alt', 'S'],
          disabled: props.onDownload === undefined,
          disabledReason: 'Download is not available here.',
          run: props.onDownload,
        },
        {
          id: 'export',
          label: 'Export plain text',
          icon: icon(FileText),
          disabled: props.onExportText === undefined,
          disabledReason: 'Plain text export is not available here.',
          run: props.onExportText,
        },
        ...(props.onExportShareSafe === undefined
          ? []
          : [
              {
                id: 'export-share-safe',
                label: 'Share-safe export',
                icon: icon(FileDoc),
                hint: 'Removes metadata and comments, and unlinks external hyperlinks',
                run: props.onExportShareSafe,
              },
            ]),
        {
          id: 'print',
          label: 'Print',
          icon: icon(Printer),
          shortcut: ['primary', 'P'],
          run: props.onPrint,
        },
      ],
    },
  ]
  if (props.onOpenCompare) {
    groups.push({
      label: 'Versions',
      commands: [
        {
          id: 'compare',
          label: 'Compare versions',
          icon: icon(Swap),
          opensSurface: true,
          run: props.onOpenCompare,
        },
      ],
    })
  }
  if (props.onRedact) {
    groups.push({
      label: 'Redaction',
      commands: [
        {
          id: 'redact',
          label: 'Redact this document',
          icon: icon(Eraser),
          run: props.onRedact,
        },
      ],
    })
  }
  return {
    id: 'file',
    label: 'File',
    groups,
  }
}

export function buildEditMenu(
  props: EditorChromeProps,
  actions: EditorChromeActions,
): EditorMenu {
  const { clipboard, find } = props
  return {
    id: 'edit',
    label: 'Edit',
    groups: [
      {
        label: 'History',
        commands: [
          {
            id: 'undo',
            label: 'Undo',
            shortcut: ['primary', 'Z'],
            host: 'quick-access',
            disabled: !props.canEdit || !props.canUndo,
            disabledReason: !props.canEdit
              ? EDITING_HINT
              : props.canUndo
                ? undefined
                : 'Nothing to undo',
            run: props.onUndo,
          },
          {
            id: 'redo',
            label: 'Redo',
            shortcut: ['primary', 'shift', 'Z'],
            host: 'quick-access',
            disabled: !props.canEdit || !props.canRedo,
            disabledReason: !props.canEdit
              ? EDITING_HINT
              : props.canRedo
                ? undefined
                : 'Nothing to redo',
            run: props.onRedo,
          },
        ],
      },
      {
        label: 'Clipboard',
        commands: [
          {
            id: 'cut',
            label: 'Cut',
            icon: icon(Scissors),
            shortcut: ['primary', 'X'],
            disabled: !clipboard?.canCut,
            disabledReason:
              clipboard?.cutReason ?? 'The clipboard is not available here.',
            run: clipboard?.onCut,
          },
          {
            id: 'copy',
            label: 'Copy',
            icon: icon(Copy),
            shortcut: ['primary', 'C'],
            disabled: !clipboard?.canCopy,
            disabledReason:
              clipboard?.copyReason ?? 'The clipboard is not available here.',
            run: clipboard?.onCopy,
          },
          {
            id: 'paste',
            label: 'Paste',
            icon: icon(ClipboardText),
            shortcut: ['primary', 'V'],
            disabled: !clipboard?.canPaste,
            disabledReason:
              clipboard?.pasteReason ?? 'The clipboard is not available here.',
            run: clipboard?.onPaste,
          },
        ],
      },
      {
        label: 'Paragraph',
        commands: [
          {
            id: 'insert-paragraph',
            label: 'Insert paragraph',
            icon: icon(Plus),
            disabled: !props.canEdit || !props.onInsertParagraph,
            disabledReason: !props.canEdit
              ? EDITING_HINT
              : 'Place the cursor in a paragraph first.',
            run: props.onInsertParagraph,
          },
          {
            id: 'delete-paragraph',
            label: 'Delete paragraph',
            icon: icon(Trash),
            disabled:
              !props.canEdit ||
              !props.onDeleteParagraph ||
              props.deleteParagraphReason !== undefined,
            disabledReason:
              props.deleteParagraphReason ??
              (!props.onDeleteParagraph
                ? 'Place the cursor in a paragraph first.'
                : EDITING_HINT),
            run: props.onDeleteParagraph,
          },
        ],
      },
      {
        label: 'Find',
        commands: [
          {
            id: 'find',
            label: 'Find',
            icon: icon(MagnifyingGlass),
            shortcut: ['primary', 'F'],
            hint: find ? undefined : EDITING_HINT,
            disabled: !find,
            disabledReason: find ? undefined : EDITING_HINT,
            opensSurface: true,
            run: actions.openFind,
          },
          {
            id: 'commands',
            label: 'All commands',
            icon: icon(Command),
            shortcut: ALL_COMMANDS_SHORTCUT,
            opensSurface: true,
            run: actions.openPalette,
          },
        ],
      },
    ],
  }
}

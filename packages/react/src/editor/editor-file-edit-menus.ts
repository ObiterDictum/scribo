import { revealDocumentRedactionRuns } from './document-actions'
import {
  ALL_COMMANDS_SHORTCUT,
  EDITING_HINT,
  type EditorChromeActions,
  type EditorChromeProps,
  type EditorMenu,
} from './editor-command-types'

export function buildFileMenu(props: EditorChromeProps): EditorMenu {
  return {
    id: 'file',
    label: 'File',
    groups: [
      {
        label: 'Document',
        commands: [
          {
            id: 'save',
            label: 'Save',
            host: 'quick-access',
            shortcut: ['primary', 'S'],
            disabled: !props.canSave,
            disabledReason: props.saveReason,
            run: props.onSave,
          },
          {
            id: 'info',
            label: 'Document information',
            pressed: props.infoOpen,
            disabled: props.onToggleInfo === undefined,
            disabledReason: 'The document detail is not loaded.',
            stayOpen: true,
            run: props.onToggleInfo,
          },
          {
            id: 'download',
            label: 'Download .docx',
            shortcut: ['primary', 'alt', 'S'],
            disabled: props.onDownload === undefined,
            disabledReason: 'Download is not available here.',
            run: props.onDownload,
          },
          {
            id: 'export',
            label: 'Export plain text',
            disabled: props.onExportText === undefined,
            disabledReason: 'Plain text export is not available here.',
            run: props.onExportText,
          },
          {
            id: 'export-share-safe',
            label: 'Share-safe export',
            hint: 'Removes metadata and comments, and unlinks external hyperlinks',
            disabled: props.onExportShareSafe === undefined,
            disabledReason: 'Share-safe export is not available here.',
            run: props.onExportShareSafe,
          },
          {
            id: 'print',
            label: 'Print',
            shortcut: ['primary', 'P'],
            run: props.onPrint,
          },
        ],
      },
      {
        label: 'Versions',
        commands: [
          {
            id: 'compare',
            label: 'Compare versions',
            opensSurface: true,
            disabled: props.onOpenCompare === undefined,
            disabledReason: 'Two stored versions are needed to compare.',
            run: props.onOpenCompare,
          },
        ],
      },
      {
        label: 'Redaction',
        commands: [
          {
            id: 'redact',
            label: 'Redact this document',
            run: revealDocumentRedactionRuns,
          },
        ],
      },
    ],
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
            shortcut: ['primary', 'X'],
            disabled: !clipboard?.canCut,
            disabledReason:
              clipboard?.cutReason ?? 'The clipboard is not available here.',
            run: clipboard?.onCut,
          },
          {
            id: 'copy',
            label: 'Copy',
            shortcut: ['primary', 'C'],
            disabled: !clipboard?.canCopy,
            disabledReason:
              clipboard?.copyReason ?? 'The clipboard is not available here.',
            run: clipboard?.onCopy,
          },
          {
            id: 'paste',
            label: 'Paste',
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
            disabled: !props.canEdit || !props.onInsertParagraph,
            disabledReason: !props.canEdit
              ? EDITING_HINT
              : 'Place the cursor in a paragraph first.',
            run: props.onInsertParagraph,
          },
          {
            id: 'delete-paragraph',
            label: 'Delete paragraph',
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
            label: 'Find and replace',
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
            shortcut: ALL_COMMANDS_SHORTCUT,
            opensSurface: true,
            run: actions.openPalette,
          },
        ],
      },
    ],
  }
}

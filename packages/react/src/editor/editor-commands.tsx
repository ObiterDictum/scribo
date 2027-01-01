import {
  type EditorChromeActions,
  type EditorChromeProps,
  type EditorMenu,
} from './editor-command-types'
import { buildEditMenu, buildFileMenu } from './editor-file-edit-menus'
import { buildFormatMenu } from './editor-format-menu'
import { buildInsertMenu } from './editor-insert-menu'
import { buildReviewMenu, buildViewMenu } from './editor-review-view-menus'
import { buildViewerMenu } from './editor-viewer-menu'

export {
  ALL_COMMANDS_SHORTCUT,
  EDITING_HINT,
  FORMATTING_PANEL_SHORTCUT,
  type CitationStyle,
  type EditorChromeActions,
  type EditorChromeProps,
  type EditorCommand,
  type EditorMenu,
  type EditorMenuGroup,
  type EditorMenuId,
  type EditorMenuItem,
} from './editor-command-types'

export { listControlReason, markingsDisabledReason } from './editor-format-menu'

export function editorMenus(
  props: EditorChromeProps,
  actions: EditorChromeActions,
): EditorMenu[] {
  return [
    buildFileMenu(props),
    buildEditMenu(props, actions),
    buildInsertMenu(props, actions),
    buildFormatMenu(props, actions),
    buildReviewMenu(props),
    buildViewMenu(props, actions),
  ]
}

export function viewerMenus(
  props: EditorChromeProps,
  actions: EditorChromeActions,
  minZoom: number,
): EditorMenu[] {
  return [buildViewerMenu(props, actions, minZoom)]
}

export function editorCommandList(menus: readonly EditorMenu[]) {
  return menus.flatMap((menu) =>
    menu.groups.flatMap((group) =>
      group.commands.map((command) => ({ menu, group, command })),
    ),
  )
}

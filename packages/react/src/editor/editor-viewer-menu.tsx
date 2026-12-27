import {
  DownloadSimple,
  MagnifyingGlass,
  MagnifyingGlassMinus,
  MagnifyingGlassPlus,
} from '../ui/icons'
import type {
  EditorChromeActions,
  EditorChromeProps,
  EditorMenu,
  EditorMenuGroup,
} from './editor-command-types'
import { formatZoom, MAX_ZOOM } from './zoom'

export function buildViewerMenu(
  props: EditorChromeProps,
  actions: EditorChromeActions,
  minZoom: number,
): EditorMenu {
  const zoom: EditorMenuGroup = {
    label: 'Zoom',
    commands: [
      {
        id: 'zoom-out',
        label: 'Zoom out',
        icon: <MagnifyingGlassMinus size={16} aria-hidden />,
        disabled: props.zoom <= minZoom,
        disabledReason: 'Already at the smallest zoom.',
        run: () => props.onZoom(Math.max(minZoom, Math.round(props.zoom - 10))),
      },
      {
        id: 'zoom-reset',
        label: `${formatZoom(props.zoom)}%`,
        hint: 'Reset zoom to 100%',
        run: () => props.onZoom(100),
      },
      {
        id: 'zoom-in',
        label: 'Zoom in',
        icon: <MagnifyingGlassPlus size={16} aria-hidden />,
        disabled: props.zoom >= MAX_ZOOM,
        disabledReason: 'Already at the largest zoom.',
        run: () =>
          props.onZoom(Math.min(MAX_ZOOM, Math.round(props.zoom + 10))),
      },
      {
        id: 'zoom-fit-width',
        label: 'Fit width',
        pressed: props.zoomMode === 'fit-width',
        disabled: props.onZoomMode === undefined,
        disabledReason: 'Zoom mode cannot be changed here.',
        run: () => props.onZoomMode?.('fit-width'),
      },
    ],
  }
  const find: EditorMenuGroup = {
    label: 'Find',
    commands: [
      {
        id: 'find',
        label: 'Find',
        icon: <MagnifyingGlass size={16} aria-hidden />,
        shortcut: ['primary', 'F'],
        run: actions.openFind,
      },
    ],
  }
  const download: EditorMenuGroup[] =
    props.onDownload === undefined
      ? []
      : [
          {
            label: 'Download',
            commands: [
              {
                id: 'download',
                label: 'Download .docx',
                icon: <DownloadSimple size={16} aria-hidden />,
                shortcut: ['primary', 'alt', 'S'],
                run: props.onDownload,
              },
            ],
          },
        ]
  return { id: 'view', label: 'View', groups: [zoom, find, ...download] }
}

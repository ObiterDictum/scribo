import {
  BookOpen,
  Browser,
  CaretLeft,
  CaretRight,
  ChatText,
  Check,
  CheckCircle,
  FileDoc,
  Info,
  ListChecks,
  MagnifyingGlass,
  MagnifyingGlassMinus,
  MagnifyingGlassPlus,
  PencilSimple,
  Ruler,
  SidebarSimple,
  TextAa,
  TreeStructure,
  X,
  XCircle,
} from '../ui/icons'

import type { DocumentReviewToolbar } from './ribbon-types'
import {
  EDITING_HINT,
  type EditorChromeActions,
  type EditorChromeProps,
  type EditorMenu,
} from './editor-command-types'
import { MAX_ZOOM, MIN_ZOOM } from './zoom'

const TRACKING_ABSENT = 'Track changes is not available for this document.'
const REVIEW_ABSENT = 'Change review is not available for this document.'

export function buildReviewMenu(props: EditorChromeProps): EditorMenu {
  const { review } = props
  const hasVerify = props.verify !== undefined
  return {
    id: 'review',
    label: 'Review',
    groups: [
      {
        label: 'Tracking',
        commands: [
          {
            id: 'track-changes',
            label: 'Track changes',
            icon: <PencilSimple size={16} aria-hidden />,
            pressed: props.trackChanges,
            disabled: !props.canEdit || !props.onToggleTrackChanges,
            disabledReason: props.onToggleTrackChanges
              ? EDITING_HINT
              : TRACKING_ABSENT,
            stayOpen: true,
            run: () => props.onToggleTrackChanges?.(),
          },
          {
            id: 'show-changes',
            label: 'Show changes',
            hint: props.changesShown
              ? 'Hide tracked changes, on screen and when printing'
              : 'Show tracked changes',
            pressed: props.changesShown,
            disabled: props.onToggleChangesShown === undefined,
            disabledReason: 'Changes can’t be hidden in this document.',
            stayOpen: true,
            run: props.onToggleChangesShown,
          },
        ],
      },
      {
        label: 'Review',
        commands: [
          {
            id: 'accept-change',
            label: 'Accept change',
            icon: <Check size={16} aria-hidden />,
            disabled: !review || Boolean(review.targetUnavailable),
            disabledReason: review?.targetUnavailable ?? REVIEW_ABSENT,
            run: review?.onAcceptChange,
          },
          {
            id: 'reject-change',
            label: 'Reject change',
            icon: <X size={16} aria-hidden />,
            disabled: !review || Boolean(review.targetUnavailable),
            disabledReason: review?.targetUnavailable ?? REVIEW_ABSENT,
            run: review?.onRejectChange,
          },
          {
            id: 'accept-all',
            label: reviewAllLabel('Accept', review),
            icon: <CheckCircle size={16} aria-hidden />,
            disabled: !review || Boolean(review.bulkUnavailable),
            disabledReason: review?.bulkUnavailable ?? REVIEW_ABSENT,
            run: review?.onAcceptAll,
          },
          {
            id: 'reject-all',
            label: reviewAllLabel('Reject', review),
            icon: <XCircle size={16} aria-hidden />,
            disabled: !review || Boolean(review.bulkUnavailable),
            disabledReason: review?.bulkUnavailable ?? REVIEW_ABSENT,
            run: review?.onRejectAll,
          },
        ],
      },
      {
        label: 'Review panels',
        commands: [
          {
            id: 'new-comment',
            label: 'New comment',
            icon: <ChatText size={16} aria-hidden />,
            shortcut: ['primary', 'alt', 'M'],
            disabled:
              props.newComment === undefined ||
              props.newComment.unavailable !== undefined,
            disabledReason:
              props.newComment?.unavailable ??
              'Comments are not available for this document.',
            run: props.newComment?.run,
          },
          {
            id: 'comments',
            label:
              props.commentCount > 0
                ? `Comments (${String(props.commentCount)})`
                : 'Comments',
            pressed: props.commentsOpen,
            disabled: props.onToggleComments === undefined,
            disabledReason: 'Comments are not available for this document.',
            run: props.onToggleComments,
          },
          {
            id: 'changes',
            label: changeLabel(props.changeCount),
            pressed: props.changesOpen,
            disabled: props.onToggleChanges === undefined,
            disabledReason: 'Change review is not available for this document.',
            run: props.onToggleChanges,
          },
          {
            id: 'previous-change',
            label: 'Previous change',
            icon: <CaretLeft size={16} aria-hidden />,
            disabled: !review || !review.canPrevious,
            disabledReason: review
              ? 'There is no earlier change.'
              : REVIEW_ABSENT,
            run: review?.onPreviousChange,
          },
          {
            id: 'next-change',
            label: 'Next change',
            icon: <CaretRight size={16} aria-hidden />,
            disabled: !review || !review.canNext,
            disabledReason: review
              ? 'There is no later change.'
              : REVIEW_ABSENT,
            run: review?.onNextChange,
          },
        ],
      },
      {
        label: 'Checks',
        commands: [
          {
            id: 'verify',
            label: 'Verify citations',
            opensSurface: true,
            status: props.verify?.label,
            hidden: !hasVerify,
            disabled: props.verify === undefined,
            disabledReason: 'Verification is not available for this document.',
            run: () => props.onOpenVerify?.(),
          },
          {
            id: 'check-citations',
            label: 'Check citations',
            icon: <MagnifyingGlass size={16} aria-hidden />,
            hint: props.verify?.detail,
            hidden: !hasVerify,
            disabled: props.verify
              ? props.verify.pending ||
                !props.verify.available ||
                props.verify.onCheck === undefined
              : true,
            disabledReason:
              props.verify?.reason ??
              (props.verify === undefined
                ? 'Verification is not available for this document.'
                : 'Verification is still running.'),
            run: props.verify?.onCheck,
          },
          {
            id: 'authorities',
            label: 'List of authorities',
            icon: <BookOpen size={16} aria-hidden />,
            pressed: props.authoritiesOpen,
            stayOpen: true,
            hidden: true,
            disabled: props.onToggleAuthorities === undefined,
            disabledReason: 'Authorities are not available for this document.',
            run: props.onToggleAuthorities,
          },
          {
            id: 'check-terms',
            label: 'Check defined terms',
            icon: <ListChecks size={16} aria-hidden />,
            pressed: props.legalChecks?.open === 'terms',
            hidden: true,
            disabled: !props.legalChecks,
            disabledReason: 'These checks are not available for this document.',
            stayOpen: true,
            run: () => props.legalChecks?.onOpen('terms'),
          },
          {
            id: 'check-cross-references',
            label: 'Check cross-references',
            icon: <TreeStructure size={16} aria-hidden />,
            pressed: props.legalChecks?.open === 'references',
            hidden: true,
            disabled: !props.legalChecks,
            disabledReason: 'These checks are not available for this document.',
            stayOpen: true,
            run: () => props.legalChecks?.onOpen('references'),
          },
        ],
      },
      {
        label: 'Proofing',
        commands: [
          {
            id: 'spelling',
            label: 'Spelling',
            icon: <TextAa size={16} aria-hidden />,
            pressed: props.spelling,
            hint: 'Underlines words your browser doesn’t recognise',
            stayOpen: true,
            run: props.onToggleSpelling,
          },
        ],
      },
    ],
  }
}

export function buildViewMenu(
  props: EditorChromeProps,
  actions: EditorChromeActions,
): EditorMenu {
  const toolbarLayout = actions.toolbarLayout ?? 'ribbon'
  return {
    id: 'view',
    label: 'View',
    groups: [
      {
        label: 'Layout',
        commands: [
          {
            id: 'print-layout',
            label: 'Print layout',
            icon: <FileDoc size={16} aria-hidden />,
            pressed: props.view === 'print',
            stayOpen: true,
            run: () => props.onView('print'),
          },
          {
            id: 'web-layout',
            label: 'Web layout',
            icon: <Browser size={16} aria-hidden />,
            pressed: props.view === 'web',
            stayOpen: true,
            run: () => props.onView('web'),
          },
        ],
      },
      {
        label: 'Zoom',
        commands: [
          {
            id: 'zoom-out',
            label: 'Zoom out',
            icon: <MagnifyingGlassMinus size={16} aria-hidden />,
            disabled: props.zoom <= MIN_ZOOM,
            disabledReason: 'Already at the smallest zoom.',
            run: () =>
              props.onZoom(Math.max(MIN_ZOOM, Math.round(props.zoom - 10))),
          },
          {
            id: 'zoom-reset',
            label: `${String(props.zoom)}%`,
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
      },
      {
        label: 'Show',
        commands: [
          {
            id: 'ruler',
            label: 'Ruler',
            icon: <Ruler size={16} aria-hidden />,
            pressed: props.rulerOn,
            stayOpen: true,
            run: props.onToggleRuler,
          },
          {
            id: 'navigation-pane',
            label: 'Side panel',
            icon: <SidebarSimple size={16} aria-hidden />,
            pressed: props.navOpen,
            stayOpen: true,
            run: props.onToggleNavPane,
          },
          {
            id: 'info',
            label: 'Document information',
            icon: <Info size={16} aria-hidden />,
            pressed: props.infoOpen,
            disabled: props.onToggleInfo === undefined,
            disabledReason: 'The document detail is not loaded.',
            stayOpen: true,
            run: props.onToggleInfo,
          },
        ],
      },
      {
        label: 'Ribbon layout',
        select: { label: 'Ribbon layout' },
        commands: [
          {
            id: 'toolbar-ribbon',
            label: 'Ribbon',
            checked: toolbarLayout === 'ribbon',
            disabled: !actions.onToolbarLayout,
            disabledReason: 'The toolbar layout cannot be changed here.',
            stayOpen: true,
            run: () => actions.onToolbarLayout?.('ribbon'),
          },
          {
            id: 'toolbar-floating',
            label: 'Floating',
            checked: toolbarLayout === 'floating',
            disabled: !actions.onToolbarLayout,
            disabledReason: 'The toolbar layout cannot be changed here.',
            stayOpen: true,
            run: () => actions.onToolbarLayout?.('floating'),
          },
          {
            id: 'toolbar-hidden',
            label: 'Hidden',
            checked: toolbarLayout === 'hidden',
            disabled: !actions.onToolbarLayout,
            disabledReason: 'The toolbar layout cannot be changed here.',
            stayOpen: true,
            run: () => actions.onToolbarLayout?.('hidden'),
          },
        ],
      },
    ],
  }
}

function changeLabel(count: number) {
  return count > 0 ? `Changes (${String(count)})` : 'Changes'
}

function reviewAllLabel(
  verb: 'Accept' | 'Reject',
  review?: DocumentReviewToolbar,
) {
  return review && review.undecidableCount > 0
    ? `${verb} all supported changes`
    : `${verb} all changes`
}

import {
  AlignBottom,
  AlignTop,
  ArrowsInSimple,
  BookOpen,
  Browser,
  CaretLeft,
  CaretRight,
  Check,
  CheckCircle,
  EyeSlash,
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

const REVIEW_ABSENT = 'Change review is not available for this document.'

export function buildReviewMenu(props: EditorChromeProps): EditorMenu {
  const { review } = props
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
            disabled: !props.canEdit,
            disabledReason: EDITING_HINT,
            stayOpen: true,
            run: props.onToggleTrackChanges,
          },
          {
            id: 'accept-change',
            label: 'Accept change',
            icon: <Check size={16} aria-hidden />,
            shortcut: ['A'],
            disabled: !review || Boolean(review.targetUnavailable),
            disabledReason: review?.targetUnavailable ?? REVIEW_ABSENT,
            run: review?.onAcceptChange,
          },
          {
            id: 'reject-change',
            label: 'Reject change',
            icon: <X size={16} aria-hidden />,
            shortcut: ['R'],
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
            shortcut: ['K'],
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
            shortcut: ['J'],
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
            disabled: props.verify === undefined,
            disabledReason: 'Verification is not available for this document.',
            run: () => props.onOpenVerify?.(),
          },
          {
            id: 'check-citations',
            label: 'Check citations',
            icon: <MagnifyingGlass size={16} aria-hidden />,
            hint: props.verify?.detail,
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
            disabled: props.onToggleAuthorities === undefined,
            disabledReason: 'Authorities are not available for this document.',
            run: props.onToggleAuthorities,
          },
          {
            id: 'check-terms',
            label: 'Check defined terms',
            icon: <ListChecks size={16} aria-hidden />,
            pressed: props.legalChecks?.open === 'terms',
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
            hint: "Underlines words the browser's dictionary flags. No document text leaves this device, and it is not a legal correctness check.",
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
        label: 'Toolbar',
        commands: [
          {
            id: 'toolbar-ribbon',
            label: 'Toolbar at top',
            icon: <AlignTop size={16} aria-hidden />,
            pressed: actions.toolbarLayout === 'ribbon',
            disabled: !actions.onToolbarLayout,
            disabledReason: 'The toolbar layout cannot be changed here.',
            stayOpen: true,
            run: () => actions.onToolbarLayout?.('ribbon'),
          },
          {
            id: 'toolbar-floating',
            label: 'Floating toolbar',
            icon: <AlignBottom size={16} aria-hidden />,
            pressed: actions.toolbarLayout === 'floating',
            disabled: !actions.onToolbarLayout,
            disabledReason: 'The toolbar layout cannot be changed here.',
            stayOpen: true,
            run: () => actions.onToolbarLayout?.('floating'),
          },
          {
            id: 'toolbar-hidden',
            label: 'Hide toolbar',
            icon: <EyeSlash size={16} aria-hidden />,
            pressed: actions.toolbarLayout === 'hidden',
            disabled: !actions.onToolbarLayout,
            disabledReason: 'The toolbar layout cannot be changed here.',
            stayOpen: true,
            run: () => actions.onToolbarLayout?.('hidden'),
          },
        ],
      },
      {
        label: 'Zoom',
        commands: [
          {
            id: 'zoom-in',
            label: 'Zoom in',
            icon: <MagnifyingGlassPlus size={16} aria-hidden />,
            run: () => props.onZoom(Math.min(200, props.zoom + 10)),
          },
          {
            id: 'zoom-out',
            label: 'Zoom out',
            icon: <MagnifyingGlassMinus size={16} aria-hidden />,
            run: () => props.onZoom(Math.max(50, props.zoom - 10)),
          },
          {
            id: 'zoom-reset',
            label: 'Actual size',
            icon: <ArrowsInSimple size={16} aria-hidden />,
            hint: `${String(props.zoom)}% now`,
            run: () => props.onZoom(100),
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

import type { DocumentTrackedChangeDecisionRequest } from '@scribo/contracts'

import { OoxmlError, type TrackedChangeNode } from './model'
import { paragraphLook } from './paragraph-mark'
import { renameFragmentElements } from './parts/overlay'

export type DecisionAction = DocumentTrackedChangeDecisionRequest['action']

export function decisionRemovesContent(
  target: TrackedChangeNode,
  action: DecisionAction,
) {
  if (target.wire.kind === 'insert') return action === 'reject'
  if (target.wire.kind === 'delete') return action === 'accept'
  if (target.wire.kind === 'move') {
    return target.wire.direction === 'from'
      ? action === 'accept'
      : action === 'reject'
  }
  return false
}

export function decisionRange(
  target: TrackedChangeNode,
  action: DecisionAction,
) {
  if (action === 'reject' && target.numberingRange) {
    return target.numberingRange
  }
  if (target.wire.kind === 'property' && action === 'reject') {
    return target.lookRange ? target.range : target.propertiesRange
  }
  if (action === 'accept' && target.paragraphMarkRange) {
    return target.paragraphMarkRange
  }
  return target.range
}

export function decisionReplacement(
  target: TrackedChangeNode,
  action: DecisionAction,
) {
  if (target.wire.kind === 'insert') {
    return action === 'accept' ? target.innerFragment : ''
  }
  if (target.wire.kind === 'delete') {
    return action === 'accept' ? '' : restoreDeletedText(target)
  }
  if (target.wire.kind === 'move') {
    if (target.wire.direction === 'from') {
      return action === 'accept' ? '' : restoreDeletedText(target)
    }
    return action === 'accept' ? target.innerFragment : ''
  }
  return action === 'accept' || target.lookRange
    ? ''
    : (target.previousPropertiesFragment ?? '')
}

export function replacedRanges(
  target: TrackedChangeNode,
  action: DecisionAction,
) {
  const range = decisionRange(target, action)
  return [
    ...(range ? [range] : []),
    ...(action === 'reject' && target.lookRange ? [target.lookRange] : []),
  ]
}

/** The mark and section stay as they are, so only the look goes back. */
export function previousLook(target: TrackedChangeNode) {
  const previous = target.previousPropertiesFragment ?? ''
  if (target.wire.elementName === 'rPrChange')
    return previous
      .replace(/^<[^>]*>/u, '')
      .replace(/<\/[^<]*$/u, '')
      .replace(/<(?:[^\s:>/]+:)?(?:ins|del|moveFrom|moveTo)\s[^>]*\/>/gu, '')
  const prefix = /^<(?:([^\s:>/]+):)?/u.exec(previous)?.[1] ?? 'w'
  return paragraphLook(previous, prefix)
}

function restoreDeletedText(target: TrackedChangeNode) {
  const restored = renameFragmentElements(
    target.innerFragment,
    target.range.startTagEnd,
    target.deletedTextElements,
    't',
  )
  if (restored === undefined)
    throw new OoxmlError('invalid-tracked-change-decision')
  return restored
}

export function removesRow(change: TrackedChangeNode, action: DecisionAction) {
  return (
    change.rowRange !== undefined &&
    change.wire.kind === (action === 'accept' ? 'delete' : 'insert')
  )
}

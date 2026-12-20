/**
 * Minimal headless save status understood by the save-state helpers.
 *
 * The host application owns the save machine; Scribo exposes only the finite
 * states needed to render save feedback without dragging in API or query
 * dependencies.
 */
export type SaveState =
  | { status: 'saved' }
  | { status: 'unsaved' }
  | { status: 'saving' }
  | { status: 'failed' }
  | { status: 'stale' }
  | { status: 'blocked' }

export type SaveStatus = SaveState['status']

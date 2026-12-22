import { useMemo, useRef, useState, type FormEvent } from 'react'
import type {
  CitationSource,
  CitationSourceType,
  DocumentCitation,
  DocumentCitationStyle,
  DocumentModelWire,
} from '@scribo/contracts'
import {
  citedSources,
  DOCUMENT_CITATION_STYLES,
  knownSource,
  previewCitation,
  readPastedCitations,
  shortCitation,
} from '@scribo/core'

import {
  Button,
  Dialog,
  DialogCloseButton,
  DialogContent,
  DialogFooter,
  DialogTitle,
  Input,
  Select,
} from '../ui'

export type CitationEntry = {
  source: CitationSource
  pinpoint?: string
  named?: boolean
  placement: 'footnote' | 'text'
}

type Field = Exclude<keyof CitationSource, 'id' | 'type'>
type Values = Partial<Record<Field, string>>

type FieldSpec = {
  field: Field
  label: string
  placeholder?: string
  help?: string
  wide?: boolean
}

const AUTHORS: FieldSpec = {
  field: 'authors',
  label: 'Author',
  placeholder: 'Sarah Green; Paul Davies',
  help: 'Put a semicolon between names.',
  wide: true,
}
const EDITORS: FieldSpec = {
  field: 'editors',
  label: 'Editor',
  placeholder: 'Andrew Burrows; Edwin Peel',
  wide: true,
}
const YEAR: FieldSpec = { field: 'year', label: 'Year', placeholder: '2024' }
const PUBLISHER: FieldSpec = {
  field: 'publisher',
  label: 'Publisher',
  placeholder: 'OUP',
}
const EDITION: FieldSpec = {
  field: 'edition',
  label: 'Edition',
  placeholder: 'Leave empty for the first',
}
const DATE: FieldSpec = {
  field: 'date',
  label: 'Date',
  placeholder: '4 March 2026',
}
const WEB_ADDRESS: FieldSpec[] = [
  { field: 'url', label: 'Web address', placeholder: 'https://', wide: true },
  { field: 'accessed', label: 'Date you looked at it' },
]
const title = (label: string, placeholder?: string): FieldSpec => ({
  field: 'title',
  label,
  placeholder,
  wide: true,
})

const SOURCE_TYPES: Record<
  CitationSourceType,
  { label: string; fields: FieldSpec[]; pinpoint: [string, string] }
> = {
  case: {
    label: 'Case',
    fields: [
      {
        ...title('Case name', 'Corr v IBC Vehicles Ltd'),
        help: 'Paste a whole citation here and it is split up for you.',
      },
      {
        field: 'neutral',
        label: 'Neutral citation',
        placeholder: '[2008] UKHL 13',
      },
      {
        field: 'report',
        label: 'Law report',
        placeholder: '[2008] 1 AC 884',
      },
      {
        field: 'court',
        label: 'Court',
        placeholder: 'CA',
        help: 'Only without a neutral citation.',
      },
      { ...DATE, help: 'Only if unreported.' },
    ],
    pinpoint: ['Paragraph or page', '42'],
  },
  legislation: {
    label: 'Act',
    fields: [title('Title and year', 'Human Rights Act 1998')],
    pinpoint: ['Section', 's 6(1)'],
  },
  instrument: {
    label: 'Statutory instrument',
    fields: [
      title('Title and year', 'Civil Procedure Rules 1998'),
      { field: 'number', label: 'Number', placeholder: '1998/3132' },
    ],
    pinpoint: ['Regulation, rule or article', 'r 3.4'],
  },
  book: {
    label: 'Book',
    fields: [
      AUTHORS,
      title('Title', 'Torts and Rights'),
      EDITION,
      PUBLISHER,
      YEAR,
      { field: 'volume', label: 'Volume' },
      EDITORS,
    ],
    pinpoint: ['Page', '45'],
  },
  chapter: {
    label: 'Chapter in a book',
    fields: [
      AUTHORS,
      title('Chapter title'),
      { field: 'container', label: 'Book title', wide: true },
      EDITORS,
      EDITION,
      PUBLISHER,
      YEAR,
    ],
    pinpoint: ['Page', '45'],
  },
  article: {
    label: 'Journal article',
    fields: [
      AUTHORS,
      title('Article title'),
      {
        field: 'container',
        label: 'Journal',
        placeholder: 'LQR',
      },
      YEAR,
      { field: 'volume', label: 'Volume', placeholder: '127' },
      { field: 'page', label: 'First page', placeholder: '181' },
    ],
    pinpoint: ['Page', '185'],
  },
  newspaper: {
    label: 'Newspaper article',
    fields: [
      AUTHORS,
      title('Article title'),
      {
        field: 'container',
        label: 'Newspaper',
        placeholder: 'The Guardian',
      },
      DATE,
      ...WEB_ADDRESS,
    ],
    pinpoint: ['Page', '8'],
  },
  report: {
    label: 'Report',
    fields: [
      {
        ...AUTHORS,
        label: 'Author or body',
        placeholder: 'Law Commission',
      },
      title('Title', 'Reforming Bribery'),
      { field: 'number', label: 'Number', placeholder: 'Law Com No 313' },
      YEAR,
    ],
    pinpoint: ['Paragraph or page', 'para 3.12'],
  },
  website: {
    label: 'Website or blog',
    fields: [
      AUTHORS,
      title('Page title'),
      {
        field: 'container',
        label: 'Website',
        placeholder: 'UK Constitutional Law Blog',
      },
      DATE,
      ...WEB_ADDRESS,
    ],
    pinpoint: ['Pinpoint', ''],
  },
  other: {
    label: 'Something else',
    fields: [
      {
        ...title('Citation'),
        help: 'Written exactly as it should appear.',
      },
    ],
    pinpoint: ['Pinpoint', ''],
  },
}

const TYPE_OPTIONS = Object.entries(SOURCE_TYPES).map(([value, { label }]) => ({
  value,
  label,
}))

const NEW_SOURCE = 'new'

const listed = (names: readonly string[] | undefined) => names?.join('; ')

function sourceValues(source: CitationSource): Values {
  const { id: _, type: __, authors, editors, ...rest } = source
  return { ...rest, authors: listed(authors), editors: listed(editors) }
}

function readSource(
  id: string,
  type: CitationSourceType,
  values: Values,
): CitationSource | undefined {
  const { fields } = SOURCE_TYPES[type]
  const kept = [...fields.map(({ field }) => field), 'short' as const].flatMap(
    (field): [Field, string][] => {
      const value = values[field]?.trim()
      // The day it was looked at belongs with an address.
      const idle = field === 'accessed' && !values.url?.trim()
      return value && !idle ? [[field, value]] : []
    },
  )
  const {
    title: name,
    authors,
    editors,
    ...rest
  } = Object.fromEntries(kept) as Values
  if (!name) return undefined
  const names = (value: string) =>
    value
      .split(';')
      .map((item) => item.trim())
      .filter(Boolean)
  return {
    id,
    type,
    title: name,
    ...(authors ? { authors: names(authors) } : {}),
    ...(editors ? { editors: names(editors) } : {}),
    ...rest,
  }
}

const today = () =>
  new Intl.DateTimeFormat('en-GB', { dateStyle: 'long' }).format(new Date())

export function CitationDialog({
  model,
  style,
  editing,
  inNote,
  newSourceId,
  onSubmit,
  onClose,
}: {
  model: DocumentModelWire
  style: DocumentCitationStyle
  editing?: DocumentCitation
  inNote: boolean
  newSourceId: () => string
  onSubmit: (entry: CitationEntry) => void
  onClose: () => void
}) {
  const sources = useMemo(() => citedSources(model), [model])
  const [freshId] = useState(newSourceId)
  const [sourceId, setSourceId] = useState(NEW_SOURCE)
  const [type, setType] = useState<CitationSourceType>(
    editing?.source.type ?? 'case',
  )
  const [values, setValues] = useState<Values>(() =>
    editing ? sourceValues(editing.source) : { accessed: today() },
  )
  const [pinpoint, setPinpoint] = useState(editing?.pinpoint ?? '')
  const [named, setNamed] = useState(editing?.named ?? false)
  const [placement, setPlacement] = useState<'footnote' | 'text'>('footnote')
  const [tried, setTried] = useState(false)
  const first = useRef<HTMLSelectElement | null>(null)

  const reused = sources.find((source) => source.id === sourceId)
  const kind = SOURCE_TYPES[reused?.type ?? type]
  const typed = readSource(editing?.source.id ?? freshId, type, values)
  const source =
    reused ?? (typed && !editing ? (knownSource(model, typed) ?? typed) : typed)
  const unplaced =
    source?.type === 'case' &&
    !source.neutral &&
    !source.report &&
    !(source.court && source.date)
  const citation = source && {
    id: editing?.id ?? 'preview',
    style,
    source,
    ...(pinpoint.trim() ? { pinpoint: pinpoint.trim() } : {}),
    ...(named && source.type === 'case' ? { named: true } : {}),
  }
  const preview = citation ? previewCitation(model, citation) : []
  const usualShort =
    source &&
    shortCitation({ ...source, short: undefined })
      .map((run) => run.text)
      .join('')

  const setValue = (field: Field, value: string) => {
    // Splitting on a paste only, so typing a bracket is left alone.
    const pasted =
      field === 'title' && value.length - (values.title?.length ?? 0) > 3
    const read = pasted
      ? readPastedCitations(value, 'note')?.find(
          (part) => typeof part !== 'string',
        )
      : undefined
    if (!read) {
      setValues((current) => ({ ...current, [field]: value }))
      return
    }
    setType(read.source.type)
    setValues({
      accessed: today(),
      ...sourceValues({ id: '', ...read.source }),
    })
    if (read.pinpoint) setPinpoint(read.pinpoint)
  }

  const submit = (event: FormEvent) => {
    event.preventDefault()
    setTried(true)
    if (!citation || unplaced) return
    onSubmit({
      source: citation.source,
      pinpoint: citation.pinpoint,
      named: citation.named,
      placement: inNote ? 'text' : placement,
    })
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent size="md" initialFocus={first}>
        <DialogTitle>{editing ? 'Edit citation' : 'Add citation'}</DialogTitle>
        <DialogCloseButton />
        <form onSubmit={submit} className="scribo-form">
          {!editing && sources.length > 0 ? (
            <Select
              label="Source"
              value={sourceId}
              options={[
                { value: NEW_SOURCE, label: 'A new source' },
                ...sources.map((item) => ({
                  value: item.id,
                  label: sourceLabel(item),
                })),
              ]}
              onValueChange={(value) => value && setSourceId(value)}
            />
          ) : null}
          {reused ? null : (
            <>
              <Select
                label="Type"
                value={type}
                options={TYPE_OPTIONS}
                onValueChange={(value) =>
                  // SAFETY: the options are the keys of SOURCE_TYPES.
                  value && setType(value as CitationSourceType)
                }
              />
              <div className="scribo-form-grid">
                {kind.fields.map(
                  ({ field, label, placeholder, help, wide }) => (
                    <div
                      key={field}
                      className={wide ? 'scribo-form-wide' : undefined}
                    >
                      <Input
                        label={label}
                        value={values[field] ?? ''}
                        placeholder={placeholder}
                        helperText={help}
                        error={
                          tried && field === 'title' && !values.title?.trim()
                            ? `Enter the ${label.toLowerCase()}.`
                            : tried && field === 'neutral' && source && unplaced
                              ? 'Add a citation, or the court and date.'
                              : undefined
                        }
                        onChange={(event) =>
                          setValue(field, event.target.value)
                        }
                      />
                    </div>
                  ),
                )}
              </div>
            </>
          )}
          <div className="scribo-form-grid">
            <Input
              label={kind.pinpoint[0]}
              value={pinpoint}
              placeholder={kind.pinpoint[1]}
              onChange={(event) => setPinpoint(event.target.value)}
            />
            {reused || type === 'other' ? null : (
              <Input
                label="Short form"
                value={values.short ?? ''}
                placeholder={usualShort}
                onChange={(event) => setValue('short', event.target.value)}
              />
            )}
          </div>
          {(reused?.type ?? type) === 'case' ? (
            <label className="scribo-check">
              <input
                type="checkbox"
                checked={named}
                onChange={(event) => setNamed(event.target.checked)}
              />
              The sentence already names the case
            </label>
          ) : null}
          {editing || inNote ? null : (
            <fieldset className="scribo-choice">
              <legend>Put it in</legend>
              {(['footnote', 'text'] as const).map((value) => (
                <label key={value} className="scribo-check">
                  <input
                    type="radio"
                    name="citation-placement"
                    checked={placement === value}
                    onChange={() => setPlacement(value)}
                  />
                  {value === 'footnote' ? 'A footnote' : 'The text'}
                </label>
              ))}
            </fieldset>
          )}
          <div className="scribo-citation-preview">
            <span>
              {DOCUMENT_CITATION_STYLES.find((item) => item.value === style)
                ?.label ?? ''}
            </span>
            <p aria-live="polite">
              {preview.length > 0
                ? preview.map((run, index) =>
                    run.italic ? (
                      <em key={index}>{run.text}</em>
                    ) : (
                      <span key={index}>{run.text}</span>
                    ),
                  )
                : 'The citation appears here as you fill it in.'}
            </p>
          </div>
          {editing ? (
            <p className="scribo-form-note">
              Changes to the source apply everywhere it is cited.
            </p>
          ) : null}
          <DialogFooter>
            <Button type="button" variant="secondary" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit">
              {editing ? 'Save citation' : 'Add citation'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

function sourceLabel(source: CitationSource) {
  const name = shortCitation(source, true)
    .map((run) => run.text)
    .join('')
  return name.length > 60 ? `${name.slice(0, 60)}…` : name
}

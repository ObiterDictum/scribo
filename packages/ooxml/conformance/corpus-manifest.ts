export type ConformanceCorpusProfileId =
  | 'numbered-clauses-defined-terms'
  | 'mixed-styles-direct-formatting'
  | 'preexisting-tracked-changes'
  | 'comments-and-replies'
  | 'sections-notes-headers-footers'
  | 'tables-fields-bundle'

export type ConformanceProvenance = {
  readonly note: string
  readonly author: 'Scribo conformance generator'
  readonly externalSources: readonly string[]
}

export type ConformanceCorpusEntry = {
  readonly id: ConformanceCorpusProfileId
  readonly title: string
  readonly profile: string
  readonly description: string
  readonly features: readonly string[]
  readonly expectedBehavior: string
  readonly sha256: string
  readonly provenance: ConformanceProvenance
}

const syntheticProvenance: ConformanceProvenance = {
  note: 'Synthetic fixture generated deterministically by the Scribo conformance generator from fixed fictional identities, fixed timestamps and fixed bytes. Contains no client material, real legal text, provider provenance or external source material.',
  author: 'Scribo conformance generator',
  externalSources: [],
}

export const conformanceCorpusManifest: readonly ConformanceCorpusEntry[] = [
  {
    id: 'numbered-clauses-defined-terms',
    title: 'Numbered clauses and defined terms',
    profile: 'legal-numbering',
    description:
      'Synthetic services agreement with multi-level legal clause numbering, defined-term bookmarks and cross-reference REF fields.',
    features: [
      'multi-level legal numbering (1, 1.1, 1.1(a))',
      'defined-term bookmarks',
      'cross-reference REF fields',
      'heading and body paragraph styles',
    ],
    expectedBehavior:
      'An untouched save preserves numbering, bookmarks, REF field results and paragraph styles byte-for-byte; typed text edits regenerate only the edited run in word/document.xml.',
    sha256: '563a296082294ed4fc16e9f613417ed8b005f269e5832fc7ac4f511a257ea100',
    provenance: syntheticProvenance,
  },
  {
    id: 'mixed-styles-direct-formatting',
    title: 'Mixed styles and direct formatting',
    profile: 'styles-and-formatting',
    description:
      'Synthetic review note combining styled headings and block quote with direct run formatting, mixed runs and tab stops.',
    features: [
      'heading and body paragraph styles',
      'block quote style',
      'direct run formatting (bold, italic, underline, colour, font size)',
      'mixed runs within a paragraph',
      'left and right dot-leader tab stops',
    ],
    expectedBehavior:
      'An untouched save preserves every style reference, direct run property and tab stop byte-for-byte, and a typed run edit keeps surrounding run formatting intact.',
    sha256: '80e2fb09dad1666b569508717cea3322d9b8afe3717e1328296f3cec672a716e',
    provenance: syntheticProvenance,
  },
  {
    id: 'preexisting-tracked-changes',
    title: 'Pre-existing tracked changes',
    profile: 'tracked-changes',
    description:
      'Synthetic audit-rights clause carrying pre-existing insertions, deletions, moves and tracked paragraph and run property changes from fixed fictional reviewers.',
    features: [
      'w:ins tracked insertion',
      'w:del tracked deletion',
      'w:rPrChange tracked run formatting change',
      'w:pPrChange tracked paragraph formatting change',
      'w:moveFrom and w:moveTo tracked moves',
      'fixed fictional reviewers Alex Example and Jordan Example',
    ],
    expectedBehavior:
      'All six revision element types, their authors and fixed dates survive untouched saves and unrelated edits byte-for-byte; no revision content is silently dropped or rewritten.',
    sha256: '31ce98292dfa52f07d79055de4977a69b8d15f85b92829b2f424b3ac6127ac63',
    provenance: syntheticProvenance,
  },
  {
    id: 'comments-and-replies',
    title: 'Comments and replies',
    profile: 'comments-and-threads',
    description:
      'Synthetic draft review with multi-run and multi-paragraph comment ranges plus open and resolved comment threads and replies.',
    features: [
      'multi-run comment ranges',
      'multi-paragraph comment range',
      'comment threads and replies in commentsExtended',
      'open and resolved comment thread states',
    ],
    expectedBehavior:
      'Comment ranges, thread parent links, resolved state and both comments parts remain intact after untouched saves and unrelated body edits.',
    sha256: 'baf6ccc62cdafd3ed7b741f8836db2507c6380909772e6335244d9f49bcefd77',
    provenance: syntheticProvenance,
  },
  {
    id: 'sections-notes-headers-footers',
    title: 'Sections, notes, headers and footers',
    profile: 'sections-and-notes',
    description:
      'Synthetic execution version with three sections, distinct headers and footers, a landscape section, an explicit page break, footnotes and endnotes.',
    features: [
      'multiple sections with distinct headers and footers',
      'landscape section properties',
      'explicit page break',
      'footnotes with separator and continuation parts',
      'endnotes with separator and continuation parts',
    ],
    expectedBehavior:
      'Every section break, header, footer, footnote and endnote survives untouched saves and body edits with no silent loss of note counts or story parts.',
    sha256: 'af96398e5028251a2dfd0855b541446783a30a2ae49ba91b9347b5e1296c7ced',
    provenance: syntheticProvenance,
  },
  {
    id: 'tables-fields-bundle',
    title: 'Tables, fields and opaque parts bundle',
    profile: 'tables-fields-and-opaque-parts',
    description:
      'Synthetic authorities bundle combining merged table cells, a repeating header row, a hyperlink, TOC and TOA field structures, an embedded image and opaque theme and customXml parts.',
    features: [
      'merged table cells (gridSpan and vMerge)',
      'repeating header row (tblHeader)',
      'external hyperlink relationship',
      'TOC and TOA complex field structures with TA citation mark',
      'embedded 1x1 PNG image',
      'opaque theme, font table, web settings and customXml parts',
    ],
    expectedBehavior:
      'Table merges, header repetition, field structures, hyperlinks, image bytes and opaque theme and customXml parts remain intact after untouched saves and unrelated body edits.',
    sha256: '6b73a4285ee5012bfba64f747a52caad40542c26e6b0ba55dcfc685cc5cffdf9',
    provenance: syntheticProvenance,
  },
]

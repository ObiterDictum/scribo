import { describe, expect, it } from 'bun:test'
import type { CitationSource, DocumentCitation } from '@scribo/contracts'

import {
  FIRST_CITATION,
  formatOscola,
  type CitationPlace,
} from './citation-oscola'

function cite(
  source: Omit<CitationSource, 'id'>,
  rest: Partial<DocumentCitation> = {},
  place: CitationPlace = FIRST_CITATION,
) {
  const runs = formatOscola(
    {
      id: 'c',
      style: 'oscola-5',
      source: { id: 's', ...source },
      shown: 'x',
      ...rest,
    },
    place,
  )
  return runs.map((run) => (run.italic ? `_${run.text}_` : run.text)).join('')
}

const later = (note: number, more: Partial<CitationPlace> = {}) => ({
  ...FIRST_CITATION,
  first: { note, sameNote: false },
  ...more,
})

// The expected forms are the examples in OSCOLA, fifth edition.
describe('OSCOLA full citations', () => {
  it.each([
    [
      cite({
        type: 'case',
        title: 'Corr v IBC Vehicles Ltd',
        neutral: '[2008] UKHL 13',
        report: '[2008] 1 AC 884',
      }),
      '_Corr v IBC Vehicles Ltd_ [2008] UKHL 13, [2008] 1 AC 884',
    ],
    [
      cite(
        {
          type: 'case',
          title: 'Callery v Gray',
          neutral: '[2001] EWCA Civ 1117',
          report: '[2001] 1 WLR 2112',
        },
        { pinpoint: '42, 45' },
      ),
      '_Callery v Gray_ [2001] EWCA Civ 1117, [2001] 1 WLR 2112 [42], [45]',
    ],
    [
      cite(
        {
          type: 'case',
          title: 'Bunt v Tilley',
          neutral: '[2006] EWHC 407 (QB)',
          report: '[2006] 3 All ER 336',
        },
        { pinpoint: '1-37 (Eady J)' },
      ),
      '_Bunt v Tilley_ [2006] EWHC 407 (QB), [2006] 3 All ER 336 [1]–[37] (Eady J)',
    ],
    [
      cite(
        {
          type: 'case',
          title: 'Beattie v E & F Beattie Ltd',
          report: '[1938] Ch 708',
          court: 'CA',
        },
        { pinpoint: '720, 723' },
      ),
      '_Beattie v E & F Beattie Ltd_ [1938] Ch 708 (CA) 720, 723',
    ],
    [
      cite({
        type: 'case',
        title: 'Stubbs v Sayer',
        court: 'CA',
        date: '8 November 1990',
      }),
      '_Stubbs v Sayer_ (CA, 8 November 1990)',
    ],
    [
      cite({
        type: 'case',
        title: 'Mirage Studios v Counter-feat Clothing Co Ltd',
        report: '[1991] FSR 145',
        court: 'Ch D',
        short: 'Ninja Turtles case',
      }),
      '_Mirage Studios v Counter-feat Clothing Co Ltd_ [1991] FSR 145 (Ch D) (‘Ninja Turtles case’)',
    ],
    [
      cite(
        { type: 'legislation', title: 'Human Rights Act 1998' },
        { pinpoint: 's 15(1)(b)' },
      ),
      'Human Rights Act 1998, s 15(1)(b)',
    ],
    [
      cite(
        {
          type: 'legislation',
          title: 'Social Action, Responsibility and Heroism Act 2015',
          short: 'SARAH',
        },
        { pinpoint: 's 1' },
      ),
      'Social Action, Responsibility and Heroism Act 2015 (‘SARAH’) s 1',
    ],
    [
      cite(
        {
          type: 'instrument',
          title: 'Eggs and Chicks (England) Regulations 2009',
          number: '2009/2163',
        },
        { pinpoint: 'reg 7(2)' },
      ),
      'Eggs and Chicks (England) Regulations 2009, SI 2009/2163, reg 7(2)',
    ],
    [
      cite({
        type: 'book',
        title: 'The Law of Torts',
        authors: ['JG Fleming'],
        edition: '9',
        publisher: 'LBC',
        year: '1998',
      }),
      'JG Fleming, _The Law of Torts_ (9th edn, LBC 1998)',
    ],
    [
      cite(
        {
          type: 'book',
          title: 'Chitty on Contracts',
          editors: ['Hugh Beale'],
          edition: '36th',
          publisher: 'Sweet & Maxwell',
          year: '2025',
        },
        { pinpoint: 'para 44.002' },
      ),
      'Hugh Beale (ed), _Chitty on Contracts_ (36th edn, Sweet & Maxwell 2025) para 44.002',
    ],
    [
      cite({
        type: 'book',
        title: 'Punishment and Responsibility: Essays in the Philosophy of Law',
        authors: ['HLA Hart'],
        editors: ['John Gardner'],
        edition: '2',
        publisher: 'OUP',
        year: '2008',
      }),
      'HLA Hart, _Punishment and Responsibility: Essays in the Philosophy of Law_ (John Gardner ed, 2nd edn, OUP 2008)',
    ],
    [
      cite(
        {
          type: 'book',
          title: 'A History of English Law',
          authors: ['WS Holdsworth'],
          publisher: 'Methuen & Co',
          year: '1965',
          volume: 'XV',
        },
        { pinpoint: '300' },
      ),
      'WS Holdsworth, _A History of English Law_ (Methuen & Co 1965) vol XV, 300',
    ],
    [
      cite({
        type: 'chapter',
        title: 'The Fiction of the ‘Reasonable Man’',
        authors: ['John Cartwright'],
        container: 'Ex Libris Hans Nieuwenhuis',
        editors: ['AG Castermans', 'B', 'C', 'D'],
        publisher: 'Kluwer',
        year: '2009',
      }),
      'John Cartwright, ‘The Fiction of the “Reasonable Man”’ in AG Castermans and others (eds), _Ex Libris Hans Nieuwenhuis_ (Kluwer 2009)',
    ],
    [
      cite(
        {
          type: 'article',
          title: 'The Common Law and the Political Constitution',
          authors: ['JAG Griffith'],
          year: '2001',
          volume: '117',
          container: 'LQR',
          page: '42',
        },
        { pinpoint: '64' },
      ),
      'JAG Griffith, ‘The Common Law and the Political Constitution’ (2001) 117 LQR 42, 64',
    ],
    [
      cite({
        type: 'article',
        title: 'Theory, “Pure Theory” and Values in Public Law',
        authors: ['Paul Craig'],
        year: '2005',
        container: 'PL',
        page: '440',
      }),
      'Paul Craig, ‘Theory, “Pure Theory” and Values in Public Law’ [2005] PL 440',
    ],
    [
      cite({
        type: 'newspaper',
        title: 'Supreme Court Warns on Quality',
        authors: ['Jane Croft'],
        container: 'Financial Times',
        date: '1 July 2010',
        page: '3',
      }),
      'Jane Croft, ‘Supreme Court Warns on Quality’ _Financial Times_ (1 July 2010) 3',
    ],
    [
      cite(
        {
          type: 'report',
          title: 'Reforming Bribery',
          authors: ['Law Commission'],
          number: 'Law Com No 313',
          year: '2008',
        },
        { pinpoint: 'paras 3.12-3.17' },
      ),
      'Law Commission, _Reforming Bribery_ (Law Com No 313, 2008) paras 3.12–3.17',
    ],
    [
      cite({
        type: 'website',
        title: 'Is This Really Necessary, Minister?',
        authors: ['Cyclefree'],
        container: 'Legal Feminist',
        date: '27 April 2023',
        url: 'https://perma.cc/3THK-P4AX',
        accessed: '1 May 2023',
      }),
      'Cyclefree, ‘Is This Really Necessary, Minister?’ (_Legal Feminist_, 27 April 2023) <https://perma.cc/3THK-P4AX>',
    ],
    [
      cite({
        type: 'website',
        title: 'A European Network of Constitutional Law Blogs',
        authors: ['Maximilian Steinbeis'],
        container: 'VerfBlog',
        date: '17 March 2015',
        url: 'https://doi.org/10.17176/20181005-145902-0',
      }),
      'Maximilian Steinbeis, ‘A European Network of Constitutional Law Blogs’ (_VerfBlog_, 17 March 2015) DOI: 10.17176/20181005-145902-0',
    ],
  ])('%s', (actual, expected) => {
    expect(actual).toBe(expected)
  })

  it('leaves out the name of a case the text has just given', () => {
    expect(
      cite(
        {
          type: 'case',
          title: 'Austin v Commissioner of Police for the Metropolis',
          neutral: '[2009] UKHL 5',
          report: '[2009] AC 564',
        },
        { named: true },
      ),
    ).toBe('[2009] UKHL 5, [2009] AC 564')
  })
})

describe('OSCOLA later citations', () => {
  const caseNamed = (title: string, more: Partial<CitationSource> = {}) =>
    cite({ type: 'case', title, ...more }, {}, later(3))

  it('uses the short name of a case and the note with the full citation', () => {
    expect(
      cite(
        {
          type: 'case',
          title: 'Austin v Commissioner of Police for the Metropolis',
          neutral: '[2009] UKHL 5',
        },
        { pinpoint: '34, 39, 43-47' },
        later(1),
      ),
    ).toBe('_Austin_ (n 1) [34], [39], [43]–[47]')
    expect(caseNamed('R (Roberts) v Parole Board')).toBe('_Roberts_ (n 3)')
    expect(caseNamed('R v Lord Chancellor, ex p Witham')).toBe('_Witham_ (n 3)')
    expect(caseNamed('R v Evans')).toBe('_R v Evans_ (n 3)')
    expect(
      caseNamed(
        'Leigh & Sillivan Ltd v Aliakmon Shipping Co Ltd (The Aliakmon)',
      ),
    ).toBe('_The Aliakmon_ (n 3)')
  })

  it('repeats legislation by its short form, with no note number', () => {
    const act = { type: 'legislation', title: 'Theft Act 1968' } as const
    expect(cite(act, { pinpoint: 's 1' }, later(1))).toBe('Theft Act 1968, s 1')
    expect(cite({ ...act, short: 'TA' }, { pinpoint: 's 2' }, later(1))).toBe(
      'TA, s 2',
    )
  })

  it('uses surnames, adding the title where two works would look alike', () => {
    const article = {
      type: 'article',
      title: 'Testing Fidelity to Legal Values',
      authors: ['Andrew Ashworth'],
    } satisfies Omit<CitationSource, 'id'>
    expect(cite(article, { pinpoint: '635-37' }, later(27))).toBe(
      'Ashworth (n 27) 635–37',
    )
    expect(cite(article, {}, later(27, { ambiguous: true }))).toBe(
      'Ashworth, ‘Testing Fidelity to Legal Values’ (n 27)',
    )
    const book = (authors: string[]) =>
      cite({ type: 'book', title: 'T', authors }, {}, later(2))
    expect(book(['Christian von Bar'])).toBe('von Bar (n 2)')
    expect(book(['K Zweigert', 'H Kötz'])).toBe('Zweigert and Kötz (n 2)')
    expect(book(['Law Commission'])).toBe('Law Commission (n 2)')
  })

  it('uses ibid only in the fourth edition', () => {
    const source: Omit<CitationSource, 'id'> = {
      type: 'book',
      title: 'T',
      authors: ['A Stevens'],
    }
    const place = later(1, { followsItself: true })
    expect(cite(source, { pinpoint: '9' }, place)).toBe('Stevens (n 1) 9')
    expect(cite(source, { pinpoint: '9', style: 'oscola-4' }, place)).toBe(
      'ibid 9',
    )
  })
})

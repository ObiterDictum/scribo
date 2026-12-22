import { describe, expect, it } from 'bun:test'

import { formatCitation } from './document-citations'
import { readPastedCitations } from './citation-paste'

/** What a paste turns into, with italics between asterisks. */
function styled(text: string, where: 'note' | 'text' = 'note') {
  return readPastedCitations(text, where)
    ?.map((part) =>
      typeof part === 'string'
        ? part
        : formatCitation({
            id: 'c',
            style: 'oscola-5',
            source: { id: 's', ...part.source },
            pinpoint: part.pinpoint,
            shown: '-',
          })
            .map((run) => (run.italic ? `*${run.text}*` : run.text))
            .join(''),
    )
    .join('')
}

const table = (rows: readonly (readonly [string, string])[]) => {
  for (const [pasted, expected] of rows) {
    it(pasted, () => expect(styled(pasted)).toBe(expected))
  }
}

describe('a pasted case', () => {
  table([
    [
      'Donoghue v Stevenson [1932] AC 562',
      '*Donoghue v Stevenson* [1932] AC 562',
    ],
    [
      'Donoghue v. Stevenson [1932] A.C. 562 (H.L.), 580 (Lord Atkin).',
      '*Donoghue v Stevenson* [1932] AC 562 (HL) 580 (Lord Atkin).',
    ],
    // Westlaw
    [
      'Corr v IBC Vehicles Ltd [2008] UKHL 13; [2008] 2 W.L.R. 499; [2008] 1 A.C. 884; [2008] 2 All E.R. 943',
      '*Corr v IBC Vehicles Ltd* [2008] UKHL 13, [2008] 1 AC 884',
    ],
    // BAILII
    [
      'Corr v. IBC Vehicles Ltd [2008] UKHL 13 (27 February 2008)',
      '*Corr v IBC Vehicles Ltd* [2008] UKHL 13',
    ],
    [
      'Montgomery v Lanarkshire Health Board\n[2015] UKSC 11 at [87]-[88]',
      '*Montgomery v Lanarkshire Health Board* [2015] UKSC 11 [87]–[88]',
    ],
    [
      'R. (on the application of Miller) v Secretary of State for Exiting the European Union [2017] UKSC 5, [2018] AC 61 [45]',
      '*R (Miller) v Secretary of State for Exiting the European Union* [2017] UKSC 5, [2018] AC 61 [45]',
    ],
    [
      'Smith v Jones & Ors [2020] EWHC 123 (Ch) para 12',
      '*Smith v Jones* [2020] EWHC 123 (Ch) [12]',
    ],
    [
      'Hadley v Baxendale (1854) 9 Exch 341',
      '*Hadley v Baxendale* (1854) 9 Exch 341',
    ],
    ['In re A [2001] Fam 147', '*Re A* [2001] Fam 147'],
    ['White v Jones 1995 SC (HL) 31', '*White v Jones* 1995 SC (HL) 31'],
    // A page of the report is not a paragraph of the judgment.
    [
      'Corr v IBC Vehicles Ltd [2008] UKHL 13, [2008] 1 AC 884, 901',
      '*Corr v IBC Vehicles Ltd* [2008] UKHL 13, [2008] 1 AC 884, 901',
    ],
    [
      'See also Corr v IBC Vehicles Ltd [2008] UKHL 13; White v Jones [1995] 2 A.C. 207.',
      'See also *Corr v IBC Vehicles Ltd* [2008] UKHL 13; *White v Jones* [1995] 2 AC 207.',
    ],
  ])
})

describe('pasted legislation', () => {
  table([
    ['Human Rights Act 1998, s. 6(1)', 'Human Rights Act 1998, s 6(1)'],
    ['section 6 of the Human Rights Act 1998', 'Human Rights Act 1998, s 6'],
    ['Theft Act 1968 (c. 60)', 'Theft Act 1968'],
    ['Equality Act 2010 sections 13 to 19.', 'Equality Act 2010, ss 13–19.'],
    [
      'The Working Time Regulations 1998 (S.I. 1998/1833) regulation 4',
      'Working Time Regulations 1998, SI 1998/1833, reg 4',
    ],
    [
      'The Working Time Regulations 1998, 1998 No. 1833',
      'Working Time Regulations 1998, SI 1998/1833',
    ],
  ])

  it('is left alone in a sentence', () => {
    expect(styled('section 6 of the Human Rights Act 1998', 'text')).toBe(
      undefined,
    )
  })
})

describe('a pasted book or article', () => {
  table([
    [
      'Paul Craig, \'Theory, "Pure Theory" and Values in Public Law\' [2005] PL 440',
      'Paul Craig, ‘Theory, “Pure Theory” and Values in Public Law’ [2005] PL 440',
    ],
    [
      "Alison Young, 'In Defence of Due Deference' (2009) 72 M.L.R. 554-580, 560",
      'Alison Young, ‘In Defence of Due Deference’ (2009) 72 MLR 554, 560',
    ],
    [
      'Gareth Jones, Goff and Jones: The Law of Unjust Enrichment (8th edn, Sweet & Maxwell 2011) p. 45',
      'Gareth Jones, *Goff and Jones: The Law of Unjust Enrichment* (8th edn, Sweet & Maxwell 2011) 45',
    ],
    [
      'Jonathan Herring, Criminal Law: Text, Cases, and Materials (Oxford University Press 2022)',
      'Jonathan Herring, *Criminal Law: Text, Cases, and Materials* (OUP 2022)',
    ],
    [
      'Simon Deakin, Angus Johnston and Basil Markesinis, Tort Law (7th edn, OUP 2012)',
      'Simon Deakin, Angus Johnston and Basil Markesinis, *Tort Law* (7th edn, OUP 2012)',
    ],
    [
      'Law Commission, Reforming Bribery (Law Com No 313, 2008) paras 3.12-3.17',
      'Law Commission, *Reforming Bribery* (Law Com No 313, 2008) paras 3.12–3.17',
    ],
    [
      "Justine Pila, 'The Value of Authorship' in Mireille van Eechoud (ed), The Work of Authorship (AUP 2014) 37",
      'Justine Pila, ‘The Value of Authorship’ in Mireille van Eechoud (ed), *The Work of Authorship* (AUP 2014) 37',
    ],
    [
      "Sarah Cole, 'Virtual Friend Fires Employee' (Naked Law, 1 May 2009) <http://www.nakedlaw.com/2009/05/index.html> accessed 19 November 2009",
      'Sarah Cole, ‘Virtual Friend Fires Employee’ (*Naked Law*, 1 May 2009) <http://www.nakedlaw.com/2009/05/index.html> accessed 19 November 2009',
    ],
    [
      "Jane Croft, 'Supreme Court Warns on Quality' Financial Times (London, 1 July 2010) 3",
      'Jane Croft, ‘Supreme Court Warns on Quality’ *Financial Times* (London, 1 July 2010) 3',
    ],
  ])
})

describe('a reference copied from Google Scholar', () => {
  const expected =
    'Alison Young, ‘In Defence of Due Deference’ (2009) 72 MLR 554'
  table([
    [
      'Young, Alison L. "In defence of due deference." The Modern Law Review 72.4 (2009): 554-580.',
      'Alison L Young, ‘In Defence of Due Deference’ (2009) 72 MLR 554.',
    ],
    [
      'Young, Alison. "In defence of due deference." The Modern Law Review 72, no. 4 (2009): 554-580.',
      `${expected}.`,
    ],
    [
      'Young, A. L. (2009). In defence of due deference. The Modern Law Review, 72(4), 554-580.',
      'AL Young, ‘In Defence of Due Deference’ (2009) 72 MLR 554.',
    ],
    [
      'Young, A.L., 2009. In defence of due deference. The Modern Law Review, 72(4), pp.554-580.',
      'AL Young, ‘In Defence of Due Deference’ (2009) 72 MLR 554.',
    ],
    [
      'Horder, J., & Smith, K. (2002). Rethinking consent. Legal Studies, 22(1), 1-20.',
      'J Horder and K Smith, ‘Rethinking Consent’ (2002) 22 LS 1.',
    ],
    [
      'Herring, Jonathan. Criminal law: text, cases, and materials. Oxford University Press, 2022.',
      'Jonathan Herring, *Criminal Law: Text, Cases, and Materials* (OUP 2022).',
    ],
    [
      'Herring, J. (2022). Criminal law: text, cases, and materials. Oxford University Press.',
      'J Herring, *Criminal Law: Text, Cases, and Materials* (OUP 2022).',
    ],
  ])

  it('is left alone in the text, where it may be a reference list', () => {
    expect(
      styled(
        'Young, A. L. (2009). In defence of due deference. The Modern Law Review, 72(4), 554-580.',
        'text',
      ),
    ).toBeUndefined()
  })
})

describe('text that is not a citation from end to end', () => {
  for (const text of [
    'The House said in Donoghue v Stevenson [1932] AC 562',
    'Donoghue v Stevenson [1932] AC 562 is the leading case.',
    'Donoghue v Stevenson',
    'Following Donoghue v Stevenson [1932] AC 562 the law changed',
    'Corr (n 1) [20]',
    'The parties agree the fee (see Schedule 2024) in writing',
    'He said, ‘I will pay (in 2024) 20 pounds’ and left.',
    'Smith, Jones and Brown attended on 4 March (Leeds 2024)?',
    'Payment is due under the Human Rights Act 1998, s 6 and other law',
    'Working Time Regulations 1998',
    'https://www.bailii.org/uk/cases/UKHL/2008/13.html',
    '',
  ]) {
    it(text || 'nothing', () => {
      expect(styled(text)).toBeUndefined()
    })
  }

  it('keeps the words around a citation', () => {
    expect(
      styled(
        'On causation; Corr v IBC Vehicles Ltd [2008] UKHL 13; and others',
      ),
    ).toBe('On causation; *Corr v IBC Vehicles Ltd* [2008] UKHL 13; and others')
  })
})

it('gives up quickly on long text that only resembles a citation', () => {
  const started = performance.now()
  for (const text of [
    `A${' A'.repeat(1_900)}`,
    `${'Smith, J., '.repeat(350)}2009`,
    `‘${"a' ".repeat(1_300)}`,
    `Smith v Jones ${'[2008] '.repeat(500)}`,
    `Smith v Jones [2008] ${'A '.repeat(1_900)}`,
    `${'Act of '.repeat(550)}Act 19`,
    `s 1${', 1'.repeat(1_300)}`,
  ]) {
    expect(styled(text)).toBeUndefined()
  }
  expect(performance.now() - started).toBeLessThan(1_000)
})

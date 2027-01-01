import assert from 'node:assert'
import { mock, test } from 'node:test'

import { delay } from '../lib/delay.ts'
import { collapsedLoc, fetchGeneStructure } from './geneStructure.ts'
import {
  geneTableReference,
  orderIsoforms,
  parseGeneTableBlocks,
  parseProductTranscripts,
  tablePlacement,
} from './geneTranscripts.ts'
import { fetchOrthologCount } from './ncbiFetch.ts'
import {
  canonicalCandidate,
  fetchUniProtCandidates,
  leadWithEntry,
  parseUniProtCandidates,
  pickEntry,
  pickUniProt,
} from './uniprotEntries.ts'

// + strand: one UTR-only exon then three coding exons (last partial). Columns are
// tab-separated with empty "coding" columns collapsed to double tabs.
const plusTable = [
  'Reference GRCx NC_000001.1  from: 100 to: 600',
  '',
  'Exon table for  mRNA  NM_000001.1 and protein NP_000001.1',
  'Genomic Interval Exon\t\tGenomic Interval Coding\t\tExon Length',
  '----',
  '50-99\t\t1-50\t\t50',
  '100-200\t\t150-200\t\t101',
  '300-400\t\t300-400\t\t101',
  '500-600\t\t500-550\t\t101',
].join('\n')

test('parseGeneTableBlocks: genomic CDS as interbase, UTR-only exon skipped', () => {
  const tx = parseGeneTableBlocks(plusTable, 1)[0]
  assert.ok(tx)
  assert.equal(tx.mrna, 'NM_000001.1')
  assert.equal(tx.protein, 'NP_000001.1')
  assert.deepEqual(
    tx.cds.map(c => [c.start, c.end]),
    [
      [149, 200],
      [299, 400],
      [499, 550],
    ],
  )
  assert.deepEqual(
    tx.cds.map(c => c.phase),
    [0, 0, 1],
  )
})

// The coding intervals include the stop codon, so a 393-residue protein is
// listed as 1,182 coding bases. Comparing 394 against a protein record's 393
// is how the isoform match used to miss on every gene.
test('parseGeneTableBlocks: aaLength is the translated length, stop codon excluded', () => {
  const table = [
    'Reference GRCh38.p14 NC_000017.11  from: 7668402 to: 7687538',
    'Exon table for  mRNA  NM_000546.6 and protein NP_000537.3',
    'Genomic Interval Exon\t\tGenomic Interval Coding\t\tExon Length',
    '----',
    '1-1182\t\t1-1182\t\t1182',
  ].join('\n')
  assert.equal(parseGeneTableBlocks(table, 1)[0]?.aaLength, 393)
})

test('parseGeneTableBlocks: minus-strand high-to-low intervals normalize', () => {
  const minusTable = [
    'Reference GRCx NC_000002.1  from: 300 to: 700',
    '',
    'Exon table for  mRNA  NM_000002.1 and protein NP_000002.1',
    'Genomic Interval Exon\t\tGenomic Interval Coding\t\tExon Length',
    '----',
    '700-650\t\t90000-90050\t\t51',
    '600-500\t\t550-500\t\t101',
    '400-300\t\t400-300\t\t101',
  ].join('\n')
  const tx = parseGeneTableBlocks(minusTable, -1)[0]
  assert.ok(tx)
  assert.deepEqual(
    tx.cds.map(c => [c.start, c.end]),
    [
      [299, 400],
      [499, 550],
    ],
  )
  assert.ok(tx.cds.every(c => c.end > c.start))
})

// Zebrafish tp53 as NCBI served it on 2026-09-24: placed on GRCz12ab and
// GRCz12tu, with the exon table on GRCz12ab alone. GRCz12tu has the gene 386 kb
// further left, so its coordinates cannot stand in.
const zebrafishTable = [
  'tp53 tumor protein p53[Danio rerio]',
  'Gene ID: 30590, updated on 23-Sep-2026',
  '',
  '',
  'Reference GRCz12ab Primary Assembly NC_141025.1  from: 25128576 to: 25140154',
  'mRNA transcript variant 1 NM_001271820.1, 11 exons,  total annotated spliced exon length: 2219',
  '',
  'Exon table for  mRNA  NM_001271820.1 and protein NP_001258749.1',
  'Genomic Interval Exon\t\tGenomic Interval Coding\t\tExon Length',
  '----',
  '25128576-25128744\t\t25128700-25128744\t\t169',
].join('\n')
const zebrafishPlacements = [
  {
    assembly: 'GCF_049306965.2',
    refName: 'NC_133180.1',
    start: 24742747,
    end: 24754325,
    strand: 1 as const,
  },
  {
    assembly: 'GCF_052040795.1',
    refName: 'NC_141025.1',
    start: 25128576,
    end: 25140154,
    strand: 1 as const,
  },
]

test('geneTableReference: the sequence the header names, in every species layout', () => {
  assert.equal(geneTableReference(zebrafishTable), 'NC_141025.1')
  assert.equal(
    geneTableReference(
      'Reference GRCh38.p14 Primary Assembly NC_000017.11  (minus strand) from: 7687490 to: 7668421',
    ),
    'NC_000017.11',
  )
  assert.equal(
    geneTableReference(
      'Reference GRCm39 C57BL/6J NC_000077.7  from: 69471174 to: 69482699',
    ),
    'NC_000077.7',
  )
  assert.equal(
    geneTableReference(
      'NC_001136.10  from: ( &lt; ) 808324 to:  ( &gt; ) 810381',
    ),
    'NC_001136.10',
  )
  assert.equal(
    geneTableReference('NT_033777.3  (minus strand) from: 6999228 to: 6896253'),
    'NT_033777.3',
  )
  assert.equal(
    geneTableReference(
      'There is no table for this gene because it has no annotated transcribed products.',
    ),
    undefined,
  )
})

test('tablePlacement: the placement the exon table is on, wherever it comes in the list', () => {
  const placement = tablePlacement(
    'tp53',
    zebrafishPlacements,
    geneTableReference(zebrafishTable),
  )
  assert.equal(placement.assembly, 'GCF_052040795.1')
})

test('tablePlacement: refuses a table on a sequence no placement names', () => {
  assert.throws(
    () =>
      tablePlacement(
        'tp53',
        zebrafishPlacements.slice(0, 1),
        geneTableReference(zebrafishTable),
      ),
    /NC_141025\.1.*NC_133180\.1/,
  )
  assert.throws(
    () => tablePlacement('MT-CO1', zebrafishPlacements, undefined),
    /no exon table/,
  )
})

const base = { refName: 'NC_000017.11', strand: 1 as const, geneName: 'PAX6' }
const cds = [{ start: 0, end: 30, phase: 0 }]

// PAX6: the MANE Select is a 436-residue isoform and the longest curated one is
// 504 residues. Longest-first opened the 504 while the structure was the 422;
// the flagged transcript leads now, whatever its length.
test('orderIsoforms: the flagged transcript leads, then curated by length', () => {
  const parsed = [
    { mrna: 'NM_001368910.2', protein: 'NP_1', aaLength: 504, cds },
    { mrna: 'XM_999.1', protein: 'XP_1', aaLength: 600, cds },
    { mrna: 'NM_001368894.2', protein: 'NP_2', aaLength: 436, cds },
    { mrna: 'NM_000280.6', protein: 'NP_3', aaLength: 422, cds },
  ]
  const tags = new Map([['NM_001368894.2', 'MANE Select' as const]])
  const ordered = orderIsoforms(parsed, tags, base)
  assert.deepEqual(
    ordered.map(i => i.transcript.name),
    ['NM_001368894.2', 'NM_001368910.2', 'NM_000280.6', 'XM_999.1'],
  )
  assert.equal(ordered[0]?.tag, 'MANE Select')
  assert.equal(ordered[0]?.protein, 'NP_2')
  assert.equal(ordered[0]?.transcript.geneName, 'PAX6')
})

test('orderIsoforms: a tag matches across an accession version drift', () => {
  const parsed = [
    { mrna: 'NM_1.3', protein: 'NP_1', aaLength: 100, cds },
    { mrna: 'NM_2.1', protein: 'NP_2', aaLength: 300, cds },
  ]
  const tags = new Map([['NM_1.2', 'RefSeq Select' as const]])
  assert.equal(orderIsoforms(parsed, tags, base)[0]?.transcript.name, 'NM_1.3')
})

test('orderIsoforms: with no flags, longest curated first', () => {
  const parsed = [
    { mrna: 'XM_1.1', protein: 'XP_1', aaLength: 900, cds },
    { mrna: 'NM_1.1', protein: 'NP_1', aaLength: 100, cds },
    { mrna: 'NM_2.1', protein: 'NP_2', aaLength: 300, cds },
  ]
  assert.deepEqual(
    orderIsoforms(parsed, new Map(), base).map(i => i.transcript.name),
    ['NM_2.1', 'NM_1.1', 'XM_1.1'],
  )
})

// Zebra finch FOXP2's entries as UniProt answered xref:geneid-751769 on
// 2026-10-09, trimmed: no reviewed entry, so the one describing the curated
// NP_ protein beats the reference-proteome one on a prediction.
const finch = parseUniProtCandidates({
  results: [
    {
      primaryAccession: 'A0A674HF72',
      entryType: 'UniProtKB unreviewed (TrEMBL)',
      keywords: [{ id: 'KW-1185' }],
      uniProtKBCrossReferences: [{ database: 'RefSeq', id: 'XP_032608086.1' }],
    },
    {
      primaryAccession: 'Q6QBA5',
      entryType: 'UniProtKB unreviewed (TrEMBL)',
      keywords: [],
      uniProtKBCrossReferences: [
        { database: 'EMBL', id: 'AY549148' },
        { database: 'RefSeq', id: 'NP_001041728.1' },
      ],
    },
  ],
})

// A reviewed entry as UniProt answered it on 2026-12-24: a cross-reference is
// `protein` or `protein>isoform`.
const reviewed = (accession: string, length: number, refs = '') => ({
  primaryAccession: accession,
  entryType: 'UniProtKB reviewed (Swiss-Prot)',
  sequence: { length },
  uniProtKBCrossReferences: refs
    .split(' ')
    .filter(Boolean)
    .map(ref => {
      const [id, isoformId] = ref.split('>')
      return { database: 'RefSeq', id, isoformId }
    }),
})

// The entry picked for a gene whose first protein is flagged unless `tag` is off
function entryFor(
  results: ReturnType<typeof reviewed>[],
  proteins: string[],
  tag = true,
) {
  return pickEntry(
    parseUniProtCandidates({ results }),
    proteins.map((protein, i) => ({
      protein,
      tag: tag && i === 0 ? ('RefSeq Select' as const) : undefined,
    })),
  )?.accession
}

// NCBI lists each gene's entries in accession order, and taking its first
// opened AltPrP for PRNP and NESP55 for GNAS.
test('pickEntry: the entry describing the flagged transcript', () => {
  const prnp = [
    reviewed('F7VJQ1', 73, 'NP_001258490.1>F7VJQ1-1'),
    reviewed('P04156', 253, 'NP_000302.1>P04156-1 NP_001258490.1'),
  ]
  assert.equal(entryFor(prnp, ['NP_000302.1', 'NP_001258490.1']), 'P04156')
  // a version apart
  assert.equal(entryFor(prnp, ['NP_000302.2', 'NP_001258490.1']), 'P04156')
  // the correct entry names no isoform (RPL36)
  assert.equal(
    entryFor(
      [
        reviewed('C0HME6', 148),
        reviewed('Q9Y3U8', 105, 'NP_056229.2 NP_378669.1'),
      ],
      ['NP_378669.1', 'NP_056229.2'],
    ),
    'Q9Y3U8',
  )
  // ARF is nearer the flagged protein's length of 160 than p16 is (rat Cdkn2a)
  assert.equal(
    entryFor(
      [
        reviewed('Q8QZZ9', 160),
        reviewed('Q9R0Z3', 159, 'NP_113738.1>Q9R0Z3-1'),
      ],
      ['NP_113738.1'],
    ),
    'Q9R0Z3',
  )
})

test('pickEntry: an entry naming the isoform beats one that only lists the protein', () => {
  assert.equal(
    entryFor(
      [
        reviewed('O95467', 245, 'NP_000507.1 NP_057676.1>O95467-1'),
        reviewed('P63092', 394, 'NP_000507.1>P63092-1'),
        reviewed('P84996', 626, 'NP_001070958.1'),
        reviewed('Q5JWF2', 1037, 'NP_536350.2>Q5JWF2-1'),
      ],
      ['NP_000507.1', 'NP_001070958.1'],
    ),
    'P63092',
  )
})

test('pickEntry: with no flag, the longest entry describing one of the proteins', () => {
  const cow = [
    reviewed('Q28142', 467, 'NP_001103275.1>Q28142-3'),
    reviewed('Q28146', 1530, 'NP_776829.1>Q28146-1'),
    reviewed('X00000', 2000),
  ]
  const proteins = ['NP_776829.1', 'NP_001103275.1']
  assert.equal(entryFor(cow, proteins, false), 'Q28146')
})

test('pickEntry: with nothing reviewed, pickUniProt decides', () => {
  assert.equal(pickEntry(finch, [])?.accession, 'Q6QBA5')
  assert.equal(pickEntry([], []), undefined)
})

test('parseUniProtCandidates: a merged accession is no entry', () => {
  assert.deepEqual(
    parseUniProtCandidates({
      results: [{ primaryAccession: 'Q15086', entryType: 'Inactive' }],
    }),
    [],
  )
})

test('fetchUniProtCandidates: asks for the entries NCBI names too', async () => {
  const asked: string[] = []
  const fetching = mock.method(globalThis, 'fetch', (url: string) => {
    asked.push(new URL(url).searchParams.get('query') ?? '')
    return Promise.resolve(
      Response.json({ results: [reviewed('P35638', 169)] }),
    )
  })
  try {
    await fetchUniProtCandidates(
      { geneId: '1649', symbol: 'DDIT3', swissProt: ['P0DPQ6', 'P35638'] },
      9606,
    )
  } finally {
    fetching.mock.restore()
  }
  assert.deepEqual(asked, [
    'xref:geneid-1649 OR accession:P0DPQ6 OR accession:P35638',
  ])
})

test('pickUniProt: reviewed, then a curated RefSeq protein, then a reference proteome', () => {
  assert.equal(pickUniProt(finch)?.accession, 'Q6QBA5')
  const p1 = {
    accession: 'P1',
    reviewed: true,
    referenceProteome: false,
    length: 1,
    refseq: [],
  }
  assert.equal(pickUniProt([...finch, p1])?.accession, 'P1')
  assert.equal(pickUniProt([]), undefined)
})

test('leadWithEntry: with no flag, the isoform the entry calls canonical leads', () => {
  const isoforms = orderIsoforms(
    [
      { mrna: 'NM_1.1', protein: 'NP_1.1', aaLength: 2034, cds },
      { mrna: 'NM_2.1', protein: 'NP_2.1', aaLength: 2016, cds },
      { mrna: 'NM_3.1', protein: 'NP_3.1', aaLength: 2000, cds },
    ],
    new Map(),
    base,
  )
  const entry = parseUniProtCandidates({
    results: [
      {
        primaryAccession: 'Q0E9H9',
        entryType: 'UniProtKB reviewed (Swiss-Prot)',
        uniProtKBCrossReferences: [
          { database: 'RefSeq', id: 'NP_3.2', isoformId: 'Q0E9H9-4' },
          { database: 'RefSeq', id: 'NP_2.2', isoformId: 'Q0E9H9-1' },
        ],
      },
    ],
  })[0]
  assert.deepEqual(
    leadWithEntry(isoforms, entry).map(i => i.protein),
    ['NP_2.1', 'NP_1.1', 'NP_3.1'],
  )
  const flagged = orderIsoforms(
    [
      { mrna: 'NM_1.1', protein: 'NP_1.1', aaLength: 2034, cds },
      { mrna: 'NM_2.1', protein: 'NP_2.1', aaLength: 2016, cds },
    ],
    new Map([['NM_1.1', 'RefSeq Select' as const]]),
    base,
  )
  assert.equal(leadWithEntry(flagged, entry)[0]?.protein, 'NP_1.1')
})

test('parseUniProtCandidates, parseProductTranscripts: a null field reads as an absent one', () => {
  assert.deepEqual(
    parseUniProtCandidates({
      results: [
        {
          primaryAccession: 'P1',
          entryType: null,
          keywords: null,
          uniProtKBCrossReferences: [
            { database: 'RefSeq', id: 'NP_1.1', isoformId: null },
          ],
        },
      ],
    }),
    [
      {
        accession: 'P1',
        reviewed: false,
        referenceProteome: false,
        length: 0,
        refseq: [{ protein: 'NP_1.1', canonical: true, named: false }],
      },
    ],
  )
  assert.deepEqual(
    parseProductTranscripts({
      reports: [
        {
          product: {
            transcripts: [
              {
                accession_version: null,
                genomic_locations: [
                  {
                    genomic_accession_version: 'NC_1.1',
                    genomic_range: null,
                    exons: [{ begin: '1', end: '9' }],
                  },
                ],
                protein: { accession_version: 'YP_1.1', length: null },
              },
            ],
          },
        },
      ],
    }),
    [],
  )
})

// UniProt names the isoform on half of PKM's RefSeq cross-references and
// leaves it off the rest, which read as canonical: NP_001193725.1 is a
// 605-residue isoform. The length keeps it out.
test('canonicalCandidate: an isoform the entry maps to its canonical, of the canonical length', () => {
  const isoforms = orderIsoforms(
    [
      { mrna: 'NM_001206796.3', protein: 'NP_001193725.1', aaLength: 605, cds },
      { mrna: 'NM_182470.4', protein: 'NP_872270.1', aaLength: 531, cds },
      { mrna: 'NM_002654.6', protein: 'NP_002645.3', aaLength: 531, cds },
    ],
    new Map(),
    base,
  )
  const entry = parseUniProtCandidates({
    results: [
      {
        primaryAccession: 'P14618',
        entryType: 'UniProtKB reviewed (Swiss-Prot)',
        uniProtKBCrossReferences: [
          { database: 'RefSeq', id: 'NP_001193725.1' },
          { database: 'RefSeq', id: 'NP_002645.2', isoformId: 'P14618-1' },
          { database: 'RefSeq', id: 'NP_872270.1', isoformId: 'P14618-2' },
        ],
      },
    ],
  })[0]
  assert.ok(entry)
  const canonical = 'M'.repeat(531)
  assert.equal(
    canonicalCandidate(isoforms, entry.refseq, canonical)?.protein,
    'NP_002645.3',
  )
  assert.equal(
    canonicalCandidate(isoforms, entry.refseq, 'M'.repeat(500)),
    undefined,
  )
  assert.equal(canonicalCandidate(isoforms, entry.refseq, undefined), undefined)
})

const transcript = {
  refName: 'NC_000077.7',
  strand: 1 as const,
  name: 'NM_000001.1',
  geneName: 'Test',
  cds: [
    { start: 100, end: 200, phase: 0 },
    { start: 1000, end: 1080, phase: 2 },
  ],
}

test('collapsedLoc: one region per exon', () => {
  assert.equal(
    collapsedLoc(transcript),
    'NC_000077.7:61-240 NC_000077.7:961-1120',
  )
})

test('collapsedLoc: flipping reverses the order and marks each region', () => {
  assert.equal(
    collapsedLoc(transcript, { flip: true }),
    'NC_000077.7:961-1120[rev] NC_000077.7:61-240[rev]',
  )
})

function product(
  exons: [number, number][],
  orientation: 'plus' | 'minus',
  protein: string,
  length: number,
) {
  return {
    genomic_locations: [
      {
        genomic_accession_version: 'NC_000913.3',
        genomic_range: { orientation },
        exons: exons.map(([begin, end]) => ({
          begin: String(begin),
          end: String(end),
        })),
      },
    ],
    protein: { accession_version: protein, length },
  }
}

// E. coli recA as NCBI's product_report gives it: no mRNA, one coding block
test('parseProductTranscripts: a bacterial gene is one CDS named by its protein', () => {
  const [recA] = parseProductTranscripts({
    reports: [
      {
        product: {
          transcripts: [
            product([[2822708, 2823769]], 'minus', 'NP_417179.1', 353),
          ],
        },
      },
    ],
  })
  assert.deepEqual(recA, {
    refName: 'NC_000913.3',
    mrna: 'NP_417179.1',
    protein: 'NP_417179.1',
    aaLength: 353,
    cds: [{ start: 2822707, end: 2823769, phase: 0 }],
  })
})

// SARS-CoV-2 ORF1ab: the ribosome slips back one base, and NCBI lists that
// base, 13468, at the end of one block and the start of the next
test('parseProductTranscripts: a ribosomal frameshift keeps both blocks in frame', () => {
  const [orf1ab] = parseProductTranscripts({
    reports: [
      {
        product: {
          transcripts: [
            product(
              [
                [266, 13468],
                [13468, 21555],
              ],
              'plus',
              'YP_009724389.1',
              7096,
            ),
          ],
        },
      },
    ],
  })
  assert.deepEqual(orf1ab?.cds, [
    { start: 265, end: 13468, phase: 0 },
    { start: 13467, end: 21555, phase: 0 },
  ])
})

// HIV-1 matrix p17: cut from the Gag polyprotein, so no stop codon of its own
test('parseProductTranscripts: a mature peptide has no stop codon to count', () => {
  const [matrix] = parseProductTranscripts({
    reports: [
      {
        product: {
          transcripts: [product([[336, 731]], 'plus', 'NP_579876.2', 132)],
        },
      },
    ],
  })
  assert.equal(matrix?.aaLength, 132)
})

test('parseProductTranscripts: blocks that do not spell the protein are left out', () => {
  assert.deepEqual(
    parseProductTranscripts({
      reports: [
        {
          product: {
            transcripts: [product([[100, 400]], 'plus', 'NP_000001.1', 353)],
          },
        },
      ],
    }),
    [],
  )
})

test('parseProductTranscripts: a gene with no product has no transcript', () => {
  assert.deepEqual(parseProductTranscripts({ reports: [{ product: {} }] }), [])
})

// zebrafish sox10 is placed on two assemblies, and the hosted one need not lead
test('parseProductTranscripts: one transcript per sequence the product is placed on', () => {
  const [location] = product(
    [[100, 402]],
    'plus',
    'NP_000001.1',
    100,
  ).genomic_locations
  const transcripts = parseProductTranscripts({
    reports: [
      {
        product: {
          transcripts: [
            {
              protein: { accession_version: 'NP_000001.1', length: 100 },
              genomic_locations: [
                { ...location, genomic_accession_version: 'NC_141023.1' },
                { ...location, genomic_accession_version: 'NC_133178.1' },
              ],
            },
          ],
        },
      },
    ],
  })
  assert.deepEqual(
    transcripts.map(t => t.refName),
    ['NC_141023.1', 'NC_133178.1'],
  )
})

// SWR hands a gene asked for again the lookup still in flight, so one that
// outlived its abort would answer the second ask with an abort error.
test('fetchGeneStructure: an aborted lookup ends at once, behind another NCBI request too', async () => {
  let answer = () => {}
  const fetching = mock.method(
    globalThis,
    'fetch',
    () =>
      new Promise<Response>(resolve => {
        answer = () => {
          resolve(Response.json({ total_count: 1 }))
        }
      }),
  )
  try {
    const ahead = fetchOrthologCount('3043')
    const controller = new AbortController()
    const lookup = fetchGeneStructure('TP53', 9606, controller.signal).then(
      () => 'resolved',
      (e: unknown) => (e instanceof Error ? e.name : String(e)),
    )
    controller.abort()
    const ended = await Promise.race([
      lookup,
      delay(50).then(() => 'still waiting'),
    ])
    answer()
    await ahead
    assert.equal(ended, 'AbortError')
  } finally {
    fetching.mock.restore()
  }
})

// Two isoforms of one gene on a hosted genome, the launched one a codon shorter
// than the canonical UniProt serves.
function answersFor(proteins: Record<string, string>) {
  const coding = (mrna: string, protein: string, end: number) =>
    [
      `Exon table for  mRNA  ${mrna} and protein ${protein}`,
      `101-${end}\t\t101-${end}\t\t${end - 100}`,
    ].join('\n')
  const answers: [RegExp, () => Response][] = [
    [
      /ortholog_index/,
      () =>
        Response.json({
          schema: 'ortholog-index/2',
          accessions: ['GCF_1.1'],
          ucscDb: {},
        }),
    ],
    [
      /gene\/(symbol|id\/1$)/,
      () =>
        Response.json({
          reports: [
            {
              gene: {
                gene_id: '1',
                symbol: 'TOY',
                tax_id: '9606',
                annotations: [
                  {
                    assembly_accession: 'GCF_1.1',
                    genomic_locations: [
                      {
                        genomic_accession_version: 'NC_000001.1',
                        genomic_range: {
                          begin: '101',
                          end: '118',
                          orientation: 'plus',
                        },
                      },
                    ],
                  },
                ],
              },
            },
          ],
        }),
    ],
    [
      /product_report/,
      () =>
        Response.json({
          reports: [
            {
              product: {
                transcripts: [
                  {
                    accession_version: 'NM_1.1',
                    select_category: 'MANE_SELECT',
                  },
                ],
              },
            },
          ],
        }),
    ],
    [
      /rettype=gene_table/,
      () =>
        new Response(
          [
            'Reference GRCx NC_000001.1  from: 101 to: 118',
            '',
            coding('NM_1.1', 'NP_1.1', 115),
            '',
            coding('NM_2.1', 'NP_2.1', 118),
          ].join('\n'),
        ),
    ],
    [
      /uniprotkb\/search/,
      () =>
        Response.json({
          results: [
            {
              primaryAccession: 'P1',
              entryType: 'UniProtKB reviewed (Swiss-Prot)',
              uniProtKBCrossReferences: [
                { database: 'RefSeq', id: 'NP_1.1', isoformId: 'P1-2' },
                { database: 'RefSeq', id: 'NP_2.1', isoformId: 'P1-1' },
              ],
            },
          ],
        }),
    ],
    [/P1\.fasta/, () => new Response('>P1\nMEEPQ\n')],
    [/alphafold/, () => Response.json([])],
    [/config\.json/, () => Response.json({ assemblies: [], tracks: [] })],
    [/db=protein&id=(\S+?)&/, () => new Response('Error: cannot get document')],
  ]
  return (url: string) => {
    const protein = /db=protein&id=([^&]+)/.exec(url)?.[1]
    const known = protein ? proteins[protein] : undefined
    const answer = answers.find(([re]) => re.test(url))?.[1]
    return Promise.resolve(
      known
        ? new Response(`>${protein}\n${known}\n`)
        : (answer?.() ?? new Response('', { status: 404 })),
    )
  }
}

test('fetchGeneStructure: only the launched protein has to be read', async () => {
  const fetching = mock.method(
    globalThis,
    'fetch',
    answersFor({ 'NP_1.1': 'MEEP', 'NP_2.1': 'MEEPQ' }),
  )
  try {
    const both = await fetchGeneStructure('TOY', 9606)
    assert.equal(both.proteinSequence, 'MEEP')
    assert.equal(both.canonicalIsoform?.protein, 'NP_2.1')

    fetching.mock.mockImplementation(answersFor({ 'NP_1.1': 'MEEP' }))
    const without = await fetchGeneStructure('TOY', 9606)
    assert.equal(without.proteinSequence, 'MEEP')
    assert.equal(without.canonicalIsoform, undefined)

    fetching.mock.mockImplementation(answersFor({ 'NP_2.1': 'MEEPQ' }))
    await assert.rejects(fetchGeneStructure('TOY', 9606), /NP_1\.1/)
  } finally {
    fetching.mock.restore()
  }
})

// A GeneID names one gene of one species, whatever species the box holds
test('fetchGeneStructure: a GeneID opens its gene, in the taxon of the report', async () => {
  const fetching = mock.method(
    globalThis,
    'fetch',
    answersFor({ 'NP_1.1': 'MEEP' }),
  )
  try {
    const { symbol, geneId, taxId } = await fetchGeneStructure('1', 10090)
    assert.deepEqual(
      { symbol, geneId, taxId },
      {
        symbol: 'TOY',
        geneId: '1',
        taxId: 9606,
      },
    )
  } finally {
    fetching.mock.restore()
  }
})

test('fetchGeneStructure: a gene NCBI does not have is an error naming it', async () => {
  const fetching = mock.method(globalThis, 'fetch', () =>
    Promise.resolve(Response.json({})),
  )
  try {
    await assert.rejects(fetchGeneStructure('NOTAGENE', 9606), {
      name: 'NoSuchGene',
      message: 'No gene "NOTAGENE" in taxon 9606',
    })
  } finally {
    fetching.mock.restore()
  }
})

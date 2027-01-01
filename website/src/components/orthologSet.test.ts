import assert from 'node:assert'
import { mock, test } from 'node:test'

import {
  buildRows,
  genesSharingAlias,
  oneAssemblyPerSpecies,
  pickBySymbol,
  pickTaxon,
  resolveGeneId,
  resolveGeneReport,
  resolveRefTaxon,
} from './orthologSet.ts'

import type { OrthologRow } from './orthologSet.ts'

// The bug this exists for: NCBI's symbol lookups match aliases as well as
// symbols and do NOT rank the exact match first. Human `TTN` comes back as
// [7276 TTR (transthyretin), 7273 TTN (titin)] from both the Datasets symbol
// endpoint and an esearch `[Gene Name]`, so taking the first hit resolved titin
// to a 147 aa transthyretin — on this page and on the production /orthologs
// page, which shares this resolver.
test('an exact symbol match beats an alias hit that sorts first', () => {
  assert.strictEqual(
    pickBySymbol('TTN', [
      { gene_id: '7276', symbol: 'TTR' },
      { gene_id: '7273', symbol: 'TTN' },
    ]),
    '7273',
  )
})

test('symbol matching ignores case, so a typed lowercase symbol still wins', () => {
  assert.strictEqual(
    pickBySymbol('ttn', [
      { gene_id: '7276', symbol: 'TTR' },
      { gene_id: '7273', symbol: 'TTN' },
    ]),
    '7273',
  )
})

// Fly symbols differ by case alone, and NCBI's symbol endpoint answers `Dl`
// with Delta (whose synonym it is) and dorsal (whose symbol is `dl`), in that
// order. A case-blind match took dorsal.
const FLY_DL = [
  {
    gene_id: '42313',
    symbol: 'Delta',
    synonyms: ['Dl', 'CG3619'],
    taxname: 'Drosophila simulans',
  },
  {
    gene_id: '35047',
    symbol: 'dl',
    synonyms: ['dL', 'CG6667'],
    taxname: 'Drosophila simulans',
  },
]

test('a case-exact synonym beats a case-blind symbol match', () => {
  assert.strictEqual(pickBySymbol('Dl', FLY_DL), '42313')
})

test('a case-exact symbol beats a synonym of another gene', () => {
  assert.strictEqual(pickBySymbol('dl', FLY_DL), '35047')
})

test('with no case-exact match, a case-blind symbol match still wins', () => {
  assert.strictEqual(pickBySymbol('DL', FLY_DL), '35047')
})

// Falling back to the first hit is what keeps an alias working: `p53` is nobody's
// symbol, and TP53 is the right answer.
test('with no exact match the first hit stands, so an alias still resolves', () => {
  assert.strictEqual(
    pickBySymbol('p53', [{ gene_id: '7157', symbol: 'TP53' }]),
    '7157',
  )
})

// Mouse, 2026-12-24. A human symbol typed for mouse is in the wrong case, and
// the aliases NCBI matches it against are not.
test("outside fly, a case-blind symbol beats another gene's exact alias", () => {
  const fas = [
    { gene_id: '14102', symbol: 'Fas', synonyms: ['CD95', 'lpr'] },
    { gene_id: '14104', symbol: 'Fasn', synonyms: ['FAS', 'A630082H08Rik'] },
  ]
  assert.strictEqual(pickBySymbol('FAS', fas), '14102')
  assert.strictEqual(pickBySymbol('FAS', fas.toReversed()), '14102')
})

// Human, 2026-12-24
test("a pseudogene's exact alias does not beat a gene", () => {
  const p16 = [
    {
      gene_id: '1029',
      symbol: 'CDKN2A',
      synonyms: ['P16', 'INK4A'],
      type: 'PROTEIN_CODING',
    },
    {
      gene_id: '100462795',
      symbol: 'H3P10',
      synonyms: ['p16'],
      type: 'PSEUDO',
    },
  ]
  assert.strictEqual(pickBySymbol('p16', p16), '1029')
  assert.strictEqual(pickBySymbol('H3P10', p16), '100462795')
  assert.strictEqual(pickBySymbol('p16', p16.slice(1)), '100462795')
})

// Human, 2026-12-24: seven genes list p38
test('an alias names the other genes that share it, a symbol none', () => {
  const p38 = [
    { gene_id: '5594', symbol: 'MAPK1', synonyms: ['ERK', 'p38'] },
    { gene_id: '1432', symbol: 'MAPK14', synonyms: ['p38', 'RK'] },
    { gene_id: '7965', symbol: 'AIMP2', synonyms: ['P38'] },
    { gene_id: '1', symbol: 'FAKEP1', synonyms: ['p38'], type: 'PSEUDO' },
  ]
  assert.deepEqual(genesSharingAlias('p38', p38[0]!, p38), ['MAPK14', 'AIMP2'])
  assert.deepEqual(genesSharingAlias('MAPK1', p38[0]!, p38), [])
})

test('no candidates resolves to nothing, so the caller can fall through', () => {
  assert.strictEqual(pickBySymbol('NOTAGENE', []), undefined)
})

// A report carrying a symbol but no gene_id cannot be used even when it matches
// exactly; returning undefined leaves the gene unresolved rather than silently
// handing back a different gene's id.
test('an exact match without a gene_id does not fall through to another gene', () => {
  assert.strictEqual(
    pickBySymbol('TTN', [
      { gene_id: '7276', symbol: 'TTR' },
      { symbol: 'TTN' },
    ]),
    undefined,
  )
})

const row = (
  taxonId: number,
  assembly: string,
  geneId: string,
  start = 100,
): OrthologRow => ({
  taxonId,
  assembly,
  symbol: geneId,
  geneId,
  refName: `${assembly}-chr1`,
  chromosome: '1',
  start,
  end: start + 10,
  strand: 1,
})

// The bug this guards: human is annotated on GRCh38 and T2T-CHM13, and each
// anchor took its first placement on its own, so one row could carry GRCh38
// coordinates for the query and CHM13 coordinates for a neighbor.
test('a species keeps the assembly its query ortholog is placed on', () => {
  const rows = oneAssemblyPerSpecies(
    new Map([
      ['q', [row(9606, 'GRCh38', 'q'), row(9606, 'CHM13', 'q')]],
      ['n', [row(9606, 'CHM13', 'n'), row(9606, 'GRCh38', 'n')]],
    ]),
    'q',
  )
  assert.deepEqual(
    [...rows].map(([anchor, r]) => [anchor, r.map(x => x.assembly)]),
    [
      ['q', ['GRCh38']],
      ['n', ['GRCh38']],
    ],
  )
})

test('a species without the query ortholog keeps its majority assembly', () => {
  const rows = oneAssemblyPerSpecies(
    new Map([
      ['q', [row(9606, 'GRCh38', 'q')]],
      ['n1', [row(10090, 'A', 'n1'), row(10090, 'B', 'n1')]],
      ['n2', [row(10090, 'B', 'n2')]],
      ['n3', [row(10090, 'B', 'n3')]],
    ]),
    'q',
  )
  assert.deepEqual(
    [...rows].map(([anchor, r]) => [anchor, r.map(x => x.assembly)]),
    [
      ['q', ['GRCh38']],
      ['n1', ['B']],
      ['n2', ['B']],
      ['n3', ['B']],
    ],
  )
})

test('a second placement on the chosen assembly (an alt locus) is dropped', () => {
  const rows = oneAssemblyPerSpecies(
    new Map([
      ['q', [row(9606, 'GRCh38', 'q', 100), row(9606, 'GRCh38', 'q', 900)]],
    ]),
    'q',
  )
  assert.deepEqual(
    rows.get('q')?.map(r => r.start),
    [100],
  )
})

test('buildRows emits one row per placement, not just the first', () => {
  const rows = buildRows([
    {
      gene: {
        gene_id: '7157',
        symbol: 'TP53',
        tax_id: '9606',
        taxname: 'Homo sapiens',
        common_name: 'human',
        annotations: [
          {
            assembly_accession: 'GCF_000001405.40',
            genomic_locations: [
              {
                genomic_accession_version: 'NC_000017.11',
                sequence_name: '17',
                genomic_range: {
                  begin: '7668421',
                  end: '7687490',
                  orientation: 'minus',
                },
              },
            ],
          },
          {
            assembly_accession: 'GCF_009914755.1',
            genomic_locations: [
              {
                genomic_accession_version: 'NC_060941.1',
                sequence_name: '17',
                genomic_range: { begin: '7', end: '9', orientation: 'minus' },
              },
            ],
          },
          { assembly_accession: 'unplaced', genomic_locations: [{}] },
        ],
      },
    },
  ])
  assert.deepEqual(
    rows.map(r => [r.assembly, r.refName, r.start, r.strand]),
    [
      ['GCF_000001405.40', 'NC_000017.11', 7668421, -1],
      ['GCF_009914755.1', 'NC_060941.1', 7, -1],
    ],
  )
  assert.deepEqual(
    rows.map(r => [r.scientificName, r.commonName]),
    [
      ['Homo sapiens', 'human'],
      ['Homo sapiens', 'human'],
    ],
  )
})

// Answers each NCBI url by which endpoint it names, and records the urls asked
// for. The throttle spaces the calls, so each test costs a few hundred ms.
async function resolveWith(
  answer: (url: string) => Promise<Response>,
  query = 'TTN',
) {
  const asked: string[] = []
  const original = globalThis.fetch
  mock.method(globalThis, 'fetch', (url: string) => {
    asked.push(url)
    return answer(url)
  })
  try {
    return { result: await resolveGeneId(query, 9606), asked }
  } catch (error) {
    return { error, asked }
  } finally {
    globalThis.fetch = original
  }
}

const json = (body: unknown) =>
  Promise.resolve(new Response(JSON.stringify(body), { status: 200 }))

// The bug: a Datasets failure was read as "no candidates", so the query went on
// to esearch retmax=1 — TTR for `TTN` — and the Lambda cached that answer under
// the right name for good.
test('a Datasets failure is an error, not a reason to guess with esearch', async () => {
  const { error, asked } = await resolveWith(url =>
    url.includes('/datasets/')
      ? Promise.reject(new TypeError('fetch failed'))
      : json({ esearchresult: { idlist: ['7276'] } }),
  )
  assert.ok(error instanceof Error)
  assert.ok(!asked.some(u => u.includes('esearch')))
})

test('a symbol Datasets does not know falls back to esearch', async () => {
  const { result } = await resolveWith(url =>
    url.includes('/datasets/')
      ? json({})
      : json({ esearchresult: { idlist: ['12345'] } }),
  )
  assert.strictEqual(result, '12345')
})

test('a symbol Datasets cannot route (404) falls back to esearch too', async () => {
  const { result } = await resolveWith(
    url =>
      url.includes('/datasets/')
        ? Promise.resolve(new Response('', { status: 404 }))
        : json({ esearchresult: { idlist: ['12345'] } }),
    'a/b',
  )
  assert.strictEqual(result, '12345')
})

test('Datasets candidates are ranked, and esearch is not asked', async () => {
  const { result, asked } = await resolveWith(() =>
    json({
      reports: [
        { gene: { gene_id: '7276', symbol: 'TTR' } },
        { gene: { gene_id: '7273', symbol: 'TTN' } },
      ],
    }),
  )
  assert.strictEqual(result, '7273')
  assert.strictEqual(asked.length, 1)
})

test('a numeric query is already a GeneID and asks NCBI nothing', async () => {
  const { result, asked } = await resolveWith(() => json({}), '7273')
  assert.strictEqual(result, '7273')
  assert.strictEqual(asked.length, 0)
})

// The symbol lookup returns whole reports, so the gene page names the gene
// from the candidate it picked, with no second request.
test('resolveGeneReport answers with the picked candidate itself', async () => {
  const asked: string[] = []
  const original = globalThis.fetch
  mock.method(globalThis, 'fetch', (url: string) => {
    asked.push(url)
    return json({
      reports: [
        { gene: { gene_id: '7276', symbol: 'TTR' } },
        { gene: { gene_id: '7273', symbol: 'TTN', description: 'titin' } },
      ],
    })
  })
  try {
    const { gene } = await resolveGeneReport('TTN', 9606)
    assert.equal(gene?.description, 'titin')
    assert.equal(asked.length, 1)
  } finally {
    globalThis.fetch = original
  }
})

test('resolveGeneReport hands its signal to every request', async () => {
  const signals: (AbortSignal | null | undefined)[] = []
  const controller = new AbortController()
  const original = globalThis.fetch
  mock.method(globalThis, 'fetch', (url: string, init?: RequestInit) => {
    signals.push(init?.signal)
    return url.includes('esearch')
      ? json({ esearchresult: { idlist: ['12345'] } })
      : json(url.includes('/gene/id/') ? { reports: [{ gene: {} }] } : {})
  })
  try {
    await resolveGeneReport('OLDNAME', 9606, controller.signal)
    controller.abort()
    assert.deepEqual(
      signals.map(s => s?.aborted),
      [true, true, true],
    )
  } finally {
    globalThis.fetch = original
  }
})

// What NCBI's taxonomy search answered on 2026-09-24, in its order.
const PLATYPUS = [
  { uid: '122836', scientificname: 'Platypus', rank: 'genus' },
  {
    uid: '9258',
    scientificname: 'Ornithorhynchus anatinus',
    commonname: 'platypus',
    rank: 'species',
  },
]

test('pickTaxon prefers an exact name at species rank over the first hit', () => {
  assert.equal(pickTaxon('platypus', PLATYPUS), '9258')
  assert.equal(pickTaxon('Ornithorhynchus anatinus', PLATYPUS), '9258')
})

test('pickTaxon keeps the first hit when no name matches', () => {
  assert.equal(pickTaxon('platyp', PLATYPUS), '122836')
  assert.equal(pickTaxon('x', []), undefined)
})

async function refTaxonWith(
  input: string,
  answer: (url: string) => Promise<Response> = () => json({}),
) {
  const asked: string[] = []
  const original = globalThis.fetch
  mock.method(globalThis, 'fetch', (url: string) => {
    asked.push(url)
    return answer(url)
  })
  try {
    return { taxId: await resolveRefTaxon(input), asked }
  } finally {
    globalThis.fetch = original
  }
}

// NCBI answers "fruit fly" with Drosophila gunungcola first, and both it and
// D. melanogaster carry that common name, so no ranking of NCBI's answer can
// pick the model organism. The alias table does, without asking.
test('a suggested species resolves by any of its names without a request', async () => {
  for (const [input, taxId] of [
    ['fruit fly', 7227],
    ['Drosophila melanogaster', 7227],
    ['S. cerevisiae', 559292],
    ['Saccharomyces cerevisiae', 559292],
    ['homo  sapiens', 9606],
  ] as const) {
    const { taxId: got, asked } = await refTaxonWith(input)
    assert.equal(got, taxId, input)
    assert.equal(asked.length, 0, input)
  }
})

// The species taxon has no gene records; the strain has them all.
test('the yeast species taxon id reads as the reference strain', async () => {
  assert.equal((await refTaxonWith('4932')).taxId, 559292)
  assert.equal((await refTaxonWith('8296')).taxId, 8296)
})

test('an ambiguous name is settled by the summaries, not by search order', async () => {
  const { taxId, asked } = await refTaxonWith('platypus', url =>
    url.includes('esearch')
      ? json({ esearchresult: { idlist: ['122836', '9258'] } })
      : json({
          result: Object.fromEntries(
            PLATYPUS.map(({ uid, ...rest }) => [uid, rest]),
          ),
        }),
  )
  assert.equal(taxId, 9258)
  assert.equal(asked.length, 2)
})

test('a name with one hit needs no summary', async () => {
  const { taxId, asked } = await refTaxonWith('axolotl', () =>
    json({ esearchresult: { idlist: ['8296'] } }),
  )
  assert.equal(taxId, 8296)
  assert.equal(asked.length, 1)
})

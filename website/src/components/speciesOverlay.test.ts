import assert from 'node:assert'
import { mock, test } from 'node:test'

import { overlayFromParams, overlayToParams } from './geneExamples.ts'
import {
  DIFFERS,
  SAME,
  fetchOverlayModels,
  sharedResidues,
  speciesList,
  speciesValues,
} from './speciesOverlay.ts'

import type { OverlayModel } from './speciesOverlay.ts'

const model = (species: string, same: number[]): OverlayModel => ({
  taxId: 1,
  species,
  symbol: 'x',
  uniprotId: 'X',
  same: new Set(same),
})

test('residues are compared through the alignment, counted on the query', () => {
  const query = 'MEEPQSDPSVEPPLSQETFSDLWKLLPENNVLSPLPSQ'
  // one substitution, and a residue the other lacks
  const other = `${query.slice(0, 9).replace('D', 'N')}${query.slice(10)}`
  const same = sharedResidues(query, other)
  assert.equal(same.has(7), false)
  assert.equal(same.has(10), false)
  assert.equal(same.size, query.length - 2)
})

test('a residue is the same only where every species has it', () => {
  const values = speciesValues(3, [model('Mouse', [1, 2]), model('Frog', [2])])
  assert.deepEqual(values, { 1: DIFFERS, 2: SAME, 3: DIFFERS })
})

test('the key names the species, the query first', () => {
  assert.equal(
    speciesList('Human', [model('Mouse', []), model('Zebrafish', [])]),
    'Human, mouse and zebrafish',
  )
})

test('the species asked for ride in the url, and junk there is dropped', () => {
  const params = new URLSearchParams('gene=TP53')
  overlayToParams([10090, 7955], params)
  assert.equal(params.get('overlay'), '10090,7955')
  assert.deepEqual(overlayFromParams(params), [10090, 7955])
  assert.deepEqual(overlayFromParams(new URLSearchParams('overlay=x,-1,')), [])
  overlayToParams([], params)
  assert.equal(params.has('overlay'), false)
})

// PRNP's shape: two Swiss-Prot entries, the unrelated product's first, and a
// species with an ortholog AlphaFold has not folded.
test('a species opens the entry most like the query, and none without a model', async () => {
  const query = 'MANLGCWMLVLFVATWSDLGLCKKRPKPGGWNTGGSRYPG'
  const sequences: Record<string, string> = {
    P04925: query.replace('GG', 'GS'),
    ALTPRP: 'MEHWGQPIPGAGQPWRQPLPTSGRWWLGAA',
  }
  const asked: string[] = []
  const fetching = mock.method(globalThis, 'fetch', (url: string) => {
    asked.push(url)
    const accession = /prediction\/(\w+)/.exec(url)?.[1]
    if (accession) {
      const sequence = sequences[accession]
      return Promise.resolve(
        sequence
          ? Response.json([
              {
                uniprotAccession: accession,
                entryId: `AF-${accession}-F1`,
                cifUrl: `https://x/${accession}.cif`,
                sequence,
                uniprotSequence: sequence,
                uniprotStart: 1,
                uniprotEnd: sequence.length,
              },
            ])
          : new Response('', { status: 404 }),
      )
    }
    return Promise.resolve(
      Response.json({
        reports: [
          {
            gene: {
              gene_id: '19122',
              symbol: 'Prnp',
              tax_id: '10090',
              swiss_prot_accessions: ['ALTPRP', 'P04925'],
            },
          },
          {
            gene: {
              gene_id: '396452',
              symbol: 'PRNP',
              tax_id: '9031',
              swiss_prot_accessions: ['P27177'],
            },
          },
        ],
      }),
    )
  })
  try {
    const models = await fetchOverlayModels({
      geneId: '5621',
      taxId: 9606,
      proteinSequence: query,
    })
    assert.deepEqual(
      models.map(m => [m.species, m.uniprotId]),
      [['Mouse', 'P04925']],
    )
    assert.match(asked[0] ?? '', /taxon_filter=10090/)
    assert.doesNotMatch(asked[0] ?? '', /taxon_filter=9606/)
  } finally {
    fetching.mock.restore()
  }
})

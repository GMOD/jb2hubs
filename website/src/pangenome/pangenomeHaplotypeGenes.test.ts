import assert from 'node:assert'
import { afterEach, test } from 'node:test'

import { loopGenes, parseBedGenes } from './pangenomeHaplotypeGenes.ts'

const realFetch = globalThis.fetch
afterEach(() => {
  globalThis.fetch = realFetch
})

test('a gene spans its BED row on its own contig, coding where thickStart is short of thickEnd', () => {
  assert.deepStrictEqual(
    parseBedGenes([
      'CM1.1\t100\t900\tCYP2D6\t0\t-\t150\t850\t0\t2\t10,20\t0,780',
      'CM1.1\t950\t990\tNDUFA6-DT\t0\t+\t950\t950\t0\t1\t40\t0',
    ]),
    [
      {
        name: 'CYP2D6',
        refName: 'CM1.1',
        start: 100,
        end: 900,
        strand: -1,
        exons: [{ start: 100, end: 900 }],
        coding: [{ start: 150, end: 850 }],
      },
      {
        name: 'NDUFA6-DT',
        refName: 'CM1.1',
        start: 950,
        end: 990,
        strand: 1,
        exons: [{ start: 950, end: 990 }],
        coding: [],
      },
    ],
  )
})

const loop = (id: string, haplotypes: number) => ({
  id,
  length: 1000,
  carriers: Array.from({ length: haplotypes }, (_, i) => ({
    path: `${id}${i}#1#CM1.1`,
    start: 0,
    bp: 1000,
  })),
})

test('five haplotypes spread over each loop are read, on the ten loops most take, and a loop whose files fail has no genes', async () => {
  const asked = new Set<string>()
  globalThis.fetch = input => {
    asked.add(
      /genes\/(.*?)\.genes/.exec(
        input instanceof Request ? input.url : input.toString(),
      )![1]!,
    )
    return Promise.resolve(new Response('', { status: 404 }))
  }
  const genes = await loopGenes(
    'https://example.test/genes',
    [
      { id: 'reference', length: 5000 },
      loop('Rare', 1),
      ...Array.from({ length: 10 }, (_, i) => loop(`L${i}x`, 10 + i)),
    ],
    AbortSignal.timeout(5000),
  )
  assert.equal(genes.size, 0)
  assert.equal(asked.size, 50)
  assert.ok(![...asked].some(name => name.startsWith('Rare')))
  assert.deepStrictEqual(
    [...asked].filter(name => name.startsWith('L0x')).toSorted(),
    ['L0x1.1', 'L0x3.1', 'L0x5.1', 'L0x7.1', 'L0x9.1'],
  )
})

test('a loop whose files are not what their index says has no genes, and is no error', async t => {
  t.mock.method(console, 'warn', () => {})
  globalThis.fetch = () => Promise.resolve(new Response('not a BGZF file'))
  const genes = await loopGenes(
    'https://example.test/genes',
    [loop('Common', 10)],
    AbortSignal.timeout(5000),
  )
  assert.equal(genes.size, 0)
})

test('a loop fewer than five haplotypes take is not read', async () => {
  globalThis.fetch = () => Promise.reject(new Error('asked for a file'))
  const genes = await loopGenes(
    'https://example.test/genes',
    [loop('Rare', 4)],
    AbortSignal.timeout(5000),
  )
  assert.equal(genes.size, 0)
})

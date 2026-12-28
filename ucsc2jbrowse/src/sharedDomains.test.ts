import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { SharedDomains, domainsHeader, mergeCalls } from './sharedDomains.ts'

const call = (sample: string, start: number, end: number) => ({
  sample,
  group: 'Blood',
  start,
  end,
})
const spans = (...ends: [number, number][]) =>
  ends.map(([start, end]) => ({ refName: 'chr1', start, end }))
const rows = (domains: SharedDomains) =>
  domains
    .lines()
    .trimEnd()
    .split('\n')
    .map(line => line.split('\t'))

describe('mergeCalls', () => {
  it('takes calls with both ends a bin or less apart as one domain', () => {
    const merged = mergeCalls([
      call('a', 1_000_000, 2_000_000),
      call('b', 1_010_000, 2_000_000),
      call('c', 1_020_000, 1_980_000),
    ])
    assert.deepEqual(
      merged.map(d => [d.start, d.end, d.samples.size]),
      [[1_010_000, 2_000_000, 3]],
    )
  })

  it('keeps a domain inside another, which shares one end, apart', () => {
    const merged = mergeCalls([
      call('a', 1_000_000, 2_000_000),
      call('b', 1_000_000, 2_000_000),
      call('a', 1_000_000, 1_400_000),
    ])
    assert.deepEqual(
      merged.map(d => [d.start, d.end, d.samples.size]),
      [
        [1_000_000, 2_000_000, 2],
        [1_000_000, 1_400_000, 1],
      ],
    )
  })

  it('counts a sample once, however many of its calls merge', () => {
    const [domain] = mergeCalls([
      call('a', 1_000_000, 2_000_000),
      call('a', 1_010_000, 2_010_000),
    ])
    assert.equal(domain?.samples.size, 1)
  })

  it('gives a call between two domains to the one more samples call', () => {
    const merged = mergeCalls([
      call('a', 1_000_000, 2_000_000),
      call('b', 1_025_000, 2_000_000),
      call('c', 1_050_000, 2_000_000),
      call('d', 1_050_000, 2_000_000),
    ])
    assert.deepEqual(
      merged.map(d => [...d.samples.keys()].toSorted()),
      [['b', 'c', 'd'], ['a']],
    )
  })
})

describe('SharedDomains', () => {
  it('names the samples with calls on the chromosome, and their groups', () => {
    const domains = new SharedDomains()
    domains.add('a', 'Heart', spans([1_000_000, 2_000_000]))
    domains.add('b', 'Blood', spans([1_000_000, 2_000_000]))
    domains.add('c', 'Blood', spans([1_000_000, 2_000_000]))
    domains.add('d', 'Skin', spans([5_000_000, 6_000_000]))
    domains.add('e', 'Skin', [{ refName: 'chr2', start: 0, end: 500_000 }])
    assert.deepEqual(rows(domains), [
      [
        'chr1',
        '1000000',
        '2000000',
        '3 of 4 samples',
        '75',
        'Blood 2, Heart 1',
      ],
    ])
    assert.equal(
      domainsHeader('Organ'),
      '#chrom\tchromStart\tchromEnd\tname\tpercent\torgan\n',
    )
  })

  it('leaves out a domain under 5% of the samples share', () => {
    const domains = new SharedDomains()
    for (let i = 0; i < 100; i++) {
      domains.add(
        `s${i}`,
        'Blood',
        spans(
          [i * 100_000, i * 100_000 + 50_000],
          ...(i < 5 ? [[20_000_000, 21_000_000] as [number, number]] : []),
          ...(i < 4 ? [[30_000_000, 31_000_000] as [number, number]] : []),
        ),
      )
    }
    assert.deepEqual(
      rows(domains).map(r => r[1]),
      ['20000000'],
    )
  })
})

import assert from 'node:assert'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'

import { LocalFile } from 'generic-filehandle2'

import { liftoffAt } from './pangenomeLiftoffAt.ts'

// Genes every 10 kb on three contigs, each with a transcript whose rows fill
// `padding` bytes, as Liftoff's do
const CONTIGS = ['CM1.1', 'CM2.1', 'JB1.1']
const GENES = 300
const gff = (padding: (gene: number) => number) =>
  [
    '# Liftoff v1.6.2',
    ...CONTIGS.flatMap(contig =>
      Array.from({ length: GENES }, (_, i) => {
        const row = (type: string, attributes: string) =>
          [
            `HG1#1#${contig}`,
            'Liftoff',
            type,
            i * 10_000 + 1,
            i * 10_000 + 90,
            '.',
            '+',
            '.',
            attributes,
          ].join('\t')
        const id = `${contig}-${i}`
        return [
          row('gene', `ID=${id};gene_name=G${i}`),
          row('transcript', `ID=${id}.1;Parent=${id}`),
          row('exon', `Parent=${id}.1;note=${'#'.repeat(padding(i))}`),
          ...(i % 2 ? [row('CDS', `Parent=${id}.1`)] : []),
        ].join('\n')
      }),
    ),
    '',
  ].join('\n')

async function genesAt(
  text: string,
  refName: string,
  start: number,
  end: number,
) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'liftoff-'))
  const file = path.join(dir, 'x.gff3')
  fs.writeFileSync(file, text)
  const read = liftoffAt(new LocalFile(file), path.join(dir, 'kept'))
  const first = await read({ refName, start, end })
  assert.deepEqual(await read({ refName, start, end }), first)
  fs.rmSync(dir, { recursive: true })
  return first.map(m => `${m.refName} ${m.name}`)
}

test('the coding genes that start in a stretch are found by halving the file', async () => {
  // 2.7 MB, with a gene of 300 KB among those of 2 KB
  const text = gff(i => (i === 100 ? 300_000 : 2000))
  for (const contig of CONTIGS) {
    for (const [start, end, genes] of [
      [0, 10_001, ['G1']],
      [990_000, 1_030_001, ['G99', 'G101', 'G103']],
      [1_010_001, 1_030_000, []],
      [2_990_000, 9_000_000, ['G299']],
    ] as const) {
      assert.deepEqual(
        await genesAt(text, contig, start, end),
        genes.map(name => `${contig} ${name}`),
        `${contig}:${start}-${end}`,
      )
    }
  }
})

test('a contig that Liftoff has no gene on gives none', async () => {
  const text = gff(() => 500)
  for (const contig of ['AA1.1', 'CM1.5', 'ZZ1.1']) {
    assert.deepEqual(await genesAt(text, contig, 0, 100_000), [])
  }
})

import assert from 'node:assert'
import { mock, test } from 'node:test'

import {
  NotHosted,
  parseChromAlias,
  pickGeneTrack,
  pickVariantTracks,
  resolveGenomeTarget,
} from './genomeTarget.ts'

// GenArk publishes one column per naming scheme and the config's adapter names
// which one is canonical.
const genArk = [
  '# refseq\tassembly\tgenbank\tncbi\tucsc',
  'NC_000067.7\t1\tCM000994.3\t1\tchr1',
  'NC_000068.8\t2\tCM000995.3\t2\tchr2',
].join('\n')

// A golden-path chromAlias labels only its first column, and that column is the
// canonical one.
const goldenPath = [
  '# sequenceName\talias names\tUCSC database: hg38',
  'chr1\t1\tCM000663.2\tNC_000001.11',
  'chr17\t17\tCM000679.2\tNC_000017.11',
].join('\n')

test('parseChromAlias: the named column is canonical, every other cell an alias', () => {
  const map = parseChromAlias(genArk, 'ucsc')
  assert.equal(map.get('NC_000067.7'), 'chr1')
  assert.equal(map.get('CM000994.3'), 'chr1')
  assert.equal(map.get('2'), 'chr2')
})

// The lookup runs over names that may already be canonical, so it has to be a
// no-op for those rather than dropping them.
test('parseChromAlias: a canonical name maps to itself', () => {
  assert.equal(parseChromAlias(genArk, 'ucsc').get('chr1'), 'chr1')
  assert.equal(parseChromAlias(goldenPath).get('chr17'), 'chr17')
})

test('parseChromAlias: a sequence report maps its names, not its roles', () => {
  const map = parseChromAlias(
    [
      'UCSC style name\tSequence name\tGenBank seq accession\tRefSeq seq accession\tRole\tMolecule type',
      'chr1\t1\tCM000663.2\tNC_000001.11\tassembled-molecule\tChromosome',
    ].join('\n'),
  )
  assert.equal(map.get('NC_000001.11'), 'chr1')
  assert.equal(map.get('Chromosome'), undefined)
  assert.equal(map.get('assembled-molecule'), undefined)
})

test('parseChromAlias: no named column means the first one, as golden path does', () => {
  const map = parseChromAlias(goldenPath)
  assert.equal(map.get('NC_000017.11'), 'chr17')
  assert.equal(map.get('CM000663.2'), 'chr1')
})

// A column the file does not carry must not throw or return an empty map: the
// alias file is the difference between a session that highlights and one that
// silently does not, so falling back to column 0 keeps the common case working.
test('parseChromAlias: an unmatched column name falls back to the first', () => {
  assert.equal(
    parseChromAlias(genArk, 'nosuchcolumn').get('chr1'),
    'NC_000067.7',
  )
})

test('parseChromAlias: an empty file is an empty map, not a throw', () => {
  assert.equal(parseChromAlias('').size, 0)
})

test('pickGeneTrack: RefSeq Select wins, since that is the transcript we picked', () => {
  assert.equal(
    pickGeneTrack('hg38', [
      'hg38-rmsk',
      'hg38-ncbiRefSeq',
      'hg38-ncbiRefSeqCurated',
      'hg38-ncbiRefSeqSelect',
    ]),
    'hg38-ncbiRefSeqSelect',
  )
})

// Old and sparsely annotated assemblies carry no RefSeq track at all; a session
// with some gene track beats one with none.
test('pickGeneTrack: falls through to whatever gene set the assembly has', () => {
  assert.equal(
    pickGeneTrack('sacCer3', ['sacCer3-rmsk', 'sacCer3-sgdGene']),
    'sacCer3-sgdGene',
  )
  assert.equal(
    pickGeneTrack('GCF_000001215.4', [
      'GCF_000001215.4-repeatMasker',
      'GCF_000001215.4-ncbiGff',
    ]),
    'GCF_000001215.4-ncbiGff',
  )
})

// Track ids are prefixed by assembly, so another assembly's tracks must not
// match — a merged config carries several assemblies' worth.
test('pickGeneTrack: only this assembly counts, and none is undefined', () => {
  assert.equal(pickGeneTrack('hg38', ['mm39-ncbiRefSeqSelect']), undefined)
  assert.equal(pickGeneTrack('hg38', []), undefined)
})

test('pickVariantTracks: ClinVar and AlphaMissense where the config has them', () => {
  assert.deepEqual(
    pickVariantTracks('hg38', [
      'hg38-ncbiRefSeq',
      'hg38-alphaMissense',
      'hg38-clinvarMain',
      'hg19-clinvarMain',
    ]),
    ['hg38-clinvarMain', 'hg38-alphaMissense'],
  )
  assert.deepEqual(pickVariantTracks('mm39', ['mm39-ncbiRefSeq']), [])
})

// A GenArk hub's only gene track is its NCBI GFF, which `latest` labels with
// UUIDs, so a session opening it is routed to the gene-track host.

// NCBI's exon table can sit on a version of an assembly we host another
// version of. Its own config does not exist, so asking for it failed with "no
// hosted genome"; ours does, and NCBI's refNames reach it through its alias
// file wherever the two versions share the sequence.
test('another version of a hosted GenArk assembly opens the hosted one', async () => {
  const asked: string[] = []
  const original = globalThis.fetch
  const json = (body: unknown) =>
    Promise.resolve(new Response(JSON.stringify(body), { status: 200 }))
  mock.method(globalThis, 'fetch', (url: string) => {
    asked.push(url)
    return url.endsWith('/ortholog_index.json')
      ? json({
          schema: 'ortholog-index/2',
          accessions: ['GCF_965601325.1'],
          ucscDb: {},
        })
      : url.includes('/GCF_965601325.1/config.json')
        ? json({ tracks: [{ trackId: 'GCF_965601325.1-ncbiGff' }] })
        : Promise.resolve(new Response('', { status: 404 }))
  })
  try {
    const target = await resolveGenomeTarget('GCF_965601325.2')
    assert.equal(target.assemblyName, 'GCF_965601325.1')
    assert.equal(target.geneTrackId, 'GCF_965601325.1-ncbiGff')
    assert.ok(!asked.some(u => u.includes('GCF_965601325.2')))
  } finally {
    globalThis.fetch = original
  }
})

async function targetWhenConfigAnswers(accession: string, status: number) {
  const original = globalThis.fetch
  mock.method(globalThis, 'fetch', (url: string) =>
    Promise.resolve(
      url.endsWith('/ortholog_index.json')
        ? new Response(
            JSON.stringify({
              schema: 'ortholog-index/2',
              accessions: [],
              ucscDb: {},
            }),
          )
        : new Response('', { status }),
    ),
  )
  try {
    return await resolveGenomeTarget(accession).then(
      () => undefined,
      (e: unknown) => e,
    )
  } finally {
    globalThis.fetch = original
  }
}

test('an assembly with no hosted config is not hosted', async () => {
  assert.ok(
    (await targetWhenConfigAnswers('GCF_000000001.1', 404)) instanceof
      NotHosted,
  )
})

// A failed config read is no evidence the site lacks the genome.
test('a failed config read rejects as itself, not as not hosted', async () => {
  const e = await targetWhenConfigAnswers('GCF_000000002.1', 503)
  assert.ok(e instanceof Error && !(e instanceof NotHosted))
})

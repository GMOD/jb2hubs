import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, it } from 'node:test'
import zlib from 'node:zlib'

import {
  ensureTextSearchAdapters,
  indexEnsemblIds,
  textIndexPlan,
} from './ensureTextSearchAdapters.ts'

import type { JBrowseConfig } from './types.ts'
import type { FinalizeContext } from './utils/finalizeStep.ts'

const INDEXER = '1.0.0'

let dir: string

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jb2hubs-index-'))
})

afterEach(() => {
  fs.rmSync(dir, { recursive: true })
})

// A gene set of `count` genes whose Name is `name(i)` and gene_id `id(i)`
function writeGenes(
  geneSet: string,
  count: number,
  name = (i: number) => `GENE${i}`,
  id = name,
) {
  const rows = Array.from({ length: count }, (_, i) =>
    [
      'chr1',
      geneSet,
      'gene',
      i + 1,
      i + 2,
      '.',
      '+',
      '.',
      `ID=${id(i)};Name=${name(i)};gene_id=${id(i)}`,
    ].join('\t'),
  )
  fs.writeFileSync(
    path.join(dir, `${geneSet}.gff.gz`),
    zlib.gzipSync(`##gff-version 3\n${rows.join('\n')}\n`),
  )
}

function context(
  geneSets: string[],
  adapterType = 'Gff3TabixAdapter',
  assemblyName = 'db1',
) {
  const config = {
    assemblies: [{ name: assemblyName }],
    tracks: geneSets.map(name => ({
      type: 'FeatureTrack',
      trackId: `${assemblyName}-${name}`,
      name,
      adapter: {
        type: adapterType,
        gffGzLocation: { uri: `${name}.gff.gz` },
      },
    })),
  } as unknown as JBrowseConfig
  return {
    assemblyName,
    dir,
    dbDir: dir,
    genome: undefined,
    tracksDb: undefined,
    mitoCache: { codes: {}, fetchedAt: 0 },
    compareOnly: false,
    config,
  } satisfies FinalizeContext
}

const indexed = async (...args: Parameters<typeof context>) =>
  (await textIndexPlan(context(...args), INDEXER)).tracks

describe('textIndexPlan', () => {
  it("indexes NCBI's annotation alone where there is one", async () => {
    writeGenes('refGene', 5)
    assert.deepEqual(
      await indexed(['refGene', 'ncbiRefSeq', 'ncbiRefSeqGff']),
      ['db1-ncbiRefSeq', 'db1-ncbiRefSeqGff'],
    )
  })

  it('stops at the first gene set that names a whole genome', async () => {
    writeGenes('refGene', 10_000)
    writeGenes('xenoRefGene', 5)
    assert.deepEqual(await indexed(['xenoRefGene', 'refGene']), ['db1-refGene'])
  })

  it('goes on past a partial set, best first', async () => {
    writeGenes('refGene', 1)
    writeGenes(
      'ensGene',
      10_000,
      i => `GENE${i}`,
      i => `ENSG${i}`,
    )
    writeGenes('xenoRefGene', 5)
    assert.deepEqual(await indexed(['xenoRefGene', 'ensGene', 'refGene']), [
      'db1-refGene',
      'db1-ensGene',
    ])
  })

  it('does not take ids for symbols', async () => {
    writeGenes('refGene', 10_000, i => `NM_${i}-gene`)
    writeGenes('ensGene', 10_000, i => `ENSG${i}`)
    writeGenes('xenoRefGene', 5)
    assert.deepEqual(await indexed(['refGene', 'ensGene', 'xenoRefGene']), [
      'db1-refGene',
      'db1-ensGene',
      'db1-xenoRefGene',
    ])
  })

  it('leaves out a gene set it has no GFF3 of', async () => {
    writeGenes('refGene', 1)
    assert.deepEqual(await indexed(['refGene', 'ensGene']), ['db1-refGene'])
    assert.deepEqual(await indexed(['refGene'], 'BigBedAdapter'), [])
  })

  it('asks for an index until one newer than its gene sets is stamped', async () => {
    writeGenes('refGene', 1)
    const ctx = context(['refGene'])
    const { needsIndex, stamp } = await textIndexPlan(ctx, INDEXER)
    assert.equal(needsIndex, true)
    fs.mkdirSync(path.join(dir, 'trix'))
    fs.writeFileSync(path.join(dir, 'trix', 'db1.ix'), '')
    fs.writeFileSync(path.join(dir, 'trix', 'indexed.hash'), stamp)
    assert.equal((await textIndexPlan(ctx, INDEXER)).needsIndex, false)
    const later = new Date(Date.now() + 60_000)
    fs.utimesSync(path.join(dir, 'refGene.gff.gz'), later, later)
    assert.equal((await textIndexPlan(ctx, INDEXER)).needsIndex, true)
  })
})

describe('indexEnsemblIds', () => {
  const idTrack = async (...args: Parameters<typeof context>) => {
    const ctx = context(...args)
    await indexEnsemblIds.run(ctx)
    return ctx.config.tracks
      .filter(t => t.textSearching)
      .map(t => [t.trackId, t.textSearching])
  }

  it("indexes one Ensembl track by id beside NCBI's, GENCODE where there is one", async () => {
    writeGenes('gencodeComp', 1)
    writeGenes('ensGene', 1)
    const [[trackId, policy] = []] = await idTrack([
      'ncbiRefSeq',
      'ensGene',
      'gencodeComp',
    ])
    assert.equal(trackId, 'db1-gencodeComp')
    assert.match(JSON.stringify(policy), /"indexingAttributes":\["ID"\]/)
    assert.deepEqual(await indexed(['ncbiRefSeq', 'ensGene', 'gencodeComp']), [
      'db1-ncbiRefSeq',
      'db1-gencodeComp',
    ])
    assert.deepEqual(await indexed(['ncbiRefSeq', 'ensGene']), [
      'db1-ncbiRefSeq',
      'db1-ensGene',
    ])
  })

  it('leaves the names of an Ensembl track that genes are searched by', async () => {
    writeGenes('refGene', 1)
    writeGenes('ensGene', 5)
    assert.deepEqual(await idTrack(['refGene', 'ensGene']), [])
  })

  it('adds the ids where refGene has the names', async () => {
    writeGenes('refGene', 10_000)
    writeGenes('ensGene', 5)
    assert.equal((await idTrack(['refGene', 'ensGene'])).length, 1)
    assert.deepEqual(await indexed(['refGene', 'ensGene']), [
      'db1-refGene',
      'db1-ensGene',
    ])
  })

  it('leaves out yeast, whose Ensembl ids are locus tags', async () => {
    writeGenes('ensGene', 1)
    const tracks = ['ncbiRefSeq', 'ensGene']
    assert.deepEqual(await idTrack(tracks, undefined, 'sacCer3'), [])
  })

  it('reindexes when the policy changes', async () => {
    writeGenes('ensGene', 1)
    const ctx = context(['ncbiRefSeq', 'ensGene'])
    const before = (await textIndexPlan(ctx, INDEXER)).stamp
    await indexEnsemblIds.run(ctx)
    assert.notEqual((await textIndexPlan(ctx, INDEXER)).stamp, before)
  })
})

describe('ensureTextSearchAdapters', () => {
  it('names the index of a genome that has only a fallback gene set', async () => {
    writeGenes('xenoRefGene', 1)
    const ctx = context(['xenoRefGene'])
    assert.deepEqual(await ensureTextSearchAdapters.run(ctx), { added: 1 })
    assert.match(
      JSON.stringify(ctx.config.aggregateTextSearchAdapters),
      /trix\/db1\.ix"/,
    )
  })

  it('names none where there is nothing to index', async () => {
    const ctx = context([])
    assert.deepEqual(await ensureTextSearchAdapters.run(ctx), {})
    assert.equal(ctx.config.aggregateTextSearchAdapters, undefined)
  })
})

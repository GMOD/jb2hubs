import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { after, describe, it } from 'node:test'
import zlib from 'node:zlib'

import {
  generateDefaultSessions,
  spelledAsIn,
} from './generateDefaultSessions.ts'

import type { JBrowseConfig, UcscGenome } from './types.ts'

describe('spelledAsIn', () => {
  const sizes = 'chr1\t100\nscaffold10671\t22807\n'

  it('writes a name as the assembly has it', () => {
    assert.equal(
      spelledAsIn('SCAFFOLD10671:4650-8779', sizes),
      'scaffold10671:4650-8779',
    )
  })

  it('leaves a name the assembly has, or knows by an alias', () => {
    assert.equal(spelledAsIn('chr1:1-9', sizes), 'chr1:1-9')
    assert.equal(spelledAsIn('chr1:1-9', `CHR1\t5\n${sizes}`), 'chr1:1-9')
    assert.equal(spelledAsIn('NC_1.1:1-9', sizes), 'NC_1.1:1-9')
  })
})

describe('generateDefaultSessions', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'jb2hubs-session-'))
  after(() => {
    fs.rmSync(root, { recursive: true })
  })

  // the gene track opened for a db with these gene sets, of so many genes
  async function opens(geneSets: Record<string, number>) {
    const dir = fs.mkdtempSync(path.join(root, 'db-'))
    for (const [name, count] of Object.entries(geneSets)) {
      const rows = Array.from(
        { length: count },
        (_, i) =>
          `chr1\t.\tgene\t1\t2\t.\t+\t.\tID=G${i};Name=G${i};gene_id=G${i}\n`,
      )
      fs.writeFileSync(
        path.join(dir, `${name}.gff.gz`),
        zlib.gzipSync(rows.join('')),
      )
    }
    const config = {
      assemblies: [{ name: 'db1' }],
      tracks: Object.keys(geneSets).map(name => ({
        type: 'FeatureTrack',
        trackId: `db1-${name}`,
        name,
        adapter: {
          type: 'Gff3TabixAdapter',
          gffGzLocation: { uri: `${name}.gff.gz` },
        },
      })),
    } as unknown as JBrowseConfig
    await generateDefaultSessions.run({
      assemblyName: 'db1',
      dir,
      dbDir: dir,
      genome: { id: 'db1', defaultPos: 'chr1:1-9' } as unknown as UcscGenome,
      tracksDb: undefined,
      mitoCache: { codes: {}, fetchedAt: 0 },
      compareOnly: false,
      config,
    })
    return config.defaultSession?.views[0]?.init.tracks
  }

  it('passes over a refGene of a few curated genes', async () => {
    assert.deepEqual(await opens({ refGene: 1, ensGene: 9 }), ['db1-ensGene'])
    assert.deepEqual(
      await opens({ refGene: 1, xenoRefGene: 9, augustusGene: 9 }),
      ['db1-augustusGene'],
    )
  })

  it('opens a refGene that has the genome, or is all there is', async () => {
    assert.deepEqual(await opens({ refGene: 10_000, ensGene: 9 }), [
      'db1-refGene',
    ])
    assert.deepEqual(await opens({ refGene: 1 }), ['db1-refGene'])
  })
})

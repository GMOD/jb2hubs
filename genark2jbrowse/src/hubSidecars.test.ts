import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, it } from 'node:test'

import { hasUcscChain, mirrorHubSidecars } from './hubSidecars.ts'

const acc = 'GCF_016772045.2'
const base = `https://hgdownload.soe.ucsc.edu/hubs/GCF/016/772/045/${acc}`
const ucscChain = `genome ${acc}\nliftOver.bosTau9 liftOver/${acc}ToBosTau9.over.chain.gz\n`
const genArkChain = `genome ${acc}\nliftOver.GCA_005887515.3 liftOver/x.over.chain.gz\n`

const makeAssembly = () => ({
  name: acc,
  sequence: {
    adapter: {
      type: 'TwoBitAdapter',
      uri: `${base}/${acc}.2bit`,
      chromSizes: `${base}/${acc}.chrom.sizes.txt`,
    },
  },
  refNameAliases: {
    adapter: {
      type: 'RefNameAliasAdapter',
      uri: `${base}/${acc}.chromAlias.txt`,
    },
  },
})

async function mirror(hubFileText: string, fetch: boolean, hubDir?: string) {
  const dir = hubDir ?? fs.mkdtempSync(path.join(os.tmpdir(), 'hub-'))
  const assembly = makeAssembly()
  const asked: string[] = []
  const result = await mirrorHubSidecars({
    config: { assemblies: [assembly] },
    hubFileText,
    hubDir: dir,
    fetch,
    download: (url, dest) => {
      asked.push(url)
      fs.writeFileSync(dest, 'chr1\t100\n')
      return Promise.resolve()
    },
  })
  return { assembly, asked, dir, result }
}

describe('hasUcscChain', () => {
  it('is true for a chain to a UCSC database', () => {
    assert.equal(hasUcscChain(ucscChain), true)
    assert.equal(hasUcscChain(genArkChain + ucscChain), true)
  })

  it('is false for chains to other GenArk hubs, and for none', () => {
    assert.equal(hasUcscChain(genArkChain), false)
    assert.equal(hasUcscChain(`genome ${acc}\n`), false)
  })
})

describe('mirrorHubSidecars', () => {
  it('names both files relatively, leaving the 2bit upstream', async () => {
    const { assembly, asked } = await mirror(ucscChain, true)
    assert.equal(asked.length, 2)
    assert.equal(assembly.sequence.adapter.chromSizes, `${acc}.chrom.sizes.txt`)
    assert.equal(assembly.refNameAliases.adapter.uri, `${acc}.chromAlias.txt`)
    assert.equal(assembly.sequence.adapter.uri, `${base}/${acc}.2bit`)
  })

  it('leaves a hub with no UCSC chain alone', async () => {
    const { assembly, asked, result } = await mirror(genArkChain, true)
    assert.equal(result, undefined)
    assert.deepEqual(asked, [])
    assert.deepEqual(assembly, makeAssembly())
  })

  it('asks for nothing without fetch, but names files on disk', async () => {
    const cold = await mirror(ucscChain, false)
    assert.deepEqual(cold.asked, [])
    assert.deepEqual(cold.assembly, makeAssembly())

    const { dir } = await mirror(ucscChain, true)
    const warm = await mirror(ucscChain, false, dir)
    assert.deepEqual(warm.asked, [])
    assert.equal(
      warm.assembly.refNameAliases.adapter.uri,
      `${acc}.chromAlias.txt`,
    )
  })
})

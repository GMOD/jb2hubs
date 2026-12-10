import assert from 'node:assert'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

import { WalkFile } from '@gmod/gfa-tabix'
import { resolveGraphSpec } from '@jbrowse/bandage-core/grammar/resolve'
import { loadGraph } from '@jbrowse/bandage-core/pipeline'
import { foldThreads } from '@jbrowse/bandage-core/threadFold'

import { FOLD_BELOW_BP } from './pangenomeGraphLayout.ts'
import { cutWalks, splitByRows } from './pangenomeWalkCut.ts'

const bubble = new WalkFile({
  walksPath: fileURLToPath(
    new URL('fixtures/bubble.GRCh38.walks.gz', import.meta.url),
  ),
})

const workerSpec = async () => {
  Object.assign(globalThis, {
    self: { addEventListener: () => {}, postMessage: () => {} },
  })
  const { SPEC } = await import('./pangenomeGraphLayout.worker.ts')
  return SPEC
}

test('core draws the graph as its spec states, naming no fallback, where the cut folds to threads and a row is lit', async () => {
  const spec = await workerSpec()
  const region = { chrom: 'chr1', start: 15, end: 25 }
  const tables = await cutWalks(bubble, region)
  const { graph, folded } = foldThreads(
    loadGraph(tables, 'chr1:15-25'),
    FOLD_BELOW_BP,
  )
  const { paths, edges, lanes } = splitByRows(graph.paths ?? [], graph.edges, [
    { members: ['HG002#1'] },
  ])
  const { fallbacks } = resolveGraphSpec(
    {
      ...spec,
      data: { region: 'chr1:15-25' },
      walks: lanes.map(({ name }) => ({
        name,
        encoding: { color: { value: '#d0402a' } },
      })),
    },
    { ...graph, paths, edges },
  )
  assert.ok(folded)
  assert.ok(lanes.length > 0)
  assert.deepStrictEqual(fallbacks, [])
})

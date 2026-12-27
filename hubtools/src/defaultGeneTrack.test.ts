import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { defaultGeneTrackId, withDefaultGeneTrack } from './defaultGeneTrack.ts'
import { makeDefaultSession } from './util.ts'

const tracks = (...names: string[]) =>
  names.map(name => ({
    type: 'FeatureTrack',
    trackId: `a-${name}`,
    name,
    assemblyNames: ['a'],
  }))

describe('defaultGeneTrackId', () => {
  it('takes the best gene track, whatever order the config lists them in', () => {
    const all = tracks('xenoRefGene', 'augustus', 'ncbiRefSeq', 'ncbiGff')
    assert.equal(defaultGeneTrackId({ tracks: all }, 'a'), 'a-ncbiGff')
    assert.equal(
      defaultGeneTrackId({ tracks: all.slice(0, 3) }, 'a'),
      'a-ncbiRefSeq',
    )
  })

  it("opens a UCSC db's NCBI annotation before predictions, as wuhCor1's", () => {
    const names = ['augustusGene', 'refGene', 'ncbiRefSeqGff'] as const
    assert.equal(
      defaultGeneTrackId({ tracks: tracks(...names) }, 'a'),
      'a-ncbiRefSeqGff',
    )
  })

  it('knows both spellings of AUGUSTUS', () => {
    for (const name of ['augustus', 'augustusGene']) {
      assert.equal(
        defaultGeneTrackId({ tracks: tracks('xenoRefGene', name) }, 'a'),
        `a-${name}`,
      )
    }
  })

  it('finds nothing where there are no genes, or only another assembly has them', () => {
    assert.equal(
      defaultGeneTrackId({ tracks: tracks('gc5Base') }, 'a'),
      undefined,
    )
    assert.equal(
      defaultGeneTrackId({ tracks: tracks('ncbiGff') }, 'b'),
      undefined,
    )
    assert.equal(defaultGeneTrackId({}, 'a'), undefined)
  })
})

describe('withDefaultGeneTrack', () => {
  const defaultSession = makeDefaultSession('a', 'chr1:1-1000')

  it('changes only the tracks of the first view', () => {
    const config = { tracks: tracks('ncbiGff'), defaultSession }
    const [view] = defaultSession.views
    assert.deepEqual(withDefaultGeneTrack(config), {
      ...config,
      defaultSession: {
        ...defaultSession,
        views: [{ ...view, init: { ...view!.init, tracks: ['a-ncbiGff'] } }],
      },
    })
  })

  it('leaves a config with no gene track, no session, or a session with tracks', () => {
    const chosen = {
      views: [{ init: { assembly: 'a', loc: 'chr1', tracks: ['a-gc5Base'] } }],
    }
    for (const config of [
      { tracks: tracks('gc5Base'), defaultSession },
      { tracks: tracks('ncbiGff') },
      { tracks: tracks('ncbiGff'), defaultSession: chosen },
    ]) {
      assert.equal(withDefaultGeneTrack(config), config)
    }
  })
})

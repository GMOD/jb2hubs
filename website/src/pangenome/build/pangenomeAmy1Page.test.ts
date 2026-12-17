import assert from 'node:assert'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

import { AMY1_ROWS } from '../pangenomeAmy1Rows.ts'
import { HPRC_GRAPH_BROWSER } from '../pangenomeDataset.ts'
import {
  AMY1_RIBBONS_TRACK_ID,
  amy1Tracks,
  AMY1_FAMILY_COLOR,
  copiesTrackId,
  isAmy1Track,
  parseRowsTsv,
  withAmy1Tracks,
} from './pangenomeAmy1Page.ts'

interface Track {
  trackId: string
  assemblyNames: string[]
  adapter: { type: string; assemblyNameToPanSN?: Record<string, string> }
  displays?: {
    type: string
    laneGeneTracks?: string[]
    encoding?: unknown
    axis?: unknown
    rows?: unknown
    ribbons?: unknown
  }[]
}
const config = JSON.parse(
  readFileSync(
    new URL('../../../pangenome-config/hprc-grch38.json', import.meta.url),
    'utf8',
  ),
) as { assemblies: { name: string; aliases?: string[] }[]; tracks: Track[] }
const walkLanes = config.tracks.find(
  t => t.trackId === HPRC_GRAPH_BROWSER.haplotypeLanesTrackId,
)!

test("hprc-grch38.json's AMY1 tracks are the generator's, after the walk lanes", () => {
  const written = config.tracks.filter(t => isAmy1Track(t.trackId))
  assert.deepEqual(
    written,
    amy1Tracks(AMY1_ROWS, 'hg38', walkLanes.adapter.assemblyNameToPanSN!.hg38!),
  )
  const at = config.tracks.indexOf(walkLanes)
  assert.deepEqual(
    config.tracks.slice(at + 1, at + 1 + written.length),
    written,
  )
  assert.deepEqual(
    withAmy1Tracks(config.tracks, written, walkLanes.trackId),
    config.tracks,
  )
})

test('the ribbons track maps each row to its assembly as the walk lanes do, and names its gene tracks', () => {
  const ribbons = config.tracks.find(t => t.trackId === AMY1_RIBBONS_TRACK_ID)!
  assert.equal(ribbons.adapter.type, 'PAFAdapter')
  assert.equal(ribbons.assemblyNames.length, 14)
  assert.equal(ribbons.assemblyNames[0], 'hg38')
  const walkMap = walkLanes.adapter.assemblyNameToPanSN!
  for (const [assembly, panSn] of Object.entries(
    ribbons.adapter.assemblyNameToPanSN ?? {},
  )) {
    assert.equal(walkMap[assembly], panSn, assembly)
    const conf = config.assemblies.find(a => a.name === assembly)
    assert.ok(conf, assembly)
    if (assembly !== 'hg38') {
      assert.ok(conf.aliases?.includes(panSn), `${assembly} aliases ${panSn}`)
    }
  }
  const [display] = ribbons.displays ?? []
  assert.deepEqual(display?.laneGeneTracks, [copiesTrackId('{assembly}')])
  // each family its own fill, no lane ticks, and the reference named GRCh38
  assert.deepEqual(display?.encoding, { color: AMY1_FAMILY_COLOR })
  assert.deepEqual(display?.axis, { show: false })
  assert.deepEqual(display?.rows, { labels: { hg38: 'GRCh38' } })
  // ribbons by strand, in the default colours, the key naming each direction
  assert.deepEqual(display?.ribbons, {
    encoding: {
      color: {
        field: 'strand',
        scale: {
          domain: ['1', '-1'],
          names: [
            'Aligns in the same direction',
            'Aligns in the opposite direction',
          ],
          range: ['tomato', 'cornflowerblue'],
        },
      },
    },
  })
  for (const assembly of ribbons.assemblyNames) {
    const genes = config.tracks.find(t => t.trackId === copiesTrackId(assembly))
    assert.deepEqual(genes?.assemblyNames, [assembly])
  }
})

test("a copy track never takes a walk lane's genes: each haplotype's CAT track is declared first", () => {
  for (const r of AMY1_ROWS.slice(1)) {
    const assembly = r.name.replace('#', '.')
    const first = config.tracks.find(
      t =>
        t.assemblyNames.length === 1 &&
        t.assemblyNames[0] === assembly &&
        t.adapter.type === 'BedTabixAdapter',
    )
    assert.match(first?.trackId ?? '', /_(cat|liftoff)_genes$/, assembly)
  }
})

test('rows.tsv with a missing or misordered row is refused', () => {
  const header =
    'order\tname\tcontig\tstart\tend\tdirection\tgenes\thaplotypes_with_genes'
  const line = (o: number, name: string) => `${o}\t${name}\tc\t10\t20\t+\tB+\t1`
  assert.equal(
    parseRowsTsv([header, line(0, 'GRCh38'), line(1, 'A#1')].join('\n')).length,
    2,
  )
  assert.throws(() =>
    parseRowsTsv([header, line(0, 'GRCh38'), line(2, 'A#1')].join('\n')),
  )
  assert.throws(() => parseRowsTsv([header, line(0, 'GRCh38')].join('\n')))
  assert.throws(() =>
    parseRowsTsv(
      [header, line(0, 'GRCh38'), '1\tA#1\tc\t10\t20\t?\tB+\t1'].join('\n'),
    ),
  )
})

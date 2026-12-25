import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { alignmentSettings, multiwayStarTrack } from './multiwayStarTrack.ts'

import type { StarGenome } from './multiwayStarTrack.ts'
import type { JBrowseConfig, Track } from './types.ts'

function chain(anchor: string, mate: string, suffix = 'liftOver'): Track {
  return {
    type: 'SyntenyTrack',
    trackId: `${anchor}_to_${mate}_${suffix}`,
    name: `${anchor} to ${mate} ${suffix}`,
    assemblyNames: [anchor, mate],
    adapter: {
      type: 'PairwiseIndexedPAFAdapter',
      targetAssembly: anchor,
      queryAssembly: mate,
      pifGzLocation: { uri: `liftOver/${anchor}To${mate}.over.pif.gz` },
    },
  }
}

const genomes: Record<string, StarGenome> = {
  hg38: {
    id: 'hg38',
    description: '',
    defaultPos: '',
    organism: 'Human',
    orderKey: 50,
  },
  hg19: {
    id: 'hg19',
    description: '',
    defaultPos: '',
    organism: 'Human',
    orderKey: 60,
  },
  panTro5: {
    id: 'panTro5',
    description: '',
    defaultPos: '',
    organism: 'Chimp',
    orderKey: 3300,
  },
  panTro6: {
    id: 'panTro6',
    description: '',
    defaultPos: '',
    organism: 'Chimp',
    orderKey: 3325,
  },
  mm39: {
    id: 'mm39',
    description: '',
    defaultPos: '',
    organism: 'Mouse',
    orderKey: 269,
  },
  myoLuc2: {
    id: 'myoLuc2',
    description: '',
    defaultPos: '',
    organism: 'Microbat',
    orderKey: 100,
  },
  vicPac2: {
    id: 'vicPac2',
    description: '',
    defaultPos: '',
    organism: 'Alpaca',
    orderKey: 200,
  },
  galGal6: {
    id: 'galGal6',
    description: '',
    defaultPos: '',
    organism: 'Chicken',
    orderKey: 9000,
  },
}

function config(tracks: Track[]): JBrowseConfig {
  return { assemblies: [], tracks }
}

const star = (
  tracks: Track[],
  labelOf = (_: string) => '',
  trackDb: Record<string, string>[] = [],
) =>
  multiwayStarTrack({
    config: config(tracks),
    assemblyName: 'hg38',
    genomes,
    labelOf,
    geneTrackId: 'hg38-ncbiRefSeq',
    alignments: alignmentSettings(config(tracks), trackDb),
  })

describe('multiwayStarTrack', () => {
  it('anchors a GenArk-backed alias on its accession, not its db name', () => {
    const acc = 'GCF_036323735.1'
    const track = multiwayStarTrack({
      config: config([
        chain(acc, 'hg38'),
        chain(acc, 'mm39'),
        chain(acc, 'galGal6'),
      ]),
      assemblyName: 'rn8',
      anchor: acc,
      genomes,
      labelOf: () => '',
      geneTrackId: undefined,
    })!
    assert.equal(track.trackId, `${acc}_liftOver_multiway`)
    assert.equal(track.assemblyNames[0], acc)
    assert.equal(
      (track.adapter as { subadapters: unknown[] }).subadapters.length,
      3,
    )
  })

  it('stars every liftOver pair the config holds, one child per mate', () => {
    const track = star([
      chain('hg38', 'panTro6'),
      chain('hg38', 'panTro6', 'liftOver_chainBridge'),
      chain('hg38', 'mm39'),
      chain('hg38', 'galGal6'),
      { ...chain('mm39', 'hg38'), trackId: 'mm39_to_hg38_liftOver' },
    ])!
    const children = track.adapter.subadapters as { queryAssembly: string }[]
    assert.deepEqual(children.map(child => child.queryAssembly).toSorted(), [
      'galGal6',
      'mm39',
      'panTro6',
    ])
    assert.equal(track.trackId, 'hg38_liftOver_multiway')
    assert.deepEqual(track.displays, [
      {
        type: 'MultiWaySyntenyDisplay',
        displayId: 'hg38_liftOver_multiway-MultiWaySyntenyDisplay',
        height: 150,
        laneGeneTracks: ['hg38-ncbiRefSeq'],
      },
    ])
  })

  it('needs three mates', () => {
    assert.equal(
      star([chain('hg38', 'panTro6'), chain('hg38', 'mm39')]),
      undefined,
    )
  })

  it('opens on the familiar species, each in its newest build, near to far', () => {
    const track = star(
      ['hg19', 'panTro5', 'panTro6', 'mm39', 'galGal6'].map(mate =>
        chain('hg38', mate),
      ),
    )!
    assert.deepEqual(track.assemblyNames, [
      'hg38',
      'panTro6',
      'mm39',
      'galGal6',
    ])
  })

  it('fills up with accessions, then genomes with no config, only to three lanes', () => {
    const lanes = (...mates: string[]) =>
      star(mates.map(m => chain('hg38', m)))!.assemblyNames.slice(1)
    assert.deepEqual(lanes('eptFus1', 'GCF_1.1', 'mm39'), [
      'mm39',
      'GCF_1.1',
      'eptFus1',
    ])
    assert.deepEqual(
      lanes('eptFus1', 'GCF_1.1', 'mm39', 'galGal6', 'panTro6'),
      ['panTro6', 'mm39', 'galGal6'],
    )
    assert.deepEqual(lanes('caePb3', 'caeRem4', 'caeJap4'), [
      'caeJap4',
      'caePb3',
      'caeRem4',
    ])
  })

  it("groups the lanes by the anchor alignment's clades", () => {
    const multiz: Track = {
      trackId: 'hg38-multiz470way',
      name: 'Multiz',
      assemblyNames: ['hg38'],
      adapter: { type: 'BigMafAdapter' },
      metadata: {
        ucsc: {
          speciesDefaultOn: 'galGal6 HLfoo1 panTro6',
          speciesGroups: 'Primates Birds',
          sGroup_Primates: 'panTro5 panTro6',
          sGroup_Birds: 'galGal6',
        },
      },
    }
    const track = star(
      [
        ...['galGal6', 'mm39', 'panTro6', 'panTro5'].map(m => chain('hg38', m)),
        multiz,
      ],
      mate => (mate === 'mm39' ? 'Mouse (mm39)' : ''),
    )!
    assert.deepEqual(track.assemblyNames, [
      'hg38',
      'panTro6',
      'mm39',
      'galGal6',
    ])
    assert.deepEqual((track.adapter as { lanes: unknown[] }).lanes, [
      { name: 'panTro5', group: 'Primates' },
      { name: 'panTro6', group: 'Primates' },
      { name: 'galGal6', group: 'Birds' },
      { name: 'mm39', label: 'Mouse (mm39)' },
    ])
  })
  it("follows the familiar species with those UCSC's alignment shows, off a trackDb entry never converted", () => {
    const track = star(
      ['myoLuc2', 'vicPac2', 'mm39'].map(m => chain('hg38', m)),
      undefined,
      [
        { track: 'multiz20way', speciesDefaultOn: 'panTro6' },
        { track: 'multiz100way', speciesDefaultOn: 'vicPac2 mm39' },
        { track: 'knownGene', shortLabel: 'genes' },
      ],
    )!
    assert.deepEqual(track.assemblyNames, [
      'hg38',
      'mm39',
      'vicPac2',
      'myoLuc2',
    ])
  })
})

import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { buildChainTracks, parseTargetAssembly } from './buildChainTracks.ts'
import { buildHubConfig } from './buildConfig.ts'

const acc = 'GCF_000001405.40'
const hubFileText = `hub GCF_000001405.40
shortLabel human
longLabel human (GRCh38.p14 2022)
useOneFile on
email x@y.z

genome ${acc}
description human (GRCh38.p14 2022)
twoBitPath ${acc}.2bit
chromSizes ${acc}.chrom.sizes.txt
chromAliasBb ${acc}.chromAlias.bb
defaultPos NC_000001.11:1-1000

track assembly
longLabel Assembly
shortLabel Assembly
bigDataUrl bbi/${acc}.assembly.bb
type bigBed 6
group map
visibility hide
`
const trackDbUrl = `https://hgdownload.soe.ucsc.edu/hubs/GCF/000/001/405/${acc}/hub.txt`
const gffName = `${acc}_GRCh38.p14_genomic.gff.gz`

function build(extra: Partial<Parameters<typeof buildHubConfig>[0]> = {}) {
  return buildHubConfig({
    accession: acc,
    hubFileText,
    trackDbUrl,
    chainTracks: [],
    ...extra,
  })
}

describe('buildHubConfig', () => {
  it('keeps the key order the published configs have', () => {
    const config = build({
      gff: {
        fileName: gffName,
        geneticCodes: { 'NC_012920.1': 2 },
        circularRefNames: ['NC_012920.1'],
      },
    })
    assert.deepEqual(Object.keys(config), [
      'assemblies',
      'tracks',
      'defaultSession',
      'aggregateTextSearchAdapters',
      'plugins',
      'configuration',
    ])
    assert.deepEqual(Object.keys(config.assemblies![0] as object), [
      'name',
      'displayName',
      'sequence',
      'refNameAliases',
      'geneticCodes',
      'circularRefNames',
    ])
  })

  it('opens the NCBI GFF, else the best gene track of the hub, else none', () => {
    const sessionTracks = (extra: Parameters<typeof build>[0]) =>
      (
        build(extra).defaultSession as {
          views: { init: { tracks?: string[] } }[]
        }
      ).views[0]!.init.tracks
    const withRefSeq = `${hubFileText}
track ncbiRefSeq
longLabel RefSeq
shortLabel RefSeq
bigDataUrl bbi/${acc}.ncbiRefSeq.bb
type bigGenePred
group genes
visibility pack
`
    const gff = { fileName: gffName, geneticCodes: {}, circularRefNames: [] }
    assert.deepEqual(sessionTracks({ hubFileText: withRefSeq, gff }), [
      `${acc}-ncbiGff`,
    ])
    assert.deepEqual(sessionTracks({ hubFileText: withRefSeq }), [
      `${acc}-ncbiRefSeq`,
    ])
    assert.equal(sessionTracks({}), undefined)
  })

  it('adds the tracks of a file the hub includes', () => {
    const withInclude = `${hubFileText}\ninclude ${acc}.userTrackDb.txt\n`
    const includes = {
      [`${acc}.userTrackDb.txt`]: `track toga\nlongLabel TOGA\nshortLabel TOGA\nbigDataUrl bbi/toga.bb\ntype bigBed 6\ngroup genes\nvisibility hide\n`,
    }
    const ids = (c: ReturnType<typeof build>) => c.tracks!.map(t => t.trackId)
    assert.ok(!ids(build({ hubFileText: withInclude })).includes(`${acc}-toga`))
    assert.ok(
      ids(build({ hubFileText: withInclude, includes })).includes(
        `${acc}-toga`,
      ),
    )
  })

  it("links a track's trackDb url, naming the accession as the db", () => {
    const config = build({
      hubFileText: `${hubFileText}url https://example.org/$D/$$\nurlLabel Example:\n`,
    })
    const track = config.tracks!.find(t => t.trackId === `${acc}-assembly`)!
    const { feature } = track.formatDetails as { feature: string }
    assert.ok(feature.startsWith(`jexl:{'Example':`), feature)
    assert.ok(feature.includes(`'${acc}'`), feature)
  })

  it('adds the NCBI GFF track, enhanced, with a trix adapter for it', () => {
    const config = build({
      gff: { fileName: gffName, geneticCodes: {}, circularRefNames: [] },
    })
    const track = config.tracks!.find(t => t.trackId === `${acc}-ncbiGff`)!
    assert.equal(track.trackId, `${acc}-ncbiGff`)
    assert.deepEqual(track.adapter, {
      type: 'Gff3TabixAdapter',
      gffGzLocation: { uri: gffName, locationType: 'UriLocation' },
      index: {
        location: { uri: `${gffName}.csi`, locationType: 'UriLocation' },
        indexType: 'CSI',
      },
    })
    assert.ok(Array.isArray(track.displays))
    assert.ok(track.textSearching)
    assert.equal(
      (
        config.aggregateTextSearchAdapters as { ixFilePath: { uri: string } }[]
      )[0]!.ixFilePath.uri,
      `trix/${acc}.ix`,
    )
    assert.equal('geneticCodes' in (config.assemblies![0] as object), false)
    assert.equal('circularRefNames' in (config.assemblies![0] as object), false)
  })

  it("opens at the gene found for it, and at the hub's defaultPos without one", () => {
    const opensAt = (openingRegion?: string) => {
      const { defaultSession } = build({
        gff: {
          fileName: gffName,
          geneticCodes: {},
          circularRefNames: [],
          openingRegion,
        },
      })
      return /"loc":"([^"]+)"/.exec(JSON.stringify(defaultSession))?.[1]
    }
    assert.equal(opensAt(), 'NC_000001.11:1-1000')
    assert.equal(opensAt('NC_000001.11:5-9'), 'NC_000001.11:5-9')
  })

  it("stamps the GFF header's annotation on the track, and nothing without one", () => {
    const annotation = {
      annotationSource: 'NCBI RefSeq GCF_000001405.40-RS_2025_08',
      annotationDate: '2025-08-22',
    }
    const stamped = build({
      gff: {
        fileName: gffName,
        geneticCodes: {},
        circularRefNames: [],
        annotation,
      },
    }).tracks!.find(t => t.trackId === `${acc}-ncbiGff`)!
    assert.deepEqual(stamped.metadata, annotation)
    const bare = build({
      gff: { fileName: gffName, geneticCodes: {}, circularRefNames: [] },
    })
    assert.equal(
      'metadata' in bare.tracks!.find(t => t.trackId === `${acc}-ncbiGff`)!,
      false,
    )
  })

  it('leaves out the GFF track, trix adapter and codes when there is no GFF', () => {
    const config = build()
    assert.equal(
      config.tracks!.some(t => t.trackId.endsWith('-ncbiGff')),
      false,
    )
    assert.equal('aggregateTextSearchAdapters' in config, false)
  })

  it('gives a GCA xenoRefGene symbol index the entry a GFF index gets', () => {
    const gca = 'GCA_036365475.1'
    const gcaHub = `${hubFileText.replaceAll(acc, gca)}
track xenoRefGene
shortLabel RefSeq mRNAs
longLabel RefSeq mRNAs mapped to this assembly
type bigGenePred
bigDataUrl bbi/${gca}_fAmiCal2.hap2.xenoRefGene.bb
`
    const gcaBuild = (xenoSymbolIndex: boolean, hub = gcaHub) =>
      buildHubConfig({
        accession: gca,
        hubFileText: hub,
        trackDbUrl: trackDbUrl.replaceAll(acc, gca),
        chainTracks: [],
        xenoSymbolIndex,
      })
    const withGff = build({
      gff: { fileName: gffName, geneticCodes: {}, circularRefNames: [] },
    })
    const config = gcaBuild(true)
    assert.deepEqual(
      config.aggregateTextSearchAdapters,
      JSON.parse(
        JSON.stringify(withGff.aggregateTextSearchAdapters).replaceAll(
          acc,
          gca,
        ),
      ),
    )
    assert.deepEqual(Object.keys(config), Object.keys(withGff))
    assert.equal('aggregateTextSearchAdapters' in gcaBuild(false), false)
    assert.equal(
      'aggregateTextSearchAdapters' in
        gcaBuild(true, hubFileText.replaceAll(acc, gca)),
      false,
    )
  })

  it('puts extension tracks first, prefixed, and lets them win on trackId', () => {
    const config = build({
      extension: {
        tracks: [
          { trackId: 'assembly', name: 'override' },
          { trackId: 'extra', name: 'extra' },
        ],
      },
    })
    assert.deepEqual(
      config.tracks!.map(t => t.trackId),
      [`${acc}-assembly`, `${acc}-extra`],
    )
    assert.equal(config.tracks![0]!.name, 'override')
  })

  it('appends chain tracks that are not already present', () => {
    const chain = buildChainTracks({
      sourceAccession: acc,
      sourceAsmId: `${acc}_asm`,
      sourceCommonName: 'human',
      pifFiles: [`${acc}ToGCF_000001635.27.pif.gz`, `${acc}.mm39.pif.gz`],
      targetCommonName: (t, isGenArk) => (isGenArk ? `genark ${t}` : ''),
    })
    const config = build({ chainTracks: [...chain, ...chain] })
    assert.deepEqual(
      config.tracks!.slice(-2).map(t => t.name),
      [
        `${acc} (human) to genark GCF_000001635.27 liftOver`,
        `${acc} to mm39 liftOver`,
      ],
    )
  })
})

describe('buildChainTracks', () => {
  it('makes no track to a mate the Hubs plugin cannot look up', () => {
    const tracks = buildChainTracks({
      sourceAccession: 'GCF_000001735.4',
      sourceAsmId: 'GCF_000001735.4_TAIR10.1',
      sourceCommonName: 'thale cress',
      pifFiles: [
        'GCF_000001735.4_TAIR10.1.Col-CEN_v1.2.pif.gz',
        'GCF_000001735.4_TAIR10.1ToGCF_000001735.3_TAIR10.pif.gz',
      ],
      targetCommonName: () => '',
    })
    assert.deepEqual(
      tracks.map(t => t.assemblyNames[1]),
      ['GCF_000001735.3'],
    )
  })
})

describe('parseTargetAssembly', () => {
  const tair = {
    accession: 'GCF_000001735.4',
    asmId: 'GCF_000001735.4_TAIR10.1',
  }

  it('reads both pif naming schemes', () => {
    const target = (name: string) => parseTargetAssembly(name, tair)
    assert.equal(target('GCF_000001735.4ToHg38'), 'hg38')
    assert.equal(target('GCF_000001735.4.mm39'), 'mm39')
    assert.equal(
      target('GCF_000001735.4_TAIR10.1ToGCF_000001735.3_TAIR10'),
      'GCF_000001735.3',
    )
    assert.equal(target('nonsense'), undefined)
  })

  // The two files UCSC's TAIR10 hub names with dots on both sides. Split at the
  // first one, they gave mates `4_TAIR10.1.Col-CEN_v1.2` and
  // `2.GCF_000001735.4_TAIR10.1`.
  it('finds the target after a source name that has dots in it', () => {
    assert.equal(
      parseTargetAssembly('GCF_000001735.4_TAIR10.1.Col-CEN_v1.2', tair),
      'Col-CEN_v1.2',
    )
  })

  it('gives no target for a chain that starts from another assembly', () => {
    assert.equal(
      parseTargetAssembly('Col-CEN_v1.2.GCF_000001735.4_TAIR10.1', tair),
      undefined,
    )
  })
})

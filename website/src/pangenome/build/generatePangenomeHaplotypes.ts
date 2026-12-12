// Write the haplotype half of `pangenome-config/hprc-grch38.json`: an assembly
// for every HPRC release 2 haplotype, a gene track for each one CAT annotates
// and for HG002's two from JHU's Liftoff, and the `chrom.sizes` each assembly
// reads.
//
// Why assemblies at all: a lane draws under its PanSN name without one, but it
// reads its gene models from a track declared for its assembly alone, so a
// haplotype with no assembly reads "no annotation". There is no sequence to
// serve here — the lane draws alignments, not bases — so each assembly is a
// `ChromSizesAdapter`.
//
// The lengths come from the `.fai` HPRC publishes beside each release 2
// assembly, with the PanSN prefix stripped, since the graph and the CAT
// annotation both name contigs bare (`CM094060.1`). The graph's walks fall
// short of a contig's length by whatever telomere minigraph-cactus clipped.
//
// Which haplotypes: all of them, so any haplotype a view picks has an
// assembly and genes. Measured with 465
// assemblies, the config costs ~0.1 s at boot and nothing per launch beyond the
// lanes it opens, because jbrowse-web loads an assembly only when something
// reads it.
//
// The gene files are built and published by
// `pangenome-config/buildHprcGenes.sh` on the build box, from the tracks this
// writes; run it before upload.sh publishes the config.
//
// Not wired into the build: it needs the network. Its output is committed.
//   node src/pangenome/build/generatePangenomeHaplotypes.ts
import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'

import { formatJson, myfetchtextWithRetry } from 'hubtools'
import {
  checked,
  isArrayOf,
  isOptional,
  isRecordOf,
  isShape,
  isString,
  isStringArray,
} from 'hubtools/guards'

import { HPRC_GRAPH_BROWSER } from '../pangenomeDataset.ts'
import {
  ASSEMBLY_INDEX,
  CAT_INDEX,
  LIFTOFF_HAPLOTYPES,
  httpsOf,
  indexByHaplotype,
} from './pangenomeHprcIndex.ts'

import type { Guard } from 'hubtools/guards'

const here = path.dirname(fileURLToPath(import.meta.url))
const CONFIG = path.join(here, '../../../pangenome-config/hprc-grch38.json')
const SIDECARS = path.join(here, '../../../pangenome-config/hprc-grch38')

interface Track {
  trackId: string
  assemblyNames: string[]
  adapter: {
    assemblyNameToPanSN?: Record<string, string>
    [key: string]: unknown
  }
  displays?: { type: string; laneGeneTracks?: string[] }[]
}

interface Config {
  assemblies: { name: string }[]
  tracks: Track[]
}

const isConfig: Guard<Config> = isShape({
  assemblies: isArrayOf(isShape({ name: isString })),
  tracks: isArrayOf(
    isShape({
      trackId: isString,
      assemblyNames: isStringArray,
      adapter: isShape({
        assemblyNameToPanSN: isOptional(isRecordOf(isString)),
      }),
      displays: isOptional(
        isArrayOf(
          isShape({
            type: isString,
            laneGeneTracks: isOptional(isStringArray),
          }),
        ),
      ),
    }),
  ),
})

const config = checked(
  JSON.parse(fs.readFileSync(CONFIG, 'utf8')),
  isConfig,
  CONFIG,
)
const laneTrack = config.tracks.find(
  t => t.trackId === HPRC_GRAPH_BROWSER.haplotypeLanesTrackId,
)
const laneMap = laneTrack?.adapter.assemblyNameToPanSN
const anchor = config.assemblies[0]!.name
if (!laneTrack || !laneMap?.[anchor]) {
  throw new Error(
    `hprc-grch38.json has no lane track mapping ${anchor}, which must stay the first assembly`,
  )
}

const assemblyIndex = await indexByHaplotype(ASSEMBLY_INDEX)
const catIndex = await indexByHaplotype(CAT_INDEX)

// `#0` rows are the references the graph is built on, not haplotypes.
const haplotypes = [...assemblyIndex.keys()]
  .filter(h => !h.endsWith('#0'))
  .toSorted()
const bare = haplotypes.filter(
  h => !catIndex.has(h) && !LIFTOFF_HAPLOTYPES.has(h),
)

fs.mkdirSync(SIDECARS, { recursive: true })
const written: {
  haplotype: string
  assembly: string
  sample: string
  hap: string
}[] = []
for (const haplotype of haplotypes) {
  const fai = assemblyIndex.get(haplotype)?.assembly_fai
  if (!fai) {
    throw new Error(`${haplotype} has no assembly .fai in ${ASSEMBLY_INDEX}`)
  }
  const prefix = `${haplotype}#`
  const rows = (await myfetchtextWithRetry(httpsOf(fai)))
    .trim()
    .split('\n')
    .map(line => {
      const [contig, length] = line.split('\t')
      if (!contig?.startsWith(prefix)) {
        throw new Error(`${fai} names ${contig}, not a ${prefix} contig`)
      }
      return `${contig.slice(prefix.length)}\t${length}`
    })
  const [sample, hap] = haplotype.split('#')
  if (!sample || !hap) {
    throw new Error(`${haplotype} is not a sample#haplotype name`)
  }
  const assembly = `${sample}.${hap}`
  fs.writeFileSync(
    path.join(SIDECARS, `${assembly}.chrom.sizes`),
    `${rows.join('\n')}\n`,
  )
  written.push({ haplotype, assembly, sample, hap })
  console.log(`  ${assembly}: ${rows.length} contigs`)
}

const catTrackId = (assembly: string) => `${assembly}_cat_genes`
const liftoffTrackId = (assembly: string) => `${assembly}_liftoff_genes`
const laneGeneTracks = HPRC_GRAPH_BROWSER.laneGenes?.trackIds ?? []
const [referenceGenesTrackId] = laneGeneTracks
if (!referenceGenesTrackId) {
  throw new Error('HPRC_GRAPH_BROWSER names no laneGenes track')
}
const codingOnly = {
  filter: [{ field: "jexl:get(feature,'type')=='mRNA'", equal: true }],
}
const generatedTracks = new Set([
  referenceGenesTrackId,
  ...config.assemblies
    .slice(1)
    .flatMap(a => [catTrackId(a.name), liftoffTrackId(a.name)]),
])
const otherTracks = config.tracks.filter(t => !generatedTracks.has(t.trackId))
const geneTrackIndex = otherTracks.findIndex(
  t => t.trackId === HPRC_GRAPH_BROWSER.geneTrackId,
)
if (geneTrackIndex === -1) {
  throw new Error(`${CONFIG} has no ${HPRC_GRAPH_BROWSER.geneTrackId} track`)
}
const geneTrackAt = geneTrackIndex + 1

const lanesDisplay = laneTrack.displays?.find(
  d => d.type === 'MultiWaySyntenyDisplay',
)
if (!lanesDisplay) {
  throw new Error(`${CONFIG}'s lane track has no MultiWaySyntenyDisplay`)
}
lanesDisplay.laneGeneTracks = laneGeneTracks

laneTrack.adapter.assemblyNameToPanSN = {
  [anchor]: laneMap[anchor],
  ...Object.fromEntries(written.map(a => [a.assembly, a.haplotype])),
}

const out = {
  ...config,
  assemblies: [
    config.assemblies[0],
    ...written.map(({ haplotype, assembly, sample, hap }) => ({
      name: assembly,
      aliases: [haplotype],
      displayName: `${sample} haplotype ${hap} (HPRC release 2)`,
      sequence: {
        type: 'ReferenceSequenceTrack',
        trackId: `${assembly}-ReferenceSequenceTrack`,
        adapter: {
          type: 'ChromSizesAdapter',
          chromSizesLocation: { uri: `${assembly}.chrom.sizes` },
        },
      },
    })),
  ],
  tracks: [
    ...otherTracks.slice(0, geneTrackAt),
    {
      type: 'FeatureTrack',
      trackId: referenceGenesTrackId,
      name: 'GENCODE v48 genes, Ensembl canonical transcript (GRCh38, as the CAT haplotype tracks)',
      assemblyNames: [anchor],
      adapter: {
        type: 'BedTabixAdapter',
        uri: 'genes/GRCh38.genes.bed.gz',
        csi: true,
      },
      displayDefaults: codingOnly,
    },
    ...written
      .filter(
        a => catIndex.has(a.haplotype) || LIFTOFF_HAPLOTYPES.has(a.haplotype),
      )
      .map(({ haplotype, assembly, sample, hap }) => ({
        type: 'FeatureTrack',
        ...(catIndex.has(haplotype)
          ? {
              trackId: catTrackId(assembly),
              name: `CAT genes (${sample} haplotype ${hap}, HPRC release 2)`,
            }
          : {
              trackId: liftoffTrackId(assembly),
              name: `RefSeq genes via JHU Liftoff v0.6 (${sample} haplotype ${hap}, Q100 v1.1)`,
            }),
        assemblyNames: [assembly],
        adapter: {
          type: 'BedTabixAdapter',
          uri: `genes/${assembly}.genes.bed.gz`,
          csi: true,
        },
        displayDefaults: codingOnly,
      })),
    ...otherTracks.slice(geneTrackAt),
  ],
}
fs.writeFileSync(CONFIG, formatJson(out))

console.log(
  `Wrote ${written.length} haplotype assemblies to ${CONFIG}` +
    (bare.length ? `; no gene annotation for ${bare.join(', ')}` : ''),
)

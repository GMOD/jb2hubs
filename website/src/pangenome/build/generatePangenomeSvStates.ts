// Pack `bcftools query` rows of a callset into sidecar rows, for
// `pangenome-config/buildBovineSvStates.sh` and `svStates.sh` to filter, sort
// and index. The state rules are `src/pangenome/pangenomeSvStates.ts`.
//
// stdin, one record per line, as the build scripts ask bcftools for it:
//   CHROM POS ID LV PS INV REF ALT [GT per sample]
// where INV is vcfwave's flag, or with --traversals the record's AT field.
// With --symbolic, INV is each allele's walk, REF the record's ALEN, every
// allele's length, ALT its END
// and POS the base before the change, as minigraph's merge2vcf writes its
// symbolic alleles. The first allele is the one the reference's own assembly
// was called with, which is not always the reference's path: mm39's takes a
// route of another length at 364 bubbles, so the site's length is END less POS.
// With --own, a file of what each haplotype's own sequence shows of its calls
// (chrom, start and id, then generatePangenomeOwnLengths' answer for each
// haplotype of <samples.txt>), each call is stated as shown.
// stdout, keeping LV and PS for the script's top-level filter:
//   chrom start end id lv ps states genotypes
//
//   bcftools query ... | node src/pangenome/build/generatePangenomeSvStates.ts [--haploid]
//     [--traversals] [--symbolic] [--own <own.tsv>] <samples.txt>
import fs from 'fs'
import readline from 'readline'
import { parseArgs } from 'util'

import {
  backwardWalks,
  comparedColumns,
  invertedAlleles,
  ownKey,
  packRecord,
  parseShown,
} from './pangenomeSvStatesWriter.ts'

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    haploid: { type: 'boolean', default: false },
    traversals: { type: 'boolean', default: false },
    symbolic: { type: 'boolean', default: false },
    own: { type: 'string' },
  },
})
const [samplesFile] = positionals
if (!samplesFile) {
  throw new Error(
    'usage: node src/pangenome/build/generatePangenomeSvStates.ts [--haploid] [--traversals] [--symbolic] [--own <own.tsv>] <samples.txt>',
  )
}
const kept = comparedColumns(
  fs.readFileSync(samplesFile, 'utf8').trim().split('\n'),
)
const ploidy = values.haploid ? 1 : 2
const own =
  values.own === undefined
    ? undefined
    : new Map(
        fs
          .readFileSync(values.own, 'utf8')
          .trimEnd()
          .split('\n')
          .map(line => {
            const [chrom, , id, ...shown] = line.split('\t')
            return [ownKey(chrom!, id!), shown] as const
          }),
      )

for await (const line of readline.createInterface({
  input: process.stdin,
  crlfDelay: Infinity,
})) {
  const f = line.split('\t')
  const [chrom, pos, id, lv, ps, inv, ref, alt] = f
  const calls = f.slice(8)
  const alleleLengths = values.symbolic
    ? ref!.split(',').map(Number)
    : [ref!.length, ...alt!.split(',').map(a => a.length)]
  const start = values.symbolic ? Number(pos) : Number(pos) - 1
  const refLength = values.symbolic ? Number(alt) - start : ref!.length
  const shown = own?.get(ownKey(chrom!, id!))
  if (own && shown?.length !== kept.length * ploidy) {
    throw new Error(
      `${values.own} has ${shown?.length ?? 'no'} answers for ${chrom} ${id}, of ${kept.length * ploidy} haplotypes`,
    )
  }
  const { states, genotypes } = packRecord({
    refLength,
    alleleLengths,
    calls: kept.map(i => calls[i]!),
    ploidy,
    shown: shown && parseShown(shown),
    // a flag prints as 1 when set and . when not
    inverted: values.symbolic
      ? backwardWalks(inv!)
      : values.traversals
        ? invertedAlleles(inv!)
        : inv !== '.' && inv !== '0' && inv !== '',
  })
  process.stdout.write(
    `${chrom}\t${start}\t${start + refLength}\t${id}\t${lv === '.' ? 0 : lv}\t${ps}\t${states}\t${genotypes}\n`,
  )
}

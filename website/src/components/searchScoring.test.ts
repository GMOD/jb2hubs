import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import {
  entryHref,
  hostedGenome,
  scoreEntry,
  scoreTerm,
  searchGenomes,
  singulars,
} from './searchScoring.ts'

import type { IndexEntry } from '../lib/searchIndex.ts'

interface EntryOverrides {
  accession?: string
  commonName?: string
  scientificName?: string
  assemblyName?: string
  assemblyStatus?: string
  source?: string
  taxonId?: number
  ncbiStatus?: number
  year?: number
  rank?: number
  altAccession?: string
  aliases?: string[]
  otherAccessions?: string
  everydayNames?: string[]
  ucscDb?: string
}

function entry(o: EntryOverrides = {}) {
  const e: IndexEntry = [
    o.accession ?? '',
    o.commonName ?? '',
    o.scientificName ?? '',
    o.assemblyName ?? '',
    o.assemblyStatus ?? '',
    o.source ?? 'genark',
    o.taxonId ?? 0,
    o.ncbiStatus ?? 0,
    o.year ?? 0,
    o.rank ?? 0,
    o.altAccession ?? '',
    o.aliases ?? [],
    o.otherAccessions ?? '',
    o.everydayNames ?? [],
    o.ucscDb,
  ]
  return e
}

describe('scoreTerm', () => {
  it('ranks prefix > word-boundary > substring > miss', () => {
    assert.equal(scoreTerm('hum', 'human'), 3)
    assert.equal(scoreTerm('sap', 'homo sapiens'), 2)
    assert.equal(scoreTerm('apien', 'homo sapiens'), 1)
    assert.equal(scoreTerm('xyz', 'homo sapiens'), 0)
  })
})

describe('scoreEntry', () => {
  it('returns -1 when not every term matches somewhere', () => {
    const e = entry({ commonName: 'human', scientificName: 'homo sapiens' })
    assert.equal(scoreEntry(e, ['human', 'zebrafish']), -1)
  })

  it('ranks a tighter common-name match above a longer one', () => {
    const human = entry({
      accession: 'GCF_1',
      commonName: 'human',
      scientificName: 'homo sapiens',
    })
    const hpv = entry({
      accession: 'GCF_2',
      commonName: 'human papillomavirus type 85',
      scientificName: 'alphapapillomavirus',
    })
    assert.ok(scoreEntry(human, ['human']) > scoreEntry(hpv, ['human']))
  })

  it('weights common name above assembly name', () => {
    const inName = entry({ commonName: 'foo' })
    const inAssembly = entry({ assemblyName: 'foo' })
    assert.ok(scoreEntry(inName, ['foo']) > scoreEntry(inAssembly, ['foo']))
  })

  it('applies reference-genome and ucsc tiebreakers', () => {
    const plain = entry({ commonName: 'human' })
    const reference = entry({ commonName: 'human', ncbiStatus: 1 })
    const ucsc = entry({ commonName: 'human', source: 'ucsc' })
    assert.ok(scoreEntry(reference, ['human']) > scoreEntry(plain, ['human']))
    assert.ok(scoreEntry(ucsc, ['human']) > scoreEntry(plain, ['human']))
  })

  it('ranks a newer assembly above a retired one for the same species', () => {
    const mm39 = entry({ commonName: 'Mouse', source: 'ucsc', year: 2020 })
    const mm7 = entry({ commonName: 'Mouse', source: 'ucsc', year: 2005 })
    assert.ok(scoreEntry(mm39, ['mouse']) > scoreEntry(mm7, ['mouse']))
  })

  it('ranks a curated assembly above a newer uncurated one', () => {
    // hg38 (2013, a UCSC browser) must beat an HPRC haplotype (2024, neither a
    // UCSC db nor an NCBI reference) for the query "human".
    const hg38 = entry({ commonName: 'Human', source: 'ucsc', year: 2013 })
    const haplotype = entry({
      commonName: 'human (HG00097 hap1 2024)',
      year: 2024,
    })
    assert.ok(scoreEntry(hg38, ['human']) > scoreEntry(haplotype, ['human']))
  })

  it('ranks a UCSC db above the GenArk reference of the same genome', () => {
    // The real rows, verbatim from searchIndex.json. "human" matches both
    // common names identically, so this is decided entirely on the tiebreakers
    // — and while UCSC and NCBI-reference were one flat band the newer GenArk
    // accession won on recency, putting the sparser browser first.
    const genark = entry({
      accession: 'GCF_000001405.40',
      commonName: 'human (GRCh38.p14 2022)',
      scientificName: 'Homo sapiens',
      assemblyName: 'GRCh38.p14',
      assemblyStatus: 'Chromosome',
      source: 'uncategorized',
      ncbiStatus: 1,
      year: 2022,
    })
    const hg38 = entry({
      accession: 'hg38',
      commonName: 'Human',
      scientificName: 'Homo sapiens',
      assemblyName: 'GRCh38',
      source: 'ucsc',
      year: 2013,
      rank: 2,
      altAccession: 'GCA_000001405.15',
    })
    assert.ok(scoreEntry(hg38, ['human']) > scoreEntry(genark, ['human']))
  })

  // The real rows, verbatim from searchIndex.json.
  const grch38p14 = entry({
    accession: 'GCF_000001405.40',
    commonName: 'human (GRCh38.p14 2022)',
    scientificName: 'Homo sapiens',
    assemblyName: 'GRCh38.p14',
    assemblyStatus: 'Chromosome',
    source: 'uncategorized',
    ncbiStatus: 1,
    year: 2022,
  })
  const hg38 = entry({
    accession: 'hg38',
    commonName: 'Human',
    scientificName: 'Homo sapiens',
    assemblyName: 'GRCh38',
    source: 'ucsc',
    year: 2013,
    rank: 2,
    altAccession: 'GCA_000001405.15',
  })

  it('scores the parenthetical of a GenArk common name as its assembly', () => {
    assert.ok(scoreEntry(hg38, ['grch38']) > scoreEntry(grch38p14, ['grch38']))
    const hs1 = entry({
      accession: 'hs1',
      commonName: 'Human',
      scientificName: 'Homo sapiens',
      assemblyName: 'T2T CHM13v2.0',
      source: 'ucsc',
      year: 2022,
      rank: 1,
      altAccession: 'GCA_009914755.4',
    })
    const goose = entry({
      accession: 'GCA_040182565.1',
      commonName: 'Swan (goose T2T HZ-2024a 2024)',
      scientificName: 'Anser cygnoides',
      assemblyName: 'Taihu_goose_T2T_genome',
      assemblyStatus: 'Chromosome',
      source: 'birds',
      ncbiStatus: 1,
      year: 2024,
    })
    assert.ok(scoreEntry(hs1, ['t2t']) > scoreEntry(goose, ['t2t']))
    // Still found by it, and by the year it carries.
    assert.ok(scoreEntry(goose, ['goose']) >= 0)
    assert.ok(scoreEntry(grch38p14, ['2022']) >= 0)
  })

  it('matches a borrowed name as a common name, without it being shown', () => {
    const dm6Fields = {
      accession: 'dm6',
      commonName: 'D. melanogaster',
      scientificName: 'Drosophila melanogaster',
      source: 'ucsc',
      year: 2014,
    }
    const dm6 = entry({ ...dm6Fields, aliases: ['fly D.melanogaster'] })
    const genark = entry({
      accession: 'GCF_000001215.4',
      commonName: 'fly D.melanogaster (Release 6 plus ISO1 MT 2014)',
      scientificName: 'Drosophila melanogaster',
      ncbiStatus: 1,
      year: 2014,
    })
    assert.equal(scoreEntry(entry(dm6Fields), ['fly']), -1)
    assert.ok(scoreEntry(dm6, ['fly']) > scoreEntry(genark, ['fly']))
    const ce11 = entry({
      commonName: 'C. elegans',
      source: 'ucsc',
      aliases: ['nematode C.elegans', 'roundworm'],
    })
    assert.ok(scoreEntry(ce11, ['worm']) >= 0)
  })

  it('breaks a same-year tie on UCSC preference order', () => {
    const first = entry({ commonName: 'Human', source: 'ucsc', rank: 1 })
    const second = entry({ commonName: 'Human', source: 'ucsc', rank: 2 })
    assert.ok(scoreEntry(first, ['human']) > scoreEntry(second, ['human']))
  })

  it('finds a ucsc db by either accession prefix', () => {
    // hg38's sourceName records the GenBank accession, but users paste the
    // RefSeq one at least as often.
    const ucscHg38 = entry({
      accession: 'hg38',
      commonName: 'Human',
      source: 'ucsc',
      altAccession: 'GCA_000001405.15',
    })
    assert.ok(scoreEntry(ucscHg38, ['gca_000001405']) >= 0)
    assert.ok(scoreEntry(ucscHg38, ['gcf_000001405']) >= 0)
    assert.ok(scoreEntry(ucscHg38, ['000001405']) >= 0)
    assert.equal(scoreEntry(ucscHg38, ['gcf_999999999']), -1)
  })

  it('treats a bare accession prefix as no term at all', () => {
    const human = entry({ accession: 'GCF_000001405.40', commonName: 'human' })
    assert.equal(scoreEntry(human, ['gcf_']), -1)
    assert.equal(scoreEntry(entry({ commonName: 'zebrafish' }), ['gca_']), -1)
    assert.equal(
      scoreEntry(human, ['gcf_', 'human']),
      scoreEntry(human, ['human']),
    )
  })

  it('ranks the assembly whose accession equals the query above one it prefixes', () => {
    const hg19 = entry({
      accession: 'hg19',
      commonName: 'Human',
      source: 'ucsc',
      year: 2009,
      altAccession: 'GCA_000001405.1',
    })
    const ucscHg38 = entry({
      accession: 'hg38',
      commonName: 'Human',
      source: 'ucsc',
      year: 2013,
      altAccession: 'GCA_000001405.15',
    })
    assert.ok(
      scoreEntry(hg19, ['gca_000001405.1']) >
        scoreEntry(ucscHg38, ['gca_000001405.1']),
    )
    assert.ok(
      scoreEntry(ucscHg38, ['gca_000001405.15']) >
        scoreEntry(hg19, ['gca_000001405.15']),
    )
  })
})

// Rows as the index held them on 2026-12-24
describe('searchGenomes', () => {
  const row = (
    accession: string,
    commonName: string,
    scientificName: string,
    o: EntryOverrides = {},
  ) => entry({ accession, commonName, scientificName, year: 2020, ...o })
  const ucsc = { source: 'ucsc' }
  const hg38 = row('hg38', 'Human', 'Homo sapiens', {
    ...ucsc,
    year: 2013,
    assemblyName: 'GRCh38',
    altAccession: 'GCA_000001405.15',
    otherAccessions: 'GCF_000001405.40 GCA_000001405.29',
  })
  const hg19 = row('hg19', 'Human', 'Homo sapiens', {
    ...ucsc,
    year: 2009,
    assemblyName: 'GRCh37',
    altAccession: 'GCA_000001405.1',
    otherAccessions: 'GCF_000001405.25',
  })
  const hs1 = row('hs1', 'Human', 'Homo sapiens', {
    ...ucsc,
    year: 2022,
    assemblyName: 'T2T CHM13v2.0',
    altAccession: 'GCA_009914755.4',
    otherAccessions: 'GCF_009914755.1',
  })
  const mm39 = row('mm39', 'Mouse', 'Mus musculus', {
    ...ucsc,
    everydayNames: ['mouse', 'house mouse'],
  })
  const dm6 = row('dm6', 'D. melanogaster', 'Drosophila melanogaster', {
    ...ucsc,
    aliases: ['fly D.melanogaster'],
    everydayNames: ['fly'],
  })
  const xenLae2 = row('xenLae2', 'African clawed frog', 'Xenopus laevis', ucsc)
  const anoGam3 = row('anoGam3', 'A. gambiae', 'Anopheles gambiae', {
    ...ucsc,
    aliases: ['African malaria mosquito'],
    everydayNames: ['mosquito'],
  })
  const rice = row('GCF_034140825.1', 'Japanese rice', 'Oryza sativa', {
    everydayNames: ['rice'],
  })
  const index = [
    row('GCA_040436485.1', 'rice moth (NJ 2024)', 'Corcyra cephalonica'),
    row('GCF_026914185.1', 'wheat leaf rust', 'Puccinia triticina'),
    row('GCF_018294505.1', 'bread wheat', 'Triticum aestivum'),
    row('GCF_000006645.1', 'Pneumonia virus of mice', 'Murine virus', {
      source: 'viral',
    }),
    row('GCF_000861345.1', 'Potato virus P', 'Potato virus P', {
      source: 'viral',
    }),
    row('GCF_000226075.1', 'potato S.tuberosum', 'Solanum tuberosum'),
    row('GCF_000005845.2', 'E. coli (K-12 MG1655)', 'Escherichia coli', {
      otherAccessions: '=',
    }),
    row('GCF_900000001.1', 'ebola (H.sapiens-wt 2014)', 'Zaire ebolavirus', {
      source: 'viral',
    }),
    row('GCF_001194135.2', 'octopus', 'Octopus bimaculoides'),
    row('GCF_000000009.1', 'phage HS1', 'phage HS1'),
    rice,
    hg38,
    hg19,
    hs1,
    mm39,
    dm6,
    xenLae2,
    anoGam3,
  ]
  const find = (query: string) =>
    searchGenomes(index, query.toLowerCase().split(' '))
  const first = (query: string) => find(query).entries[0]?.[0]

  it('puts the organism above the pest, virus or namesake that starts with its name', () => {
    assert.equal(first('rice'), rice[0])
    assert.equal(first('wheat'), 'GCF_018294505.1')
    assert.equal(first('potato'), 'GCF_000226075.1')
    assert.equal(first('hs1'), 'hs1')
    assert.equal(first('fly'), 'dm6')
  })

  it('reads a plural and leaves out a filler word', () => {
    assert.equal(first('mice'), 'mm39')
    assert.equal(first('humans'), first('human'))
    assert.equal(first('human genome'), first('human'))
    assert.equal(first('mouse reference genome'), 'mm39')
    assert.equal(first('octopuses'), 'GCF_001194135.2')
    assert.ok(singulars('flies').includes('fly'))
    assert.ok(singulars('magpies').includes('magpie'))
    assert.ok(singulars('finches').includes('finch'))
    assert.deepEqual(['virus', 'grass', 'mus', 'mm39s'].flatMap(singulars), [])
  })

  it('reads a separator written another way, or not at all', () => {
    assert.equal(first('T2T-CHM13'), 'hs1')
    assert.equal(first('T2T_CHM13'), 'hs1')
    assert.equal(first('ecoli'), 'GCF_000005845.2')
    assert.equal(first('hg 38'), 'hg38')
    // a human genome, not a virus sampled from one
    assert.equal(find('hsapiens').entries[0]?.[2], 'Homo sapiens')
    assert.equal(find('hsapiens').entries.length, 3)
  })

  it('still ranks a row by its first borrowed name', () => {
    assert.equal(first('african'), 'xenLae2')
    assert.equal(first('potato virus'), 'GCF_000861345.1')
  })

  it('looks a versioned accession up, and says when it lists other versions', () => {
    assert.equal(first('GCF_009914755.1'), 'hs1')
    assert.equal(find('GCF_009914755.1').otherVersionsOf, undefined)
    // the same number and version, two genomes
    assert.equal(first('GCF_000001405.25'), 'hg19')
    assert.equal(find('GCF_000001405.25').otherVersionsOf, undefined)
    assert.equal(first('GCA_000001405.25'), 'hg38')
    assert.equal(first('GCF_000001405.39'), 'hg38')
    assert.equal(find('GCF_000001405.39').otherVersionsOf, 'GCF_000001405.39')
    assert.deepEqual(find('GCF_123456789.1'), { entries: [] })
  })

  it('takes the GenBank or RefSeq pair of a row for the row', () => {
    assert.deepEqual(find('GCA_000005845.2'), {
      entries: [index.find(e => e[0] === 'GCF_000005845.2')],
    })
  })

  it('looks a taxon id up, ahead of rows that only hold its digits', () => {
    const human = { taxonId: 9606 }
    const taxa = [
      row('GCF_960610765.1', 'mite symbiont (44043 2023)', 'Nesciobacter', {
        taxonId: 2601574,
      }),
      row('GCA_000000001.1', 'human (HG00097)', 'Homo sapiens', human),
      row('hg38', 'Human', 'Homo sapiens', { ...ucsc, ...human }),
    ]
    const ids = (query: string) =>
      searchGenomes(taxa, query.toLowerCase().split(' ')).entries.map(e => e[0])
    assert.deepEqual(ids('9606'), [
      'hg38',
      'GCA_000000001.1',
      'GCF_960610765.1',
    ])
    for (const query of [
      'txid9606',
      'taxid 9606',
      'taxid:9606',
      'taxon 9606',
      'NCBI:txid9606',
    ]) {
      assert.deepEqual(ids(query), ['hg38', 'GCA_000000001.1'], query)
    }
    assert.deepEqual(ids('txid1'), [])
    // no taxon has the number, so it is text
    assert.deepEqual(ids('44043'), ['GCF_960610765.1'])
    assert.deepEqual(
      searchGenomes(taxa, ['9606'], e => e[0] !== 'hg38').entries[0]?.[0],
      'GCA_000000001.1',
    )
  })

  it('keeps a half-typed accession on the row it is becoming', () => {
    assert.equal(first('GCF_000001405.4'), 'hg38')
  })

  it('does not call an accession missing when a filter hides it', () => {
    assert.deepEqual(
      searchGenomes(index, ['gcf_000001405.40'], e => e[0] !== 'hg38'),
      { entries: [] },
    )
  })
})

describe('hostedGenome', () => {
  it('opens the UCSC db an accession is, as its page does', () => {
    assert.equal(
      hostedGenome(entry({ accession: 'hg38', source: 'ucsc' })).ucscDb,
      'hg38',
    )
    assert.equal(
      hostedGenome(entry({ accession: 'GCF_000001405.40', ucscDb: 'hg38' }))
        .ucscDb,
      'hg38',
    )
    assert.equal(
      hostedGenome(entry({ accession: 'GCF_016699485.2' })).ucscDb,
      undefined,
    )
  })
})

describe('entryHref', () => {
  it('routes ucsc entries to /ucsc and others to /accession', () => {
    assert.equal(
      entryHref(entry({ accession: 'hg38', source: 'ucsc' })),
      '/ucsc/hg38/',
    )
    assert.equal(
      entryHref(entry({ accession: 'GCF_1', source: 'genark' })),
      '/accession/GCF_1/',
    )
  })
})

describe('a whole scientific name', () => {
  const leopard = entry({
    accession: 'GCF_1',
    commonName: 'leopard',
    scientificName: 'Panthera pardus',
    taxonId: 9691,
    ncbiStatus: 1,
  })
  const lion = entry({
    accession: 'GCF_2',
    commonName: 'African lion',
    scientificName: 'Panthera leo',
    taxonId: 9689,
  })

  it('goes before a row that matches its words apart', () => {
    assert.deepEqual(searchGenomes([leopard, lion], ['panthera', 'leo']), {
      entries: [lion, leopard],
    })
  })

  it('takes in a UCSC db of the taxon under an older name', () => {
    const ucsc = entry({
      accession: 'ponAbe3',
      scientificName: 'Pongo pygmaeus abelii',
      source: 'ucsc',
      taxonId: 9601,
    })
    const genark = entry({
      accession: 'GCF_3',
      scientificName: 'Pongo abelii',
      taxonId: 9601,
    })
    assert.equal(
      searchGenomes([genark, ucsc], ['pongo', 'abelii']).entries[0],
      ucsc,
    )
  })
})

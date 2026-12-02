import fs from 'fs'
import path from 'path'

import {
  checked,
  isOptional,
  isShape,
  isString,
  writeIfChanged,
} from 'hubtools'

import { GFF_DIR } from './addNcbiRefSeqGffTrack.ts'

import type { FinalizeStep } from './utils/finalizeStep.ts'

const optString = isOptional(isString)

const isNcbiSequence = isShape({
  genbank_accession: optString,
  refseq_accession: optString,
  ucsc_style_name: optString,
  sequence_name: optString,
  role: isString,
  assigned_molecule_location_type: optString,
})

const ORGANELLES = new Set([
  'Apicoplast',
  'Chloroplast',
  'Chromatophore',
  'Cyanelle',
  'Hydrogenosome',
  'Kinetoplast',
  'Leucoplast',
  'Mitochondrion',
  'Nucleomorph',
  'Plastid',
  'Proplastid',
])

const HEADER = [
  'UCSC style name',
  'Sequence name',
  'GenBank seq accession',
  'RefSeq seq accession',
  'Role',
  'Molecule type',
]

const sequenceReportFile = (assemblyName: string) =>
  `${assemblyName}.sequence_report.tsv`

const ncbiSequenceReportFile = (assemblyName: string) =>
  path.join(GFF_DIR, `${assemblyName}.sequence_report.jsonl`)

function dataLines(text: string) {
  return text
    .split('\n')
    .filter(line => line.trim() !== '' && !line.startsWith('#'))
    .map(line => line.split('\t'))
}

function ncbiSequenceIndex(reportJsonl: string) {
  return new Map(
    reportJsonl
      .split('\n')
      .filter(line => line.trim() !== '')
      .map(line =>
        checked(
          JSON.parse(line),
          isNcbiSequence,
          'an NCBI sequence report line',
        ),
      )
      .flatMap(sequence =>
        [
          sequence.genbank_accession,
          sequence.refseq_accession,
          sequence.ucsc_style_name,
          sequence.sequence_name,
        ].flatMap(name =>
          name && name !== 'na' ? [[name, sequence] as const] : [],
        ),
      ),
  )
}

/**
 * The assembly's chromAlias laid out as the NCBI sequence report
 * NcbiSequenceReportAliasAdapter reads, every alias kept, with the role and
 * molecule type of the NCBI sequence sharing one of its names. Aliases past the
 * report's three name columns go on extra rows for the same sequence. Undefined
 * when no nuclear sequence joins as an assembled molecule, since a whole genome
 * of the mitochondrion alone is worse than every region.
 */
export function deriveSequenceReport({
  chromAlias,
  ncbiReport,
}: {
  chromAlias: string
  ncbiReport: string
}) {
  const ncbi = ncbiSequenceIndex(ncbiReport)
  const sequences = dataLines(chromAlias).map(([ucsc = '', ...cells]) => {
    const aliases = [...new Set(cells.filter(c => c !== '' && c !== ucsc))]
    const match = [ucsc, ...aliases]
      .map(name => ncbi.get(name))
      .find(s => s !== undefined)
    const genbank = aliases.find(a => a === match?.genbank_accession)
    const refseq = aliases.find(a => a === match?.refseq_accession)
    const slots = [undefined, genbank, refseq]
    const overflow: string[] = []
    for (const alias of aliases.filter(a => a !== genbank && a !== refseq)) {
      const free = slots.indexOf(undefined)
      if (free === -1) {
        overflow.push(alias)
      } else {
        slots[free] = alias
      }
    }
    const molecule = match?.assigned_molecule_location_type ?? ''
    return {
      lines: [
        [ucsc, ...slots.map(s => s ?? ''), match?.role ?? '', molecule],
        ...overflow.map(alias => [ucsc, alias, '', '', '', '']),
      ],
      nuclear:
        match?.role === 'assembled-molecule' && !ORGANELLES.has(molecule),
    }
  })
  return sequences.some(s => s.nuclear)
    ? [HEADER, ...sequences.flatMap(s => s.lines)]
        .map(line => line.join('\t'))
        .join('\n') + '\n'
    : undefined
}

function readLocal(dir: string, uri: unknown) {
  const file =
    typeof uri === 'string' && !/^[a-z]+:/i.test(uri)
      ? path.join(dir, uri)
      : undefined
  return file && fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : undefined
}

/**
 * Points an assembly whose RefSeq accession downloadNcbiGff.sh fetched a
 * sequence report for at that report joined onto its mirrored chromAlias, so
 * the app knows which sequences are assembled molecules. Runs after
 * mirrorAssemblySidecars, whose local chromAlias it reads.
 */
export const addSequenceRoles = (outRoot?: string): FinalizeStep => ({
  name: 'sequence roles',
  run: ({ assemblyName, config, dir }) => {
    const assembly = config.assemblies[0]
    const aliasAdapter = assembly?.refNameAliases?.adapter
    const reportPath = ncbiSequenceReportFile(assemblyName)
    const chromAlias =
      aliasAdapter?.type === 'RefNameAliasAdapter' &&
      aliasAdapter.refNameColumnHeaderName === undefined
        ? readLocal(dir, aliasAdapter.uri)
        : undefined
    const derived =
      assembly && chromAlias && fs.existsSync(reportPath)
        ? deriveSequenceReport({
            chromAlias,
            ncbiReport: fs.readFileSync(reportPath, 'utf8'),
          })
        : undefined
    const file = sequenceReportFile(assemblyName)
    writeIfChanged(
      path.join(outRoot ? path.join(outRoot, assemblyName) : dir, file),
      derived,
    )
    if (assembly && derived) {
      assembly.refNameAliases = {
        adapter: { type: 'NcbiSequenceReportAliasAdapter', uri: file },
      }
    }
    const outcome = derived
      ? 'sequence roles'
      : fs.existsSync(reportPath)
        ? 'sequence report not joined'
        : undefined
    return outcome ? { [outcome]: 1 } : {}
  },
})

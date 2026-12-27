import fs from 'fs'
import { fileURLToPath } from 'url'

import { getColNames } from './utils/getColNames.ts'
import { tableRows } from './utils/gzLines.ts'
import { Output } from './utils/output.ts'

// RepeatMasker's columns as BED has them. hubtools' repeatClassDisplay.ts colors
// by repClass.
const RMSK_COLUMNS = [
  'genoName',
  'genoStart',
  'genoEnd',
  'repName',
  'strand',
  'repFamily',
  'repClass',
  'repStart',
  'repEnd',
  'repLeft',
  'swScore',
  'milliDiv',
  'milliDel',
  'milliIns',
]

/**
 * The columns of a golden-path table to write, by position, and their header. A
 * BED table's own order, without the `bin` UCSC indexes by; RMSK_COLUMNS for a
 * RepeatMasker one, whose repName is BED's name.
 */
export function bedColumns(colNames: string[]) {
  if (colNames.includes('genoName')) {
    return {
      header: RMSK_COLUMNS.map(name => (name === 'repName' ? 'name' : name)),
      columns: RMSK_COLUMNS.map(name => {
        const i = colNames.indexOf(name)
        if (i === -1) {
          throw new Error(`no ${name} column among ${colNames.join(', ')}`)
        }
        return i
      }),
    }
  }
  const first = colNames[0] === 'bin' ? 1 : 0
  const header = colNames.slice(first)
  if (header.slice(0, 3).join() !== 'chrom,chromStart,chromEnd') {
    throw new Error(`not a BED table: ${colNames.join(', ')}`)
  }
  return { header, columns: header.map((_, i) => i + first) }
}

export function bedRow(row: string, columns: number[]) {
  const cells = row.replaceAll('\\\t', ' ').split('\t')
  return columns.map(i => cells[i] ?? '').join('\t')
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [sqlFile, txtGzFile] = process.argv.slice(2)
  if (!sqlFile || !txtGzFile) {
    throw new Error('usage: node tableToBed.ts <table.sql> <table.txt.gz>')
  }
  const { header, columns } = bedColumns(
    getColNames(fs.readFileSync(sqlFile, 'utf8')).colNames,
  )
  const out = new Output()
  await out.write(`#${header.join('\t')}`)
  for await (const row of tableRows(txtGzFile)) {
    await out.write(bedRow(row, columns))
  }
  await out.flush()
}

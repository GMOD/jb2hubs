import * as fs from 'fs'
import * as path from 'path'

import { readProcessedHubList } from './util.ts'

// The processed GFF each hub uses. all.json names it, so a renamed assembly's
// orphan beside it is never picked.
export function readGffByAccession(bgzDir: string) {
  const files = new Set(
    fs.readdirSync(bgzDir).filter(f => f.endsWith('.gff.gz')),
  )
  const byAccession = new Map<string, string>()
  for (const entry of readProcessedHubList('processedHubJson/all.json')) {
    const named = entry?.ncbiGff ? path.basename(entry.ncbiGff) : undefined
    if (entry?.accession && named && files.has(named)) {
      byAccession.set(entry.accession, named)
    }
  }
  if (files.size > 0 && byAccession.size === 0) {
    throw new Error(
      `processedHubJson/all.json names none of the ${files.size} GFFs in ${bgzDir}/`,
    )
  }
  return byAccession
}

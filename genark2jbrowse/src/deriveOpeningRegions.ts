// Writes bgz/<gff>.opening.tsv beside each processed NCBI GFF: the hub's
// defaultPos, and the region its config opens at in place of it, empty where
// defaultPos stands (openingRegion.ts). buildConfigsBatch.ts reads it and refuses
// a GFF without one. Derived again when the GFF or the defaultPos changes, so a
// warm run asks tabix for nothing. Reads meta.json paths on stdin.
import { execFile } from 'child_process'
import * as fs from 'fs'
import * as path from 'path'
import { promisify } from 'util'

import { readGffByAccession } from './gffByAccession.ts'
import {
  SEARCH_BP,
  geneSpans,
  parseRegion,
  regionOfNearestGene,
} from './openingRegion.ts'
import {
  defaultPosOf,
  openingSidecarPath,
  readOpeningSidecar,
} from './openingSidecar.ts'

const run = promisify(execFile)
const JOBS = 16

async function genesAround(gffPath: string, text: string) {
  const region = parseRegion(text)
  if (!region) {
    return undefined
  }
  const from = Math.max(1, region.start - SEARCH_BP)
  const { stdout } = await run(
    'tabix',
    [gffPath, `${region.refName}:${from}-${region.end + SEARCH_BP}`],
    { maxBuffer: 2 ** 30 },
  )
  return regionOfNearestGene(region, geneSpans(stdout))
}

const gffs = readGffByAccession('bgz')
const stale: { gffPath: string; defaultPos: string }[] = []
for (const metaPath of fs.readFileSync(0, 'utf8').split('\n').filter(Boolean)) {
  const hubDir = path.dirname(metaPath)
  const gff = gffs.get(path.basename(hubDir))
  if (gff) {
    const gffPath = path.join('bgz', gff)
    const defaultPos = defaultPosOf(
      fs.readFileSync(path.join(hubDir, 'hub.txt'), 'utf8'),
    )
    const sidecar = openingSidecarPath(gffPath)
    const current =
      !process.env.REPROCESS &&
      fs.existsSync(sidecar) &&
      fs.statSync(gffPath).mtimeMs <= fs.statSync(sidecar).mtimeMs &&
      readOpeningSidecar(gffPath)?.defaultPos === defaultPos
    if (!current) {
      stale.push({ gffPath, defaultPos })
    }
  }
}

let moved = 0
const failures: string[] = []
const queue = stale.values()
await Promise.all(
  Array.from({ length: JOBS }, async () => {
    for (const { gffPath, defaultPos } of queue) {
      try {
        const opening = await genesAround(gffPath, defaultPos)
        const sidecar = openingSidecarPath(gffPath)
        fs.writeFileSync(`${sidecar}.tmp`, `${defaultPos}\t${opening ?? ''}\n`)
        fs.renameSync(`${sidecar}.tmp`, sidecar)
        moved += opening ? 1 : 0
      } catch (e) {
        failures.push(`${gffPath}: ${String(e)}`)
      }
    }
  }),
)
console.error(
  `Opening regions: ${stale.length} derived, ${moved} of them moved to a gene, ${failures.length} failed`,
)
for (const failure of failures.slice(0, 5)) {
  console.error(`  ${failure}`)
}
if (stale.length > 0 && failures.length === stale.length) {
  process.exit(1)
}

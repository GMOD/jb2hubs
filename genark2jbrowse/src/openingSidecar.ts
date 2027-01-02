import * as fs from 'fs'

export function openingSidecarPath(gffPath: string) {
  return `${gffPath}.opening.tsv`
}

export function defaultPosOf(hubText: string) {
  return /^defaultPos\s+(\S+)/m.exec(hubText)?.[1] ?? ''
}

// What deriveOpeningRegions.ts wrote, or undefined where it has not run
export function readOpeningSidecar(gffPath: string) {
  const sidecar = openingSidecarPath(gffPath)
  if (!fs.existsSync(sidecar)) {
    return undefined
  }
  const [defaultPos = '', opening = ''] = fs
    .readFileSync(sidecar, 'utf8')
    .trimEnd()
    .split('\t')
  return { defaultPos, opening }
}

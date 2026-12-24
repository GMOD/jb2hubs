import { execFile } from 'child_process'

import {
  HgdownloadNotAnswering,
  hgdownloadRefuses,
  waitForHgdownloadTurn,
} from 'hubtools'

const GBDB_ROOT = 'https://hgdownload.soe.ucsc.edu/gbdb/'

export interface RsyncResult {
  // rsync's exit code, or undefined when it did not run or was killed
  code: number | undefined
  stdout: string
}

// -L because /gbdb is mostly symlinks: without it a link to a missing file is
// listed as if it were there. hg19's 64,000 files take 3 s.
function rsyncList(db: string): Promise<RsyncResult> {
  return new Promise(resolve => {
    execFile(
      'rsync',
      [
        '-rL',
        '--list-only',
        '--timeout=60',
        `rsync://hgdownload.soe.ucsc.edu/gbdb/${db}/`,
      ],
      { maxBuffer: 256 * 1024 * 1024, timeout: 5 * 60 * 1000 },
      (error, stdout) => {
        const code = error ? error.code : 0
        resolve({ code: typeof code === 'number' ? code : undefined, stdout })
      },
    )
  })
}

let lister = rsyncList
let listings = new Map<string, Promise<Set<string> | undefined>>()
// A run whose rsync cannot reach the server does not try every genome's
let stopped = false

export function setGbdbLister(value?: typeof rsyncList) {
  lister = value ?? rsyncList
  listings = new Map()
  stopped = false
}

// `-rw-rw-r--         36,692 2020/03/17 13:59:11 ncbiGene.bb`
export function parseRsyncList(text: string) {
  const files = new Set<string>()
  for (const line of text.split('\n')) {
    const name = /^-\S+\s+[\d,.]+\s+\S+ \S+ (.+)$/.exec(line)?.[1]
    if (name) {
      files.add(name)
    }
  }
  return files
}

async function fetchListing(db: string) {
  const root = `${GBDB_ROOT}${db}/`
  // The web server's answers alone decide whether hgdownload is refusing us, so
  // a listing waits its turn and counts neither for nor against it.
  try {
    await waitForHgdownloadTurn(root)
  } catch (error) {
    if (error instanceof HgdownloadNotAnswering) {
      return undefined
    }
    throw error
  }
  if (stopped || hgdownloadRefuses(root)) {
    return undefined
  }
  const { code, stdout } = await lister(db)
  // 23 and 24 are a partial listing: a symlink to nothing, or no such genome
  if (code === 0 || code === 23 || code === 24) {
    return parseRsyncList(stdout)
  }
  stopped = true
  console.error(
    `rsync could not list ${root} (exit ${code ?? 'none'}); checking urls one at a time for the rest of this run`,
  )
  return undefined
}

/**
 * Whether one recursive listing of `assembly`'s /gbdb directory names `url`;
 * undefined for a url outside it, or with no listing. The listing is fetched
 * once per process, in place of a HEAD per file.
 */
export async function isInGbdbListing(url: string, assembly: string) {
  const root = `${GBDB_ROOT}${assembly}/`
  if (!url.startsWith(root)) {
    return undefined
  }
  let listing = listings.get(assembly)
  if (!listing) {
    listing = fetchListing(assembly)
    listings.set(assembly, listing)
  }
  const name = url.slice(root.length)
  return (await listing)?.has(name)
}

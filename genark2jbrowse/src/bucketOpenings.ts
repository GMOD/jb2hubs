import * as fs from 'fs'

import { checked, isRecordOf, isShape, isString, readJSON } from 'hubtools'

// For each hub with no NCBI GFF, the gene track and defaultPos it was asked
// about, and the region it opens at in place of that, '' where defaultPos stands
export interface BucketOpening {
  track: string
  defaultPos: string
  opening: string
}

const openingsPath = '.bucketOpenings.json'

export function readBucketOpenings(): Record<string, BucketOpening> {
  return fs.existsSync(openingsPath)
    ? checked(
        readJSON(openingsPath),
        isRecordOf(
          isShape({ track: isString, defaultPos: isString, opening: isString }),
        ),
        openingsPath,
      )
    : {}
}

export function writeBucketOpenings(openings: Record<string, BucketOpening>) {
  fs.writeFileSync(`${openingsPath}.tmp`, JSON.stringify(openings))
  fs.renameSync(`${openingsPath}.tmp`, openingsPath)
}

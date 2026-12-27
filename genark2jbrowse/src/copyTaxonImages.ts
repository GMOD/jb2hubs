import * as fs from 'fs'
import * as path from 'path'

import { isErrnoCode } from 'hubtools'

import { getHubBasePath, readProcessedHubList } from './util.ts'

// Copies taxon-level images from `taxon_images/{taxonId}.json` into each
// accession's hub directory as `image.json`.  This ensures every assembly
// for a given species gets the same image without redundant API calls.

const TAXON_IMAGES_DIR = 'taxon_images'
const INPUT_FILE = 'processedHubJson/all.json'

function main() {
  const allData = readProcessedHubList(INPUT_FILE)

  let copied = 0
  let alreadyHad = 0
  let noTaxonImage = 0
  let noHubDir = 0

  for (const entry of allData) {
    const { accession, taxonId } = entry ?? {}
    if (!accession || !taxonId) {
      continue
    }

    const hubDir = getHubBasePath(accession)
    const destPath = path.join(hubDir, 'image.json')

    if (fs.existsSync(destPath)) {
      alreadyHad++
      continue
    }

    const taxonImageFile = path.join(TAXON_IMAGES_DIR, `${taxonId}.json`)
    if (!fs.existsSync(taxonImageFile)) {
      noTaxonImage++
      continue
    }

    try {
      fs.copyFileSync(taxonImageFile, destPath)
      copied++
    } catch (e) {
      // a listed hub this checkout has not downloaded
      if (!isErrnoCode(e, 'ENOENT')) {
        throw e
      }
      noHubDir++
    }
  }

  console.log('Copy taxon images to accession directories:')
  console.log(`  Already had image:  ${alreadyHad}`)
  console.log(`  Copied:             ${copied}`)
  console.log(`  No taxon image:     ${noTaxonImage}`)
  if (noHubDir > 0) {
    console.log(`  No hub directory:   ${noHubDir}`)
  }
}

main()

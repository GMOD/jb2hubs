// The mouse strain configs are built from the hub's own text by two scripts that
// run once a month, so what they name on hgdownload is moved here, in place, on
// every build. Only what is still there is asked for.
import * as fs from 'fs'
import * as path from 'path'

import {
  readFromUcscBucket,
  readJBrowseConfig,
  writeJsonIfChanged,
} from 'hubtools'

const STRAINS = 'hubs/mouseStrains'

for (const strain of fs.readdirSync(STRAINS)) {
  const configPath = path.join(STRAINS, strain, 'config.json')
  if (fs.existsSync(configPath)) {
    const config = readJBrowseConfig(configPath)
    const left = await readFromUcscBucket(config)
    if (writeJsonIfChanged(configPath, config)) {
      console.log(
        `${strain}: reads UCSC's bucket, but for ${left.length} files`,
      )
    }
  }
}

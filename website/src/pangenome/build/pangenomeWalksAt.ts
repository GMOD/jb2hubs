import { WalkFile } from '@gmod/gfa-tabix'
import { RemoteFile } from 'generic-filehandle2'

// A walk file on disk, or by url, read by range request
export const walksAt = (file: string) =>
  new WalkFile(
    /^https?:/.test(file)
      ? {
          walksFilehandle: new RemoteFile(file),
          idxFilehandle: new RemoteFile(`${file}.idx`),
        }
      : { walksPath: file },
  )

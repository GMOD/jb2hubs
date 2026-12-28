// Reads stretches of a haplotype's HPRC release 2 assembly by range request,
// kept as FASTA in a work dir so a rerun reads none twice.
import fs from 'fs'
import path from 'path'

import { BgzfFilehandle } from '@gmod/bgzf-filehandle'
import { RemoteFile } from 'generic-filehandle2'
import { FETCH_TIMEOUT_MS, myfetchtextWithRetry } from 'hubtools'

import {
  ASSEMBLY_INDEX,
  httpsOf,
  indexByHaplotype,
} from './pangenomeHprcIndex.ts'

export interface Stretch {
  refName: string
  start: number
  end: number
}

export const targetName = (w: Stretch) => `${w.refName}:${w.start}-${w.end}`

export function writeAtomically(file: string, text: string) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(`${file}.part`, text)
  fs.renameSync(`${file}.part`, file)
}

export async function fetchRetrying(input: RequestInfo, init?: RequestInit) {
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(input, {
        ...init,
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      })
      if (res.status < 500 || attempt === 3) {
        return res
      }
      await res.body?.cancel()
    } catch (error) {
      if (attempt === 3) {
        throw error
      }
    }
    await new Promise(r => setTimeout(r, 2000 * attempt))
  }
}

// A function that returns the stretches of a haplotype, one FASTA text each,
// in the order asked for
export function assemblyBasesReader(dir: string) {
  let index: ReturnType<typeof indexByHaplotype> | undefined
  return async (haplotype: string, stretches: Stretch[]) => {
    const fileOf = (w: Stretch) =>
      path.join(
        dir,
        haplotype.replace('#', '.'),
        `${w.refName}_${w.start}_${w.end}.fa`,
      )
    const missing = stretches.filter(w => !fs.existsSync(fileOf(w)))
    if (missing.length) {
      index ??= indexByHaplotype(ASSEMBLY_INDEX)
      const record = (await index).get(haplotype)
      if (!record) {
        throw new Error(`${ASSEMBLY_INDEX} lists no assembly of ${haplotype}`)
      }
      const fasta = httpsOf(record.assembly!)
      const faiUrl = httpsOf(record.assembly_fai!)
      const fai = new Map(
        (await myfetchtextWithRetry(faiUrl))
          .trim()
          .split('\n')
          .map(line => {
            const [name, ...numbers] = line.split('\t')
            return [name!, numbers.map(Number)]
          }),
      )
      const bgzf = new BgzfFilehandle({
        filehandle: new RemoteFile(fasta, { fetch: fetchRetrying }),
        gziFilehandle: new RemoteFile(httpsOf(record.assembly_gzi!), {
          fetch: fetchRetrying,
        }),
      })
      for (const w of missing) {
        const [length, offset, lineBases, lineWidth] =
          fai.get(`${haplotype}#${w.refName}`) ?? []
        if (!length || offset === undefined || !lineBases || !lineWidth) {
          throw new Error(`${faiUrl} has no ${haplotype}#${w.refName}`)
        }
        const at = (p: number) =>
          offset + Math.floor(p / lineBases) * lineWidth + (p % lineBases)
        const bytes = await bgzf.read(at(w.end) - at(w.start), at(w.start))
        const bases = new TextDecoder().decode(bytes).replaceAll('\n', '')
        if (bases.length !== w.end - w.start) {
          throw new Error(
            `${fasta} gave ${bases.length} bases of ${targetName(w)}`,
          )
        }
        writeAtomically(fileOf(w), `>${targetName(w)}\n${bases}\n`)
      }
    }
    return stretches.map(w => fs.readFileSync(fileOf(w), 'utf8'))
  }
}

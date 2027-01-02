import {
  checked,
  isArrayOf,
  isNumber,
  isOptional,
  isRecordOf,
  isShape,
  isString,
} from 'hubtools/guards'

// written by `pnpm save-example-domains`
import saved from './savedDomains.json' with { type: 'json' }

import type { ProteinRegion } from './proteinRegions.ts'
import type { Guard } from 'hubtools/guards'

const isKind = (v: unknown): v is 'domain' | 'repeat' =>
  v === 'domain' || v === 'repeat'

const isSavedRegions: Guard<ProteinRegion[]> = isArrayOf(
  isShape({
    kind: isKind,
    name: isString,
    start: isNumber,
    end: isNumber,
    accession: isOptional(isString),
    pfam: isOptional(isString),
    pfamSpan: isOptional(isShape({ start: isNumber, end: isNumber })),
  }),
)

export const savedByProtein = checked(
  saved,
  isRecordOf(isSavedRegions),
  'savedDomains.json',
)

export function savedDomains(uniprotId: string): ProteinRegion[] | undefined {
  return savedByProtein[uniprotId]
}

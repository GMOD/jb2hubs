import { LIVE_QUERY, useSWRImmutable } from '../lib/swr.ts'
import { useDebouncedValue } from './useDebouncedValue.ts'

import type { PlaceTarget } from '../components/placeQuery.ts'

// Asked once the query holds still, since each genome looked in is ~300 KB of
// name index the first time.
const SETTLE_MS = 350

// Where the place is in each genome the query names, or nothing for a query that
// asks for no place.
export function usePlaceAnswer(query: string, target?: PlaceTarget) {
  const settled = useDebouncedValue(query, SETTLE_MS) === query
  const asked = target && target.genomes.length > 0 ? target : undefined
  const { data, error, mutate } = useSWRImmutable(
    asked && settled
      ? (['place', query, asked.genomes.map(g => g[0]).join()] as const)
      : null,
    async () => {
      const { answerPlace } = await import('../components/genomePlaces.ts')
      return asked && answerPlace(asked)
    },
    LIVE_QUERY,
  )
  return {
    answer: data,
    error,
    looking: !!asked && !data && !error,
    retry: () => {
      void mutate()
    },
  }
}

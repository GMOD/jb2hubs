import {
  NO_DRILLDOWN,
  loadDrilldownData,
} from '../components/multiSyntenyDrilldown.ts'
import { useSWRImmutable } from '../lib/swr.ts'

// The pair catalog and assembly index behind every synteny link and gene-order
// drill-down. SWR retries a failed load; meanwhile no gene links anywhere.
export function useDrilldown() {
  const { data, error } = useSWRImmutable('gene-drilldown', loadDrilldownData)
  return data ?? (error ? NO_DRILLDOWN : undefined)
}

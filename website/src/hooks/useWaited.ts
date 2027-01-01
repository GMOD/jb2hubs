import { useEffect, useState } from 'react'

// Whether `waiting` has gone on for `ms` without a break, for a page that stops
// holding the rest of itself back on a slow service. Once true it stays true,
// so an answer that arrives late does not put the wait back.
export function useWaited(waiting: boolean, ms: number) {
  const [waited, setWaited] = useState(false)
  useEffect(() => {
    if (!waiting) {
      return undefined
    }
    const timer = setTimeout(() => {
      setWaited(true)
    }, ms)
    return () => {
      clearTimeout(timer)
    }
  }, [waiting, ms])
  return waited
}

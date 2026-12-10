import { useCallback, useEffect, useSyncExternalStore } from 'react'

// The URL is an external store, so this reads it as one. That is not a
// formality: the value differs between the server render and the client, and
// `useSyncExternalStore`'s third argument is the supported way to say so --
// hydration uses the server snapshot, then React re-renders with the client's.
// A lazy `useState` initializer would read the real URL during hydration and
// mismatch the HTML; a `useEffect` that calls setState commits one render with
// the wrong value first, which is what oxlint's react/set-state-in-effect flags.
//
// `history.replaceState` fires no event, so our own writes would be invisible to
// any subscriber. Rather than keeping a module-level listener list -- a global,
// and one that outlives every component that used it -- setValue dispatches a
// custom event on window and the store listens for it alongside popstate. The
// event is our own name, so nothing else on the page is disturbed by it, and
// every hook instance re-reads: two components bound to the same param stay in
// step, which the old per-component useState did not manage.

const URL_STATE_EVENT = 'jb2hubs:urlstate'

function subscribe(onChange: () => void) {
  window.addEventListener('popstate', onChange)
  window.addEventListener(URL_STATE_EVENT, onChange)
  return () => {
    window.removeEventListener('popstate', onChange)
    window.removeEventListener(URL_STATE_EVENT, onChange)
  }
}

/**
 * Syncs a piece of state to a URL search parameter via history.replaceState.
 * When the current value equals `defaultValue`, the param is omitted from the
 * URL, and an empty param reads as the default. With `keepDefault` the default
 * is written too, from the first render on, for a page whose url should always
 * say what it shows. Back/forward keeps state in sync, and so does another hook writing the
 * same param. replaceState, not pushState: a search is not navigation, so Back
 * leaves the page instead of undoing the search.
 */
export function useUrlState(
  key: string,
  defaultValue: string,
  { keepDefault = false } = {},
) {
  const value = useSyncExternalStore(
    subscribe,
    () => {
      const param = new URLSearchParams(window.location.search).get(key)
      return param === null || param === '' ? defaultValue : param
    },
    () => defaultValue,
  )

  const setValue = useCallback(
    (next: string) => {
      const url = new URL(window.location.href)
      if (next && (keepDefault || next !== defaultValue)) {
        url.searchParams.set(key, next)
      } else {
        url.searchParams.delete(key)
      }
      if (url.href === window.location.href) {
        return
      }
      window.history.replaceState({}, '', url.href)
      window.dispatchEvent(new Event(URL_STATE_EVENT))
    },
    [key, defaultValue, keepDefault],
  )

  useEffect(() => {
    if (keepDefault && !new URLSearchParams(window.location.search).get(key)) {
      setValue(defaultValue)
    }
  }, [keepDefault, key, defaultValue, setValue])

  return [value, setValue] as const
}

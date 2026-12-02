import { fetchTextEntry } from './textCache.ts'
import { isGone, resolve } from './util.ts'

const INCLUDE_LINE = /^include[ \t]+(\S+)[^\n]*$/gm

export function includeNames(text: string) {
  return [...text.matchAll(INCLUDE_LINE)].map(m => m[1]!)
}

/**
 * Replaces each `include <name>` line with the text `includes[name]`. A name the
 * map lacks keeps no tracks: the line is dropped, as @gmod/ucsc-hub drops it.
 */
export function spliceIncludes(
  text: string,
  includes: Record<string, string>,
  seen = new Set<string>(),
): string {
  return text.replace(INCLUDE_LINE, (_line, name: string) => {
    const body = includes[name]
    if (body === undefined || seen.has(name)) {
      return ''
    }
    return `\n${spliceIncludes(body, includes, new Set([...seen, name]))}\n`
  })
}

/**
 * Fetches every file `text` includes, nested ones too, each relative to the file
 * that names it. A 404 or 410 leaves the name out of the result; any other
 * failure throws. `fetchedSince` is the hub.txt's fetch time, which a cached
 * include must not predate (fetchTextEntry).
 */
export async function fetchIncludes(
  text: string,
  baseUrl: string,
  { fetchedSince }: { fetchedSince?: number } = {},
  includes: Record<string, string> = {},
) {
  await Promise.all(
    includeNames(text)
      .filter(name => !(name in includes))
      .map(async name => {
        const url = resolve(name, baseUrl)
        try {
          includes[name] = (await fetchTextEntry(url, { fetchedSince })).text
        } catch (e) {
          if (!isGone(e)) {
            throw e
          }
          console.warn(`Included trackDb ${name} is gone: ${e.message}`)
          return
        }
        await fetchIncludes(includes[name], url, { fetchedSince }, includes)
      }),
  )
  return includes
}

// v4.3.0 requires `textSearchAdapterId` and fails the whole session without it
// ("No matching type for union"); v5 ignores it
export function trixAdapter(name: string) {
  return {
    type: 'TrixTextSearchAdapter',
    textSearchAdapterId: `${name}-index`,
    ixFilePath: { uri: `trix/${name}.ix`, locationType: 'UriLocation' },
    ixxFilePath: { uri: `trix/${name}.ixx`, locationType: 'UriLocation' },
    assemblyNames: [name],
  }
}

// An adapter is the index its .ix file is, however the entry names it: v4's
// ixFilePath, v5's ixLocation, or the bare `uri` shorthand both expand
export function trixIndexOf(adapter: Record<string, unknown>) {
  const ix = adapter.ixLocation ?? adapter.ixFilePath
  return typeof ix === 'object' && ix !== null && 'uri' in ix
    ? String(ix.uri)
    : typeof adapter.uri === 'string'
      ? adapter.uri
      : JSON.stringify(adapter)
}

// `jbrowse text-index` rewrites its adapter in the form the CLI's own release
// reads: 5.0.0-beta.22 drops the id, and 5.0.0-rc.1 also respells the location
// pair ixLocation and ixxLocation, which v4.3.0 does not read. Every config it
// touches goes back through this, into a form both v4.3.0 and v5 load; the
// `uri` shorthand later CLIs write with an id already is one.
export function v4ReadableTrixAdapters(config: {
  aggregateTextSearchAdapters?: Record<string, unknown>[]
}) {
  let changed = 0
  config.aggregateTextSearchAdapters = config.aggregateTextSearchAdapters?.map(
    adapter => {
      const name = /(?:^|\/)trix\/([^/]+)\.ix$/.exec(trixIndexOf(adapter))?.[1]
      const {
        type,
        textSearchAdapterId = `${name}-index`,
        ixLocation,
        ixxLocation,
        ...rest
      } = adapter
      if (
        type !== 'TrixTextSearchAdapter' ||
        name === undefined ||
        (adapter.textSearchAdapterId !== undefined &&
          ixLocation === undefined &&
          ixxLocation === undefined)
      ) {
        return adapter
      }
      changed++
      return {
        type,
        textSearchAdapterId,
        ...(ixLocation === undefined ? {} : { ixFilePath: ixLocation }),
        ...(ixxLocation === undefined ? {} : { ixxFilePath: ixxLocation }),
        ...rest,
      }
    },
  )
  return changed
}

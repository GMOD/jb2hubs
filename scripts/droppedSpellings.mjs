// What JBrowse `main` logs when a config or session names a setting it does not
// read: it loads without it and says so once. A key `main` renamed shows up as
// one of these lines and nothing else, and about 16 commits up to 2026-11-08
// each followed a rename that someone happened to see there.
//
// The lines are in jbrowse-components' packages/core/src: configuration/
// snapshotPreprocess.ts, util/unknownSnapshotKeys.ts, and expandTrackConfigShorthand.ts
// and baseTrackConfig.ts under pluggableElementTypes/models.
const DROPPED = new RegExp(
  [
    'loading without it',
    'ignored unknown key',
    'did not apply ',
    'nests its settings under "init"',
    'is not a slot on any display',
    'Dropping display of unknown type',
  ].join('|'),
)

// A config's defaultSession opens its view through `init`, the only spelling
// v4.3.0's LinearGenomeView reads, and main says this of it. Writing the
// settings on the view instead waits on dropping v4.3.0, which is Colin's call.
const ACCEPTED = 'LinearGenomeView nests its settings under "init"'

/** The first line of a console warning that says a setting was dropped. */
export function droppedSpelling(text) {
  return DROPPED.test(text) && !text.startsWith(ACCEPTED)
    ? text.split('\n')[0].slice(0, 240)
    : undefined
}

/** The dropped settings a puppeteer page logs from here on, each once. */
export function watchDroppedSpellings(page) {
  const seen = new Set()
  page.on('console', message => {
    // puppeteer has called console.warn both
    const dropped = ['warn', 'warning'].includes(message.type())
      ? droppedSpelling(message.text())
      : undefined
    if (dropped) {
      seen.add(dropped)
    }
  })
  return seen
}

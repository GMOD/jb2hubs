// hostedFiles.mjs
//
// The rules that checkHostedFiles.mjs holds the graph files on jbrowse.org to, and
// what reads them, over facts it has gathered: nothing here reads the disk or the
// network, and hostedFiles.test.mjs plants a fault for each rule.
//
// THE RULE: a file is out of date when a gfa-to-tabix release after the one in its
// row changed the output of its kind. gfa-to-tabix's docs/output-changes.tsv says
// which release changed what. So a tier of 6.8.0 is fine beside one of 6.8.2 while
// no release between them changed tiers, since both hold what the newest writes,
// and one of 6.4.1 is not, since 6.8.0 changed them. A rebuild that gives the same
// bytes counts: the file's row moves to the new version. Where that table calls a
// release's files of a kind withdrawn, nothing may read them.

import path from 'node:path'

export const SITE = 'https://jbrowse.org/'

// What a graph file is, by its name: an output of gfa-to-tabix, or a list made for one
const KINDS = [
  [/\.walks\.gz$/, 'walks'],
  [/\.fold\d+\.graph\.bed\.gz$/, 'tier'],
  [/\.graph\.bed\.gz$/, 'index'],
  [/\.bubbles\.bed\.gz$/, 'bubbles'],
  [/\.events\.gz$/, 'events'],
  [/\.paths\.bed\.gz$/, 'paths'],
  [/\.moved-copies\.v\d+\.bed\.gz$/, 'moved copies'],
]
export const kindOf = url => KINDS.find(([name]) => name.test(url))?.[1]

// The columns of output-changes.tsv that name a reader's lowest version
export const READERS = {
  'gfa-tabix': '@gmod/gfa-tabix',
  'bandage-core': '@jbrowse/bandage-core',
  'graph-plugin': 'jbrowse-plugin-graphgenomeviewer',
}

const isLater = (a, b) => a.localeCompare(b, 'en', { numeric: true }) > 0

export function table(text) {
  const [header, ...lines] = text
    .trimEnd()
    .split('\n')
    .filter(line => !line.startsWith('#'))
  const names = header.split('\t')
  return lines.map(line => {
    const cells = line.split('\t')
    return Object.fromEntries(names.map((name, i) => [name, cells[i] ?? '']))
  })
}

// A text with what its links percent-encode as it was
export const decoded = text =>
  text.replaceAll(/%[2-7][\da-f]/gi, c => decodeURIComponent(c))

// A script's text with its variables, `$name`, `${name}` or `{name}`, in their places.
// Twice, since one can be put together from another
function filledIn(text) {
  const values = new Map(
    [
      ...text.matchAll(
        /(?:^|\s)(\w+)\s*=\s*(?:f?["'`])?([\w:/.{}$-]+)["'`]?[,;]?$/gm,
      ),
    ].map(([, name, value]) => [name, value]),
  )
  const fill = part =>
    part.replaceAll(
      /\$?\{(\w+)\}|\$(\w+)/g,
      (whole, braced, bare) => values.get(braced ?? bare) ?? whole,
    )
  return fill(fill(text))
}

// The graph files a text names: by their whole names anywhere, and at `walksUri` and
// `uri` by the prefixes that the graph plugin adds `.walks.gz` and `.graph.bed.gz`
// to. `base` is where a config is hosted, which its relative urls start from. Each
// comes with whether it is a guess, as it is at a `uri` that may be no graph's
export function filesRead(text, base) {
  const plain = filledIn(decoded(text))
  const found = new Map()
  const add = (name, guess = false) => {
    const url = URL.parse(name, base)?.href
    if (url?.startsWith(SITE) && kindOf(url)) {
      found.set(url, guess && (found.get(url) ?? true))
    }
  }
  for (const [url] of plain.matchAll(/https:\/\/jbrowse\.org\/[\w./-]+\.gz/g)) {
    add(url)
  }
  for (const { 1: key, 2: value, index } of plain.matchAll(
    /\b(\w*[uU]ri)["'`]?\s*[:=]\s*f?["'`]([^"'`$\s]+)["'`]/g,
  )) {
    if (key === 'walksUri') {
      add(`${value}.walks.gz`)
    } else if (kindOf(value)) {
      add(value)
    } else if (key === 'uri' && !/\.(?!fold)[a-z\d]{2,5}$/i.test(value)) {
      const before = plain.slice(Math.max(0, index - 300), index)
      const isGraph =
        /\.fold\d+$/.test(value) || /faTabixAdapter["'`][^{}]*$/.test(before)
      add(`${value}.graph.bed.gz`, !isGraph)
    }
  }
  return found
}

// The graph files that the site's pages offer to download: each dataset's `filePrefix`
// with the endings listed under its `sizes`
export const filesOffered = text =>
  [...text.matchAll(/filePrefix:\s*'([^']+)'[^}]*?sizes: \{([^}]*)\}/g)]
    .flatMap(([, prefix, sizes]) =>
      [...sizes.matchAll(/'([^']+)':/g)].map(([, ending]) => prefix + ending),
    )
    .filter(kindOf)

// The kinds a file is held to, each with the gfa-to-tabix release that made it. A walk
// file made from a GFA of from-gaf's is held to that too, by the release its source
// names, or its builder where its command ran both. gfatools writes some bubble files,
// and a list of moved copies is made by this repository's own scripts: no release of
// gfa-to-tabix changes those
function madeBy(url, { source, builder, command }) {
  const kind = kindOf(url)
  const version = /gfa-to-tabix (\d+\.\d+\.\d+)/.exec(builder)?.[1]
  if (
    kind === 'moved copies' ||
    (kind === 'bubbles' && /^gfatools \d/.test(builder))
  ) {
    return []
  }
  if (kind !== 'walks' || !`${source} ${command}`.includes('from-gaf')) {
    return [{ kind, version }]
  }
  const lines = source.split(';').find(part => part.includes('from-gaf')) ?? ''
  const ran = command.includes('from-gaf') ? version : undefined
  return [
    { kind, version },
    { kind: 'from-gaf', version: /\d+\.\d+\.\d+/.exec(lines)?.[0] ?? ran },
  ]
}

const isWithdrawn = ({ change }) => change.startsWith('withdrawn:')

function datedFaults(url, row, changes) {
  return madeBy(url, row).flatMap(({ kind, version }) => {
    const ofKind = changes.filter(c => c.kind === kind)
    if (!version) {
      return {
        rule: 'recorded',
        what: `its row names no release of gfa-to-tabix that made its ${kind}: ${row.builder}`,
      }
    }
    if (!ofKind.length) {
      return {
        rule: 'dated',
        what: `gfa-to-tabix's docs/output-changes.tsv has no row for ${kind}`,
      }
    }
    const held = ofKind.findLast(c => !isLater(c.version, version))
    const last = ofKind.findLast(c => isLater(c.version, version))
    const faults = []
    if (held && isWithdrawn(held)) {
      faults.push({
        rule: 'withdrawn',
        what: `not to be read: gfa-to-tabix ${version} made it, and the ${kind} output of ${held.version} is ${held.change}`,
      })
    }
    if (last) {
      faults.push({
        rule: last.version,
        what: `out of date: gfa-to-tabix ${version} made it, and ${last.version} changed ${kind}: ${last.change}`,
      })
    }
    return faults
  })
}

// A walk file states nRuns:i: where its writer read a list of the gaps in the
// assemblies, so a row that says otherwise is another file's
function headerFault(header, { command, evidence }) {
  const marked = /\tnRuns:i:\d/.test(header)
  const listed = command.includes('--gaps')
  if (marked !== listed) {
    return `its header has ${marked ? 'an' : 'no'} nRuns:i:, and its row's command read ${listed ? 'a' : 'no'} list of gaps`
  }
  return listed || /no gap|no run of 10 N/.test(evidence)
    ? undefined
    : "its row's command read no list of gaps, and its evidence doesn't say that the assemblies have no gap"
}

function isNamed(url, readme) {
  const name = path.basename(url)
  const whole = name.replaceAll('.', String.raw`\.`)
  const endings = readme.matchAll(/(?<=\s)\.[\w.]+\.gz\b/g)
  return (
    new RegExp(String.raw`(?<![\w.-])${whole}(?!\w|\.\w)`).test(readme) ||
    // a list of files under one stem gives each one's ending alone
    [...endings].some(
      ([ending]) =>
        name.endsWith(ending) && readme.includes(name.slice(0, -ending.length)),
    )
  )
}

function fileFaults(url, { rows, changes, headers, readmes }) {
  const faults = []
  const row = rows.find(r => r.hosted_url === url)
  if (row) {
    faults.push(...datedFaults(url, row, changes))
    // a file from before the gaps were marked has nothing to state
    if (kindOf(url) === 'walks' && !faults.length) {
      const what = headerFault(headers[url], row)
      faults.push(...(what ? [{ rule: 'header', what }] : []))
    }
  } else {
    const what = 'no row in hosted-files.tsv says how it was built'
    faults.push({ rule: 'recorded', what })
  }
  if (readmes && !isNamed(url, readmes[url])) {
    faults.push({ rule: 'readme', what: 'no README hosted beside it names it' })
  }
  return faults
}

// Where what reads a place's files is too old for a change that one of them holds, and
// where it waits for a version that is not published yet, or that none is
function readerFaults(place, { rows, changes, readers, published }) {
  const made = place.reads.flatMap(url => {
    const row = rows.find(r => r.hosted_url === url)
    return row ? madeBy(url, row) : []
  })
  const isHeld = change =>
    !isWithdrawn(change) &&
    made.some(
      ({ kind, version }) =>
        kind === change.kind && version && !isLater(change.version, version),
    )
  const has = readers[place.reader] ?? {}
  const found = { faults: [], waits: [] }
  for (const change of changes.filter(isHeld)) {
    for (const reader of Object.keys(has)) {
      const what = `what gfa-to-tabix ${change.version} changed in ${change.kind} files`
      const least = change[reader]
      const name = READERS[reader]
      if (least === 'none') {
        found.waits.push(`no ${name} shows ${what} yet`)
      } else if (least !== '.' && isLater(least, has[reader] ?? '0')) {
        if (isLater(least, published[reader])) {
          found.waits.push(`${name} ${least}, which shows ${what}, is to come`)
        } else {
          found.faults.push(
            `${place.reader} has ${name} ${has[reader] ?? 'missing'}, and ${what} needs ${least}`,
          )
        }
      }
    }
  }
  return found
}

// A track that reads a tier as its graph has to name it as its `coarse` too, at every
// zoom. Without that the plugin takes it for a full graph, refuses a window over 5 Mb,
// and counts what is hidden, which a tier keeps no record of
function tierFaults({ base, texts }) {
  const at = uri => uri && URL.parse(uri, base)?.href
  return texts
    .flatMap(text => (base ? (JSON.parse(text).tracks ?? []) : []))
    .filter(
      ({ adapter: { uri, coarse } = {} }) =>
        /\.fold\d+$/.test(uri) &&
        (at(coarse?.uri) !== at(uri) || coarse.aboveBpPerPx !== 0),
    )
    .map(
      ({ trackId }) =>
        `${trackId} does not name its tier as its coarse at every zoom`,
    )
}

// Whether an exception lets a fault be: one of its file, or found where its place reads,
// that it names by the release whose change the file lacks or by the rule. `all` is for
// what is pinned. None lets a file or a config be gone or have other bytes
const lets = ({ file, allows }, fault) =>
  (file === fault.file || file === fault.place) &&
  !['size', 'served'].includes(fault.rule) &&
  (allows === 'all' || allows.split(' ').includes(fault.rule))

const own = (name, rule, what) => ({ file: name, place: name, rule, what })

// Every fault that no exception lets be, what an exception allows and nothing needs, and
// what waits for a reader. A place is a config, by the url it is hosted at, or another
// file of a repository. It `reads` graph files with its `reader`. A fault is a file's,
// once for each place that reads it, or a place's own
export function judge(facts) {
  const { places, rows, exceptions = [], sizes = {}, unserved = [] } = facts
  // a change can be in the table before its release is out to rebuild with
  const isOut = ({ version }) =>
    !facts.released || !isLater(version, facts.released)
  const known = { ...facts, changes: facts.changes.filter(isOut) }
  const coming = facts.changes
    .filter(change => !isOut(change))
    .map(c => `gfa-to-tabix ${c.version}, which changes ${c.kind}, is to come`)
  const read = places.map(place => readerFaults(place, known))
  const faults = [
    ...places.flatMap(({ name: place, reads }) =>
      reads.flatMap(file =>
        fileFaults(file, known).map(fault => ({ file, place, ...fault })),
      ),
    ),
    ...places.flatMap((place, i) => [
      ...read[i].faults.map(what => own(place.name, 'readers', what)),
      ...tierFaults(place).map(what => own(place.name, 'whole', what)),
    ]),
    ...rows
      .filter((r, i) => rows.findIndex(o => o.hosted_url === r.hosted_url) < i)
      .map(({ hosted_url: file }) => ({
        file,
        rule: 'recorded',
        what: 'two rows in hosted-files.tsv say how it was built',
      })),
    ...unserved.map(name =>
      own(name, 'served', 'jbrowse.org does not serve it'),
    ),
    ...Object.entries(sizes).map(([file, what]) => ({
      file,
      rule: 'size',
      what,
    })),
  ]
  // a file needs its exception only for the places that have none of their own
  const isNeeded = (exception, allows) =>
    faults.some(
      fault =>
        lets({ ...exception, allows }, fault) &&
        (fault.place === exception.file ||
          !exceptions.some(e => e.file === fault.place && lets(e, fault))),
    )
  return {
    faults: faults.filter(fault => !exceptions.some(e => lets(e, fault))),
    needless: exceptions.flatMap(e =>
      e.allows
        .split(' ')
        .filter(allows => !isNeeded(e, allows))
        .map(allows => ({ ...e, allows })),
    ),
    waits: [...new Set([...coming, ...read.flatMap(r => r.waits)])],
  }
}

const isStale = ({ what }) => /^out of date|^not to be read/.test(what)

// What to print: each file or place at fault once, with who reads it, and for a file to
// rebuild what its row says it was built from
export function report({ faults, needless, waits }, rows) {
  const lines = waits.map(wait => `waiting: ${wait}`)
  for (const [file, found] of Object.entries(
    Object.groupBy(faults, f => f.file),
  )) {
    const places = found.map(f => f.place).filter(p => p && p !== file)
    lines.push(
      '',
      file,
      ...new Set(found.map(f => `  ${f.what}`)),
      ...new Set(places.map(place => `  read by ${place}`)),
    )
    if (found.some(isStale)) {
      const { source, command } = rows.find(r => r.hosted_url === file)
      lines.push(`  source: ${source}`, `  command: ${command}`)
    }
  }
  for (const { file, allows, reason } of needless) {
    lines.push(
      '',
      file,
      `  needs no exception for \`${allows}\` any more, so take that off hosted-files-exceptions.tsv: ${reason}`,
    )
  }
  if (faults.some(isStale)) {
    lines.push(
      '',
      "To rebuild, gfa-to-tabix's scripts/build-hosted-graphs.sh has the graphs of its hosted-graphs.tsv, and a file's command the rest.",
      'Give a file with other bytes a new name, a row in hosted-files.tsv and a place in its README. The same bytes need only the new version in their row.',
    )
  }
  return lines
}

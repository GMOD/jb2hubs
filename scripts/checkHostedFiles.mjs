#!/usr/bin/env node
//
// checkHostedFiles.mjs
//
// Whether every graph file on jbrowse.org that a config, a tutorial, a page or a
// script reads, here and on jbrowse-components' main, is up to date, and so is what
// reads it. The rule for a file is at the top of hostedFiles.mjs.
//
//   recorded  each file read has a row in website/pangenome-config/hosted-files.tsv,
//             which says how it was built: source, builder, command, size, sha256
//   dated     no gfa-to-tabix release since its builder changed its kind, and its
//             builder's files of that kind are not withdrawn
//   header    a walk file states nRuns:i: where its row's command read a list of gaps
//   readme    a README hosted beside it, or in a folder above, names it
//   readers   what reads it shows the changes it holds, by the versions that
//             docs/output-changes.tsv names: the site's locked @gmod/gfa-tabix and
//             @jbrowse/bandage-core for its pages and scripts, and for the rest the
//             graph plugin that the config names, with the two it is built with. A
//             version that is not published yet is reported and fails nothing
//   whole     a track that reads a tier as its graph names it as its coarse too
//   served    jbrowse.org serves each config that reads one
//   size      each file read answers, and each row's url with the recorded byte count
//   sha256    with --sha256, the hosted bytes hash to the recorded value (downloads
//             every file, several GB)
//
// hosted-files-exceptions.tsv beside the rows lists what may fail and why. A line that
// nothing needs any more fails. Nothing excepts `served`, `size` and `sha256`.
//
// `--upload` asks only about the files that a config in website/pangenome-config names
// and its stamp, the copy last uploaded, does not, and allows no exception. upload.sh
// runs it, so that no config starts to read a file that fails, while a file that goes
// out of date where it is read already stops no upload.
//
// Exits 1 where something fails, and 2 where it could not find out.
//
// Usage: node scripts/checkHostedFiles.mjs [--sha256 | --upload]

import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { constants, gunzipSync } from 'node:zlib'

import {
  READERS,
  SITE,
  decoded,
  filesOffered,
  filesRead,
  judge,
  kindOf,
  report,
  table,
} from './hostedFiles.mjs'

const upload = process.argv.includes('--upload')
const root = path.join(import.meta.dirname, '..')
const configs = path.join(root, 'website/pangenome-config')
const theSite = 'the site'
const thePlugin = 'the graph plugin at '
const changesUrl =
  'https://raw.githubusercontent.com/GMOD/gfa-to-tabix/main/docs/output-changes.tsv'
// A branch's table at this url says what its release would put out of date
const planned = process.env.OUTPUT_CHANGES

const read = file => readFileSync(file, 'utf8')
const tableAt = file => table(read(path.join(configs, file)))

// What `value` makes of a url's answer, or undefined where there is none. A deadline on
// each try, and two more tries after a transient failure
async function ask(url, value, init, minutes = 1) {
  for (let tries = 1; ; tries++) {
    try {
      const signal = AbortSignal.timeout(minutes * 60_000)
      const res = await fetch(url, { signal, ...init })
      if (res.status === 404 || res.status === 410) {
        return undefined
      }
      if (!res.ok) {
        throw new Error(`answers ${res.status}`)
      }
      return await value(res)
    } catch (error) {
      if (tries === 3) {
        throw new Error(`${url} could not be read`, { cause: error })
      }
      await new Promise(resolve => setTimeout(resolve, tries * 3000))
    }
  }
}
const textAt = url => ask(url, res => res.text())
const lengthOf = url =>
  ask(url, res => res.headers.get('content-length'), { method: 'HEAD' })

async function needed(url) {
  const text = await textAt(url)
  if (!text) {
    throw new Error(`${url} is not there`)
  }
  return text
}

// The version of gfa-to-tabix that crates.io published last
async function lastRelease() {
  const versions = await needed('https://index.crates.io/gf/a-/gfa-to-tabix')
  return JSON.parse(versions.trimEnd().split('\n').at(-1)).vers
}

// The value of each item, by item, 16 at a time
async function each(items, value) {
  const found = {}
  const left = [...new Set(items)]
  const worker = async () => {
    for (let item = left.pop(); item !== undefined; item = left.pop()) {
      found[item] = await value(item)
    }
  }
  await Promise.all(Array.from({ length: 16 }, worker))
  return found
}

// A walk file's first line, from its first few kB
const headerOf = url =>
  ask(
    url,
    async res => {
      const start = Buffer.from(await res.arrayBuffer())
      const flush = { finishFlush: constants.Z_SYNC_FLUSH }
      return String(gunzipSync(start, flush)).split('\n', 1)[0]
    },
    { headers: { range: 'bytes=0-8191' } },
  )

async function sha256Of(res) {
  const hash = createHash('sha256')
  for await (const chunk of res.body) {
    hash.update(chunk)
  }
  return hash.digest('hex')
}

async function sizeFault(url, row) {
  const bytes = await lengthOf(url)
  if (bytes === undefined) {
    return 'is not hosted'
  }
  if (row && bytes !== row.bytes) {
    return `${bytes} bytes hosted, ${row.bytes} recorded`
  }
  if (row && process.argv.includes('--sha256')) {
    const got = await ask(url, sha256Of, {}, 60)
    return got === row.sha256 ? '' : `sha256 ${got}, recorded ${row.sha256}`
  }
  return ''
}

// Where jbrowse.org serves a config that is a file of a repository
function hostedAt(repository, file) {
  if (repository === 'jb2hubs') {
    const own = /^website\/pangenome-config\/([^/.][^/]*)\.json$/.exec(file)
    return own ? `${SITE}pangenome/${own[1]}/config.json` : undefined
  }
  if (/^demos\/.*\.json$/.test(file)) {
    return SITE + file
  }
  return /^test_data\/.*\.json$/.test(file)
    ? `${SITE}code/jb2/main/${file}`
    : undefined
}

function placeOf(repository, file, text, base = hostedAt(repository, file)) {
  const plugin =
    /(https:[^\s"'`]*graphgenomeviewer[^\s"'`]*?)\/dist\//.exec(text)?.[1] ??
    `${SITE}plugins/jbrowse-plugin-graphgenomeviewer/latest`
  return {
    name: base ?? `${repository}/${file}`,
    base,
    texts: [text],
    reader: repository === 'jb2hubs' && !base ? theSite : thePlugin + plugin,
  }
}

const graphFiles = String.raw`walksUri|[Gg]faTabixAdapter|\.(walks|graph\.bed|bubbles\.bed|events|paths\.bed)\.gz`
const configUrls = String.raw`https(://|%3A%2F%2F)jbrowse\.org(/|%2F)(demos|pangenome)(/|%2F)[A-Za-z0-9_./%-]*\.json`
// What may read a graph file, less tests, the generated hubs, and prose that names
// files of the past
const searched = [
  ...'json md mdx astro html yml sh py js mjs cjs ts tsx'
    .split(' ')
    .map(e => `*.${e}`),
  ...['*.test.*', '*README*', '*-uploaded*', 'agent-docs', 'hubs'].map(
    e => `:!${e}`,
  ),
]

const git = (dir, ...args) =>
  execFileSync('git', ['-C', dir, ...args], {
    encoding: 'utf8',
    maxBuffer: 1e9,
  })
    .trimEnd()
    .split('\n')

// The places of a repository that name a graph file, and the urls of the configs it
// names. `at` is a commit to search where the files are not checked out
function search(repository, dir, ...at) {
  const grep = (option, what) => {
    try {
      const pattern = ['-IE', '-e', what, ...at, '--', ...searched]
      return git(dir, 'grep', option, ...pattern)
    } catch (error) {
      // it found none
      if (error.status === 1) {
        return []
      }
      throw error
    }
  }
  const files = grep('-l', graphFiles).map(f => f.replace(/^HEAD:/, ''))
  if (at.length) {
    git(dir, 'checkout', '-q', ...at, '--', ...files)
  }
  return {
    urls: grep('-oh', configUrls).map(decoded),
    places: files.map(file =>
      placeOf(repository, file, read(path.join(dir, file))),
    ),
  }
}

// The places of both repositories, each config with the copy that jbrowse.org serves,
// and the configs served there that only a url in one of them names
async function everyPlace(jbrowse) {
  const from = 'https://github.com/GMOD/jbrowse-components'
  const some = ['--depth=1', '--no-checkout', '--filter=blob:limit=1m']
  git(jbrowse, 'clone', '-q', ...some, from, '.')
  const here = search('jb2hubs', root)
  const there = search('jbrowse-components', jbrowse, 'HEAD')
  const places = [...here.places, ...there.places]
  const urls = [
    ...here.urls,
    ...there.urls,
    ...places.flatMap(p => p.base ?? []),
  ]
  for (const [url, text] of Object.entries(await each(urls, textAt))) {
    const source = places.find(p => p.base === url)
    if (source) {
      source.texts.push(...(text ? [text] : []))
      source.unserved = !text
    } else if (new RegExp(graphFiles).test(text)) {
      places.push(placeOf('jbrowse-components', '', text, url))
    }
  }
  return places
}

// Each place with the files it reads, less those that its `stamp` names and the guesses
// that are no file
async function withReads(places, rows) {
  const named = places.map(({ texts, base, stamp = '' }) => {
    const before = filesRead(stamp, base)
    return texts
      .flatMap(text => [...filesRead(text, base)])
      .filter(([url]) => !before.has(url))
  })
  const recorded = new Set(rows.map(r => r.hosted_url))
  const guesses = named
    .flat()
    .flatMap(([url, guess]) => (guess && !recorded.has(url) ? [url] : []))
  const there = await each(
    guesses,
    async url => (await lengthOf(url)) !== undefined,
  )
  return places.map((place, i) => {
    const sure = new Set(named[i].flatMap(([url, guess]) => (guess ? [] : url)))
    const urls = [...new Set(named[i].map(([url]) => url))]
    return {
      ...place,
      reads: urls.filter(url => sure.has(url) || there[url] !== false),
    }
  })
}

function downloads() {
  const file = 'website/src/pangenome/pangenomeDataset.ts'
  return {
    name: `the downloads that jb2hubs/${file} lists`,
    texts: [],
    reads: filesOffered(read(path.join(root, file))),
  }
}

// The configs that upload.sh uploads, each with its stamp, the copy last uploaded
function toUpload() {
  return readdirSync(configs)
    .filter(file => /^[^.].*\.json$/.test(file))
    .map(file => {
      const stamp = path.join(
        configs,
        `.${file.replace(/\.json$/, '-uploaded.json')}`,
      )
      const text = read(path.join(configs, file))
      return {
        ...placeOf('jb2hubs', `website/pangenome-config/${file}`, text),
        stamp: existsSync(stamp) ? read(stamp) : '',
      }
    })
}

// By file, the text of the hosted READMEs that name it if any does: its own, and those
// that jbrowse-components keeps for its folder and the ones above
async function readmesOf(files, jbrowse) {
  const kept = git(jbrowse, 'ls-tree', '-r', '--name-only', 'HEAD', 'demos')
    .filter(name => name.endsWith('README.txt'))
    .map(name => SITE + name)
  const near = file => [
    file.replace(/\.(\w+\.bed|walks|events)\.gz$/, '.README.txt'),
    ...kept.filter(readme => file.startsWith(`${path.dirname(readme)}/`)),
  ]
  const hosted = await each(files.flatMap(near), textAt)
  return Object.fromEntries(
    files.map(file => [
      file,
      near(file)
        .map(readme => hosted[readme] ?? '')
        .join('\n'),
    ]),
  )
}

// The version of each package that a reader has: the site's lockfile's, and the graph
// plugin's own with the lowest of those it is built with
async function versionsOf(reader) {
  if (reader === theSite) {
    const lock = read(path.join(root, 'pnpm-lock.yaml'))
    const website = /^ {2}website:\n([\s\S]*?)^ {2}\S/m.exec(lock)[1]
    const locked = name =>
      /version: (\d+\.\d+\.\d+)/.exec(website.split(`'${name}':\n`)[1])[1]
    return {
      'gfa-tabix': locked(READERS['gfa-tabix']),
      'bandage-core': locked(READERS['bandage-core']),
    }
  }
  const about = `${reader.slice(thePlugin.length)}/package.json`
  const plugin = JSON.parse(await needed(about))
  const builtWith = { ...plugin.dependencies, ...plugin.devDependencies }
  const lowest = name => /\d+\.\d+\.\d+/.exec(builtWith[name])?.[0]
  return {
    'graph-plugin': plugin.version,
    'gfa-tabix': lowest(READERS['gfa-tabix']),
    'bandage-core': lowest(READERS['bandage-core']),
  }
}

// Everything that judge() asks about the files that these places read
async function factsAbout(places, rows, jbrowse) {
  const files = [...new Set(places.flatMap(p => p.reads))]
  const rowOf = Object.fromEntries(rows.map(r => [r.hosted_url, r]))
  const [changes, released, headers, readers, published, readmes, sizes] =
    await Promise.all([
      needed(planned ?? changesUrl).then(table),
      planned ? undefined : lastRelease(),
      each(
        files.filter(url => kindOf(url) === 'walks'),
        headerOf,
      ),
      each(
        places.flatMap(p => p.reader ?? []),
        versionsOf,
      ),
      each(Object.keys(READERS), async reader => {
        const latest = `https://registry.npmjs.org/${READERS[reader]}/latest`
        return JSON.parse(await needed(latest)).version
      }),
      upload ? undefined : readmesOf(files, jbrowse),
      each([...files, ...(upload ? [] : Object.keys(rowOf))], url =>
        sizeFault(url, rowOf[url]),
      ),
    ])
  return {
    changes,
    released,
    headers,
    readers,
    published,
    readmes,
    sizes: Object.fromEntries(Object.entries(sizes).filter(([, f]) => f)),
    unserved: places.filter(p => p.unserved).map(p => p.name),
  }
}

// Prints what fails, and whether anything does
async function check(jbrowse) {
  const rows = tableAt('hosted-files.tsv')
  const found = upload
    ? await withReads(toUpload(), rows)
    : [...(await withReads(await everyPlace(jbrowse), rows)), downloads()]
  const places = found.filter(place => place.reads.length)
  const files = new Set(places.flatMap(p => p.reads)).size
  if (upload && !files) {
    console.log('no config here starts to read a graph file')
    return false
  }
  // a search that finds nothing where some have always been is a broken one
  const empty = [
    `${SITE}demos/`,
    `${SITE}pangenome/`,
    'jb2hubs/website/src/',
    'jbrowse-components/website/docs/',
  ].filter(start => !places.some(p => p.name.startsWith(start)))
  if (!upload && empty.length) {
    throw new Error(`no graph file is read in ${empty.join(', ')}`)
  }
  const exceptions = upload ? [] : tableAt('hosted-files-exceptions.tsv')
  const facts = await factsAbout(places, rows, jbrowse)
  const verdict = judge({ places, rows, exceptions, ...facts })
  const failed = verdict.faults.length + verdict.needless.length > 0
  const lines = [
    ...report(verdict, rows),
    '',
    `${files} graph files ${upload ? 'newly named' : 'read'} in ${places.length} places, ${rows.length} rows, ${exceptions.length} exceptions: ${failed ? 'FAILED' : 'all up to date'}`,
  ]
  console.log(lines.join('\n'))
  return failed
}

const jbrowse = mkdtempSync(path.join(tmpdir(), 'jbrowse-components-'))
try {
  process.exitCode = (await check(jbrowse)) ? 1 : 0
} catch (error) {
  console.error('could not check the hosted files:', error)
  process.exitCode = 2
} finally {
  rmSync(jbrowse, { recursive: true, force: true })
}

// checkHostedFiles.mjs itself, over two small repositories and a stand-in for the web:
// what it exits with where nothing is wrong, where something is, and where it could not
// find out. hostedFiles.test.mjs plants a fault for each rule.
// Run: node --test scripts/checkHostedFiles.test.mjs

import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { test } from 'node:test'

const site = 'https://jbrowse.org/'
const fly = `${site}demos/fly/fly`
const plugin = `${site}plugins/jbrowse-plugin-graphgenomeviewer/latest`
const table =
  'https://raw.githubusercontent.com/GMOD/gfa-to-tabix/main/docs/output-changes.tsv'
const npm = 'https://registry.npmjs.org/'
const crate = 'https://index.crates.io/gf/a-/gfa-to-tabix'
const walks = `${fly}.dm6.walks.gz`
const tier = `${fly}.fold10000.graph.bed.gz`
const index = `${fly}.graph.bed.gz`

const tsv = lines => lines.map(line => `${line.join('\t')}\n`).join('')
const config = (walksUri, uri) =>
  JSON.stringify({
    plugins: [{ esmUrl: `${plugin}/dist/x.esm.js` }],
    tracks: [
      {
        trackId: 'graph',
        adapter: {
          type: 'GfaTabixAdapter',
          walksUri,
          coarse: { uri, aboveBpPerPx: 9 },
        },
      },
      // a prefix that is no graph's
      { trackId: 'names', adapter: { type: 'OtherAdapter', uri: 'names' } },
    ],
  })
const both = config(`${fly}.dm6`, `${fly}.fold10000`)

// Two repositories and a web where every file read is up to date. The web has each url's
// text, or its status where that is a number
const good = () => ({
  jb2hubs: {
    'pnpm-lock.yaml': `importers:

  website:
    dependencies:
      '@gmod/gfa-tabix':
        specifier: ^14.5.0
        version: 14.5.0
      '@jbrowse/bandage-core':
        specifier: ^40.1.1
        version: 40.1.1(react@19.0.0)

  website/lanes: {}
`,
    'website/src/pangenome/pangenomeDataset.ts': `{
  walksUrl: '${walks}',
  filePrefix: '${fly}',
  sizes: { '.graph.bed.gz': 5 },
}`,
    'website/pangenome-config/fly.json': both,
    'website/pangenome-config/.fly-uploaded.json': both,
    'website/pangenome-config/hosted-files.tsv': tsv([
      ['hosted_url', 'bytes', 'sha256', 'source', 'builder', 'command'],
      [walks, '30', '', 'fly.gfa', 'gfa-to-tabix 6.8.0', '--walks --gaps'],
      [tier, '4', '', 'fly.gfa', 'gfa-to-tabix 6.8.0', 'fold'],
      [index, '5', '', 'fly.gfa', 'gfa-to-tabix 6.8.0', ''],
    ]),
    'website/pangenome-config/hosted-files-exceptions.tsv':
      'file\tallows\treason\n',
  },
  jbrowse: {
    'demos/fly/config.json': config('fly.dm6', 'fly.fold10000'),
    'demos/fly/README.txt': 'its hosted copy counts, and this one does not',
    'website/docs/tutorials/fly.md': `[walks](${walks}), and [a demo](https://jbrowse.org/code/jb2/main/?config=${encodeURIComponent(`${site}demos/paper/config.json`)})`,
  },
  web: {
    [walks]: '#walks\tformat:i:8\tnRuns:i:2\n',
    [tier]: 'tier',
    [index]: 'index',
    [`${site}demos/fly/README.txt`]:
      'fly.dm6.walks.gz\n fly.fold10000.graph.bed.gz',
    // the index is named by a README of its own
    [`${fly}.README.txt`]: 'fly.graph.bed.gz',
    [`${site}demos/fly/config.json`]: config('fly.dm6', 'fly.fold10000'),
    [`${site}demos/paper/config.json`]: config(
      `${fly}.dm6`,
      `${fly}.fold10000`,
    ),
    [`${site}pangenome/fly/config.json`]: both,
    [`${plugin}/package.json`]: JSON.stringify({
      version: '14.5.0',
      devDependencies: {
        '@gmod/gfa-tabix': '^14.5.0',
        '@jbrowse/bandage-core': '^40.1.1',
      },
    }),
    [`${npm}@gmod/gfa-tabix/latest`]: '{"version":"14.5.0"}',
    [`${npm}@jbrowse/bandage-core/latest`]: '{"version":"40.1.5"}',
    [`${npm}jbrowse-plugin-graphgenomeviewer/latest`]: '{"version":"14.5.3"}',
    [crate]: '{"vers":"6.4.1"}\n{"vers":"6.8.2"}\n',
    [table]: tsv([
      [
        'kind',
        'version',
        'gfa-tabix',
        'bandage-core',
        'graph-plugin',
        'change',
      ],
      ['index', '6.0.0', '.', '.', '.', 'turned segments'],
      ['walks', '6.8.0', '14.5.0', '40.1.0', '14.5.0', 'lines end at gaps'],
      ['tier', '6.8.0', '.', '.', '.', 'no links at gaps'],
    ]),
  },
})

// In place of the web, with no wait between tries. A walk file is gzipped
const standIn = `
import { appendFileSync, readFileSync } from 'node:fs'
import { gzipSync } from 'node:zlib'
const web = JSON.parse(readFileSync(process.env.WEB, 'utf8'))
globalThis.setTimeout = run => setImmediate(run)
globalThis.fetch = async (url, { method } = {}) => {
  appendFileSync(process.env.WEB + '.asked', url + '\\n')
  const text = web[url] ?? 404
  if (typeof text === 'number') {
    return new Response(null, { status: text })
  }
  const body = url.endsWith('.walks.gz') ? gzipSync(text) : text
  const length = url.endsWith('.walks.gz') ? '30' : String(text.length)
  const headers = { 'content-length': length }
  return new Response(method === 'HEAD' ? null : body, { headers })
}
`

function run(plant, ...args) {
  const world = good()
  plant(world)
  const dir = mkdtempSync(path.join(tmpdir(), 'hosted-files-'))
  try {
    for (const [name, files] of Object.entries({
      jb2hubs: world.jb2hubs,
      jbrowse: world.jbrowse,
    })) {
      for (const [file, text] of Object.entries(files)) {
        mkdirSync(path.dirname(path.join(dir, name, file)), { recursive: true })
        writeFileSync(path.join(dir, name, file), text)
      }
      const git = (...rest) =>
        execFileSync('git', ['-C', path.join(dir, name), ...rest])
      git('init', '-q')
      git('add', '.')
      git('-c', 'user.name=x', '-c', 'user.email=x', 'commit', '-qm', 'x')
    }
    for (const script of ['checkHostedFiles.mjs', 'hostedFiles.mjs']) {
      cpSync(
        path.join(import.meta.dirname, script),
        path.join(dir, 'jb2hubs/scripts', script),
      )
    }
    writeFileSync(path.join(dir, 'web.json'), JSON.stringify(world.web))
    writeFileSync(path.join(dir, 'web.json.asked'), '')
    writeFileSync(path.join(dir, 'standIn.mjs'), standIn)
    const { status, stdout, stderr } = spawnSync(
      process.execPath,
      [
        '--import',
        path.join(dir, 'standIn.mjs'),
        path.join(dir, 'jb2hubs/scripts/checkHostedFiles.mjs'),
        ...args,
      ],
      {
        encoding: 'utf8',
        env: {
          ...process.env,
          OUTPUT_CHANGES: undefined,
          WEB: path.join(dir, 'web.json'),
          GIT_CONFIG_COUNT: '1',
          GIT_CONFIG_KEY_0: `url.file://${dir}/jbrowse.insteadOf`,
          GIT_CONFIG_VALUE_0: 'https://github.com/GMOD/jbrowse-components',
        },
      },
    )
    const asked = readFileSync(path.join(dir, 'web.json.asked'), 'utf8')
    return { status, said: stdout + stderr, asked }
  } finally {
    rmSync(dir, { recursive: true })
  }
}

const rows = 'website/pangenome-config/hosted-files.tsv'
const exceptions = 'website/pangenome-config/hosted-files-exceptions.tsv'
const old = `${site}demos/old/old`
// a row for an old tier, which something then reads
const withOld = w => {
  w.jb2hubs[rows] += tsv([
    [
      `${old}.fold10000.graph.bed.gz`,
      '3',
      '',
      'g',
      'gfa-to-tabix 6.4.1',
      'fold',
    ],
  ])
  w.web[`${old}.fold10000.graph.bed.gz`] = 'old'
  w.web[`${old}.fold10000.README.txt`] = 'old.fold10000.graph.bed.gz'
}

const cases = {
  'nothing wrong': [() => {}, 0, /3 graph files read in 6 places, 3 rows/],
  'an old tier in a config that only a link in a tutorial names': [
    w => {
      withOld(w)
      w.web[`${site}demos/paper/config.json`] = config('x', `${old}.fold10000`)
      w.web[`${site}demos/paper/x.walks.gz`] = 'x'
    },
    1,
    /old\.fold10000\.graph\.bed\.gz\n {2}out of date[^\n]*\n {2}read by \S*demos\/paper\/config\.json/,
  ],
  'an old tier in a script that nobody listed': [
    w => {
      withOld(w)
      w.jbrowse['scripts/new.py'] =
        `G = '${old}'\nc = {'uri': f'{G}.fold10000.graph.bed.gz'}\n`
    },
    1,
    /read by jbrowse-components\/scripts\/new\.py/,
  ],
  'an old tier in the served copy of a config alone': [
    w => {
      withOld(w)
      w.web[`${site}pangenome/fly/config.json`] = config(
        `${fly}.dm6`,
        `${old}.fold10000`,
      )
    },
    1,
    /read by \S*pangenome\/fly\/config\.json/,
  ],
  'a tier that is not hosted': [
    w =>
      (w.jb2hubs['website/pangenome-config/fly.json'] = config(
        `${fly}.dm6`,
        `${fly}.fold1000`,
      )),
    1,
    /fly\.fold1000\.graph\.bed\.gz\n(.*\n)*? {2}is not hosted/,
  ],
  'a file gone that an exception is for': [
    w => {
      w.web[tier] = 404
      w.jb2hubs[exceptions] += `${tier}\tall\tbeing rebuilt\n`
    },
    1,
    /is not hosted/,
  ],
  'a file of another size': [
    w => (w.web[tier] = 'other'),
    1,
    /5 bytes hosted, 4 recorded/,
  ],
  'a config that is not served': [
    w => (w.web[`${site}demos/fly/config.json`] = 404),
    1,
    /demos\/fly\/config\.json\n {2}jbrowse\.org does not serve it/,
  ],
  'a locked reader that is behind': [
    w =>
      (w.jb2hubs['pnpm-lock.yaml'] = w.jb2hubs['pnpm-lock.yaml'].replace(
        'version: 14.5.0',
        'version: 14.4.2',
      )),
    1,
    /the site has @gmod\/gfa-tabix 14\.4\.2/,
  ],
  'a plugin pinned elsewhere that is behind': [
    w => {
      const at = 'https://unpkg.com/jbrowse-plugin-graphgenomeviewer@14.4.0'
      for (const files of [w.jbrowse, w.web]) {
        const file =
          files === w.web
            ? `${site}demos/fly/config.json`
            : 'demos/fly/config.json'
        files[file] = files[file].replace(plugin, at)
      }
      w.web[`${at}/package.json`] = w.web[`${plugin}/package.json`].replace(
        '14.5.0',
        '14.4.0',
      )
    },
    1,
    /@14\.4\.0 has jbrowse-plugin-graphgenomeviewer 14\.4\.0/,
  ],
  'no README that names a file': [
    w => (w.web[`${fly}.README.txt`] = 404),
    1,
    /fly\.graph\.bed\.gz\n {2}no README/,
  ],
  'a change of a release to come': [
    w => (w.web[table] += tsv([['tier', '6.8.4', '.', '.', '.', 'more']])),
    0,
    /waiting: gfa-to-tabix 6\.8\.4, which changes tier, is to come/,
  ],
  'a release that changed tiers since': [
    w => {
      w.web[table] += tsv([['tier', '6.8.4', '.', '.', '.', 'more']])
      w.web[crate] += '{"vers":"6.8.4"}\n'
    },
    1,
    /out of date: gfa-to-tabix 6\.8\.0 made it, and 6\.8\.4 changed tier: more/,
  ],
  'npm down': [
    w => (w.web[`${npm}@jbrowse/bandage-core/latest`] = 503),
    2,
    /could not check the hosted files[^]*bandage-core\/latest could not be read/,
  ],
  'a table that is gone': [w => (w.web[table] = 404), 2, /is not there/],
  'a search that finds no tutorial': [
    w => (w.jbrowse['website/docs/tutorials/fly.md'] = 'nothing'),
    2,
    /no graph file is read in jbrowse-components\/website\/docs/,
  ],
}
for (const [what, [plant, status, says]] of Object.entries(cases)) {
  test(`exits ${String(status)}: ${what}`, () => {
    const got = run(plant)
    assert.match(got.said, says)
    assert.equal(got.status, status)
  })
}

const own = 'website/pangenome-config'
const uploads = {
  'a config that is as uploaded, with a file out of date and the web down': [
    w => {
      w.jb2hubs[rows] = w.jb2hubs[rows].replaceAll('6.8.0', '6.4.1')
      w.web = {}
    },
    0,
    /no config here starts to read a graph file/,
  ],
  'a changed config that reads the same files': [
    w => (w.jb2hubs[`${own}/fly.json`] = both.replace('"graph"', '"new"')),
    0,
    /no config here starts to read a graph file/,
  ],
  'a new config of files up to date': [
    w => (w.jb2hubs[`${own}/new.json`] = both),
    0,
    /2 graph files newly named in 1 places[^]*all up to date/,
  ],
  'a config that starts to read an old file': [
    w => {
      withOld(w)
      w.jb2hubs[`${own}/fly.json`] = config(`${fly}.dm6`, `${old}.fold10000`)
      w.jb2hubs[exceptions] += `${old}.fold10000.graph.bed.gz\t6.8.0\twhy\n`
    },
    1,
    /1 graph files newly named in 1 places[^]*FAILED/,
  ],
  'a new config of any name, with an old file': [
    w => {
      withOld(w)
      w.jb2hubs[`${own}/HG002v1.1.json`] = config(
        `${fly}.dm6`,
        `${old}.fold10000`,
      )
    },
    1,
    /read by \S*pangenome\/HG002v1\.1\/config\.json/,
  ],
  'a config that starts to read a tier that is not hosted': [
    w =>
      (w.jb2hubs[`${own}/fly.json`] = config(`${fly}.dm6`, `${fly}.fold1000`)),
    1,
    /is not hosted/,
  ],
  'a config that starts to read a file, with the web down': [
    w => {
      w.jb2hubs[`${own}/new.json`] = both
      w.web = Object.fromEntries(Object.keys(w.web).map(url => [url, 503]))
    },
    2,
    /could not check the hosted files/,
  ],
}
for (const [what, [plant, status, says]] of Object.entries(uploads)) {
  test(`--upload exits ${String(status)}: ${what}`, () => {
    const got = run(plant, '--upload')
    assert.match(got.said, says)
    assert.equal(got.status, status)
    // nothing has to answer for a config that starts to read nothing
    assert.equal(got.asked === '', got.said.includes('no config here'))
  })
}

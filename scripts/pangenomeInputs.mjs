#!/usr/bin/env node
// The inputs the /pangenomes browser checks judge, one line each, for
// pangenomeGate.sh to hash: every source file the pages, the lanes app and the
// check scripts import (esbuild's metafile of their import closure, so a
// stylesheet, a layout or a hubtools module the pages reach counts), the
// pangenome configs less their upload stamps, the build configs, and the
// lockfile's resolution of every package the website, the lanes app and
// hubtools install, by version and integrity. `*.test.*` and `*.md` files are
// left out. A line is a path relative to the repository, or a package, never a
// clock or an absolute path, so the laptop and ada print the same lines.
//
// Usage: node scripts/pangenomeInputs.mjs          # `<sha256>  <path>` and `lock …` lines
//        node scripts/pangenomeInputs.mjs --files  # the source paths only
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

import { build } from 'esbuild'

const root = path.resolve(import.meta.dirname, '..')

// What the checks load: the two pages, the lanes app, and the check scripts
const ENTRIES = [
  'website/src/pages/pangenomes/[dataset].astro',
  'website/src/pages/pangenomes/index.astro',
  'website/pangenome-lanes/src/main.tsx',
  'scripts/checkPangenomeGraphs.mjs',
  'scripts/checkPangenomeLaunches.mjs',
  'scripts/checkPangenomeChanges.mjs',
]

// What builds them, and what the closure cannot see: the configs the pages
// read from the bucket, website/src/pangenome whole, which the check scripts
// import by computed name, and the change check's list of problems found,
// which it reads as a file
const ALSO = [
  'website/astro.config.mjs',
  'website/astroBuild.sh',
  'website/pangenome-lanes/index.html',
  'website/pangenome-lanes/vite.config.ts',
  'website/src/pangenome',
  'website/pangenome-config',
  'scripts/pangenomeGate.sh',
  'scripts/pangenomeInputs.mjs',
  'scripts/pangenomeUndrawnChanges.json',
]

// The lockfile importers whose packages reach the pages, and the root packages
// the check scripts import
const IMPORTERS = ['website', 'website/pangenome-lanes', 'hubtools']
const ROOT_PACKAGES = ['puppeteer-core']

const WORKSPACE = new Set(
  ['website', 'website/pangenome-lanes', 'hubtools'].map(
    dir =>
      JSON.parse(fs.readFileSync(path.join(root, dir, 'package.json'), 'utf8'))
        .name,
  ),
)

const leftOut = file =>
  /(^|\/)[^/]*\.test\.[^/]*$|\.md$|(^|\/)known-places\.tsv$|(^|\/)\.[^/]*-uploaded(\.json)?$/.test(
    file,
  )

// An .astro file's imports are in its frontmatter and its <script> blocks,
// whose bodies esbuild cannot parse (a frontmatter may return), so it reads
// their import statements alone; the .astro file itself is an input
const astro = {
  name: 'astro',
  setup(b) {
    b.onLoad({ filter: /\.astro$/ }, ({ path: file }) => {
      const text = fs.readFileSync(file, 'utf8')
      const front = /^---\n([\s\S]*?)\n---/.exec(text)?.[1] ?? ''
      const scripts = [
        ...text.matchAll(
          /<script(?![^>]*\bis:inline)[^>]*>([\s\S]*?)<\/script>/g,
        ),
      ].map(m => m[1])
      // Each as a bare import, since TypeScript drops an import whose
      // bindings it sees no use of, and a component is used in the template
      const specifiers = [front, ...scripts].flatMap(code =>
        [
          ...code.matchAll(
            /^\s*(?:import|export)\s+(?!type\s)(?:[^'"`;]*?\sfrom\s+)?(['"])([^'"]+)\1/gm,
          ),
          ...code.matchAll(/\bimport\(\s*(['"])([^'"]+)\1\s*\)/g),
        ].map(m => m[2]),
      )
      return {
        contents: specifiers
          .map(s => `import ${JSON.stringify(s)};`)
          .join('\n'),
        loader: 'ts',
      }
    })
  },
}

// A package is the lockfile's to hash, so the closure stops at it; a workspace
// package's source is followed. Vite's `?raw`/`?url` suffixes and Astro's
// virtual modules are read as the files they name, or left out
const packages = {
  name: 'packages',
  setup(b) {
    b.onResolve({ filter: /^[^./]/ }, ({ path: spec }) => {
      const name = spec.startsWith('@')
        ? spec.split('/').slice(0, 2).join('/')
        : spec.split('/')[0]
      return WORKSPACE.has(name) ? undefined : { path: spec, external: true }
    })
    b.onResolve({ filter: /\?/ }, async ({ path: spec, resolveDir, kind }) => {
      const resolved = await b.resolve(spec.replace(/\?.*$/, ''), {
        resolveDir,
        kind,
      })
      return { ...resolved, pluginData: 'asset' }
    })
    b.onLoad({ filter: /.*/ }, ({ pluginData }) =>
      pluginData === 'asset' ? { contents: '', loader: 'empty' } : undefined,
    )
  },
}

const closure = async () => {
  const { metafile } = await build({
    absWorkingDir: root,
    entryPoints: ENTRIES,
    bundle: true,
    write: false,
    metafile: true,
    outdir: 'out',
    platform: 'node',
    format: 'esm',
    logLevel: 'silent',
    jsx: 'automatic',
    loader: {
      '.svg': 'empty',
      '.png': 'empty',
      '.jpg': 'empty',
      '.webp': 'empty',
      '.woff': 'empty',
      '.woff2': 'empty',
      '.json': 'json',
    },
    plugins: [astro, packages],
  })
  return Object.keys(metafile.inputs).filter(f => !f.includes('node_modules'))
}

const tracked = paths =>
  execFileSync(
    'git',
    ['ls-files', '-co', '--exclude-standard', '--', ...paths],
    {
      cwd: root,
      encoding: 'utf8',
    },
  )
    .split('\n')
    .filter(Boolean)

const unquote = s => s.replace(/^'(.*)'$/, '$1')

// pnpm-lock.yaml v9, read for three things: an importer's dependencies, a
// snapshot's dependencies, and a package's integrity
function readLock() {
  const lines = fs
    .readFileSync(path.join(root, 'pnpm-lock.yaml'), 'utf8')
    .split('\n')
  const importers = {}
  const snapshots = {}
  const integrity = {}
  let section
  let key
  let group
  let dep
  for (const line of lines) {
    if (/^\S/.test(line)) {
      section = line.replace(/:.*$/, '')
      continue
    }
    const m = /^( *)(.*?):(?: (.*))?$/.exec(line)
    if (!m) {
      continue
    }
    const [, indent, rawName, value] = m
    const name = unquote(rawName)
    const depth = indent.length / 2
    if (depth === 1) {
      key = name
      group = undefined
      if (section === 'importers') {
        importers[key] = {}
      } else if (section === 'snapshots') {
        snapshots[key] = {}
      }
      continue
    }
    if (section === 'packages' && depth === 2 && name === 'resolution') {
      integrity[key] = /integrity: ([^,}]+)/.exec(value)?.at(1) ?? value
    } else if (section === 'importers') {
      if (depth === 2) {
        group = name
      } else if (depth === 3) {
        dep = name
        importers[key][`${group} ${dep}`] = {}
      } else if (depth === 4) {
        importers[key][`${group} ${dep}`][name] = value
      }
    } else if (section === 'snapshots') {
      if (depth === 2) {
        group = /[dD]ependencies$/.test(name) ? name : undefined
      } else if (depth === 3 && group) {
        snapshots[key][name] = unquote(value)
      }
    }
  }
  return { importers, snapshots, integrity }
}

function lockLines() {
  const { importers, snapshots, integrity } = readLock()
  const out = []
  const queue = []
  for (const importer of IMPORTERS) {
    const deps = importers[importer]
    if (!deps) {
      throw new Error(`pnpm-lock.yaml has no importer ${importer}`)
    }
    for (const [dep, { specifier, version }] of Object.entries(deps)) {
      out.push(`lock importer ${importer} ${dep} ${specifier} ${version}`)
      queue.push(`${dep.split(' ')[1]}@${version}`)
    }
  }
  for (const name of ROOT_PACKAGES) {
    const found = Object.entries(importers['.']).find(
      ([dep]) => dep.split(' ')[1] === name,
    )
    if (!found) {
      throw new Error(`pnpm-lock.yaml's root importer has no ${name}`)
    }
    out.push(
      `lock importer . ${found[0]} ${found[1].specifier} ${found[1].version}`,
    )
    queue.push(`${name}@${found[1].version}`)
  }
  const seen = new Set()
  while (queue.length) {
    const snapshot = queue.pop()
    if (seen.has(snapshot) || /@link:/.test(snapshot)) {
      continue
    }
    seen.add(snapshot)
    const pkg = snapshot.replace(/\(.*$/, '')
    if (!(snapshot in snapshots) && !(pkg in integrity)) {
      throw new Error(`pnpm-lock.yaml resolves no ${snapshot}`)
    }
    out.push(`lock package ${snapshot} ${integrity[pkg] ?? 'none'}`)
    for (const [dep, version] of Object.entries(snapshots[snapshot] ?? {})) {
      queue.push(`${dep}@${version}`)
    }
  }
  return out
}

const files = [
  ...new Set([...(await closure()), ...tracked([...ENTRIES, ...ALSO])]),
]
  .filter(f => !leftOut(f) && fs.statSync(path.join(root, f)).isFile())
  .toSorted()

if (process.argv.includes('--files')) {
  console.log(files.join('\n'))
} else {
  const sha = f =>
    createHash('sha256')
      .update(fs.readFileSync(path.join(root, f)))
      .digest('hex')
  const lines = [
    ...files.map(f => `${sha(f)}  ${f}`),
    ...lockLines().toSorted(),
  ]
  console.log(lines.join('\n'))
}

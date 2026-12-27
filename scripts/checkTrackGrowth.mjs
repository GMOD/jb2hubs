#!/usr/bin/env node
//
// checkTrackGrowth.mjs
//
// Stops a deploy whose build gave one config many new tracks, so a person
// decides whether readers should scroll past them. UCSC adds sets of one track
// per sample, and the converter lists whatever trackDb does: on 2026-12-23 a
// routine run took hg38 from 573 tracks to 1179, 581 of them TAD calls, and it
// went out unseen.
//
// The baseline is the last commit: run.sh commits hubs/ and
// ucsc2jbrowse/configs/ only after it uploads them, so HEAD is what shipped,
// and a run this stops compares against the same baseline when it is retried.
//
// It counts trackIds a config has that its committed version lacks, never the
// net change: a run that retires one set and dumps another still stops. A
// config with no committed version is new, so it is reported and never blocked.
//
// Over 2026-10-14 to 2026-12-25 a limit of 25 would have stopped 3 of the 60
// runs that changed a UCSC config (15 main assemblies counted).
//
// Usage:
//   node scripts/checkTrackGrowth.mjs [--max 25] [--base HEAD] [--root DIR]
//   ACCEPT_NEW_TRACKS="hg38 mm10" node scripts/checkTrackGrowth.mjs
//
// Exit 0 clean or accepted, 1 a config grew past the limit, 2 the check could
// not run.
//
import { execFileSync, spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { buffer } from 'node:stream/consumers'
import { parseArgs } from 'node:util'

const { values } = parseArgs({
  options: {
    max: { type: 'string', default: '25' },
    base: { type: 'string', default: 'HEAD' },
    root: { type: 'string', default: path.join(import.meta.dirname, '..') },
    'min-configs': { type: 'string', default: '100' },
  },
})
const max = Number(values.max)
const { base, root } = values

const UCSC = 'ucsc2jbrowse/configs'
const HUBS = 'hubs'

// A converter change rewrites all 55,000 hubs. Old versions are read this many
// at a time, which bounds the memory that takes, in this many lanes.
const BATCH = 500
const LANES = 4

function refuse(message) {
  console.error(`cannot check track growth: ${message}`)
  process.exit(2)
}

function paths(args) {
  try {
    return execFileSync('git', args, {
      cwd: root,
      maxBuffer: 2 ** 30,
      stdio: ['ignore', 'pipe', 'inherit'],
    })
      .toString()
      .split('\0')
      .filter(Boolean)
  } catch (e) {
    refuse(`git ${args[0]} failed (${e.message})`)
  }
}

function isConfig(file) {
  return file.startsWith(`${UCSC}/`)
    ? file.endsWith('.json')
    : path.basename(file) === 'config.json'
}

function nameOf(file) {
  return file.startsWith(`${UCSC}/`)
    ? path.basename(file, '.json')
    : path.basename(path.dirname(file))
}

// `git cat-file --batch` answers each request with "<sha> blob <size>\n", the
// bytes and a newline, in the order asked
async function committed(files) {
  const child = spawn('git', ['cat-file', '--batch', '--buffer'], {
    cwd: root,
    stdio: ['pipe', 'pipe', 'inherit'],
  })
  child.stdin.end(files.map(f => `${base}:${f}\n`).join(''))
  const out = await buffer(child.stdout)
  let at = 0
  return files.map(file => {
    const eol = out.indexOf('\n', at)
    const header = out.toString('utf8', at, eol)
    const size = Number(/ blob (\d+)$/.exec(header)?.[1] ?? Number.NaN)
    if (Number.isNaN(size)) {
      refuse(`git has no ${base}:${file} (${header})`)
    }
    at = eol + 1 + size + 1
    return out.toString('utf8', eol + 1, eol + 1 + size)
  })
}

function tracksOf(text, file) {
  let config
  try {
    config = JSON.parse(text)
  } catch (e) {
    refuse(`${file} is not JSON (${e.message})`)
  }
  return config.tracks ?? []
}

// The set a track belongs to, as its name and UCSC parent tell it
function setOf(track) {
  const parent = track.metadata?.ucsc?.parent?.split(' ')[0]
  const [family, ...rest] = track.name.split(' - ')
  return parent
    ? `${rest.length > 0 ? family : (track.category?.[0] ?? family)} (${parent})`
    : track.trackId.endsWith('_liftOver')
      ? 'liftOver alignments'
      : 'other tracks'
}

function biggestSets(tracks) {
  const counts = new Map()
  for (const track of tracks) {
    const set = setOf(track)
    counts.set(set, (counts.get(set) ?? 0) + 1)
  }
  return [...counts].toSorted((a, b) => b[1] - a[1])
}

if (!Number.isInteger(max) || max < 0) {
  refuse(`--max ${values.max} is not a count`)
}
const configs = fs.existsSync(path.join(root, UCSC))
  ? fs.readdirSync(path.join(root, UCSC)).filter(f => f.endsWith('.json'))
  : []
if (configs.length < Number(values['min-configs'])) {
  refuse(`${UCSC} holds ${configs.length} configs`)
}

const changed = paths([
  'diff',
  '--name-only',
  '--diff-filter=M',
  '-z',
  base,
  '--',
  UCSC,
  HUBS,
]).filter(f => isConfig(f) && fs.existsSync(path.join(root, f)))
const created = [
  ...paths([
    'diff',
    '--name-only',
    '--diff-filter=A',
    '-z',
    base,
    '--',
    UCSC,
    HUBS,
  ]),
  ...paths([
    'ls-files',
    '--others',
    '--exclude-standard',
    '-z',
    '--',
    UCSC,
    HUBS,
  ]),
].filter(isConfig)

// A config of `max` tracks or fewer cannot have gained more, which spares most
// hubs the read of their old version.
async function growthOf(files) {
  const read = await Promise.all(
    files.map(async file => ({
      file,
      now: tracksOf(
        await fs.promises.readFile(path.join(root, file), 'utf8'),
        file,
      ),
    })),
  )
  const big = read.filter(({ now }) => now.length > max)
  const before = big.length > 0 ? await committed(big.map(b => b.file)) : []
  const grown = []
  for (const [i, { file, now }] of big.entries()) {
    const old = new Set(tracksOf(before[i], file).map(t => t.trackId))
    const added = now.filter(t => !old.has(t.trackId))
    if (added.length > 0) {
      grown.push({
        name: nameOf(file),
        added,
        before: old.size,
        now: now.length,
      })
    }
  }
  return grown
}

const batches = []
for (let i = 0; i < changed.length; i += BATCH) {
  batches.push(changed.slice(i, i + BATCH))
}
const grown = []
await Promise.all(
  Array.from({ length: LANES }, async () => {
    for (let files = batches.pop(); files; files = batches.pop()) {
      grown.push(...(await growthOf(files)))
    }
  }),
)
grown.sort((a, b) => b.added.length - a.added.length)

const accepted = new Set(
  (process.env.ACCEPT_NEW_TRACKS ?? '').split(/[\s,]+/).filter(Boolean),
)
const over = grown.filter(g => g.added.length > max)
const blocked = over.filter(g => !accepted.has(g.name))

console.log(
  `${changed.length} configs changed since ${base}, ${grown.length} of those with over ${max} tracks gained some, ${created.length} are new.`,
)
for (const { name, added, before, now } of over) {
  console.log(
    `\n${name}: ${added.length} new tracks (${before} -> ${now})${accepted.has(name) ? ', accepted' : ''}`,
  )
  const sets = biggestSets(added)
  for (const [set, count] of sets.slice(0, 8)) {
    console.log(`  ${String(count).padStart(4)}  ${set}`)
  }
  if (sets.length > 8) {
    console.log(`        and ${sets.length - 8} smaller sets`)
  }
}

if (blocked.length > 0) {
  const names = over.map(g => g.name).join(' ')
  console.log(
    `
${blocked.length} config(s) gained more than ${max} tracks. For each set, either
  - make it one track with a row per sample: ucsc2jbrowse/combinedTracks/<db>.json
  - leave it out: ucsc2jbrowse/src/getTrackModifications.ts
  - or accept it: ACCEPT_NEW_TRACKS="${names}"`,
  )
  process.exit(1)
}

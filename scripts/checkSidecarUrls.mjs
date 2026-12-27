#!/usr/bin/env node
//
// checkSidecarUrls.mjs
//
// Every assembly sidecar the UCSC configs name -- chromSizes, refNameAliases,
// cytobands -- checked before the configs ship.
//
// These deserve the same treatment as plugins[].url and for the same reason:
// they are the other field that kills a whole session rather than one track.
// assembly.loadPre() fetches the sequence regions, refNameAliases, cytobands
// and genetic codes in one Promise.all, and any single rejection fails the
// entire assembly. A dead sidecar url is not "this assembly is missing its
// aliases", it is "this assembly does not open".
//
// This exists because that went unnoticed: mpxvRivers named a chromAlias.txt
// that 404s and was unopenable in production, invisible to every layer we had.
// checkPluginUrls.mjs only looks at plugins; checkConfigCompat.mjs keys on
// fatal page errors, plugin globals and track count, and a failed assembly
// trips none of those (ADR 0003 says so explicitly).
//
// SCOPE: every UCSC config, and of the GenArk ones the relative references
// alone, which name the sidecars mirrored for hubs with a chain to a UCSC
// database (genark2jbrowse/src/hubSidecars.ts). The other GenArk configs name
// ~101k upstream sidecar urls, and hgdownload drops connections when probed in
// bulk -- checking them is the road straight back to the mirroring sweep that
// was reverted on 2026-08-05.
//
// Two kinds of reference, two kinds of check:
//   relative -- ours, mirrored next to the config. Must exist on disk in the
//               built dir, or we are about to publish a config naming a file
//               that will 404 from our own bucket.
//   absolute -- upstream's, must not be gone. mirrorAssemblySidecars.ts drops
//               a node whose url 404s, so one surviving here means the drop did
//               not run, or upstream broke after it did. Only a 404 or 410
//               counts: hgdownload refuses ada for stretches, and a sidecar
//               that gets no answer is reported, not failed, as every other
//               check treats it (trackUrlProbe.ts asks twice, then the mirror).
//
// Usage:
//   node scripts/checkSidecarUrls.mjs [--built-dir DIR] [--hubs-dir DIR] [--json report.json]
//
import fs from 'node:fs'
import path from 'node:path'
import { parseArgs } from 'node:util'

import { hasUcscChain } from '../genark2jbrowse/src/hubSidecars.ts'
import { createProber } from '../hubtools/src/trackUrlProbe.ts'
import { DEFAULT_BUILT_DIR, resolveBuiltDir } from './builtDir.mjs'

const { values } = parseArgs({
  options: {
    'built-dir': { type: 'string' },
    'hubs-dir': { type: 'string' },
    json: { type: 'string' },
  },
})

// Nothing here can be checked without the built tree, so fall back to naming
// the default in the error below rather than to a vaguer one.
const builtDir = resolveBuiltDir(values['built-dir']) ?? DEFAULT_BUILT_DIR

if (!fs.existsSync(builtDir)) {
  console.error(
    `built dir ${builtDir} does not exist; pass --built-dir or set UCSC_BUILT_DIR`,
  )
  process.exit(1)
}

// Kept in sync with `is_assembly_db` in ucsc2jbrowse/common.sh, the source of
// truth every "process all assemblies" pass already uses. hgFixed is UCSC's
// shared metadata database, rsynced deliberately and absent from the genome
// list. Skipped rather than allowlisted silently: it is reported below.
//
// cb1 was in this set until 2026-08-30, described as retired. It is not: it is
// an active nib-era assembly, and being excluded is precisely why its published
// config named a 2bit and a chrom.sizes that have never existed. It is built
// like any other assembly now, so it is checked like one.
const NOT_ASSEMBLIES = new Set(['hgFixed'])

const isRemote = value => /^https?:\/\//.test(value)

// The assemblies we promise stay open when hgdownload does not.
//
// Reachability is NOT that promise, and the checks below only prove
// reachability: a config that regressed to naming
// hgdownload.soe.ucsc.edu/…/hg38.chrom.sizes passes every one of them while UCSC
// is up, and the outage protection is silently gone. Mirroring is applied by one
// step in buildConfigs.ts; if that step throws, gets dropped from STEPS, or
// simply finds nothing to do, nothing else notices.
//
// So these have to be LOCAL, not merely fetchable. loadPre() resolves the
// sequence regions, refNameAliases and cytobands in one Promise.all, so a single
// upstream url among them is the difference between "the sequence track is
// broken" and "hg38 does not open".
//
// A named set rather than every assembly, deliberately: a sidecar whose fetch
// failed is left pointing upstream on purpose and retried next run, so making
// that fatal everywhere would turn one obscure assembly's transient blip into a
// blocked deploy. Everything outside this set is reported instead.
const MUST_BE_LOCAL = new Set(['hg38', 'hg19', 'mm39', 'mm10', 'hs1'])

// Same three fields mirrorSidecars.ts walks, in the same order. chromSizes is a
// bare string on the TwoBitAdapter; the other two are `uri` on their adapters.
function sidecarsOf(assembly) {
  const out = []
  const chromSizes = assembly.sequence?.adapter?.chromSizes
  if (typeof chromSizes === 'string') {
    out.push({ label: 'chromSizes', value: chromSizes })
  }
  for (const key of ['refNameAliases', 'cytobands']) {
    const uri = assembly[key]?.adapter?.uri
    if (typeof uri === 'string') {
      out.push({ label: key, value: uri })
    }
  }
  return out
}

const refs = []
const skipped = []
for (const entry of fs.readdirSync(builtDir, { withFileTypes: true })) {
  if (!entry.isDirectory()) {
    continue
  }
  if (NOT_ASSEMBLIES.has(entry.name)) {
    skipped.push(entry.name)
    continue
  }
  const dir = path.join(builtDir, entry.name)
  const configPath = path.join(dir, 'config.json')
  if (!fs.existsSync(configPath)) {
    continue
  }
  let config
  try {
    config = JSON.parse(fs.readFileSync(configPath, 'utf8'))
  } catch (e) {
    refs.push({
      db: entry.name,
      label: 'config.json',
      value: configPath,
      problem: `unparseable: ${String(e)}`,
    })
    continue
  }
  for (const assembly of config.assemblies ?? []) {
    for (const sidecar of sidecarsOf(assembly)) {
      refs.push({ db: entry.name, dir, ...sidecar })
    }
  }
}

// A wrong or half-built dir would otherwise pass with nothing checked
if (refs.length === 0) {
  console.error(`no config under ${builtDir} names a sidecar`)
  process.exit(1)
}
const absent = [...MUST_BE_LOCAL].filter(db => !refs.some(r => r.db === db))
if (absent.length > 0) {
  console.error(`no config under ${builtDir} for ${absent.join(', ')}`)
  process.exit(1)
}

// The GenArk hubs that mirror. Only their relative refs are checked: an
// upstream one is a fetch that has not succeeded yet, counted and not asked for.
const hubsDir =
  values['hubs-dir'] ?? path.join(import.meta.dirname, '..', 'hubs')
let mirroringHubs = 0
const upstreamHubs = []
for (const hubTxt of fs.globSync('GC[AF]/*/*/*/*/hub.txt', { cwd: hubsDir })) {
  const dir = path.join(hubsDir, path.dirname(hubTxt))
  const configPath = path.join(dir, 'config.json')
  if (
    hasUcscChain(fs.readFileSync(path.join(hubsDir, hubTxt), 'utf8')) &&
    fs.existsSync(configPath)
  ) {
    mirroringHubs++
    const db = path.basename(dir)
    const [assembly] =
      JSON.parse(fs.readFileSync(configPath, 'utf8')).assemblies ?? []
    const sidecars = assembly ? sidecarsOf(assembly) : []
    if (sidecars.some(s => isRemote(s.value))) {
      upstreamHubs.push(db)
    }
    refs.push(
      ...sidecars.filter(s => !isRemote(s.value)).map(s => ({ db, dir, ...s })),
    )
  }
}
if (mirroringHubs === 0) {
  console.error(
    `no hub under ${hubsDir} has a chain to a UCSC database, so the hubs dir is wrong or hub.txt's liftOver lines changed shape`,
  )
  process.exit(1)
}

// Local checks first: no network, and they are the ones that catch a config
// about to name a file our own bucket does not have.
for (const ref of refs) {
  if (ref.problem || isRemote(ref.value)) {
    continue
  }
  const file = path.join(ref.dir, ref.value)
  if (!fs.existsSync(file)) {
    ref.problem = `relative sidecar not on disk: ${ref.value}`
  } else if (fs.statSync(file).size === 0) {
    ref.problem = `relative sidecar is empty: ${ref.value}`
  }
}

// The remotes left here should be a handful, so one at a time, at a second
// apiece.
const remotes = refs.filter(ref => !ref.problem && isRemote(ref.value))
const { probe } = createProber({ rps: 1, timeoutMs: 30_000 })
for (const ref of remotes) {
  const answer = await probe(ref.value)
  ref.status = answer.status
  if (answer.verdict === 'gone') {
    ref.problem = `gone: HTTP ${answer.mirrorStatus ?? answer.status}`
  } else if (answer.verdict === 'transient' || answer.verdict === 'not-asked') {
    ref.unanswered = answer.error ?? `HTTP ${answer.status}`
  }
}

// A reachable upstream url is fine for most assemblies and a regression for the
// flagship ones — see MUST_BE_LOCAL. Flagged after the fetches so a ref that is
// both remote AND dead still reports the more urgent problem.
for (const ref of refs) {
  if (!ref.problem && isRemote(ref.value) && MUST_BE_LOCAL.has(ref.db)) {
    ref.problem =
      `${ref.db} must serve this from our own bucket, but it names upstream. ` +
      (ref.unanswered
        ? ''
        : `It is reachable now, so this is not an outage — it means mirroring ` +
          `did not run. `) +
      `During an hgdownload outage ${ref.db} would not open at all.`
  }
}

const broken = refs.filter(ref => ref.problem)
const localCount = refs.length - remotes.length

// Drift outside the enforced set: not fatal (these retry next run), but silence
// here is how a slow slide back to upstream would go unnoticed.
const remoteElsewhere = remotes.filter(
  ref => !MUST_BE_LOCAL.has(ref.db) && !ref.problem && !ref.unanswered,
)
const unanswered = remotes.filter(ref => !ref.problem && ref.unanswered)

console.log(
  `checked ${refs.length} sidecar refs across ${new Set(refs.map(r => r.db)).size} assemblies ` +
    `(${localCount} mirrored locally, ${remotes.length} still upstream)`,
)
console.log(
  `${mirroringHubs} GenArk hubs mirror their sidecars; ${upstreamHubs.length} still name hgdownload and retry next run` +
    (upstreamHubs.length > 0
      ? `: ${upstreamHubs.slice(0, 10).join(', ')}${upstreamHubs.length > 10 ? ', ...' : ''}`
      : ''),
)
if (skipped.length > 0) {
  console.log(`skipped ${skipped.join(', ')} (not assemblies; is_assembly_db)`)
}
console.log(`outage-independence enforced on: ${[...MUST_BE_LOCAL].join(', ')}`)
if (remoteElsewhere.length > 0) {
  console.log(
    `note: ${remoteElsewhere.length} sidecar ref(s) on other assemblies still ` +
      `point upstream and will retry next run: ` +
      [...new Set(remoteElsewhere.map(r => `${r.db}/${r.label}`))].join(', '),
  )
}
for (const ref of unanswered) {
  console.log(
    `  NO ANSWER  ${ref.db.padEnd(16)} ${ref.label.padEnd(15)} ${ref.unanswered}`,
  )
  console.log(`        ${ref.value} (not failed: checked again next run)`)
}
for (const ref of broken) {
  console.log(
    `  FAIL  ${ref.db.padEnd(16)} ${ref.label.padEnd(15)} ${ref.problem}`,
  )
  console.log(`        ${ref.value}`)
}

if (values.json) {
  fs.writeFileSync(values.json, JSON.stringify({ refs }, null, 2))
}

if (broken.length > 0) {
  console.error(
    `\n${broken.length} sidecar ref(s) are broken. Each one fails its whole ` +
      `assembly, not just the file: loadPre() rejects as a unit.`,
  )
  process.exit(1)
}
console.log(
  unanswered.length > 0
    ? `\nNo sidecar is gone; ${unanswered.length} got no answer upstream.`
    : '\nEvery assembly sidecar resolves.',
)
